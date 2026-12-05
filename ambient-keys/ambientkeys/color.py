"""Colour science for screen-reactive keyboard lighting.

The pipeline is deliberately small and dependency free:

    frame (RGB24)  ->  per-zone mean in *linear* light
                   ->  sRGB encode
                   ->  vividness + saturation trim
                   ->  white balance, master brightness
                   ->  temporal smoothing (fast attack, slow release)
                   ->  eight bit RGB triplets for the four keyboard zones

Averaging in linear light matters. Averaging gamma encoded pixels drags a
saturated green/purple frame towards grey, which is exactly the muddy look a
keyboard should not have. Linear light keeps the hue the scene actually has.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

RGB = tuple[int, int, int]

#: The Nitro 5 keyboard is split into four horizontal zones, left to right.
ZONES = 4

_WHITE_LUMA = (0.2126, 0.7152, 0.0722)

#: sRGB byte -> linear light.
_SRGB_TO_LINEAR: tuple[float, ...] = tuple(
    (c / 255.0) / 12.92
    if (c / 255.0) <= 0.04045
    else (((c / 255.0) + 0.055) / 1.055) ** 2.4
    for c in range(256)
)


def linear_to_srgb(value: float) -> float:
    """Linear light -> sRGB, both 0..1."""
    if value <= 0.0:
        return 0.0
    if value >= 1.0:
        return 1.0
    if value <= 0.0031308:
        return value * 12.92
    return 1.055 * (value ** (1.0 / 2.4)) - 0.055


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
    """``"#7AFF3B"`` / ``"7aff3b"`` / ``"7af"`` -> ``(122, 255, 59)``."""
    raw = text.strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    if len(raw) != 6 or any(ch not in "0123456789abcdefABCDEF" for ch in raw):
        raise ValueError(f"not a hex colour: {text!r}")
    return (int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16))


def rgb_to_hex(rgb: RGB) -> str:
    return "%02x%02x%02x" % tuple(max(0, min(255, int(c))) for c in rgb)


@dataclass(slots=True)
class ColorConfig:
    """Everything that decides what colour the keyboard ends up showing."""

    #: Firmware brightness of the four zones, 0..100.
    brightness: int = 85
    #: How strongly dim colours are pushed towards full saturation, 0..1.
    #: Real LEDs read much duller than an emissive screen, so a little lift
    #: is what makes "the scene is green" become "the keyboard is green".
    vivid: float = 0.62
    #: Exponent of the vividness lift. < 1 lifts midtones harder.
    vivid_gamma: float = 0.78
    #: Extra HSV saturation multiplier on top of the vividness lift.
    saturation: float = 1.18
    #: Gamma applied to each zone's peak, in (0, 1]. Below 1 lifts dark
    #: scenes so the keys are visibly lit instead of nearly black; the lift is
    #: monotonic, so a brighter part of the screen still gives a brighter
    #: zone. 1 (or 0) disables this lift; vividness and white balance still
    #: apply.
    lift: float = 0.45
    #: Per channel trim, for panels that are a little blue or warm.
    white_balance: tuple[float, float, float] = (1.0, 1.0, 1.0)
    #: Per frame easing towards a brighter colour (0..1 at ``fps``).
    attack: float = 0.62
    #: Per frame easing towards a darker colour (0..1 at ``fps``).
    release: float = 0.16
    #: Ignore channel changes smaller than this (0..255) when writing.
    min_delta: int = 2
    #: Hard cap on hardware writes per second.
    max_updates_per_sec: float = 12.0
    #: Rewrite the hardware state this often even when nothing changes.
    keepalive: float = 3.0
    #: Rows darker than this (on the 0..255 scale) count as letterbox bars.
    black_threshold: int = 7
    #: Skip letterbox detection when enabled is False.
    letterbox: bool = True
    #: Extra fixed crop, as a fraction of the frame height on each side.
    edge_crop: float = 0.0

    @property
    def black_linear(self) -> float:
        return (self.black_threshold / 255.0) ** 2.2


@dataclass(slots=True)
class Analysis:
    """What one frame looked like, after the colour pipeline."""

    zones: list[RGB]
    #: Perceived output level 0..1, handy for the monitor UI.
    level: float
    #: Content rows actually used, in source pixels (letterbox bars removed).
    band: tuple[int, int]


class Analyzer:
    """Turns one downscaled screen frame into four zone colours."""

    #: Roughly how many pixels to touch per frame. Bigger frames are sampled.
    TARGET_SAMPLES = 4200

    def __init__(self, cfg: ColorConfig):
        self.cfg = cfg
        self._band: tuple[int, int] | None = None

    def _step(self, width: int, height: int) -> int:
        total = max(1, width * height)
        return max(1, int(math.sqrt(total / self.TARGET_SAMPLES)))

    def analyze(self, frame) -> Analysis:
        cfg = self.cfg
        w, h = frame.width, frame.height
        if w < ZONES or h < 4 or not frame.is_complete():
            raise ValueError("malformed frame")

        stride = frame.stride
        data = frame.data
        step = self._step(w, h)
        ncols = (w + step - 1) // step
        xs = range(0, w, step)
        # Each zone owns a quarter of the sampled columns, so every zone needs
        # its own divisor; using the frame total would darken every colour.
        zone_columns = [0] * ZONES
        for xi in range(ncols):
            zone_columns[(xi * ZONES) // ncols] += 1

        # One pass over a sample grid. Row sums are kept per zone so the
        # letterbox band can be measured without a second sweep over pixels.
        profile: list[list[float]] = []
        for y in range(0, h, step):
            base = y * stride
            sums = [0.0] * (ZONES * 3)
            for xi, x in enumerate(xs):
                i = base + x * 3
                z3 = ((xi * ZONES) // ncols) * 3
                sums[z3] += _SRGB_TO_LINEAR[data[i]]
                sums[z3 + 1] += _SRGB_TO_LINEAR[data[i + 1]]
                sums[z3 + 2] += _SRGB_TO_LINEAR[data[i + 2]]
            profile.append(sums)

        band = self._content_band(profile, ncols)
        rows = profile[band[0]:band[1]] or profile
        if not rows:
            rows = profile

        zones: list[RGB] = []
        level = 0.0
        for z in range(ZONES):
            samples = max(1, len(rows) * max(1, zone_columns[z]))
            sr = sum(row[z * 3] for row in rows) / samples
            sg = sum(row[z * 3 + 1] for row in rows) / samples
            sb = sum(row[z * 3 + 2] for row in rows) / samples
            luma = _WHITE_LUMA[0] * sr + _WHITE_LUMA[1] * sg + _WHITE_LUMA[2] * sb
            level += linear_to_srgb(luma) ** 2.2
            zones.append(
                self._post(linear_to_srgb(sr), linear_to_srgb(sg), linear_to_srgb(sb))
            )
        level = math.sqrt(max(0.0, level) / ZONES) * (cfg.brightness / 100.0)

        return Analysis(
            zones=zones,
            level=clamp(level),
            band=(band[0] * step, min(h, band[1] * step)),
        )

    def _content_band(self, profile: list[list[float]], ncols: int) -> tuple[int, int]:
        """Trim pure-black letterbox rows off the top and bottom of the frame.

        Only rows that are essentially pure black are removed, so a dark night
        scene keeps its colours instead of being mistaken for a 2.39:1 bar.
        """
        cfg = self.cfg
        n = len(profile)
        if not cfg.letterbox or n < 8:
            return (0, n)

        luma = [
            (_WHITE_LUMA[0] * p[0] + _WHITE_LUMA[1] * p[1] + _WHITE_LUMA[2] * p[2]) / ncols
            for p in profile
        ]
        limit = max(1, int(n * 0.2))
        top = 0
        while top < limit and luma[top] < cfg.black_linear:
            top += 1
        bottom = n
        while bottom > n - limit and luma[bottom - 1] < cfg.black_linear:
            bottom -= 1

        if cfg.edge_crop > 0.0:
            extra = int(n * cfg.edge_crop)
            top = min(top + extra, n - 2)
            bottom = max(bottom - extra, top + 2)

        if bottom - top < max(4, int(n * 0.3)):
            top, bottom = 0, n

        if self._band is not None:
            prev = self._band
            top = int(round(prev[0] * 0.55 + top * 0.45))
            bottom = int(round(prev[1] * 0.55 + bottom * 0.45))
            if bottom - top < max(4, int(n * 0.3)):
                top, bottom = 0, n
        self._band = (top, bottom)
        return (top, bottom)

    def _post(self, r: float, g: float, b: float) -> RGB:
        """Vividness, saturation and white balance, in sRGB space."""
        cfg = self.cfg
        peak = max(r, g, b)
        if peak <= 0.004:
            return (0, 0, 0)

        if cfg.vivid > 0.0:
            inv = 1.0 / peak
            lifted = peak ** cfg.vivid_gamma
            k = clamp(cfg.vivid)
            r = r * (1.0 - k) + (r * inv) * lifted * k
            g = g * (1.0 - k) + (g * inv) * lifted * k
            b = b * (1.0 - k) + (b * inv) * lifted * k

        if cfg.saturation != 1.0:
            lum = _WHITE_LUMA[0] * r + _WHITE_LUMA[1] * g + _WHITE_LUMA[2] * b
            r = clamp(lum + (r - lum) * cfg.saturation)
            g = clamp(lum + (g - lum) * cfg.saturation)
            b = clamp(lum + (b - lum) * cfg.saturation)

        # A dark scene keeps its hue but must not leave the keyboard looking
        # switched off. A gamma on the brightest channel lifts dark colours
        # monotonically, so a darker part of the screen still gives a darker
        # zone (a hard floor would flatten them all to one brightness). Pure
        # black is handled above and stays black.
        gamma = 1.0 if cfg.lift <= 0.0 else clamp(cfg.lift, 0.05, 1.0)
        peak = max(r, g, b)
        if gamma < 1.0 and 0.0 < peak < 1.0:
            scale = peak ** (gamma - 1.0)
            r = clamp(r * scale)
            g = clamp(g * scale)
            b = clamp(b * scale)

        wb = cfg.white_balance
        return (to_byte(r * wb[0]), to_byte(g * wb[1]), to_byte(b * wb[2]))


class Smoother:
    """Asymmetric temporal smoothing, so cuts snap and fades glide."""

    def __init__(self, cfg: ColorConfig, fps: float):
        self.cfg = cfg
        self.fps = max(1.0, float(fps))
        self.state = [[0.0, 0.0, 0.0] for _ in range(ZONES)]
        self._primed = False

    def update(self, zones: list[RGB], dt: float) -> list[RGB]:
        cfg = self.cfg
        frames = clamp(dt * self.fps, 0.0, 4.0)
        out: list[RGB] = []
        for index, target in enumerate(zones):
            state = self.state[index]
            for channel in range(3):
                want = float(target[channel])
                have = state[channel]
                rate = cfg.attack if want > have else cfg.release
                if not self._primed:
                    rate = 1.0
                rate = clamp(rate)
                if frames <= 0.0:
                    eased = 0.0
                elif rate >= 1.0:
                    eased = 1.0
                else:
                    eased = 1.0 - (1.0 - rate) ** frames
                state[channel] = have + (want - have) * eased
            out.append(
                (
                    max(0, min(255, int(state[0] + 0.5))),
                    max(0, min(255, int(state[1] + 0.5))),
                    max(0, min(255, int(state[2] + 0.5))),
                )
            )
        self._primed = True
        return out
