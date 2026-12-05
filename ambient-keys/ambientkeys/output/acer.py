"""The Acer four-zone keyboard, through the linuwu-sense sysfs interface.

``/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode`` takes

    RRGGBB,RRGGBB,RRGGBB,RRGGBB,brightness

with the zones in physical left-to-right order and brightness 0..100. The
attribute is a single write, which on an AN515-57 costs about 0.26 ms, so
matching a 15 fps screen is not a problem.
"""

from __future__ import annotations

import errno
import grp
import os
import pwd
import re
import stat
from pathlib import Path
from typing import Any

from ..color import RGB, rgb_to_hex
from .base import Sink, SinkError

PER_ZONE_PATH = Path("/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode")
FOUR_ZONE_PATH = Path("/sys/devices/platform/acer-wmi/four_zoned_kb/four_zone_mode")

_VALID = re.compile(r"^(?:[0-9a-fA-F]{6},){3}[0-9a-fA-F]{6},\d{1,3}$")


def candidates(override: str = "") -> list[Path]:
    paths: list[Path] = []
    if override:
        paths.append(Path(os.path.expanduser(override)))
    paths.extend([PER_ZONE_PATH, FOUR_ZONE_PATH])
    return paths


def find_attribute(override: str = "") -> Path | None:
    for path in candidates(override):
        if path.exists():
            return path
    return None


def group_hint(path: Path) -> str:
    """Explain how to get write access, with the real group name."""
    try:
        info = path.stat()
    except OSError:
        return "the keyboard attribute does not exist"
    try:
        group = grp.getgrgid(info.st_gid).gr_name
    except KeyError:
        group = str(info.st_gid)
    try:
        user = pwd.getpwuid(os.getuid()).pw_name
    except KeyError:
        user = os.environ.get("USER", "you")
    member = info.st_gid in os.getgroups() or os.getuid() == 0
    if member:
        return ""
    return (
        f"{path} belongs to group '{group}'. Add yourself to it once, then log out "
        f"and back in:\n    sudo usermod -aG {group} {user}"
    )


def encode_zones(zones: list[RGB], brightness: int) -> str:
    """The exact payload per_zone_mode expects."""
    bright = max(0, min(100, int(round(brightness))))
    return ",".join(rgb_to_hex(zone) for zone in zones) + f",{bright}"


class AcerSink(Sink):
    """per_zone_mode writer for the Nitro 5 four-zone backlight."""

    name = "acer"

    def __init__(self, path: str = "", restore: bool = True) -> None:
        super().__init__()
        self.requested_path = path
        self.path: Path | None = None
        self.restore = bool(restore)
        self._fd: int | None = None
        self._previous: str | None = None
        self._payload = b""

    def open(self) -> None:
        path = find_attribute(self.requested_path)
        if path is None:
            raise SinkError(
                "the Acer four-zone keyboard interface was not found. Load the "
                "linuwu_sense driver (acer-wmi-linuwu) or run `ambient-keys doctor` "
                "for a full report."
            )
        if not path.name.startswith("per_zone"):
            raise SinkError(
                f"{path} is the firmware effect interface, not the per-zone one; "
                "ambient lighting needs per_zone_mode"
            )
        if not os.access(path, os.W_OK):
            hint = group_hint(path)
            raise SinkError(f"no write permission on {path}." + (f"\n  {hint}" if hint else ""))
        try:
            self._previous = path.read_text(encoding="ascii", errors="replace")
        except OSError:
            self._previous = None
        try:
            self._fd = os.open(path, os.O_WRONLY | os.O_CLOEXEC)
        except OSError as exc:
            raise SinkError(f"cannot open {path}: {exc.strerror}") from exc
        self.path = path
        self.description = str(path)
        self._payload = b""

    def _write_payload(self, payload: bytes) -> None:
        if self._fd is None:
            self.open()
        assert self._fd is not None
        os.lseek(self._fd, 0, os.SEEK_SET)
        written = os.write(self._fd, payload)
        if written != len(payload):
            raise OSError(errno.EIO, f"short write ({written}/{len(payload)} bytes)")

    def _reopen(self) -> None:
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None
        if self.path is None:
            self.open()
            return
        self._fd = os.open(self.path, os.O_WRONLY | os.O_CLOEXEC)

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        payload = encode_zones(zones, brightness).encode("ascii")
        if not force and payload == self._payload and self._fd is not None:
            return
        try:
            self._write_payload(payload)
        except OSError as exc:
            self.errors += 1
            try:
                self._reopen()
                self._write_payload(payload)
            except OSError as retry_exc:
                raise SinkError(
                    f"writing {self.path or 'the keyboard interface'} failed: "
                    f"{exc.strerror or exc} (after reopen: {retry_exc.strerror or retry_exc})"
                ) from retry_exc
        self._payload = payload
        self.writes += 1

    def close(self) -> None:
        if self.restore and self._fd is not None and self._previous:
            # Put back exactly the bytes that were there, newline included.
            if _VALID.match(self._previous.strip()):
                try:
                    self._write_payload(self._previous.encode("ascii"))
                except OSError:
                    pass
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None
        # The next run must not think the restored colours are already applied.
        self._payload = b""


def probe(override: str = "") -> dict[str, Any]:
    """Facts about the Acer keyboard interface, for `doctor`."""
    path = find_attribute(override)
    if path is None:
        return {
            "found": False,
            "error": "four_zoned_kb/per_zone_mode not present",
            "hint": "install acer-wmi-linuwu (DKMS module linuwu_sense)",
        }
    info = path.stat()
    try:
        group = grp.getgrgid(info.st_gid).gr_name
    except KeyError:
        group = str(info.st_gid)
    current = ""
    try:
        current = path.read_text(encoding="ascii", errors="replace").strip()
    except OSError:
        pass
    return {
        "found": True,
        "path": str(path),
        "writable": os.access(path, os.W_OK),
        "mode": stat.filemode(info.st_mode),
        "group": group,
        "state": current,
        "hint": group_hint(path),
        "module": _module_state(),
    }


def _module_state() -> dict[str, bool]:
    return {
        "linuwu_sense": Path("/sys/module/linuwu_sense").exists(),
        "acer_wmi": Path("/sys/module/acer_wmi").exists(),
    }


def set_static(zones: list[RGB], brightness: int, override: str = "") -> str:
    """One shot write, used by `ambient-keys zones`."""
    sink = AcerSink(path=override, restore=False)
    sink.open()
    try:
        sink.write(zones, brightness)
    finally:
        sink.close()
    return encode_zones(zones, brightness)
