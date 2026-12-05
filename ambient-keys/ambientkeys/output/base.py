"""Sinks: where the four zone colours are delivered."""

from __future__ import annotations

from ..color import RGB


class SinkError(RuntimeError):
    """The output device could not be opened or written to."""


class Sink:
    name = "base"
    description = ""

    def __init__(self) -> None:
        self.writes = 0
        self.errors = 0

    def open(self) -> None:  # pragma: no cover - interface
        pass

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        """Send one frame.

        ``force`` asks for the write even when it repeats the previous payload.
        The engine uses it for the keepalive, so a keyboard the firmware or
        another tool changed is taken back instead of staying wrong until the
        screen happens to change.
        """
        raise NotImplementedError

    def close(self) -> None:
        pass
