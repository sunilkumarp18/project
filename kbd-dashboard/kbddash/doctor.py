"""An honest report of what this machine can and cannot do."""

from __future__ import annotations

import os
import shutil
import time

from . import __version__, hooks, service, sibling
from .config import Config, default_config_path
from .output import probe
from .protocol import get_status_http, send_unix
from .sensors import default_interface, input_device_for
from .system import machine_label, session


def collect(cfg: Config) -> dict:
    keyboard = probe(cfg.output.sysfs_path)
    typing_path = input_device_for(cfg.typing.device)
    typing_readable = bool(typing_path) and os.access(typing_path, os.R_OK)
    daemon: dict = {"running": False, "status": {}, "error": ""}
    try:
        ping = send_unix(cfg.dashboard.socket, "ping", timeout=0.8)
        daemon = {
            "running": bool(ping.get("ok")),
            "status": {},
            "error": "",
            "socket": str(cfg.dashboard.socket),
        }
        if daemon["running"]:
            daemon["status"] = send_unix(cfg.dashboard.socket, "status", timeout=1.0)
    except Exception as exc:  # noqa: BLE001 - "not running" is a normal state
        daemon["error"] = str(exc)
        if cfg.dashboard.http:
            try:
                daemon["status"] = get_status_http(cfg.dashboard.http_port)
                daemon["running"] = True
                daemon["error"] = ""
            except Exception as http_exc:  # noqa: BLE001
                daemon["error"] = f"{exc}; HTTP: {http_exc}"

    return {
        "version": __version__,
        "machine": machine_label(),
        "session": session(),
        "config": {
            "path": str(cfg.path or default_config_path()),
            "defaults": cfg.path is None,
            "unknown": list(cfg.unknown),
        },
        "keyboard": keyboard,
        "sibling": {
            "available": sibling.available(),
            "root": str(sibling.root() or ""),
        },
        "sensors": _sensors(cfg),
        "typing": {
            "enabled": bool(cfg.typing.enabled),
            "path": typing_path,
            "readable": typing_readable,
            "href": _typing_hint(typing_path, typing_readable),
        },
        "notifications": {
            "enabled": bool(cfg.notifications.enabled),
            "tool": shutil.which("dbus-monitor") or "",
        },
        "daemon": daemon,
        "service": service.facts(),
        "hooks": hooks.facts(),
        "network": default_interface(),
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
    }


def _sensors(cfg: Config) -> dict:
    """Read the sensors once, without starting the daemon's threads."""
    try:
        import psutil

        try:
            temps = psutil.sensors_temperatures()
        except Exception:  # noqa: BLE001
            temps = {}
        cores = temps.get("coretemp") or []
        cpu = next(
            (
                float(sensor.current)
                for sensor in cores
                if sensor.current is not None
                and "package" in (sensor.label or "").lower()
            ),
            None,
        )
        if cpu is None:
            values = [
                float(sensor.current)
                for sensor in cores
                if sensor.current is not None
            ]
            if values:
                cpu = max(values)
        battery = None
        try:
            battery = psutil.sensors_battery()
        except Exception:  # noqa: BLE001
            pass
        return {
            "psutil": getattr(psutil, "__version__", "?"),
            "cpu": cpu,
            "battery": battery.percent if battery is not None else None,
            "plugged": battery.power_plugged if battery is not None else None,
        }
    except ImportError:
        return {"psutil": "", "cpu": None, "battery": None, "plugged": None}


def _typing_hint(path: str, readable: bool) -> str:
    if not path:
        return "no keyboard node found"
    if readable:
        return path
    return (
        f"cannot read {path}. Add a udev rule or your user to the input group: "
        "sudo usermod -aG input $USER (then log out and in)"
    )


def _gpu(facts: dict) -> str:
    sensors = facts["sensors"]
    if not sensors.get("psutil"):
        return "psutil missing"
    try:
        import subprocess

        tool = shutil.which("nvidia-smi")
        if not tool:
            return "nvidia-smi not found"
        done = subprocess.run(
            [
                tool,
                "--query-gpu=name,temperature.gpu,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if done.returncode == 0 and done.stdout.strip():
            parts = [part.strip() for part in done.stdout.splitlines()[0].split(",")]
            if len(parts) >= 3:
                return f"{parts[0]} · {parts[1]}°C {parts[2]}%"
            return done.stdout.strip().splitlines()[0]
    except Exception:  # noqa: BLE001
        pass
    return "not reported"


def problems(facts: dict) -> list[str]:
    issues: list[str] = []
    keyboard = facts["keyboard"]
    if not keyboard.get("found"):
        issues.append("the four-zone keyboard interface is missing")
    elif not keyboard.get("writable"):
        issues.append("the keyboard interface is not writable by this user")
    if not facts["sensors"].get("psutil"):
        issues.append("psutil is missing; the CPU, network and battery are off")
    return issues


def render(facts: dict, cfg: Config) -> str:
    keyboard = facts["keyboard"]
    session = facts["session"]
    sensors = facts["sensors"]
    daemon = facts["daemon"]
    service_facts = facts["service"]
    hook_facts = facts["hooks"]
    lines = [f"kbd-dashboard {facts['version']} · {facts['machine']}"]
    lines.append(
        f"  session   {session.get('type', '?').title()} "
        f"({session.get('desktop', '?')}) · "
        f"{'Wayland' if session.get('wayland') else 'X11/unknown'}"
    )
    config = facts["config"]
    suffix = " (defaults)" if config["defaults"] else ""
    lines.append(f"  config    {config['path']}{suffix}")
    if config["unknown"]:
        lines.append(f"            unknown keys: {', '.join(config['unknown'])}")

    if keyboard.get("found"):
        writable = "writable" if keyboard.get("writable") else "NOT writable"
        lines.append(
            f"  keyboard  {keyboard['path']} · {writable} · "
            f"current {keyboard.get('state', '?')}"
        )
        if keyboard.get("hint"):
            lines.append(f"            {keyboard['hint']}")
        modules = keyboard.get("module", {})
        loaded = ", ".join(name for name, present in modules.items() if present) or "none"
        lines.append(f"            module {loaded} · reuse {keyboard.get('reuse')}")
    else:
        lines.append(f"  keyboard  missing · {keyboard.get('hint', '')}")

    lines.append(f"  base      {cfg.color.base} · static · no screen capture")

    if sensors.get("psutil"):
        cpu = sensors.get("cpu")
        battery = sensors.get("battery")
        lines.append(
            f"  sensors   psutil {sensors['psutil']} · "
            f"cpu {cpu if cpu is not None else '?'}°C · "
            f"battery {battery if battery is not None else '?'}% "
            f"({'plugged' if sensors.get('plugged') else 'on battery'}) · "
            f"net {facts['network'] or '?'}"
        )
        lines.append(f"            gpu {_gpu(facts)}")
    else:
        lines.append("  sensors   psutil missing; CPU, GPU and network are off")

    typing = facts["typing"]
    if typing["path"] and typing["readable"]:
        lines.append(f"  typing    {typing['path']} · readable")
    elif typing["path"]:
        lines.append(f"  typing    {typing['path']} · NOT readable")
        lines.append(f"            {typing['href']}")
    else:
        lines.append("  typing    no keyboard node found; glow is off")

    notifications = facts["notifications"]
    if notifications["enabled"]:
        lines.append(
            f"  notify    {'dbus-monitor found' if notifications['tool'] else 'dbus-monitor missing'}"
        )
    else:
        lines.append("  notify    disabled")

    if daemon.get("running"):
        status = daemon.get("status", {})
        frame = status.get("frame", {})
        stats = status.get("stats", {})
        lines.append(
            f"  daemon    running · {status.get('uptime', '?')}s · "
            f"{stats.get('frames', 0)} frames · {stats.get('writes', 0)} writes"
        )
        lines.append(
            f"            {' '.join(frame.get('zones', []))} · "
            f"active {frame.get('active') or 'none'}"
        )
    else:
        lines.append(f"  daemon    not running · {daemon.get('error', '')}")
        lines.append("            kbd-dashboard run   # or systemctl --user start kbd-dashboard")

    lines.append(
        f"  service   {'installed' if service_facts['installed'] else 'not installed'} · "
        f"{service_facts['enabled']} · {service_facts['active']}"
    )
    for shell, info in hook_facts.items():
        lines.append(
            f"  hooks     {shell}: {'installed' if info['installed'] else 'not installed'}"
            + ("" if info["exists"] else " (no rc file)")
        )

    issues = problems(facts)
    lines.append("")
    if issues:
        lines.append(f"  verdict   {len(issues)} problem(s):")
        for issue in issues:
            lines.append(f"            - {issue}")
    else:
        lines.append("  verdict   the essentials are present")
    lines.append(
        f"  run       {'kbd-dashboard run --dry-run' if issues else 'kbd-dashboard run'}"
    )
    return "\n".join(lines)
