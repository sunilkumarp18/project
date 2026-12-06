"""The layered compositor: static base, typing, battery, heat and events.

Order, bottom to top:

1. the configured static base colour (no screen capture)
2. typing heat (the bonus: warm glow that follows the keyboard)
3. the battery bar; on battery below 10% the whole keyboard breathes blue
4. hot CPU on the left and hot GPU on the right, breathing red
5. temporary event animations; an exclusive one hides layers 1-4

There is no Wi-Fi strength bar any more: Wi-Fi only sends a yellow wave when
the machine connects to or disconnects from a network. An event wave turns
the whole keyboard dark first, sweeps across it, and then the battery bar
resumes; the speaking wave hides the bar too and `voice idle` brings it back.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .animations import AnimationManager
from .color import RGB, Fader, clamp, hex_to_rgb, overlay
from .config import Config
from .sensors import Snapshot


#: The only display mode left. Wi-Fi strength was removed from the project.
MODE_CYCLE = ("battery",)

BATTERY_DISCHARGING = (42, 142, 255)
#: A bright blue for the whole-keyboard on-battery below-10% warning.
BATTERY_LOW_BLUE = (40, 104, 255)
HOT = (255, 36, 28)


@dataclass
class FrameResult:
    zones: list[RGB]
    active: str
    alert: str
    mode: str


def _battery_color() -> RGB:
    """The battery bar is blue in every state; green means a completed charge."""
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
        weather: list[RGB] | None = None,
        ambient_heat: bool = False,
    ) -> FrameResult:
        del mode  # there is only the battery bar and the weather idle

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
        frame = [
            [float(channel) for channel in zone]
            for zone in (weather if weather is not None else base)
        ]

        if self.cfg.typing.enabled and weather is None:
            self._apply_typing(frame, snapshot)

        low = self._low_battery(snapshot)
        if weather is None and self.cfg.status.enabled:
            if low:
                self._apply_low_battery(frame, now)
            else:
                self._apply_battery(frame, snapshot, now)

        # Heat always has the last visual word: a hot CPU turns the left end
        # red and a hot GPU turns the right end red, even below 10% battery.
        hot_alert = self._apply_hot(frame, snapshot, now)
        if weather is not None:
            alert = hot_alert or "weather idle"
        else:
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
            mode="weather" if weather is not None else "battery",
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

    def _bar(
        self,
        frame: list[list[float]],
        percent: float,
        color: RGB,
        now: float,
        period: float = 0.0,
    ) -> None:
        """Paint a left-to-right bar.

        A quarter battery lights exactly the left zone; 30% lights only part
        of the second; 50% lights the first two fully. The unfilled zones
        keep the base colour, so dropping from 50% to 25% goes out from the
        right to the left. 0% still lights one zone rather than going dark.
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
        self._bar(frame, percent, _battery_color(), now)

    def _apply_low_battery(self, frame: list[list[float]], now: float) -> None:
        """On battery below 10% the whole keyboard breathes bright blue.

        The swing is deliberately deep, from almost the base colour up to the
        full blue, so it reads as breathing rather than a steady glow.
        Charging stops it: ``Snapshot.is_battery_low`` is false then.
        """
        pulse = 0.06 + 0.94 * _pulse(now, 5.0)
        for index in range(4):
            frame[index] = list(
                overlay(tuple(frame[index]), BATTERY_LOW_BLUE, pulse)
            )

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
