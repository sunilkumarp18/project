"""A synthetic scene used for demos and for testing without a video file.

The colours follow the kind of beats an actual episode has: a dark throne
room with a green glow, the green/violet tree, a warm/cool split, and a
hard white flash that exercises attack/release smoothing.
"""

from __future__ import annotations

import math
import time

from ..frame import Frame
from .base import ThreadedSource

RGB = tuple[int, int, int]


def _mix(a: RGB, b: RGB, t: float) -> RGB:
    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
    return (
        int(a[0] + (b[0] - a[0]) * t),
        int(a[1] + (b[1] - a[1]) * t),
        int(a[2] + (b[2] - a[2]) * t),
    )


def _scale(color: RGB, k: float) -> RGB:
    return (
        max(0, min(255, int(color[0] * k))),
        max(0, min(255, int(color[1] * k))),
        max(0, min(255, int(color[2] * k))),
    )


class DemoSource(ThreadedSource):
    """Sixteen seconds of scripted colour, looping."""

    name = "demo"
    description = "synthetic scene (no screen access needed)"

    def __init__(self, width: int = 160, height: int = 90, fps: float = 15.0) -> None:
        super().__init__()
        self.width = max(8, int(width))
        self.height = max(8, int(height))
        self.fps = max(1.0, float(fps))

    # -- scenes ---------------------------------------------------------

    def _zones_at(self, t: float) -> list[RGB]:
        """Four zone base colours for the current moment in the loop."""
        cycle = t % 16.0
        if cycle < 4.0:  # throne room: a green light in the middle
            k = 0.35 + 0.65 * math.sin(math.pi * (cycle / 4.0)) ** 0.6
            return [
                _scale((0, 56, 26), k),
                _scale((0, 190, 92), k),
                _scale((0, 210, 102), k),
                _scale((0, 48, 22), k),
            ]
        if cycle < 8.0:  # the tree: emerald left, violet right
            k = 0.7 + 0.3 * math.sin(math.pi * ((cycle - 4.0) / 4.0))
            left = _mix((0, 200, 110), (0, 120, 60), (cycle - 4.0) / 4.0)
            right = _mix((150, 60, 230), (90, 30, 190), (cycle - 4.0) / 4.0)
            return [
                _scale(left, k),
                _scale(_mix(left, right, 0.35), k),
                _scale(_mix(left, right, 0.65), k),
                _scale(right, k),
            ]
        if cycle < 11.0:  # warm left, cool right
            k = 0.8
            return [
                _scale((255, 120, 20), k),
                _scale((220, 90, 30), k),
                _scale((20, 150, 190), k),
                _scale((10, 120, 220), k),
            ]
        if cycle < 13.0:  # near black with one hard white flash
            if 12.55 <= cycle <= 12.7:
                return [(255, 255, 255)] * 4
            return [(2, 2, 3)] * 4
        # slow aurora sweep, a horizontally moving hue
        pos = (cycle - 13.0) / 3.0
        zones = []
        for index in range(4):
            hue = pos + index * 0.12
            r = int(90 + 90 * math.sin(2 * math.pi * hue))
            g = int(120 + 90 * math.sin(2 * math.pi * (hue + 0.33)))
            b = int(140 + 80 * math.sin(2 * math.pi * (hue + 0.66)))
            zones.append((max(0, r), max(0, g), max(0, b)))
        return zones

    def _render(self, t: float) -> Frame:
        zones = self._zones_at(t)
        height = self.height
        width = self.width
        span = width // 4
        rows: list[bytes] = []
        for y in range(height):
            # vertical falloff: brighter towards the middle of the screen
            v = 0.55 + 0.45 * math.sin(math.pi * (y + 0.5) / height)
            row = bytearray()
            for index in range(4):
                base = zones[index]
                color = bytes(
                    (
                        max(0, min(255, int(base[0] * v))),
                        max(0, min(255, int(base[1] * v))),
                        max(0, min(255, int(base[2] * v))),
                    )
                )
                row += color * span
            if len(row) < width * 3:
                row += bytes(width * 3 - len(row))
            rows.append(bytes(row))
        return Frame(width, height, b"".join(rows))

    # -- thread ---------------------------------------------------------

    def _run(self) -> None:
        start = time.monotonic()
        index = 0
        while not self.stopping:
            index += 1
            elapsed = time.monotonic() - start
            self._push(self._render(elapsed))
            target = start + index / self.fps
            delay = target - time.monotonic()
            if delay > 0:
                self._stop.wait(delay)
