"""Turn the voice assistant's conversation log into keyboard states.

The sibling voice-assistant already writes one block per utterance to
``~/.local/share/voice-assistant/conversation.log``: ``HEARD``, ``COMMAND`` and
``ANSWER`` with its timings. Watching that file needs no change to the
assistant and no plugin API:

    HEARD  -> the question was heard, so the keyboard chases purple (thinking)
    ANSWER -> the assistant is speaking, so the keyboard shows a wave, then idle
              once the logged ``spoke Ns`` duration has passed
"""

from __future__ import annotations

import os
import re
import threading
import time
from pathlib import Path
from typing import Callable

SPOKE = re.compile(r"spoke\s+([0-9.]+)s")
HEARD = re.compile(r"\bHEARD\s+\"")
ANSWER = re.compile(r"\bANSWER\b")
COMMAND = re.compile(r"\bCOMMAND\b")


def parse_line(line: str) -> tuple[str, float] | None:
    """Return ``(state, spoken_seconds)`` for a log line, else None."""
    if not line:
        return None
    if "ignored" in line and HEARD.search(line):
        return None
    if HEARD.search(line) or COMMAND.search(line):
        return ("thinking", 0.0)
    if ANSWER.search(line):
        match = SPOKE.search(line)
        seconds = float(match.group(1)) if match else 0.0
        return ("speaking", max(0.0, min(600.0, seconds)))
    return None


class VoiceLogWatcher:
    def __init__(
        self,
        log_path: str | os.PathLike,
        callback: Callable[[str], None],
        log: Callable[[str], None] | None = None,
        from_start: bool = False,
    ) -> None:
        self.path = Path(log_path).expanduser()
        self.callback = callback
        self.log = log or (lambda message: None)
        self.from_start = bool(from_start)
        self.error = ""
        self.state = "idle"
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._timer: threading.Timer | None = None
        self._timer_lock = threading.Lock()

    def start(self) -> bool:
        if not self.path.exists():
            self.error = f"the voice assistant log was not found: {self.path}"
            return False
        self._thread = threading.Thread(
            target=self._run, name="kbd-voice-log", daemon=True
        )
        self._thread.start()
        return True

    def _emit(self, state: str) -> None:
        self.state = state
        try:
            self.callback(state)
        except Exception as exc:  # noqa: BLE001 - the reader must keep going
            self.log(f"  voice     state callback failed: {exc}")

    def _cancel_timer(self) -> None:
        with self._timer_lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None

    def _schedule_idle(self, spoken: float) -> None:
        self._cancel_timer()
        delay = max(1.0, spoken + 0.8) if spoken > 0.0 else 4.0
        timer = threading.Timer(delay, self._idle)
        timer.daemon = True
        with self._timer_lock:
            self._timer = timer
        timer.start()

    def _idle(self) -> None:
        if not self._stop.is_set():
            self._emit("idle")

    def _run(self) -> None:
        try:
            with self.path.open("r", encoding="utf-8", errors="replace") as handle:
                if not self.from_start:
                    handle.seek(0, os.SEEK_END)
                while not self._stop.is_set():
                    line = handle.readline()
                    if line:
                        parsed = parse_line(line)
                        if parsed is None:
                            continue
                        state, seconds = parsed
                        if state == "thinking":
                            self._cancel_timer()
                            self._emit("thinking")
                        else:
                            self._cancel_timer()
                            self._emit("speaking")
                            self._schedule_idle(seconds)
                        continue
                    time.sleep(0.25)
                    try:
                        if handle.tell() > os.path.getsize(self.path):
                            handle.seek(0)
                    except OSError:
                        pass
        except (OSError, ValueError) as exc:
            if not self._stop.is_set():
                self.error = str(exc)
                self.log(f"  voice     log watch stopped: {exc}")

    def stop(self) -> None:
        self._stop.set()
        self._cancel_timer()
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None

    def facts(self) -> dict:
        return {
            "path": str(self.path),
            "running": bool(self._thread is not None and self._thread.is_alive()),
            "state": self.state,
            "error": self.error,
        }
