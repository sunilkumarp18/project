"""The sampling loop: screen frames in, four zone colours out."""

from __future__ import annotations

import signal
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from . import arbiter
from .capture.base import CaptureRefused, FrameSource, SourceError, wait_for_frame
from .color import RGB, Analyzer, Smoother
from .config import Config
from .output.base import Sink, SinkError

#: Painted at startup, and while the compositor has not sent a frame yet, so a
#: fresh run is never a dark keyboard. The old helper's warm amber.
IDLE_ZONE: RGB = (229, 186, 39)


@dataclass
class Stats:
    started: float = field(default_factory=time.monotonic)
    frames: int = 0
    writes: int = 0
    skipped: int = 0
    restarts: int = 0
    sink_errors: int = 0
    fps: float = 0.0
    level: float = 0.0
    brightness: int = 0
    zones: list[RGB] = field(default_factory=lambda: [(0, 0, 0)] * 4)


class Engine:
    """Samples the screen at a fixed rate and keeps the keyboard in step.

    A broken sink is not fatal: writes back off and retry, because a keyboard
    that goes dark mid-film is much worse than a few dropped frames.
    """

    def __init__(
        self,
        source: FrameSource,
        sink: Sink,
        cfg: Config,
        monitor=None,
        log: Callable[[str], None] | None = None,
        source_factory: Callable[[], FrameSource] | None = None,
        control=None,
    ) -> None:
        self.source = source
        self.sink = sink
        self.cfg = cfg
        self.monitor = monitor
        self.control = control
        self._off_sent = False
        self.log = log or (lambda message: None)
        self.source_factory = source_factory
        self.analyzer = Analyzer(cfg.color)
        self.smoother = Smoother(cfg.color, cfg.capture.fps)
        self.stats = Stats()
        self._stop = threading.Event()
        self._sink_failures = 0
        self._sink_ready_at = 0.0
        self._sink_log_at = -1e9
        self._analyze_warned = False
        self._idle_brightness = -1
        self._idle_published = False
        self._target_zones: list[RGB] | None = None
        #: Set when kbd-dashboard preempted us; the next write must bypass
        #: the sink's payload dedupe so the screen comes back immediately.
        self._lease_blocked = False
        self._lease_granted = False
        self._force_frame = False
        self._idle_at = 0.0

    # -- lifecycle ------------------------------------------------------

    def stop(self) -> None:
        self._stop.set()

    def install_signals(self) -> list[tuple[int, Any]]:
        previous: list[tuple[int, Any]] = []

        def handler(signum, frame):  # noqa: ANN001, ARG001
            self.stop()

        for name in ("SIGINT", "SIGTERM", "SIGHUP"):
            sig = getattr(signal, name, None)
            if sig is None:
                continue
            try:
                previous.append((sig, signal.getsignal(sig)))
                signal.signal(sig, handler)
            except (ValueError, OSError):
                pass
        return previous

    @staticmethod
    def restore_signals(previous: list[tuple[int, Any]]) -> None:
        for sig, handler in previous:
            try:
                signal.signal(sig, handler)
            except (ValueError, OSError):
                pass

    def _sleep(self, seconds: float) -> None:
        self._stop.wait(seconds)

    # -- output ---------------------------------------------------------

    def _claim(self, now: float) -> bool:
        """Ask the shared lease whether ambient-keys owns the keyboard.

        Called every loop, even when the screen has not changed, so a lease
        blocked by a dashboard alert is noticed the moment it is released.
        """
        disabled = self.control is not None and not self.control.enabled
        priority = (
            arbiter.PRIORITY_AMBIENT_OFF
            if disabled
            else arbiter.PRIORITY_AMBIENT
        )
        lease = arbiter.claim(
            arbiter.OWNER_AMBIENT,
            priority,
            "off" if disabled else "screen",
            ttl=arbiter.TTL,
            now=now,
        )
        granted = arbiter.granted(lease, arbiter.OWNER_AMBIENT)
        self._lease_granted = granted
        if not granted:
            self._lease_blocked = True
            return False
        if self._lease_blocked:
            # The dashboard has just handed the keyboard back. Repaint even
            # if the screen has not changed since the alert.
            self._lease_blocked = False
            self._force_frame = True
        return True

    def _emit(
        self, zones: list[RGB], level: float, now: float, force: bool = False
    ) -> bool:
        """Write one frame to the keyboard, backing off if the device is sick."""
        if now < self._sink_ready_at or not self._lease_granted:
            self.stats.skipped += 1
            return False
        brightness = self._desired_brightness()
        self.stats.brightness = int(brightness)
        try:
            self.sink.write(
                zones,
                int(brightness),
                level,
                force=force or self._force_frame,
            )
        except SinkError as exc:
            self.stats.sink_errors += 1
            self._sink_failures += 1
            delay = min(30.0, 2.0 ** min(self._sink_failures, 5))
            self._sink_ready_at = now + delay
            if now - self._sink_log_at > 5.0:
                self._sink_log_at = now
                self.log(f"keyboard write failed ({exc}); retrying in {delay:.0f}s")
            return False
        self._sink_failures = 0
        self._force_frame = False
        self.stats.writes += 1
        return True

    def _desired_brightness(self) -> int:
        """The brightness the keyboard should have right now."""
        if self.control is not None:
            return int(self.control.brightness)
        return int(self.cfg.color.brightness)

    def _sync_idle(self, now: float) -> None:
        """Paint the keyboard while there is no screen frame to follow.

        A fresh run would otherwise stay dark until the screen changes, and a
        key press before the first frame would change the page without touching
        the keyboard. The idle colour keeps both in step.
        """
        if not self._claim(now):
            return
        if self.control is not None and not self.control.enabled:
            if not self._off_sent and self._emit([(0, 0, 0)] * 4, 0.0, now, force=True):
                self._off_sent = True
                self._idle_brightness = 0
            return
        self._off_sent = False
        brightness = self._desired_brightness()
        # Repaint the idle now and then while the first screen frame is still
        # missing: the dashboard may have written its last bar just as this
        # process took the lease, and the mimic does not get another frame
        # on a static desktop to correct it.
        keepalive = float(getattr(self.cfg.color, "keepalive", 3.0))
        refresh = now - self._idle_at >= keepalive
        if self._force_frame or refresh or brightness != self._idle_brightness:
            if self._emit([IDLE_ZONE] * 4, 0.0, now, force=True):
                self._idle_brightness = brightness
                self._idle_published = False
                self._idle_at = now
        if self.monitor is not None and not self._idle_published:
            # The keys are amber right now; the page has to show that instead
            # of black while it waits for the first screen frame.
            self._idle_published = True
            self.monitor.push(
                [IDLE_ZONE] * 4, 0.0, None, self.stats, badge="waiting"
            )

    # -- startup --------------------------------------------------------

    def _tick(self) -> None:
        """Keep the idle paint and the monitor's liveness clock in step."""
        self._sync_idle(time.monotonic())
        if self.monitor is not None:
            self.monitor.heartbeat(self.stats)

    def _wait_first_frame(self, timeout: float, stop_at: float | None = None) -> None:
        """Wait for the first frame, keeping the keyboard lit and responsive."""

        def announce() -> None:
            if self.source.name == "portal":
                self.log(
                    "waiting for the first screen frame (the compositor only "
                    "sends frames when the screen changes)…"
                )

        frame = wait_for_frame(
            self.source,
            timeout,
            stop_at,
            announce,
            on_tick=self._tick,
        )
        if frame is not None or self._stop.is_set():
            return
        if stop_at is not None and time.monotonic() >= stop_at:
            return
        raise SourceError(
            f"no frames arrived from the {self.source.name} source within {timeout:.0f}s"
        )

    # -- main loop ------------------------------------------------------

    def run(self, duration: float | None = None) -> int:
        self.sink.open()
        self.source.open()
        self._sync_idle(time.monotonic())
        deadline = None if not duration else time.monotonic() + float(duration)
        startup = 180.0 if self.source.name == "portal" else 20.0
        try:
            while True:
                try:
                    # Switched off at startup: do not wait for a frame (and
                    # renegotiate the portal every few minutes) just to paint
                    # black. ``_serve`` paces itself and picks up frames later.
                    if self.control is None or self.control.enabled:
                        self._wait_first_frame(startup, deadline)
                    self._serve(deadline)
                    break
                except SourceError as exc:
                    # A refusal is deliberate (the capture was linked to a
                    # camera). Restarting would ask for a new stream and could
                    # turn it on again, so only transient errors are retried.
                    if isinstance(exc, CaptureRefused):
                        raise
                    if self._stop.is_set() or self.source_factory is None:
                        raise
                    self.stats.restarts += 1
                    if self.stats.restarts > 20:
                        raise
                    self.log(f"capture stopped ({exc}); restarting")
                    try:
                        self.source.close()
                    except Exception:  # noqa: BLE001 - best effort
                        pass
                    self._sleep(2.0)
                    if self._stop.is_set():
                        break
                    self.source = self.source_factory()
                    self.source.open()
                    startup = 180.0 if self.source.name == "portal" else 20.0
            return 0
        finally:
            arbiter.release(arbiter.OWNER_AMBIENT)
            try:
                self.source.close()
            except Exception:  # noqa: BLE001
                pass
            try:
                self.sink.close()
            except Exception:  # noqa: BLE001
                pass
            if self.monitor is not None:
                self.monitor.stop()

    def _serve(self, deadline: float | None) -> None:
        cfg = self.cfg
        period = 1.0 / max(1.0, float(cfg.capture.fps))
        min_interval = 1.0 / max(0.1, float(cfg.color.max_updates_per_sec))
        keepalive = float(cfg.color.keepalive)
        last_write = 0.0
        last_brightness = -1
        last_zones: list[RGB] | None = None
        last_frame = None
        previous = time.monotonic()
        next_tick = previous
        fps_ema = float(cfg.capture.fps)
        off_published = False

        while not self._stop.is_set():
            now = time.monotonic()
            if deadline is not None and now >= deadline:
                break

            if self.monitor is not None:
                # The loop is alive whether it is lit, switched off or waiting
                # for a frame; "stale" must mean stopped, nothing else.
                self.monitor.heartbeat(self.stats)

            if not self._claim(now):
                # A dashboard alert or hot end owns the keyboard. Keep
                # capturing later; do not write anything until it is back.
                self.stats.skipped += 1
                next_tick = self._pace(next_tick, period)
                continue

            if self.control is not None and not self.control.enabled:
                # Switched off with the key or the button: dark the keyboard
                # once, then keep draining frames so switching back on is
                # instant instead of waiting for a new screen update.
                if not self._off_sent:
                    if self._emit([(0, 0, 0)] * 4, 0.0, now):
                        self._off_sent = True
                        last_zones = None
                        last_frame = None
                        last_brightness = 0
                if self.monitor is not None and self._off_sent and not off_published:
                    # The page must show the keyboard it actually has, including
                    # a run that was already switched off before it started.
                    off_published = True
                    self.monitor.push([(0, 0, 0)] * 4, 0.0, None, self.stats)
                self.stats.skipped += 1
                next_tick = self._pace(next_tick, period)
                continue
            self._off_sent = False
            off_published = False

            frame = self.source.latest()
            if frame is None:
                if self.source.error is not None:
                    raise self.source.error
                self._tick()
                next_tick = self._pace(next_tick, period)
                continue
            if not self.source.alive and self.source.error is not None:
                raise self.source.error

            loop_dt = max(1e-3, now - previous)
            previous = now
            fps_ema += (1.0 / loop_dt - fps_ema) * 0.1
            self.stats.fps = fps_ema

            if frame is last_frame:
                # Compositors only send frames when the screen changes, so an
                # identical frame means a static picture: nothing new to
                # analyse. Keep easing the smoother towards the last analysis
                # anyway, so a screen that stops changing (or a capture that
                # stalls) settles on the frame's real colour instead of
                # freezing halfway through a fade. Still write when the user
                # changed the brightness, and refresh now and then.
                settled = last_zones
                if self._target_zones is not None:
                    settled = self.smoother.update(self._target_zones, loop_dt)
                moved = last_zones is not None and settled != last_zones
                brightness = self._desired_brightness()
                changed = last_zones is not None and brightness != last_brightness
                refresh = now - last_write >= keepalive
                if last_zones is not None and (
                    changed or refresh or moved or self._force_frame
                ):
                    # The keepalive has to bypass the sink's payload dedupe:
                    # the firmware or another tool may have changed the
                    # keyboard since the last identical frame.
                    if self._emit(settled, self.stats.level, now, force=refresh):
                        last_write = now
                        last_brightness = self.stats.brightness
                        if moved:
                            last_zones = settled
                            self.stats.zones = settled
                            if self.monitor is not None:
                                self.monitor.push(
                                    settled, self.stats.level, None, self.stats
                                )
                else:
                    self.stats.skipped += 1
            else:
                last_frame = frame
                try:
                    analysis = self.analyzer.analyze(frame)
                except ValueError as exc:
                    self.stats.skipped += 1
                    if not self._analyze_warned:
                        self._analyze_warned = True
                        self.log(f"ignoring unusable frame: {exc}")
                    continue
                self._target_zones = analysis.zones
                zones = self.smoother.update(analysis.zones, loop_dt)
                self.stats.frames += 1
                self.stats.zones = zones
                self.stats.level = analysis.level

                brightness = self._desired_brightness()
                dirty = (
                    last_zones is None
                    or brightness != last_brightness
                    or any(
                        max(abs(int(a) - int(b)) for a, b in zip(zone, last))
                        >= cfg.color.min_delta
                        for zone, last in zip(zones, last_zones)
                    )
                )
                due = now - last_write >= min_interval
                refresh = now - last_write >= keepalive
                wrote = False
                if (dirty and due) or refresh or self._force_frame:
                    if self._emit(
                        zones,
                        analysis.level,
                        now,
                        force=refresh or self._force_frame,
                    ):
                        last_write = now
                        last_zones = zones
                        last_brightness = self.stats.brightness
                        wrote = True
                if not wrote:
                    self.stats.skipped += 1

                if self.monitor is not None:
                    self.monitor.push(zones, analysis.level, frame, self.stats)
                    self._idle_published = False

            next_tick = self._pace(next_tick, period)

    @staticmethod
    def _pace(next_tick: float, period: float) -> float:
        next_tick += period
        delay = next_tick - time.monotonic()
        if delay > 0:
            time.sleep(min(delay, period))
        else:
            next_tick = time.monotonic()
        return next_tick
