"""Desktop notifications, watched on the session bus with dbus-monitor.

The Notifications service is a method call (``Notify``), not a signal, so the
watcher uses ``dbus-monitor``'s monitoring mode and parses the argument block.
dbus-next and pydbus are not installed here; dbus-monitor is already part of
the desktop and needs no Python package.
"""

from __future__ import annotations

import shutil
import subprocess
import threading
from pathlib import Path
from typing import Callable

RULE = "type='method_call',interface='org.freedesktop.Notifications',member='Notify'"


def _unescape(text: str) -> str:
    return text.replace('\\"', '"').replace("\\\\", "\\")


def _app_name(strings: list[str]) -> str:
    app = strings[0].strip() if strings else ""
    if not app and len(strings) > 1:
        icon = strings[1].strip()
        if icon:
            app = Path(icon).stem
    if not app:
        return "notification"
    for suffix in ("-symbolic", ".symbolic"):
        if app.endswith(suffix):
            app = app[: -len(suffix)]
    return app.strip() or "notification"


def parse_block(lines: list[str]) -> str | None:
    """Return the app name for a dbus-monitor ``Notify`` block, else None."""
    if not lines:
        return None
    header = lines[0]
    if not header.startswith("method call"):
        return None
    if "member=Notify" not in header:
        return None
    strings: list[str] = []
    for line in lines[1:]:
        stripped = line.rstrip("\n")
        marker = stripped.lstrip()
        if not marker.startswith('string "'):
            continue
        value = marker[len('string "') :]
        if value.endswith('"'):
            value = value[:-1]
        strings.append(_unescape(value))
    if not strings:
        return None
    app = _app_name(strings)
    # Control characters would only make the status JSON and logs ugly.
    app = "".join(ch for ch in app if ch >= " " and ch != "\x7f").strip()
    return app[:48] or None


class NotificationWatcher:
    """Sends a yellow then red wave across all four zones per notification."""

    def __init__(
        self,
        enabled: bool,
        callback: Callable[[str], None],
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.enabled = bool(enabled)
        self.callback = callback
        self.log = log or (lambda message: None)
        self.error = ""
        self.tool = shutil.which("dbus-monitor") or ""
        self._proc: subprocess.Popen[str] | None = None
        self._thread: threading.Thread | None = None
        self._drain: threading.Thread | None = None
        self._stop = threading.Event()
        self._stderr: list[str] = []
        self._lock = threading.Lock()
        self._warned = False

    def start(self) -> None:
        if not self.enabled:
            return
        if not self.tool:
            self.error = "dbus-monitor was not found; notifications are off"
            self._warn(self.error)
            return
        try:
            self._proc = subprocess.Popen(
                [self.tool, "--session", RULE],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
            )
        except OSError as exc:
            self.error = f"cannot start dbus-monitor: {exc}"
            self._warn(self.error)
            return
        self._thread = threading.Thread(
            target=self._read, name="kbd-notifications", daemon=True
        )
        self._thread.start()
        if self._proc.stderr is not None:
            self._drain = threading.Thread(
                target=self._read_stderr, name="kbd-notifications-err", daemon=True
            )
            self._drain.start()

    def _warn(self, message: str) -> None:
        if not self._warned:
            self._warned = True
            self.log(f"  notify    {message}")

    def _emit(self, block: list[str]) -> None:
        app = parse_block(block)
        if app is None:
            return
        try:
            self.callback(app)
        except Exception as exc:  # noqa: BLE001 - a callback must not kill this
            self._warn(f"notification callback failed: {exc}")

    def _read(self) -> None:
        assert self._proc is not None and self._proc.stdout is not None
        block: list[str] = []
        emitted = False
        strings = 0
        try:
            for line in self._proc.stdout:
                if self._stop.is_set():
                    break
                if line.startswith(("method call", "signal ", "error ")):
                    if block and not emitted:
                        self._emit(block)
                    block = [line]
                    emitted = False
                    strings = 0
                elif not line.strip():
                    if block and not emitted:
                        self._emit(block)
                    block = []
                    emitted = False
                    strings = 0
                elif block:
                    block.append(line)
                    marker = line.lstrip()
                    if not emitted and marker.startswith('string "'):
                        strings += 1
                        value = marker[len('string "') :].rstrip("\n")
                        if value.endswith('"'):
                            value = value[:-1]
                        # The app name is the first argument. Emit as soon as
                        # it is or, when it is empty, once the icon argument
                        # (the fallback name) has arrived; a Notify block is
                        # not followed by a blank line, so waiting for the
                        # block end would delay the flash until the next
                        # unrelated bus message.
                        if value or strings >= 2:
                            self._emit(block)
                            emitted = True
            if block and not emitted and not self._stop.is_set():
                self._emit(block)
        except (OSError, ValueError) as exc:
            if not self._stop.is_set():
                self.error = f"dbus-monitor stopped: {exc}"
                self._warn(self.error)
        finally:
            if not self._stop.is_set() and self._proc.poll() not in (0, None):
                with self._lock:
                    detail = " | ".join(self._stderr)
                self.error = detail or f"dbus-monitor exited ({self._proc.returncode})"
                self._warn(self.error)

    def _read_stderr(self) -> None:
        assert self._proc is not None and self._proc.stderr is not None
        try:
            for line in self._proc.stderr:
                text = line.strip()
                if not text:
                    continue
                with self._lock:
                    self._stderr.append(text)
                    del self._stderr[:-5]
        except (OSError, ValueError):
            pass

    def stop(self) -> None:
        self._stop.set()
        if self._proc is not None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=1.5)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    self._proc.kill()
                except OSError:
                    pass
            self._proc = None
        if self._thread is not None:
            self._thread.join(timeout=1.0)
            self._thread = None
        if self._drain is not None:
            self._drain.join(timeout=1.0)
            self._drain = None

    def facts(self) -> dict:
        return {
            "enabled": self.enabled,
            "tool": self.tool,
            "running": bool(self._proc is not None and self._proc.poll() is None),
            "error": self.error,
        }
