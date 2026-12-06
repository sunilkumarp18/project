"""The one daemon: sensors in, layers merged, one keyboard out.

A fixed 30 fps loop composites the static base colour, the typing glow, the
battery bar or weather idle, the hot CPU/GPU ends and the temporary event
wave. It never captures or requests the screen. When ambient-keys is on, the
dashboard yields the shared keyboard at idle and preempts it only for alerts
and heat. Writes are capped and deduplicated; a write error backs off instead
of killing the dashboard, while a missing keyboard at startup is a real
error.
"""

from __future__ import annotations

import asyncio
import os
import signal
import time
from dataclasses import asdict, dataclass, field
from typing import Callable

from . import __version__, arbiter
from .animations import (
    AlertWave,
    AnimationManager,
    Chase,
    DangerBlink,
    DirectionalWave,
    DoubleFlash,
    FaceScan,
    Ripple,
    VoicePulse,
    Wave,
    WeatherFlash,
    GREEN,
    YELLOW,
)
from .color import hex_to_rgb, rgb_to_hex
from .compositor import MODE_CYCLE, Compositor, FrameResult
from .config import Config
from .notifications import NotificationWatcher
from .output import OutputLease, build as build_output, read_zones
from .protocol import Action
from .sensors import SensorHub, Snapshot
from .server import EventServer
from .state import WaterTracker
from .system import competing_ambient_keys, machine_label
from .watcher import JournalWatcher
from .weather import Weather, WeatherWatcher, tint

#: Frame, event and write counters reported by status.
@dataclass
class Stats:
    started: float = field(default_factory=time.monotonic)
    frames: int = 0
    writes: int = 0
    skipped: int = 0
    yielded: int = 0
    events: int = 0
    ignored: int = 0
    errors: int = 0
    sensor_polls: int = 0


def full_charge_transition(previous: Snapshot, snapshot: Snapshot) -> bool:
    """Whether this poll is the moment a charge reaches 100%.

    A daemon that starts while the battery is already full must not celebrate
    again, so the previous reading has to be a real one below 100%.
    """
    now_full = (
        snapshot.battery_plugged is True
        and snapshot.battery_percent is not None
        and float(snapshot.battery_percent) >= 99.5
    )
    was_full = (
        previous.battery_plugged is True
        and previous.battery_percent is not None
        and float(previous.battery_percent) >= 99.5
    )
    return bool(
        now_full
        and not was_full
        and previous.battery_percent is not None
    )


def _battery_status(percent: float | None, low: float) -> float | None:
    """Status battery, floored while low so 9.96% never reads as 10.0%."""
    if percent is None:
        return None
    value = float(percent)
    if value < float(low):
        return int(value * 10.0) / 10.0
    return round(value, 1)


class Dashboard:
    """The daemon itself; it is also the event sink for the server."""

    def __init__(
        self,
        cfg: Config,
        dry_run: bool = False,
        say: Callable[[str], None] | None = None,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.cfg = cfg
        self.say = say or print
        self.log = log or (lambda message: None)
        self.stats = Stats()
        self.machine = machine_label()
        self.output = build_output(cfg.output, dry_run=dry_run, log=self.log)
        self.base = [hex_to_rgb(cfg.color.base)] * 4
        self.hub = SensorHub(cfg.status, cfg.typing, self.log)
        self.water = WaterTracker(cfg.water)
        self.manager = AnimationManager(
            cfg.events.queue, cfg.events.min_gap, self.log
        )
        self.compositor = Compositor(cfg, self.manager)
        self.notifications = NotificationWatcher(
            cfg.notifications.enabled, self._notification_from_thread, self.log
        )
        self.weather = WeatherWatcher(
            cfg.weather, self._weather_from_thread, self.log
        )
        self.journal = JournalWatcher(
            cfg.watch.enabled,
            self._journal_from_thread,
            self.log,
            sudo=cfg.watch.sudo,
            face=cfg.watch.face,
        )
        self.server = EventServer(
            self,
            cfg.dashboard.socket,
            cfg.dashboard.http,
            cfg.dashboard.http_port,
            self.log,
        )
        self.dry_run = bool(dry_run)
        self.display_mode = (
            cfg.status.mode if cfg.status.mode in MODE_CYCLE else "battery"
        )
        self._snapshot = Snapshot()
        self._result = FrameResult(
            [(0, 0, 0)] * 4, "", "", self.display_mode
        )
        self._loop: asyncio.AbstractEventLoop | None = None
        self._stop = asyncio.Event()
        self._deadline: float | None = None
        self._signals: list[int] = []
        self._last_write = 0.0
        self._last_zones: list[RGB] | None = None
        self._last_brightness = -1
        self._sink_failures = 0
        self._sink_ready_at = 0.0
        self._sink_log_at = -1e9
        self._sensor_log_at = -1e9
        self._fan_reference: tuple[float | None, float | None] = (None, None)
        self._water_due_sent = False
        self._battery_logged = False
        self._ambient_process = ""
        self._yielded_write = False
        self._had_override = False
        self._weather_value: Weather | None = None
        self._weather_idle = False
        self._last_weather_kind = ""
        self._last_full_wave = -1e9
        self._journal_sudo_at = -1e9

    # -- event sink ------------------------------------------------------

    def submit(self, action: Action) -> dict:
        now = time.monotonic()
        self.stats.events += 1
        event = action.event
        args = action.args
        if not self.cfg.events.enabled and event != "mode":
            self.stats.ignored += 1
            return {"ok": True, "ignored": True, "message": "events are disabled"}
        message = ""

        if event == "command_finished":
            state = args[0] if args else "success"
            seconds = 0.0
            if len(args) > 1 and args[1]:
                try:
                    seconds = float(args[1])
                except ValueError:
                    seconds = 0.0
            if seconds and seconds < float(self.cfg.events.slow_seconds):
                self.stats.ignored += 1
                message = (
                    f"the command took {seconds:g}s; shorter than "
                    f"{self.cfg.events.slow_seconds:g}s"
                )
                self.log(f"  command   {message}")
                return {
                    "ok": True,
                    "ignored": True,
                    "message": message,
                }
            # Every command completion, success or failure, is a yellow wave
            # followed by a red wave; the wave hides the bar until it is done.
            animation = AlertWave(
                duration=3.0,
                name=f"command:{state}",
                group="command",
                priority=50,
            )
            message = self.manager.submit(
                animation,
                now,
                key=f"command:{state}",
                gap=max(0.0, self.cfg.events.min_gap),
            )

        elif event == "notification":
            app = args[0] if args else "notification"
            animation = AlertWave(
                duration=3.2,
                name=f"notification:{app}",
                group="notification",
                priority=60,
            )
            message = self.manager.submit(
                animation,
                now,
                key="notification",
                gap=self.cfg.notifications.min_gap,
            )

        elif event == "wifi_change":
            state = (args[0] if args else "connected").strip().lower()
            ssid = args[1] if len(args) > 1 else ""
            if state not in ("connected", "disconnected"):
                state = "connected"
            label = ssid or state
            animation = DirectionalWave(
                color=YELLOW,
                duration=2.0,
                reverse=False,
                name=f"wifi:{state}",
                group="notification",
                priority=55,
            )
            message = self.manager.submit(
                animation,
                now,
                key="wifi",
                gap=max(1.0, float(self.cfg.notifications.min_gap)),
            )
            self.log(f"  wifi      {label}")

        elif event == "mode":
            target = (args[0] if args else "next").strip().lower() or "next"
            if target in ("next", "cycle", "toggle"):
                target = MODE_CYCLE[0]
            if target not in MODE_CYCLE:
                return {
                    "ok": False,
                    "error": f"unknown mode {target!r}; use battery",
                }
            if target == self.display_mode:
                message = f"already showing {target}"
            else:
                self.display_mode = target
                message = f"mode {target}"
            self.log(f"  mode      {message}")

        elif event in ("charger_plugged", "charger_unplugged"):
            plugged = event == "charger_plugged"
            animation = DirectionalWave(
                color=(46, 204, 113) if plugged else (42, 142, 255),
                duration=2.2,
                reverse=not plugged,
                name=f"power:{event}",
                group="power",
                priority=55,
            )
            message = self.manager.submit(
                animation, now, key="power", gap=0.0
            )

        elif event == "fan_change":
            side = (args[0] if args else "left").strip().lower()
            if side in ("fan1", "left_fan", "1"):
                side = "left"
            elif side in ("fan2", "right_fan", "2"):
                side = "right"
            elif side not in ("left", "right"):
                side = "left"
            speed = args[1] if len(args) > 1 else "changed"
            animation = DirectionalWave(
                reverse=side == "right",
                name=f"fan:{side}",
                priority=55,
            )
            message = self.manager.submit(
                animation,
                now,
                key=f"fan:{side}",
                gap=max(0.4, float(self.cfg.notifications.min_gap)),
            )

        elif event == "water_due":
            animation = AlertWave(
                duration=2.7,
                name="water",
                group="notification",
                priority=50,
            )
            message = self.manager.submit(
                animation, now, key="water", gap=0.0
            )

        elif event == "water_drank":
            self.water.mark_drank()
            self._water_due_sent = False
            message = "water reminder reset"

        elif event == "voice":
            if not self.cfg.voice.enabled:
                self.stats.ignored += 1
                return {
                    "ok": True,
                    "ignored": True,
                    "message": "voice animations are disabled",
                }
            state = args[0] if args else "listening"
            if state == "idle":
                self.manager.cancel_group("voice")
                message = "voice idle; cleared"
            else:
                if state == "thinking":
                    animation = Chase(duration=self.cfg.voice.timeout)
                elif state == "speaking":
                    animation = Wave(duration=self.cfg.voice.timeout)
                else:
                    animation = VoicePulse(duration=self.cfg.voice.timeout)
                message = self.manager.submit(
                    animation, now, replace_group=True
                )

        elif event == "flash":
            color = hex_to_rgb(args[0]) if args else (255, 255, 255)
            animation = DoubleFlash(
                color=color,
                name="flash",
                group="flash",
                priority=70,
            )
            message = self.manager.submit(animation, now, key="flash", gap=0.0)

        elif event == "danger":
            reason = args[0] if args else "danger"
            animation = DangerBlink(
                name=f"danger:{reason}",
                group="danger",
                priority=85,
            )
            message = self.manager.submit(
                animation,
                now,
                key="danger",
                gap=max(2.5, float(self.cfg.events.min_gap)),
            )
            self.log(f"  danger    {reason}")

        elif event == "face":
            state = args[0] if args else "scanning"
            if state == "idle":
                self.manager.cancel_group("face")
                message = "face idle; cleared"
            elif state == "success":
                animation = DirectionalWave(
                    color=GREEN,
                    duration=1.6,
                    reverse=False,
                    name="face:success",
                    group="face",
                    priority=80,
                )
                message = self.manager.submit(
                    animation,
                    now,
                    key="face:success",
                    gap=1.0,
                    replace_group=True,
                )
            elif state == "failure":
                # Two full slow bursts. Do not pass a shorter duration: that
                # truncates the second burst now that the envelope is slow.
                animation = DangerBlink(
                    bursts=2,
                    name="face:failure",
                    group="face",
                    priority=80,
                )
                message = self.manager.submit(
                    animation,
                    now,
                    key="face:failure",
                    gap=1.0,
                    replace_group=True,
                )
            else:
                animation = FaceScan(
                    duration=float(self.cfg.watch.face_timeout)
                )
                message = self.manager.submit(
                    animation, now, replace_group=True
                )
            self.log(f"  face      {state} · {message}")

        elif event == "charge_complete":
            animation = Ripple(name="charge:full", group="charge", priority=65)
            message = self.manager.submit(
                animation, now, key="charge", gap=1.0
            )
            self.log(f"  charge    full · {message}")

        else:  # the protocol already rejects this; keep the sink safe
            return {"ok": False, "error": f"unknown event {event}"}

        self.log(f"  event     {event} {' '.join(args)} · {message}")
        return {
            "ok": True,
            "message": message,
            "active": self.manager.active,
            "queue": self.manager.queue_len,
        }

    def _override_reason(self, snapshot: Snapshot) -> str:
        """What the dashboard must show over ambient-keys right now."""
        if self.manager.current is not None or self.manager.queue:
            return "animation"
        if snapshot.is_battery_low(self.cfg.status.battery_low):
            return "low battery"
        if (
            snapshot.cpu_temp is not None
            and snapshot.cpu_temp >= float(self.cfg.status.cpu_hot)
        ) or (
            snapshot.gpu_temp is not None
            and snapshot.gpu_temp >= float(self.cfg.status.gpu_hot)
        ):
            return "heat"
        return ""

    def _ambient_active(self) -> bool:
        """Whether ambient-keys currently owns the screen mimic.

        Its fresh lease is the primary signal. An ambient-keys that is
        switched off holds priority 5, below the dashboard's idle bar, so it
        does not keep the bar away. The process scan covers the first moment
        after ``lightOn`` and an older checkout without the lease.
        """
        lease = arbiter.holder()
        if lease is not None and lease.owner == arbiter.OWNER_DASHBOARD:
            # A fresh dashboard lease is authoritative. If the mimic were
            # screen-active it would have outranked this idle lease (40 > 10);
            # a switched-off mimic (5) must not keep the bar away. Trusting
            # the process scan here would alternate ownership every frame.
            return False
        if lease is not None and lease.owner == arbiter.OWNER_AMBIENT:
            return lease.priority > arbiter.PRIORITY_AMBIENT_OFF
        return bool(self._ambient_process)

    def _ambient_running(self) -> bool:
        """Whether the mimic process is alive, even while an alert owns it.

        Used only to pick the heat layer's base: when the dashboard holds a
        priority-100 alert lease the mimic's own lease is not visible, but
        its process still tells us the keyboard underneath is a screen
        colour rather than the dashboard's battery bar.
        """
        return bool(self._ambient_process)

    def _take_lease(self, priority: int, reason: str) -> arbiter.Lease:
        """Claim the shared keyboard, except in a dry run.

        A dry run writes only to the log, so it must never refresh or drop
        the live daemon's lease (the owner string would be the same).
        """
        if self.dry_run:
            now = time.monotonic()
            return arbiter.Lease(
                owner=arbiter.OWNER_DASHBOARD,
                priority=priority,
                reason=reason,
                until=now + arbiter.TTL,
                pid=os.getpid(),
            )
        return arbiter.claim(
            arbiter.OWNER_DASHBOARD, priority, reason
        )

    def _drop_lease(self) -> None:
        if not self.dry_run:
            arbiter.release(arbiter.OWNER_DASHBOARD)

    def _wifi_change(
        self, previous: Snapshot, snapshot: Snapshot
    ) -> tuple[str, str] | None:
        """Return connected/disconnected (and SSID), or None for no edge."""
        before = previous.wifi_connected
        now = snapshot.wifi_connected
        if before is None or now is None:
            return None
        if not before and now:
            return ("connected", snapshot.wifi_ssid)
        if before and not now:
            return ("disconnected", "")
        if (
            before
            and now
            and previous.wifi_ssid
            and snapshot.wifi_ssid
            and previous.wifi_ssid != snapshot.wifi_ssid
        ):
            return ("connected", snapshot.wifi_ssid)
        return None

    def _fan_jump(self, snapshot: Snapshot) -> list[tuple[str, float]]:
        """Detect a gradual ramp, and say which fan changed.

        A fan that climbs 20 RPM every second never moves 120 RPM between
        two samples, so compare it with the last reported reference and
        report once the accumulated change is large enough. Left is fan 1
        and right is fan 2; both can be reported in the same poll.
        """
        reference = self._fan_reference
        current = (snapshot.fan_rpm, snapshot.fan2_rpm)
        delta = float(self.cfg.events.fan_delta)
        changes: list[tuple[str, float]] = []
        seeded = list(reference)
        for index, (side, before, after) in enumerate(
            (
                ("left", reference[0], current[0]),
                ("right", reference[1], current[1]),
            )
        ):
            if before is None:
                # A fan missing at startup is seeded on its first reading;
                # later changes on that side must still be detected.
                if after is not None:
                    seeded[index] = after
                continue
            if after is None:
                # Keep the old reference while the fan is unavailable; a
                # different speed on recovery is a real change.
                continue
            if abs(float(after) - float(before)) >= delta:
                changes.append((side, float(after)))
                seeded[index] = after
        new_reference = (seeded[0], seeded[1])
        if new_reference != reference:
            self._fan_reference = new_reference
        return changes

    def _notification_from_thread(self, app: str) -> None:
        loop = self._loop
        if loop is None:
            return
        try:
            loop.call_soon_threadsafe(self._notification_event, app)
        except RuntimeError:
            pass

    def _weather_from_thread(self, weather: Weather) -> None:
        loop = self._loop
        if loop is None:
            return
        try:
            loop.call_soon_threadsafe(self._weather_update, weather)
        except RuntimeError:
            pass

    def _weather_update(self, weather: Weather) -> None:
        self._weather_value = weather
        previous = self._last_weather_kind
        self._last_weather_kind = weather.kind
        self.log(
            f"  weather   {weather.temperature:.1f}°C · {weather.kind}"
            f" · {weather.place or f'{weather.latitude:.2f},{weather.longitude:.2f}'}"
        )
        if (
            self._weather_idle
            and weather.kind == "thunder"
            and previous != "thunder"
        ):
            now = time.monotonic()
            message = self.manager.submit(
                WeatherFlash(), now, key="weather", gap=5.0
            )
            self.log(f"  weather   thunder warning · {message}")

    def _journal_from_thread(self, kind: str, value: str) -> None:
        loop = self._loop
        if loop is None:
            return
        try:
            if kind == "danger":
                loop.call_soon_threadsafe(self._journal_danger, value)
            elif kind == "face":
                loop.call_soon_threadsafe(self._journal_face, value)
        except RuntimeError:
            pass

    def _journal_danger(self, command: str) -> None:
        now = time.monotonic()
        if now - self._journal_sudo_at < 2.5:
            return
        self._journal_sudo_at = now
        try:
            self.submit(Action("danger", (command,)))
        except Exception as exc:  # noqa: BLE001 - journal feedback is best effort
            self.log(f"  journal   sudo event failed: {exc}")

    def _journal_face(self, state: str) -> None:
        if state not in ("success", "failure"):
            return
        try:
            self.submit(Action("face", (state,)))
        except Exception as exc:  # noqa: BLE001 - journal feedback is best effort
            self.log(f"  journal   face event failed: {exc}")

    def _notification_event(self, app: str) -> None:
        try:
            self.submit(Action("notification", (app,)))
        except Exception as exc:  # noqa: BLE001 - a notification is best effort
            self.log(f"  notify    handling {app!r} failed: {exc}")

    # -- status ----------------------------------------------------------

    def status(self) -> dict:
        now = time.monotonic()
        snapshot = self._snapshot
        result = self._result
        holder = arbiter.holder()
        return {
            "ok": True,
            "name": "kbd-dashboard",
            "version": __version__,
            "machine": self.machine,
            "pid": os.getpid(),
            "uptime": round(now - self.stats.started, 1),
            "mode": self.display_mode,
            "modes": list(MODE_CYCLE),
            "dry_run": self.dry_run,
            "frame": {
                "zones": [f"#{rgb_to_hex(zone)}" for zone in result.zones],
                "active": result.active,
                "alert": result.alert,
                "brightness": int(self.cfg.color.brightness),
            },
            "stats": asdict(self.stats) | {"uptime": round(now - self.stats.started, 1)},
            "sensors": {
                "cpu_temp": _round(snapshot.cpu_temp, 1),
                "cpu_load": _round(snapshot.cpu_load, 1),
                "gpu_temp": _round(snapshot.gpu_temp, 1),
                "gpu_load": _round(snapshot.gpu_load, 1),
                "gpu_memory": _round(snapshot.gpu_memory, 1),
                "net_down": round(snapshot.net_down),
                "net_up": round(snapshot.net_up),
                "net_iface": snapshot.net_iface,
                "battery": _battery_status(
                    snapshot.battery_percent, self.cfg.status.battery_low
                ),
                "plugged": snapshot.battery_plugged,
                "wifi_connected": snapshot.wifi_connected,
                "wifi_ssid": snapshot.wifi_ssid,
                "wifi_iface": snapshot.wifi_iface,
                "fan_rpm": _round(snapshot.fan_rpm, 0),
                "fan2_rpm": _round(snapshot.fan2_rpm, 0),
                "fan_label": snapshot.fan_label,
            },
            "typing": self.hub.typing.facts(),
            "water": self.water.status(now=time.time()),
            "base": {"color": rgb_to_hex(self.base[0])},
            "ambient": {
                "process": self._ambient_process,
                "lease": holder.facts() if holder is not None else None,
                "yielding": bool(self._yielded_write),
            },
            "weather": self.weather.facts()
            | {
                "idle": bool(self._weather_idle),
            },
            "watch": self.journal.facts(),
            "events": {
                "active": self.manager.active,
                "queue": self.manager.queue_len,
                "slow_seconds": float(self.cfg.events.slow_seconds),
            },
            "output": {
                "name": self.output.name,
                "description": self.output.description,
                "writes": int(self.stats.writes),
            },
            "notifications": self.notifications.facts(),
            "server": {
                "socket": str(self.server.path),
                "http": self.server.url,
                "pid": os.getpid(),
            },
        }

    # -- write -----------------------------------------------------------

    def _log_sink(self, now: float, message: str) -> None:
        if now - self._sink_log_at < 5.0:
            return
        self._sink_log_at = now
        self.log(f"  output    {message}")

    def _write(
        self, now: float, result: FrameResult, force: bool = False
    ) -> None:
        if now < self._sink_ready_at:
            self.stats.skipped += 1
            return
        brightness = int(self.cfg.color.brightness)
        zones = result.zones
        minimum = int(self.cfg.color.min_delta)
        changed = self._last_zones is None or brightness != self._last_brightness
        if not changed and self._last_zones is not None:
            for zone, previous in zip(zones, self._last_zones):
                if max(
                    abs(int(a) - int(b)) for a, b in zip(zone, previous)
                ) >= minimum:
                    changed = True
                    break
        due = now - self._last_write >= 1.0 / max(
            1.0, float(self.cfg.color.max_writes_per_sec)
        )
        keepalive = now - self._last_write >= float(self.cfg.color.keepalive)
        if not ((changed and due) or keepalive or force):
            self.stats.skipped += 1
            return
        try:
            self.output.write(
                zones, brightness, 0.0, force=keepalive or force
            )
        except Exception as exc:  # noqa: BLE001 - back off, never die here
            self.stats.errors += 1
            self._sink_failures += 1
            delay = min(30.0, 2.0 ** min(self._sink_failures, 5))
            self._sink_ready_at = now + delay
            self._log_sink(now, f"{exc}; retrying in {delay:.0f}s")
            return
        self._sink_failures = 0
        self._sink_ready_at = 0.0
        self._last_write = now
        self._last_zones = list(zones)
        self._last_brightness = brightness
        self.stats.writes += 1

    # -- loops -----------------------------------------------------------

    async def _frame_loop(self) -> None:
        period = 1.0 / max(5.0, float(self.cfg.dashboard.fps))
        next_tick = time.monotonic()
        while not self._stop.is_set():
            now = time.monotonic()
            snapshot = self._snapshot
            override = self._override_reason(snapshot)
            if not override and self._had_override:
                # An alert just ended. Drop its priority-100 lease now, or
                # ambient-keys would be blocked for the rest of its TTL.
                self._drop_lease()
            self._had_override = bool(override)
            ambient = self._ambient_active() if not self.dry_run else False
            ambient_running = (
                self._ambient_running() if not self.dry_run else False
            )
            if not override and ambient:
                # The screen mimic owns the keyboard; do not even render the
                # battery bar, so a notification or a hot end can take over
                # immediately when it arrives. Drop our lease as well, so
                # ambient-keys can repaint without waiting out its TTL.
                self._drop_lease()
                self.stats.yielded += 1
                self._yielded_write = True
                # Show what is actually on the keyboard, not our last own
                # frame, while the mimic owns it.
                screen = read_zones(self.cfg.output.sysfs_path)
                self._result = FrameResult(
                    screen or self._result.zones, "", "ambient", "ambient"
                )
                next_tick = await self._pace(next_tick, period)
                continue
            priority = (
                arbiter.PRIORITY_DASHBOARD_ALERT
                if override
                else arbiter.PRIORITY_DASHBOARD_IDLE
            )
            lease = self._take_lease(priority, override or "battery")
            if not arbiter.granted(lease, arbiter.OWNER_DASHBOARD):
                self.stats.yielded += 1
                self._yielded_write = True
                next_tick = await self._pace(next_tick, period)
                continue
            if override == "heat" and ambient_running:
                # Keep the mimic on the two cool zones and paint only the hot
                # end red; the base is what ambient-keys last wrote.
                base = read_zones(self.cfg.output.sysfs_path)
                if base is None:
                    # Never paint the dashboard base over the screen mimic
                    # just because the read failed for one frame.
                    self._drop_lease()
                    self.stats.yielded += 1
                    next_tick = await self._pace(next_tick, period)
                    continue
                result = self.compositor.render(
                    now, snapshot, base, ambient_heat=True
                )
            else:
                weather_zones = None
                if self._weather_idle and self._weather_value is not None:
                    weather_zones = tint(self._weather_value, now)
                result = self.compositor.render(
                    now, snapshot, self.base, weather=weather_zones
                )
            self._result = result
            self.stats.frames += 1
            self._write(now, result, force=self._yielded_write)
            self._yielded_write = False
            next_tick = await self._pace(next_tick, period)

    @staticmethod
    async def _pace(next_tick: float, period: float) -> float:
        next_tick += period
        delay = next_tick - time.monotonic()
        if delay > 0.0:
            await asyncio.sleep(delay)
        else:
            next_tick = time.monotonic()
        return next_tick

    async def _sensor_loop(self) -> None:
        while not self._stop.is_set():
            try:
                snapshot = await asyncio.to_thread(self.hub.poll, time.monotonic())
            except Exception as exc:  # noqa: BLE001 - keep the dashboard alive
                self.stats.errors += 1
                if time.monotonic() - self._sensor_log_at > 10.0:
                    self._sensor_log_at = time.monotonic()
                    self.log(f"  sensors   poll failed: {exc}")
                await asyncio.sleep(2.0)
                continue
            previous = self._snapshot
            self._snapshot = snapshot
            self.stats.sensor_polls += 1
            if (
                previous.battery_plugged is False
                and snapshot.battery_plugged is True
            ):
                self.submit(Action("charger_plugged"))
            elif (
                previous.battery_plugged is True
                and snapshot.battery_plugged is False
            ):
                self.submit(Action("charger_unplugged"))
            for side, speed in self._fan_jump(snapshot):
                self.submit(Action("fan_change", (side, f"{speed:.0f}")))
            wifi_change = self._wifi_change(previous, snapshot)
            if wifi_change is not None:
                self.submit(Action("wifi_change", wifi_change))
            was_weather_idle = self._weather_idle
            self._weather_idle = bool(
                snapshot.battery_plugged is True
                and snapshot.battery_percent is not None
                and float(snapshot.battery_percent) >= 99.5
                and self.cfg.weather.enabled
            )
            if (
                full_charge_transition(previous, snapshot)
                and time.monotonic() - self._last_full_wave > 60.0
            ):
                self._last_full_wave = time.monotonic()
                self.submit(Action("charge_complete"))
                self.log(
                    "  charge    reached 100%; green ripple, then the "
                    "weather idle colour"
                )
            if (
                self._weather_idle
                and not was_weather_idle
                and self._weather_value is not None
                and self._weather_value.kind == "thunder"
            ):
                # Entering the weather idle during a thunderstorm gets the
                # flash too. Submitted after the charge ripple: the manager
                # drops a lower-priority animation it preempts, but queues
                # one behind a higher-priority current animation.
                self.manager.submit(
                    WeatherFlash(), time.monotonic(), key="weather", gap=5.0
                )
            low = snapshot.is_battery_low(self.cfg.status.battery_low)
            if low and not self._battery_logged:
                self._battery_logged = True
                message = self.manager.submit(
                    AlertWave(
                        duration=2.7,
                        name="battery:low",
                        group="notification",
                        priority=52,
                    ),
                    time.monotonic(),
                    key="battery:low",
                    gap=60.0,
                )
                self.log(
                    f"  battery   below 10% on battery; wave, then the blue "
                    f"breath · {message}"
                )
            elif not low:
                self._battery_logged = False
            if self.water.due() and not self._water_due_sent:
                self._water_due_sent = True
                self.submit(Action("water_due"))
                self.log("  water     reminder is due; yellow then red wave")
            elif not self.water.due():
                self._water_due_sent = False
            # Keep the fallback process check fresh but never stop for
            # ambient-keys: its lease and the shared keyboard hand off to it.
            self._ambient_process = competing_ambient_keys()
            await asyncio.sleep(1.0)

    async def _stop_after(self, seconds: float) -> None:
        await asyncio.sleep(max(0.0, float(seconds)))
        self._stop.set()

    # -- lifecycle -------------------------------------------------------

    def _install_signals(self) -> None:
        loop = self._loop
        if loop is None:
            return
        for signum in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(signum, self._stop.set)
                self._signals.append(signum)
            except (NotImplementedError, RuntimeError, ValueError):
                pass

    def _remove_signals(self) -> None:
        loop = self._loop
        if loop is None:
            return
        for signum in self._signals:
            try:
                loop.remove_signal_handler(signum)
            except (NotImplementedError, RuntimeError, ValueError):
                pass
        self._signals = []

    def _banner(self) -> None:
        self.say(f"kbd-dashboard {__version__} · {self.machine}")
        if self.dry_run:
            self.say("  mode      dry run · the hardware is never touched")
        self.say(
            f"  status    left cpu-hot · gpu-hot right · "
            f"{self.cfg.dashboard.fps:g} fps"
        )
        self.say(
            "  mode      idle layer · battery bar or weather · "
            "ambient-keys resumes"
        )
        if self.cfg.weather.enabled:
            self.say("  weather   Open-Meteo · idle tint after a full charge")
        if self.cfg.watch.enabled:
            self.say("  watch     journal · sudo alerts and Howdy face results")
        if self.server.url:
            self.say(f"  control   {self.server.url}ui · status and waves")
        else:
            self.say("  control   kbd-dashboard status")
        self.say(
            f"  base      {self.cfg.color.base} · static · no screen capture"
        )
        self.say(
            f"  output    {self.output.name} · 4 zones · brightness "
            f"{int(self.cfg.color.brightness)}"
        )
        where = str(self.server.path)
        if self.server.url:
            where += f" · {self.server.url}"
        self.say(f"  events    {where}")
        typing = self.hub.typing
        if typing.path:
            self.say(
                f"  typing    {typing.path} · "
                f"{self.cfg.typing.full_speed:g} keys/s = full heat"
            )
        elif typing.error:
            self.say(f"  typing    off · {typing.error}")
        if self.cfg.notifications.enabled:
            self.say(
                "  notify    dbus-monitor · yellow then red wave for every app"
            )
        self.say("  stop      Ctrl+C")
        if self._deadline is not None:
            self.say(
                f"  duration  {max(0.0, self._deadline - time.monotonic()):.0f}s"
            )

    def _summary(self) -> None:
        stats = self.stats
        self.say(
            f"  stopped   {stats.frames} frames · {stats.writes} writes · "
            f"{stats.events} events · {stats.yielded} yielded"
        )
        if stats.errors:
            self.say(f"  errors    {stats.errors} (see the log above)")

    async def run(self, duration: float | None = None) -> int:
        self._loop = asyncio.get_running_loop()
        if duration is not None and float(duration) > 0.0:
            self._deadline = time.monotonic() + float(duration)
        lease: OutputLease | None = None
        try:
            if not self.dry_run:
                # One dashboard per keyboard. ambient-keys is not a conflict:
                # the lease decides which of the two writes each frame.
                lease = OutputLease().acquire()
            self.output.open()
            self.hub.start()
            self.notifications.start()
            self.weather.start()
            if self.weather.weather is not None:
                self._weather_value = self.weather.weather
                self._last_weather_kind = self.weather.weather.kind
            self.journal.start()
            await self.server.start()
            self._banner()
            self._install_signals()
            tasks = [
                asyncio.create_task(self._frame_loop(), name="kbd-frames"),
                asyncio.create_task(self._sensor_loop(), name="kbd-sensors"),
            ]
            if duration is not None and float(duration) > 0.0:
                tasks.append(
                    asyncio.create_task(
                        self._stop_after(float(duration)), name="kbd-duration"
                    )
                )
            try:
                done, pending = await asyncio.wait(
                    tasks, return_when=asyncio.FIRST_EXCEPTION
                )
                for task in done:
                    task.result()
            finally:
                self._stop.set()
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                self._remove_signals()
        finally:
            self.journal.stop()
            self.weather.stop()
            self.notifications.stop()
            self.hub.stop()
            await self.server.stop()
            self.output.close()
            if lease is not None:
                lease.release()
            self._drop_lease()
            self._summary()
        return 0


def _round(value: float | None, digits: int = 0) -> float | None:
    return None if value is None else round(float(value), digits)


__all__ = ["Dashboard", "Stats"]
