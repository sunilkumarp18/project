"""`ambient-keys doctor`: what this machine can actually do."""

from __future__ import annotations

import getpass
import json
import os
import shutil
import subprocess
import urllib.request
from typing import Any

from . import systeminfo
from .config import Config, scanout_env_path
from .hotkeys import BUILTIN_DEVICE, device_label, find_devices, key_setup_files
from .output import acer, openrgb
from .webui import running_port
from pathlib import Path

OK = "\u2714"
NO = "\u2718"
WARN = "!"


def _which(program: str) -> str:
    return shutil.which(program) or ""


def _scanout_state() -> str:
    """Is the direct-scanout workaround installed, and has the shell got it?"""
    if not scanout_env_path().exists():
        return "off"
    return "on" if systeminfo.scanout_disabled() else "pending"


def _gst_features() -> str:
    gst = _which("gst-inspect-1.0")
    if not gst:
        return ""
    try:
        return subprocess.run(
            [gst, "pipewiresrc"], capture_output=True, text=True, timeout=5
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def _portal_version() -> tuple[bool, int, str]:
    """(dbus_available, version, error) without importing dbus."""
    busctl = _which("busctl")
    if not busctl:
        return (False, 0, "busctl not available")
    try:
        out = subprocess.run(
            [
                busctl,
                "--user",
                "get-property",
                "org.freedesktop.portal.Desktop",
                "/org/freedesktop/portal/desktop",
                "org.freedesktop.portal.ScreenCast",
                "version",
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if out.returncode != 0:
            return (False, 0, (out.stderr or "portal not reachable").strip().splitlines()[0])
        text = out.stdout.strip().split()
        return (True, int(text[-1]), "")
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        return (False, 0, str(exc))


def _hotkeys(name: str) -> dict[str, Any]:
    """Which backlight devices this user can read, and the built-in keyboard."""
    devices: list[str] = []
    builtin = ""
    for device in find_devices(name):
        try:
            descriptor = os.open(device, os.O_RDONLY | os.O_NONBLOCK)
            os.close(descriptor)
        except OSError:
            continue
        devices.append(str(device))
        if device_label(device) == BUILTIN_DEVICE:
            builtin = str(device)
    return {"devices": devices, "builtin": builtin}


def _keymap(device: str) -> dict[str, Any]:
    """Whether the built-in keyboard carries every mapping the setup writes."""
    if not device:
        return {"applied": False}
    tool = _which("udevadm")
    if not tool:
        return {"applied": False}
    hwdb, _rules = key_setup_files(os.environ.get("USER") or getpass.getuser())
    mappings = [
        line.strip()
        for line in hwdb.splitlines()
        if line.strip().startswith("KEYBOARD_KEY_")
    ]
    if not mappings:
        return {"applied": False}
    try:
        done = subprocess.run(
            [tool, "info", "--query=property", "--name", device],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return {"applied": False}
    return {"applied": all(mapping in done.stdout for mapping in mappings)}


def _service(name: str = "ambient-keys.service") -> dict[str, Any]:
    """Whether the autostart unit is enabled and running right now."""
    tool = _which("systemctl")
    if not tool:
        return {"available": False, "unit": name, "error": "systemctl not found"}
    try:
        done = subprocess.run(
            [
                tool,
                "--user",
                "show",
                name,
                "-p",
                "UnitFileState",
                "-p",
                "ActiveState",
                "-p",
                "MainPID",
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return {"available": False, "unit": name, "error": str(exc)}
    facts: dict[str, str] = {}
    for line in done.stdout.splitlines():
        key, separator, value = line.partition("=")
        if separator:
            facts[key] = value
    if done.returncode != 0 and not facts:
        detail = (done.stderr or done.stdout).strip() or f"exit {done.returncode}"
        return {"available": False, "unit": name, "error": detail}
    try:
        pid = int(facts.get("MainPID") or 0)
    except ValueError:
        pid = 0
    return {
        "available": True,
        "unit": name,
        "file_state": facts.get("UnitFileState", ""),
        "active": facts.get("ActiveState", ""),
        "pid": pid,
    }


def _monitor(port: int) -> dict[str, Any]:
    """The running app's own state, when its page is reachable."""
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{int(port)}/state", timeout=1.0
        ) as response:
            return json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError):
        return {}


def problems(facts: dict[str, Any]) -> list[str]:
    """Hard failures: a healthy setup has none of these."""
    issues: list[str] = []
    keyboard = facts["keyboard"]
    if not keyboard.get("found"):
        issues.append("the four-zone keyboard interface is missing")
    elif not keyboard.get("writable"):
        issues.append("the keyboard interface is not writable by this user")
    service = facts["service"]
    if service.get("available"):
        state = service.get("file_state")
        active = service.get("active")
        if active == "failed":
            issues.append("ambient-keys.service is in the failed state")
        elif active != "active" and state == "enabled" and not facts["monitor"]:
            issues.append("ambient-keys.service is enabled but not running")
        elif active != "active" and state == "disabled" and not facts["monitor"]:
            issues.append("ambient-keys.service is installed but disabled and not running")
    return issues


def _cameras() -> dict[str, Any]:
    """Camera devices present, and which processes currently hold one open."""
    names: list[str] = []
    devices = Path("/sys/class/video4linux")
    if devices.is_dir():
        for entry in sorted(devices.glob("video*")):
            try:
                label = (entry / "name").read_text(encoding="utf-8", errors="replace").strip()
                # V4L2 repeats the model name after a colon; keep it readable.
                names.append(label.split(":")[0].strip() or entry.name)
            except OSError:
                names.append(entry.name)
    holders: list[tuple[int, str]] = []
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            handles = list((process / "fd").iterdir())
        except OSError:
            continue
        for handle in handles:
            try:
                target = os.readlink(handle)
            except OSError:
                continue
            if target.startswith("/dev/video") or target.startswith("/dev/media"):
                holders.append((int(process.name), target))
                break
    return {"names": names, "holders": holders}


def _python_module(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:  # noqa: BLE001
        return False


def collect(cfg: Config) -> dict[str, Any]:
    portal_ok, portal_version, portal_error = _portal_version()
    gst_features = _gst_features()
    hotkeys = _hotkeys(cfg.control.device)
    return {
        "machine": systeminfo.machine(),
        "label": systeminfo.machine_label(),
        "session": systeminfo.session(),
        "service": _service(),
        "monitor": _monitor(running_port(cfg.web.port)),
        "keyboard": acer.probe(cfg.output.sysfs_path),
        "portal": {
            "available": portal_ok,
            "version": portal_version,
            "error": portal_error,
            "gst": bool(_which("gst-launch-1.0")),
            "pipewiresrc": "pipewiresrc" in gst_features,
        },
        "x11": {
            "display": os.environ.get("DISPLAY", ""),
            "ffmpeg": bool(_which("ffmpeg")),
            "xrandr": bool(_which("xrandr")),
        },
        "python": {
            "version": ".".join(str(part) for part in __import__("sys").version_info[:3]),
            "dbus": _python_module("dbus"),
            "gi": _python_module("gi"),
        },
        "openrgb": openrgb.probe(cfg.output.openrgb_host, cfg.output.openrgb_port),
        "cameras": _cameras(),
        "hotkeys": hotkeys,
        "keymap": _keymap(hotkeys["builtin"]),
        "pw_dump": bool(_which("pw-dump")),
    }


def render(facts: dict[str, Any], cfg: Config) -> str:
    machine = facts["machine"]
    keyboard = facts["keyboard"]
    portal = facts["portal"]
    session = facts["session"]
    lines: list[str] = []

    lines.append("ambient-keys doctor")
    lines.append("=" * 60)
    lines.append("")
    lines.append("machine")
    lines.append(f"  {facts['label']}")
    lines.append(
        f"  board {machine['board'] or '?'} · kernel {machine['kernel']} · {machine['distro']}"
    )
    lines.append(
        f"  session {session['type']} ({session['desktop']})"
        + (f" · wayland {session['wayland']}" if session["wayland"] else "")
        + (f" · display {session['display']}" if session["display"] else "")
    )
    lines.append("")

    lines.append("service")
    service = facts["service"]
    unit = service.get("unit") or "ambient-keys.service"
    if not service.get("available"):
        lines.append(
            f"  {WARN} no systemd user manager "
            f"({service.get('error') or 'systemctl missing'})"
        )
    else:
        file_state = service.get("file_state") or "unknown"
        active = service.get("active") or "unknown"
        if active == "active" and file_state == "enabled":
            lines.append(
                f"  {OK} {unit} · enabled · active (pid {service.get('pid') or '?'})"
            )
        elif active == "active":
            lines.append(
                f"  {WARN} {unit} · running, but {file_state} — it will not return at login"
            )
            lines.append(f"      systemctl --user enable {unit}")
        elif file_state == "enabled":
            lines.append(
                f"  {NO} {unit} · enabled but not running — the keyboard stays dark"
            )
            lines.append(
                f"      systemctl --user reset-failed {unit}; systemctl --user start {unit}"
            )
        else:
            lines.append(f"  {NO} {unit} · {file_state}, not running — no ambient lighting")
            lines.append("      ./ambient-keys install-service   # writes and enables the unit")
    monitor = facts["monitor"]
    port = running_port(cfg.web.port)
    if monitor:
        age = monitor.get("age")
        stale = bool(monitor.get("stale"))
        detail = f" · {monitor.get('fps', 0)} fps"
        if isinstance(age, (int, float)):
            detail += f" · {age:g} s since last update"
        if stale:
            detail += " (the loop stopped)"
        lines.append(
            f"  {WARN if stale else OK} monitor http://127.0.0.1:{port}/"
            f" · {monitor.get('badge', '?')}{detail}"
        )
    elif service.get("active") == "active" and cfg.web.enabled:
        lines.append(
            f"  {WARN} monitor not answering on 127.0.0.1:{port} — "
            "another port was free at startup?"
        )
    session = systeminfo.session()
    if session.get("type") == "wayland" and "gnome" in session.get("desktop", "").lower():
        scanout = _scanout_state()
        if scanout == "on":
            lines.append(f"  {OK} fullscreen video · direct scanout disabled")
        elif scanout == "pending":
            lines.append(
                f"  {WARN} fullscreen video · workaround installed; log out and "
                "back in to activate it"
            )
        else:
            lines.append(
                f"  {WARN} fullscreen video freezes the capture (GNOME direct "
                "scanout) — run: ambient-keys scanout-workaround"
            )
    lines.append("")

    lines.append("keyboard")
    if keyboard.get("found"):
        mark = OK if keyboard.get("writable") else NO
        lines.append(f"  {mark} {keyboard['path']}")
        lines.append(
            f"    mode {keyboard['mode']} · group {keyboard['group']} · state "
            f"{keyboard.get('state') or '?'}"
        )
        if keyboard.get("hint"):
            lines.append(f"    {WARN} {keyboard['hint']}")
        else:
            lines.append(f"    {OK} writable as this user, no sudo needed")
    else:
        lines.append(f"  {NO} per-zone RGB interface not found")
        lines.append(f"    {keyboard.get('hint', '')}")
    module = keyboard.get("module", {})
    lines.append(
        "  module: "
        + ("linuwu_sense loaded" if module.get("linuwu_sense") else "linuwu_sense absent")
        + (" · acer_wmi loaded" if module.get("acer_wmi") else " · acer_wmi absent")
    )
    lines.append("")

    lines.append("control")
    hotkeys = facts["hotkeys"]
    if hotkeys["devices"]:
        lines.append(f"  {OK} {', '.join(hotkeys['devices'])} — backlight key readable")
    else:
        lines.append(f"  {NO} no readable backlight device — see README 'One-time key setup'")
    if not hotkeys["builtin"]:
        lines.append(
            f"  {NO} the built-in keyboard is not readable — "
            "run ./ambient-keys install-key --system"
        )
    elif facts["keymap"]["applied"]:
        lines.append(f"  {OK} scancodes 0xf0/0xef map to backlight toggle/up")
    else:
        lines.append(
            f"  {NO} the backlight scancodes are not all mapped — run ./ambient-keys install-key --system"
        )
    if facts["pw_dump"]:
        lines.append(f"  {OK} pw-dump present — the camera guard can verify the capture")
    else:
        lines.append(f"  {WARN} pw-dump missing — the camera guard cannot verify the capture")
    lines.append("")

    lines.append("screen capture")
    mark = OK if portal["available"] and portal["version"] >= 3 else NO
    detail = (
        f"ScreenCast portal v{portal['version']}"
        if portal["available"]
        else f"ScreenCast portal unavailable ({portal['error']})"
    )
    lines.append(f"  {mark} {detail}")
    lines.append(
        f"  {OK if portal['gst'] else NO} gst-launch-1.0"
        f" · {OK if portal['pipewiresrc'] else NO} pipewiresrc"
    )
    lines.append(
        f"  {OK if facts['x11']['ffmpeg'] else NO} ffmpeg"
        f" · {OK if facts['x11']['xrandr'] else NO} xrandr"
        f" · display {facts['x11']['display'] or 'none'}"
    )
    lines.append(
        f"  {OK if facts['python']['dbus'] else NO} python3-dbus"
        f" · {OK if facts['python']['gi'] else NO} python3-gi"
    )
    lines.append("")

    lines.append("output")
    lines.append(
        f"  {OK if keyboard.get('writable') else NO} acer per_zone_mode"
        f" · {OK if facts['openrgb'].get('reachable') else '--'} openrgb server"
    )
    lines.append("")

    lines.append("privacy")
    lines.append(f"  {OK} capture asks the portal for a screen stream only, never a camera")
    cameras = facts["cameras"]
    if cameras["holders"]:
        lines.append(f"  {WARN} a camera is open right now")
        for pid, target in cameras["holders"][:4]:
            lines.append(f"    pid {pid} · {target}")
    else:
        lines.append(f"  {OK} no camera is in use (nothing holds /dev/video*)")
    if cameras["names"]:
        lines.append(f"    cameras present: {', '.join(sorted(set(cameras['names'])))}")
    lines.append("")

    lines.append("recommended")
    if keyboard.get("writable"):
        source = "portal" if session["type"] == "wayland" else "x11"
        lines.append(f"  ambient-keys run --source {source}")
        lines.append("  ambient-keys run --source demo --web 8778    # try it without a movie")
    elif keyboard.get("found"):
        lines.append("  " + (keyboard.get("hint") or "").replace("\n", "\n  "))
    else:
        lines.append("  install the acer-wmi-linuwu DKMS module, then reboot")
        lines.append("  https://github.com/adityaruplaha/acer-wmi-linuwu")
    lines.append("")
    lines.append(f"  config file: {cfg.path or 'defaults (none written)'}")
    lines.append("")
    issues = problems(facts)
    if issues:
        lines.append("problems")
        for issue in issues:
            lines.append(f"  {NO} {issue}")
        lines.append("  doctor exits 1 while these remain")
        lines.append("")
    return "\n".join(lines)
