"""Colour maths for a dashboard that has four zones and one brightness.

The keyboard exposes four RGB zones and a single brightness, so a zone's
"brightness" (CPU load, download speed) has to live inside its colour. All
layers composite in floating point on 0..255 channels and only the final frame
is rounded to bytes.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

RGB = tuple[int, int, int]
FloatRGB = tuple[float, float, float]

#: The Nitro 5 backlight is split into four horizontal zones, left to right.
ZONES = 4


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    if value < low:
        return low
    if value > high:
        return high
    return value


def to_byte(value: float) -> int:
    """0..1 float -> 0..255 int, rounded."""
    return int(clamp(value) * 255.0 + 0.5)


def hex_to_rgb(text: str) -> RGB:
    """``"#7aff3b"`` / ``"7aff3b"`` / ``"7af"`` -> ``(122, 255, 59)``."""
    raw = text.strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    if len(raw) != 6 or any(ch not in "0123456789abcdefABCDEF" for ch in raw):
        raise ValueError(f"not a hex colour: {text!r}")
    return (int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16))


def rgb_to_hex(rgb: RGB) -> str:
    return "%02x%02x%02x" % tuple(max(0, min(255, int(c))) for c in rgb)


def mix(a: RGB, b: RGB, t: float) -> RGB:
    t = clamp(t)
    return (
        int(a[0] + (b[0] - a[0]) * t + 0.5),
        int(a[1] + (b[1] - a[1]) * t + 0.5),
        int(a[2] + (b[2] - a[2]) * t + 0.5),
    )


def scale(rgb: RGB, factor: float) -> RGB:
    return (
        max(0, min(255, int(rgb[0] * factor + 0.5))),
        max(0, min(255, int(rgb[1] * factor + 0.5))),
        max(0, min(255, int(rgb[2] * factor + 0.5))),
    )


def overlay(base: FloatRGB, color: RGB, alpha: float) -> FloatRGB:
    """Source-over one colour on a float pixel; alpha is clamped to 0..1."""
    alpha = clamp(alpha)
    inverse = 1.0 - alpha
    return (
        base[0] * inverse + color[0] * alpha,
        base[1] * inverse + color[1] * alpha,
        base[2] * inverse + color[2] * alpha,
    )


def smoothstep(edge0: float, edge1: float, value: float) -> float:
    if edge1 == edge0:
        return 1.0 if value >= edge1 else 0.0
    t = clamp((value - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def breathe(now: float, period: float, phase: float = 0.0) -> float:
    """A smooth 0..1 sine, used for breathing and slow pulses."""
    if period <= 0.0:
        return 0.5
    return 0.5 + 0.5 * math.sin(2.0 * math.pi * now / period + phase)


def wave(now: float, period: float, offset: float) -> float:
    """A 0..1 travelling wave, one phase offset per zone."""
    if period <= 0.0:
        return 0.5
    return 0.5 + 0.5 * math.sin(2.0 * math.pi * now / period - offset)


#: Cold blue, comfortable green, warm yellow, hot red, and a red-hot end.
TEMPERATURE_STOPS: tuple[tuple[float, RGB], ...] = (
    (30.0, (40, 90, 255)),
    (55.0, (40, 205, 95)),
    (70.0, (255, 205, 40)),
    (85.0, (255, 45, 35)),
    (100.0, (255, 0, 60)),
)


def temperature_color(celsius: float) -> RGB:
    """Blue -> green -> yellow -> red, the same ramp on every zone."""
    stops = TEMPERATURE_STOPS
    if celsius <= stops[0][0]:
        return stops[0][1]
    for index in range(1, len(stops)):
        left, right = stops[index - 1], stops[index]
        if celsius <= right[0]:
            span = right[0] - left[0]
            return mix(left[1], right[1], 0.0 if span <= 0 else (celsius - left[0]) / span)
    return stops[-1][1]


@dataclass
class Fader:
    """Time based exponential easing, so colours glide instead of snapping.

    ``attack`` and ``release`` are time constants in seconds: after one
    ``attack`` second the frame has covered roughly 63% of a brightening step,
    and after one ``release`` second 63% of a darkening step. They are time
    based, not per-frame, so the same config behaves identically at 15 or 30
    fps.
    """

    attack: float = 0.18
    release: float = 0.55
    state: list[list[float]] = field(default_factory=list)
    primed: bool = False

    def prime(self, frame: list[RGB]) -> None:
        self.state = [[float(channel) for channel in zone] for zone in frame]
        self.primed = True

    def update(self, frame: list[RGB], dt: float) -> list[RGB]:
        if not self.primed or len(self.state) != len(frame):
            self.prime(frame)
        dt = max(0.0, min(0.35, float(dt)))
        out: list[RGB] = []
        for index, target in enumerate(frame):
            state = self.state[index]
            for channel in range(3):
                want = float(target[channel])
                have = state[channel]
                tau = self.attack if want > have else self.release
                if tau <= 0.0:
                    eased = 1.0
                elif dt <= 0.0:
                    eased = 0.0
                else:
                    eased = 1.0 - math.exp(-dt / tau)
                state[channel] = have + (want - have) * eased
            out.append(
                (
                    max(0, min(255, int(state[0] + 0.5))),
                    max(0, min(255, int(state[1] + 0.5))),
                    max(0, min(255, int(state[2] + 0.5))),
                )
            )
        return out

    def reset(self) -> None:
        self.state = []
        self.primed = False
