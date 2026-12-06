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


def _ambient_run(parts: list[str]) -> bool:
    """Whether these ``/proc/pid/cmdline`` parts are ``ambient-keys run``.

    Only the engine counts. The CLI's other subcommands (``selftest``,
    ``zones``, ``doctor``) also mention ambient-keys but do not write the
    keyboard, so a running selftest must not make the dashboard yield.
    """
    names = {"ambient-keys", "ambientkeys"}
    for index, part in enumerate(parts):
        base = part.rsplit("/", 1)[-1]
        if base not in names:
            continue
        if index + 1 >= len(parts) or parts[index + 1] != "run":
            continue
        first = parts[0].rsplit("/", 1)[-1]
        if index == 0 or first.startswith("python") or (
            index >= 2 and parts[index - 1] == "-m"
        ):
            return True
    return False


def competing_ambient_keys() -> str:
    """Return the command line of a running ambient-keys, if there is one.

    ambient-keys writes the same ``per_zone_mode`` attribute. The two
    processes coexist now: the shared lease decides who writes each frame,
    and this process scan is the fallback for the first moment after
    ``lightOn`` and for older ambient-keys builds without the lease.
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
        # Ignore a shell command merely mentioning ambient-keys (for example
        # `systemctl stop ambient-keys`) and its non-engine subcommands.
        if _ambient_run(parts):
            return " ".join(parts)[:180]
    return ""
