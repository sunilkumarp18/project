"""Journal events: every sudo command, and every Howdy face result.

The shell hook can see ``sudo`` before it runs, but only in an interactive
shell. The system journal sees every sudo invocation and every
``pam_howdy(...)`` success or failure, including the login screen and polkit
prompts. This watcher tails that journal read-only; it needs no root because
the desktop user is in the ``adm`` group. If the journal is not readable the
watcher disables itself and the shell hook still covers typed sudo commands.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import threading
from typing import Callable

#: One journalctl process for both signals: the message identifies itself.
GREP = "pam_howdy|COMMAND="
_COMMAND = re.compile(r"\[COMMAND=([^\]]*)\]")


def parse_line(line: str) -> tuple[str, str] | None:
    """Turn one journal line into ``(event, value)`` or None.

    ``pam_howdy(gdm-password:auth): Login approved`` -> ``("face", "success")``
    ``pam_howdy(sudo:auth): Failure, timeout reached`` -> ``("face", "failure")``
    ``sunil: Executing command [USER=root] ... [COMMAND=/usr/bin/apt update]``
    -> ``("danger", "/usr/bin/apt update")``
    """
    text = line.strip()
    if not text:
        return None
    if "pam_howdy(" in text:
        if "Login approved" in text:
            return ("face", "success")
        if "Failure" in text or "Failed" in text:
            return ("face", "failure")
        return None
    match = _COMMAND.search(text)
    if match is not None and "Executing command" in text:
        command = " ".join(match.group(1).split())
        return ("danger", command[:48] or "sudo")
    return None


class JournalWatcher:
    """Follow the journal and report sudo/face events to one callback."""

    def __init__(
        self,
        enabled: bool,
        callback: Callable[[str, str], None],
        log: Callable[[str], None] | None = None,
        sudo: bool = True,
        face: bool = True,
    ) -> None:
        self.enabled = bool(enabled)
        self.callback = callback
        self.log = log or (lambda message: None)
        self.watch_sudo = bool(sudo)
        self.watch_face = bool(face)
        self.error = ""
        self.tool = shutil.which("journalctl") or ""
        self._proc: subprocess.Popen[str] | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._warned = False

    def _warn(self, message: str) -> None:
        if not self._warned:
            self._warned = True
            self.error = message
            self.log(f"  journal   {message}")

    def start(self) -> None:
        if not self.enabled or not (self.watch_sudo or self.watch_face):
            return
        if not self.tool:
            self._warn("journalctl was not found; sudo and face feedback are off")
            return
        try:
            self._proc = subprocess.Popen(
                [
                    self.tool,
                    "--follow",
                    "--lines=0",
                    "--no-pager",
                    "--output=cat",
                    f"--grep={GREP}",
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
            )
        except OSError as exc:
            self._warn(f"cannot follow the journal: {exc}")
            return
        self._thread = threading.Thread(
            target=self._read, name="kbd-journal", daemon=True
        )
        self._thread.start()

    def _read(self) -> None:
        assert self._proc is not None and self._proc.stdout is not None
        try:
            for line in self._proc.stdout:
                if self._stop.is_set():
                    break
                parsed = parse_line(line)
                if parsed is None:
                    continue
                kind, value = parsed
                if kind == "danger" and not self.watch_sudo:
                    continue
                if kind == "face" and not self.watch_face:
                    continue
                try:
                    self.callback(kind, value)
                except Exception as exc:  # noqa: BLE001 - keep the journal alive
                    self._warn(f"event callback failed: {exc}")
        except (OSError, ValueError) as exc:
            if not self._stop.is_set():
                self._warn(f"journal reading stopped: {exc}")
        finally:
            if self._proc is not None and not self._stop.is_set():
                detail = ""
                if self._proc.stderr is not None:
                    try:
                        detail = (self._proc.stderr.read() or "").strip().splitlines()
                        detail = detail[-1] if detail else ""
                    except (OSError, ValueError):
                        detail = ""
                self._warn(
                    detail
                    or f"journalctl exited ({self._proc.poll()}); "
                    "sudo and face feedback are off"
                )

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

    def facts(self) -> dict:
        return {
            "enabled": self.enabled,
            "tool": self.tool,
            "sudo": self.watch_sudo,
            "face": self.watch_face,
            "running": bool(self._proc is not None and self._proc.poll() is None),
            "error": self.error,
        }


__all__ = ["GREP", "JournalWatcher", "parse_line"]
