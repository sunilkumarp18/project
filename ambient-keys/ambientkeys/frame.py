"""A single downscaled screen grab, RGB24 and row-major."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Frame:
    """One decoded screen frame.

    ``data`` is packed RGB (3 bytes per pixel, no padding) with ``width``
    pixels per row and ``height`` rows, top-left first.
    """

    width: int
    height: int
    data: bytes

    @property
    def stride(self) -> int:
        return self.width * 3

    @property
    def size(self) -> int:
        return self.width * self.height * 3

    def is_complete(self) -> bool:
        return self.width > 0 and self.height > 0 and len(self.data) >= self.size
