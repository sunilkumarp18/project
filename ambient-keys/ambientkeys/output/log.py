"""A sink that only records what would have been sent."""

from __future__ import annotations

import sys
import time

from ..color import RGB, rgb_to_hex
from .base import Sink


class LogSink(Sink):
    """Used by --dry-run, and by the monitor on machines with no RGB device."""

    name = "log"

    def __init__(self, verbose: bool = False, stream=None) -> None:
        super().__init__()
        self.verbose = verbose
        self.stream = stream or sys.stderr
        self._last_print = 0.0

    def open(self) -> None:
        self.description = "dry run (no hardware writes)"

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        self.writes += 1
        if not self.verbose:
            return
        now = time.monotonic()
        if now - self._last_print < 0.1:
            return
        self._last_print = now
        text = " ".join(rgb_to_hex(zone) for zone in zones)
        self.stream.write(f"\r  zones {text}  brightness {brightness:3d}  ")
        self.stream.flush()

    def close(self) -> None:
        if self.verbose and self.writes:
            self.stream.write("\n")
            self.stream.flush()
