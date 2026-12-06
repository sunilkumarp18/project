"""The keyboard lease shared with kbd-dashboard.

Copy of ``kbd-dashboard/kbddash/arbiter.py``. The two projects are separate
checkouts, so the tiny protocol is duplicated rather than imported; both
copies must keep the same file format and priorities. See the dashboard copy
for the full rationale.
"""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

TTL = 0.6

PRIORITY_AMBIENT = 40
PRIORITY_DASHBOARD_IDLE = 10
PRIORITY_DASHBOARD_ALERT = 100
PRIORITY_AMBIENT_OFF = 5

OWNER_DASHBOARD = "kbd-dashboard"
OWNER_AMBIENT = "ambient-keys"


@dataclass(frozen=True)
class Lease:
    owner: str = ""
    priority: int = 0
    reason: str = ""
    until: float = 0.0
    pid: int = 0

    def fresh(self, now: float | None = None) -> bool:
        return self.until > (time.monotonic() if now is None else float(now))

    @property
    def granted(self) -> bool:
        return self.until > 0.0 and bool(self.owner)

    def facts(self) -> dict:
        return {
            "owner": self.owner,
            "priority": int(self.priority),
            "reason": self.reason,
            "until": round(float(self.until), 3),
            "pid": int(self.pid),
        }


def runtime_dir(directory: str | os.PathLike | None = None) -> Path:
    if directory is not None:
        return Path(directory).expanduser()
    base = os.environ.get("XDG_RUNTIME_DIR", "").strip()
    if base:
        return Path(base) / "kbd-dashboard"
    return Path(tempfile.gettempdir()) / f"kbd-dashboard-{os.getuid()}"


def lease_path(directory: str | os.PathLike | None = None) -> Path:
    return runtime_dir(directory) / "keyboard.lease"


def _lock_path(directory: str | os.PathLike | None = None) -> Path:
    return runtime_dir(directory) / "keyboard.lease.lock"


def _decode(data: dict) -> Lease | None:
    try:
        return Lease(
            owner=str(data["owner"]),
            priority=int(data["priority"]),
            reason=str(data.get("reason", "")),
            until=float(data["until"]),
            pid=int(data.get("pid", 0)),
        )
    except (KeyError, TypeError, ValueError):
        return None


def read(directory: str | os.PathLike | None = None) -> Lease | None:
    try:
        data = json.loads(lease_path(directory).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    return _decode(data)


def holder(
    now: float | None = None, directory: str | os.PathLike | None = None
) -> Lease | None:
    lease = read(directory)
    if lease is None or not lease.fresh(now):
        return None
    return lease


@contextlib.contextmanager
def _locked(directory: str | os.PathLike | None):
    folder = runtime_dir(directory)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(
        _lock_path(directory), os.O_CREAT | os.O_RDWR | os.O_CLOEXEC, 0o600
    )
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield folder
    finally:
        with contextlib.suppress(OSError):
            fcntl.flock(fd, fcntl.LOCK_UN)
        with contextlib.suppress(OSError):
            os.close(fd)


def _write(lease: Lease, directory: str | os.PathLike | None = None) -> None:
    folder = runtime_dir(directory)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    payload = json.dumps(
        {
            "owner": lease.owner,
            "priority": lease.priority,
            "reason": lease.reason,
            "until": lease.until,
            "pid": lease.pid,
        },
        sort_keys=True,
    ).encode("utf-8")
    handle, temporary = tempfile.mkstemp(
        prefix=".keyboard-lease-", dir=str(folder)
    )
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(payload)
        os.replace(temporary, lease_path(directory))
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(temporary)
        raise


def claim(
    owner: str,
    priority: int,
    reason: str = "",
    ttl: float = TTL,
    now: float | None = None,
    directory: str | os.PathLike | None = None,
) -> Lease:
    now = time.monotonic() if now is None else float(now)
    ttl = max(0.15, float(ttl))
    mine = Lease(
        owner=str(owner),
        priority=int(priority),
        reason=str(reason)[:80],
        until=now + ttl,
        pid=os.getpid(),
    )
    try:
        with _locked(directory):
            current = read(directory)
            if (
                current is not None
                and current.fresh(now)
                and current.owner != owner
                and current.priority >= int(priority)
            ):
                return current
            _write(mine, directory)
            return mine
    except OSError:
        # A missing, read-only or full runtime directory must not kill the
        # mimic; coordination is best effort in that case.
        return mine


def release(owner: str, directory: str | os.PathLike | None = None) -> bool:
    try:
        with _locked(directory):
            current = read(directory)
            if current is not None and current.owner == owner:
                with contextlib.suppress(OSError):
                    lease_path(directory).unlink()
                return True
    except OSError:
        return False
    return False


def granted(lease: Lease | None, owner: str) -> bool:
    return lease is not None and lease.owner == owner and lease.granted


__all__ = [
    "Lease",
    "OWNER_AMBIENT",
    "OWNER_DASHBOARD",
    "PRIORITY_AMBIENT",
    "PRIORITY_AMBIENT_OFF",
    "PRIORITY_DASHBOARD_ALERT",
    "PRIORITY_DASHBOARD_IDLE",
    "TTL",
    "claim",
    "granted",
    "holder",
    "lease_path",
    "read",
    "release",
    "runtime_dir",
]
