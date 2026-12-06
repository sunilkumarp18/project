"""Machine and session facts, read from sysfs and the environment."""

from __future__ import annotations

import os
import platform
from pathlib import Path

_DMI = Path("/sys/class/dmi/id")


def _read(name: str) -> str:
    try:
        return (_DMI / name).read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def machine() -> dict[str, str]:
    vendor = _read("sys_vendor") or _read("board_vendor")
    product = _read("product_name")
    return {
        "vendor": vendor or "unknown",
        "product": product or "unknown",
        "board": _read("board_name"),
        "kernel": platform.release(),
        "distro": _distro(),
    }


def machine_label() -> str:
    info = machine()
    vendor = info["vendor"].split()[0] if info["vendor"] != "unknown" else ""
    product = info["product"]
    text = " ".join(part for part in (vendor, product) if part and part != "unknown")
    return text or "unknown machine"


def _distro() -> str:
    try:
        for line in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
            if line.startswith("PRETTY_NAME="):
                return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return platform.platform()


def session() -> dict[str, str]:
    return {
        "type": os.environ.get("XDG_SESSION_TYPE", "unknown"),
        "desktop": os.environ.get("XDG_CURRENT_DESKTOP", "unknown"),
        "wayland": os.environ.get("WAYLAND_DISPLAY", ""),
        "display": os.environ.get("DISPLAY", ""),
    }


def competing_ambient_keys() -> str:
    """Return the command line of a running ambient-keys, if there is one.

    ambient-keys writes the same ``per_zone_mode`` attribute. Two writers
    produce visible flicker, so kbd-dashboard refuses to start while one is
    present instead of silently fighting it.
    """
    me = os.getpid()
    try:
        entries = os.listdir("/proc")
    except OSError:
        return ""
    for name in entries:
        if not name.isdigit() or int(name) == me:
            continue
        try:
            raw = Path("/proc", name, "cmdline").read_bytes()
        except OSError:
            continue
        parts = [part.decode("utf-8", "replace") for part in raw.split(b"\0") if part]
        if not parts:
            continue
        first = parts[0].rsplit("/", 1)[-1]
        # Ignore a shell command merely mentioning ambient-keys (for example
        # `systemctl stop ambient-keys`); match the actual process.
        names = {"ambient-keys", "ambientkeys"}
        if first in names or (
            first.startswith("python") and
            any(part.rsplit("/", 1)[-1] in names for part in parts[1:])
        ):
            return " ".join(parts)[:180]
    return ""
