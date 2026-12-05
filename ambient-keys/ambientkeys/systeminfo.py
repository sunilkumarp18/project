"""Machine and session facts, read from sysfs and the environment."""

from __future__ import annotations

import os
import platform
from pathlib import Path

from .config import SCANOUT_PAINT

_DMI = Path("/sys/class/dmi/id")


def _read(name: str) -> str:
    try:
        return (_DMI / name).read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def scanout_disabled() -> bool:
    """Has the running gnome-shell got the direct-scanout workaround?"""
    try:
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            try:
                with open(f"/proc/{entry}/comm", encoding="utf-8") as handle:
                    if handle.read().strip() != "gnome-shell":
                        continue
                with open(f"/proc/{entry}/environ", "rb") as handle:
                    return SCANOUT_PAINT.encode() in handle.read()
            except OSError:
                continue
    except OSError:
        pass
    return False


def machine() -> dict[str, str]:
    vendor = _read("sys_vendor") or _read("board_vendor")
    product = _read("product_name")
    family = _read("product_family")
    board = _read("board_name")
    return {
        "vendor": vendor or "unknown",
        "product": product or "unknown",
        "family": family,
        "board": board,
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
