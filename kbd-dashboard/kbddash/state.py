"""The water reminder's small persistent state.

``last_drink`` survives restarts so restarting the daemon does not reset the
reminder, and a machine that has been asleep for hours still knows that no water
was drunk during that sleep.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from .config import WaterConfig, state_home


def state_path() -> Path:
    return state_home() / "state.json"


@dataclass
class State:
    last_drink: float | None = None
    version: int = 1

    @classmethod
    def load(cls, path: Path | None = None) -> State:
        file = path or state_path()
        try:
            with file.open("r", encoding="utf-8") as handle:
                data = json.load(handle)
            value = data.get("last_drink")
            last = float(value) if value is not None else None
            return cls(last_drink=last)
        except (OSError, ValueError, TypeError, AttributeError):
            return cls()

    def save(self, path: Path | None = None) -> bool:
        file = path or state_path()
        try:
            file.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(
                {"version": self.version, "last_drink": self.last_drink},
                sort_keys=True,
            ) + "\n"
            handle, temp = tempfile.mkstemp(prefix=".state-", dir=file.parent)
            try:
                with os.fdopen(handle, "w", encoding="utf-8") as stream:
                    stream.write(payload)
                os.replace(temp, file)
            except BaseException:
                try:
                    os.unlink(temp)
                except OSError:
                    pass
                raise
            return True
        except OSError:
            return False


class WaterTracker:
    """The reminder clock: it is due, it pulses, drinking resets it."""

    def __init__(
        self,
        cfg: WaterConfig,
        path: Path | None = None,
        now: float | None = None,
    ) -> None:
        self.cfg = cfg
        self.path = path
        now = time.time() if now is None else float(now)
        self.state = State.load(path)
        if self.state.last_drink is None:
            self.state.last_drink = now
            self.state.save(path)

    def minutes_since(self, now: float | None = None) -> float:
        now = time.time() if now is None else float(now)
        if self.state.last_drink is None:
            return 0.0
        return max(0.0, (now - self.state.last_drink) / 60.0)

    def due(self, now: float | None = None) -> bool:
        if not self.cfg.enabled:
            return False
        return self.minutes_since(now) >= float(self.cfg.interval)

    def next_in(self, now: float | None = None) -> float:
        """Minutes until the reminder starts; zero once it is due."""
        remaining = float(self.cfg.interval) - self.minutes_since(now)
        return max(0.0, remaining)

    def mark_drank(self, now: float | None = None) -> None:
        self.state.last_drink = time.time() if now is None else float(now)
        self.state.save(self.path)

    def status(self, now: float | None = None) -> dict:
        minutes = self.minutes_since(now)
        return {
            "enabled": bool(self.cfg.enabled),
            "interval": float(self.cfg.interval),
            "minutes_since": round(minutes, 1),
            "next_in": round(self.next_in(now), 1),
            "due": self.due(now),
        }
