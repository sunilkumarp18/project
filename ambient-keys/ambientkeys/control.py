"""On/off and brightness for the ambient effect.

The Acer WMI hotkey device exposes one keyboard-backlight key
(``KEY_KBDILLUMTOGGLE``), so that physical key walks a ladder: off -> 60% ->
80% -> 100% -> off. The monitor page has separate brighter and dimmer buttons
for exact control, and the state is remembered between runs so a keyboard the
user switched off stays off.
"""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path

#: Brightness ladder in percent, dimmest first.
DEFAULT_LEVELS = (60, 80, 100)


@dataclass(frozen=True)
class ControlState:
    enabled: bool
    level: int
    levels: tuple[int, ...]

    @property
    def brightness(self) -> int:
        return int(self.level) if self.enabled else 0

    def as_dict(self) -> dict:
        return {
            "enabled": self.enabled,
            "level": int(self.level),
            "brightness": self.brightness,
            "levels": [int(level) for level in self.levels],
        }


class Control:
    """Thread safe on/off + brightness state, persisted across runs."""

    def __init__(
        self,
        levels: tuple[int, ...] | list[int] = DEFAULT_LEVELS,
        path: str | os.PathLike | None = None,
        enabled: bool = True,
        level: int | None = None,
    ) -> None:
        clean = sorted({int(value) for value in levels if 0 < int(value) <= 100})
        self.levels: tuple[int, ...] = tuple(clean) or tuple(DEFAULT_LEVELS)
        self._path = Path(path).expanduser() if path else None
        self._lock = threading.Lock()
        self._enabled = bool(enabled)
        start = self.levels[-1] if level is None else self._snap(int(level))
        self._level = start
        self._last_level = start
        self._load()

    # -- queries --------------------------------------------------------

    def snapshot(self) -> ControlState:
        with self._lock:
            return ControlState(self._enabled, self._level, self.levels)

    @property
    def enabled(self) -> bool:
        with self._lock:
            return self._enabled

    @property
    def level(self) -> int:
        with self._lock:
            return self._level

    @property
    def brightness(self) -> int:
        """Brightness to write now: 0 when the effect is switched off."""
        with self._lock:
            return self._level if self._enabled else 0

    # -- actions --------------------------------------------------------

    def up(self) -> str:
        """Switch on at the dimmest level, or step one level brighter."""
        with self._lock:
            if not self._enabled:
                self._enabled = True
                self._level = self.levels[0]
            else:
                index = self._index(self._level)
                self._level = self.levels[min(index + 1, len(self.levels) - 1)]
            self._last_level = self._level
            return self._commit()

    def down(self) -> str:
        """Step one level dimmer; switch off below the dimmest level."""
        with self._lock:
            if not self._enabled:
                return self._commit()
            index = self._index(self._level)
            if index <= 0:
                self._enabled = False
            else:
                self._level = self.levels[index - 1]
                self._last_level = self._level
            return self._commit()

    def cycle(self) -> str:
        """What the one physical backlight key does: on, brighter, ..., off."""
        with self._lock:
            if not self._enabled:
                self._enabled = True
                self._level = self.levels[0]
                self._last_level = self._level
            elif self._index(self._level) >= len(self.levels) - 1:
                self._enabled = False
            else:
                self._level = self.levels[self._index(self._level) + 1]
                self._last_level = self._level
            return self._commit()

    def toggle(self) -> str:
        """The control page's single on/off button."""
        with self._lock:
            if self._enabled:
                self._last_level = self._level
                self._enabled = False
            else:
                self._enabled = True
                self._level = self._last_level or self.levels[0]
            return self._commit()

    def on(self) -> str:
        with self._lock:
            self._enabled = True
            self._level = self._last_level or self.levels[0]
            return self._commit()

    def off(self) -> str:
        with self._lock:
            if self._enabled:
                self._last_level = self._level
            self._enabled = False
            return self._commit()

    def set_level(self, level: int, persist: bool = True) -> str:
        """Jump to the configured level nearest ``level``; 0 or less switches off."""
        with self._lock:
            if int(level) <= 0:
                self._enabled = False
            else:
                self._level = self._snap(int(level))
                self._last_level = self._level
                self._enabled = True
            return self._commit(persist)

    def apply(self, action: str) -> str:
        """Apply a named action (used by the monitor page and the key map)."""
        handler = {
            "up": self.up,
            "down": self.down,
            "cycle": self.cycle,
            "toggle": self.toggle,
            "on": self.on,
            "off": self.off,
        }.get(str(action).strip().lower())
        if handler is None:
            raise ValueError(f"unknown control action: {action}")
        return handler()

    # -- internals ------------------------------------------------------

    def _index(self, level: int) -> int:
        return self.levels.index(self._snap(level))

    def _snap(self, level: int) -> int:
        return min(self.levels, key=lambda candidate: abs(candidate - level))

    def _label(self) -> str:
        return f"{self._level}%" if self._enabled else "off"

    def _commit(self, persist: bool = True) -> str:
        label = self._label()
        if persist:
            self._save()
        return label

    def _save(self) -> None:
        if self._path is None:
            return
        payload = json.dumps({"enabled": self._enabled, "level": int(self._level)}).encode()
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self._path.with_suffix(self._path.suffix + ".tmp")
            descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(descriptor, payload)
            finally:
                os.close(descriptor)
            os.replace(temporary, self._path)
        except OSError:
            # A read-only state directory must not stop the lighting.
            pass

    def _load(self) -> None:
        if self._path is None:
            return
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            enabled = bool(data["enabled"])
            level = self._snap(int(data["level"]))
        except (OSError, ValueError, KeyError, TypeError):
            return
        self._enabled = enabled
        self._level = level
        self._last_level = level
