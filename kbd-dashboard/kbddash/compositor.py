"""The layered compositor: static base, typing, battery, heat and events.

Order, bottom to top:

1. the configured static base colour (no screen capture)
2. the battery bar's warm-gold unlit track
3. typing heat (the bonus: warm glow that follows the keyboard)
4. the battery fill; on battery below 10% the whole keyboard breathes red
5. hot CPU on the left and hot GPU on the right, breathing red
6. temporary event animations; an exclusive one hides layers 1-5

There is no Wi-Fi strength bar any more: Wi-Fi only sends a yellow wave when
the machine connects to or disconnects from a network. An event wave turns
the whole keyboard dark first, sweeps across it, and then the battery bar
resumes; the speaking wave hides the bar too and `voice idle` brings it back.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .animations import GREEN, AnimationManager
from .color import RGB, Fader, clamp, hex_to_rgb, overlay
from .config import Config
from .sensors import Snapshot


#: The only display mode left. Wi-Fi strength was removed from the project.
MODE_CYCLE = ("battery",)

BATTERY_DISCHARGING = (42, 142, 255)
#: A green bar while the charger is plugged in, the same green as the charger
#: wave and a completed charge.
BATTERY_CHARGING = GREEN
#: The unlit part of the bar: a light golden track, so the level still reads
#: while the charger is connected and the filled part is green.
BATTERY_EMPTY = (255, 204, 92)
BATTERY_EMPTY_ALPHA = 0.70
#: The deep end of the on-battery below-10% warning; the breath never
#: falls back to the blue base, so the whole cycle reads as red.
BATTERY_LOW_DIM = (56, 6, 5)
#: The bright end of the whole-keyboard on-battery below-10% warning. It is
#: a pure red, so a hot end's warmer red stays visible at the peak.
BATTERY_LOW_RED = (230, 0, 0)
HOT = (255, 36, 28)


@dataclass
class FrameResult:
    zones: list[RGB]
    active: str
    alert: str
    mode: str


def _battery_color(snapshot: Snapshot) -> RGB:
    """Green while the charger is plugged in, blue while on battery."""
    if snapshot.battery_plugged is True:
        return BATTERY_CHARGING
    return BATTERY_DISCHARGING


def _pulse(now: float, period: float) -> float:
    return 0.5 + 0.5 * math.sin(2.0 * math.pi * now / max(0.2, period))


class Compositor:
    def __init__(self, cfg: Config, manager: AnimationManager) -> None:
        self.cfg = cfg
        self.manager = manager
        self.fader = Fader(cfg.color.attack, cfg.color.release)
        self._last = 0.0

    def render(
        self,
        now: float,
        snapshot: Snapshot,
        base: list[RGB],
        mode: str = "",
        ambient_heat: bool = False,
    ) -> FrameResult:
        del mode  # there is only the battery bar

        if ambient_heat:
            # Ambient-keys owns the screen mimic; only the hot ends may
            # interrupt it. The base is the last frame ambient-keys wrote,
            # read back from the keyboard, so the other zones stay in step.
            frame = [[float(channel) for channel in zone] for zone in base]
            hot_alert = self._apply_hot(frame, snapshot, now)
            zones = [
                (
                    max(0, min(255, int(zone[0] + 0.5))),
                    max(0, min(255, int(zone[1] + 0.5))),
                    max(0, min(255, int(zone[2] + 0.5))),
                )
                for zone in frame
            ]
            return FrameResult(
                zones=zones,
                active="",
                alert=hot_alert or "heat",
                mode="ambient",
            )

        dt = 0.0 if self._last == 0.0 else max(0.0, min(0.35, now - self._last))
        self._last = now
        frame = [[float(channel) for channel in zone] for zone in base]

        low = self._low_battery(snapshot)
        bar = self.cfg.status.enabled and not low
        if bar:
            # The unlit track goes under the typing glow, so the glow still
            # warms the empty part of the bar while typing.
            self._apply_track(frame, snapshot)

        if self.cfg.typing.enabled:
            self._apply_typing(frame, snapshot)

        if self.cfg.status.enabled:
            if low:
                self._apply_low_battery(frame, now)
            elif bar:
                self._apply_battery(frame, snapshot, now)

        # Heat always has the last visual word: a hot CPU turns the left end
        # red and a hot GPU turns the right end red, even below 10% battery.
        hot_alert = self._apply_hot(frame, snapshot, now)
        alert = self._apply_alerts(snapshot)
        if hot_alert:
            alert = hot_alert

        under = self.fader.update(
            [
                (
                    max(0, min(255, int(zone[0] + 0.5))),
                    max(0, min(255, int(zone[1] + 0.5))),
                    max(0, min(255, int(zone[2] + 0.5))),
                )
                for zone in frame
            ],
            dt,
        )
        event_pixels, active = self.manager.render(now)
        if self.manager.exclusive:
            # A wave arrives on a dark keyboard: the battery bar, the typing
            # glow and the heat underneath stay off until it has passed.
            final: list[tuple[float, float, float]] = [(0.0, 0.0, 0.0)] * 4
        else:
            final = [tuple(float(channel) for channel in zone) for zone in under]
        for index, (color, alpha) in enumerate(event_pixels):
            if alpha <= 0.0:
                continue
            final[index] = overlay(final[index], color, alpha)
        zones = [
            (
                max(0, min(255, int(zone[0] + 0.5))),
                max(0, min(255, int(zone[1] + 0.5))),
                max(0, min(255, int(zone[2] + 0.5))),
            )
            for zone in final
        ]
        return FrameResult(
            zones=zones,
            active=active,
            alert=alert,
            mode="battery",
        )

    # -- layers ----------------------------------------------------------

    def _apply_typing(self, frame: list[list[float]], snapshot: Snapshot) -> None:
        heat = clamp(snapshot.typing_heat)
        alpha = min(0.55, float(self.cfg.typing.heat) * heat)
        if alpha <= 0.01:
            return
        color = hex_to_rgb(self.cfg.typing.color)
        for index in range(4):
            frame[index] = list(overlay(tuple(frame[index]), color, alpha))

    def _apply_track(self, frame: list[list[float]], snapshot: Snapshot) -> None:
        """Paint the light-golden unlit track on the fully empty zones.

        A partly filled zone keeps the base under its fill, so a dim leading
        cell stays blue or green instead of turning grey over the gold.
        """
        percent = snapshot.battery_percent
        if percent is None:
            return
        filled = max(1.0, clamp(float(percent) / 100.0) * 4.0)
        for index in range(4):
            if filled - index > 0.02:
                continue
            frame[index] = list(
                overlay(tuple(frame[index]), BATTERY_EMPTY, BATTERY_EMPTY_ALPHA)
            )

    def _bar(
        self,
        frame: list[list[float]],
        percent: float,
        color: RGB,
        now: float,
        period: float = 0.0,
    ) -> None:
        """Paint the filled part of a left-to-right bar over the gold track.

        A quarter battery fills exactly the left zone; 30% fills only part of
        the second; 50% fills the first two fully. The empty zones beyond the
        fill are the gold track laid down by ``_apply_track``, while the
        partly filled leading zone blends its fill over the base. Dropping
        from 50% to 25% goes out from the right to the left. 0% still fills
        one zone rather than going dark.
        """
        filled = max(1.0, clamp(float(percent) / 100.0) * 4.0)
        pulse = 1.0
        if period > 0.0:
            pulse = 0.62 + 0.38 * _pulse(now, period)
        for index in range(4):
            part = clamp(filled - index)
            if part <= 0.02:
                continue
            alpha = (0.30 + 0.70 * part) * pulse
            frame[index] = list(overlay(tuple(frame[index]), color, alpha))

    def _apply_battery(
        self, frame: list[list[float]], snapshot: Snapshot, now: float
    ) -> None:
        percent = snapshot.battery_percent
        if percent is None:
            return
        percent = clamp(float(percent) / 100.0) * 100.0
        self._bar(frame, percent, _battery_color(snapshot), now)

    def _apply_low_battery(self, frame: list[list[float]], now: float) -> None:
        """On battery below 10% the whole keyboard breathes bright red.

        The swing is deliberately deep, from a dark red up to the full red, so
        it reads as breathing rather than a steady glow and never returns to
        the blue base. Charging stops it: ``Snapshot.is_battery_low`` is
        false then.
        """
        pulse = 0.06 + 0.94 * _pulse(now, 5.0)
        dim = tuple(float(channel) for channel in BATTERY_LOW_DIM)
        for index in range(4):
            # The warning owns all four zones; it ignores the base and typing.
            frame[index] = list(overlay(dim, BATTERY_LOW_RED, pulse))

    def _apply_hot(
        self,
        frame: list[list[float]],
        snapshot: Snapshot,
        now: float,
    ) -> str:
        """CPU is the left zone, GPU is the right zone; each is independent."""
        hot: list[str] = []
        # A high floor keeps a hot end visibly red even over a bright battery
        # bar or a screen-mimic colour; it still breathes.
        pulse = 0.75 + 0.25 * _pulse(now, 2.4)
        if (
            snapshot.cpu_temp is not None
            and snapshot.cpu_temp >= float(self.cfg.status.cpu_hot)
        ):
            hot.append("cpu")
            frame[0] = list(overlay(tuple(frame[0]), HOT, pulse))
        if (
            snapshot.gpu_temp is not None
            and snapshot.gpu_temp >= float(self.cfg.status.gpu_hot)
        ):
            hot.append("gpu")
            frame[3] = list(overlay(tuple(frame[3]), HOT, pulse))
        return " and ".join(hot) + " hot" if hot else ""

    def _low_battery(self, snapshot: Snapshot) -> bool:
        return snapshot.is_battery_low(self.cfg.status.battery_low)

    def _apply_alerts(self, snapshot: Snapshot) -> str:
        if self._low_battery(snapshot):
            return "battery low"
        if snapshot.battery_plugged is True:
            return "charging"
        return ""

    def clear_events(self) -> None:
        self.manager.clear()
