"""The systemd user unit, written only when ``--apply`` is passed."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

UNIT = "kbd-dashboard.service"


def project_root() -> Path:
    return Path(__file__).resolve().parent.parent


def target() -> Path:
    return Path.home() / ".config" / "systemd" / "user" / UNIT


def unit(launcher: Path | None = None) -> str:
    root = project_root()
    launcher = launcher or (root / "kbd-dashboard")
    return f"""[Unit]
Description=kbd-dashboard - four-zone keyboard status dashboard
Documentation=file://{root}/README.md
PartOf=graphical-session.target
After=graphical-session.target
# A slow session at login must not park the unit in "failed" for the whole
# session, while an instant crash loop still stops instead of spinning.
StartLimitIntervalSec=600
StartLimitBurst=10

[Service]
Type=simple
WorkingDirectory={root}
ExecStart=/usr/bin/env python3 {launcher} run
Environment=PYTHONUNBUFFERED=1
Restart=always
RestartPreventExitStatus=6
RestartSec=10

[Install]
WantedBy=graphical-session.target
"""


def _systemctl(*args: str) -> tuple[bool, str]:
    tool = shutil.which("systemctl")
    if not tool:
        return (False, "systemctl not found")
    try:
        done = subprocess.run(
            [tool, "--user", *args], capture_output=True, text=True, timeout=30
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return (False, str(exc))
    if done.returncode != 0:
        return (False, (done.stderr or done.stdout).strip() or f"exit {done.returncode}")
    return (True, "")


def install(start: bool = False) -> tuple[bool, list[str]]:
    path = target()
    lines: list[str] = []
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(unit(), encoding="utf-8")
    except OSError as exc:
        return (False, [f"cannot write {path}: {exc}"])
    lines.append(f"wrote {path}")
    ok, detail = _systemctl("daemon-reload")
    if not ok:
        lines.append(f"systemctl --user daemon-reload failed: {detail}")
        return (False, lines)
    ok, detail = _systemctl("enable", UNIT)
    if not ok:
        lines.append(f"systemctl --user enable {UNIT} failed: {detail}")
        lines.append("the unit is written but will not start at login")
        return (False, lines)
    lines.append(f"enabled {UNIT}; it starts with the graphical session")
    if start:
        ok, detail = _systemctl("start", UNIT)
        lines.append(
            f"started {UNIT}" if ok else f"systemctl --user start {UNIT} failed: {detail}"
        )
        if not ok:
            return (False, lines)
    return (True, lines)


def remove() -> tuple[bool, list[str]]:
    path = target()
    lines: list[str] = []
    ok, detail = _systemctl("disable", "--now", UNIT)
    if ok:
        lines.append(f"disabled and stopped {UNIT}")
    elif detail:
        lines.append(f"note: {detail}")
    if path.exists():
        try:
            path.unlink()
            lines.append(f"removed {path}")
        except OSError as exc:
            lines.append(f"cannot remove {path}: {exc}")
            return (False, lines)
    else:
        lines.append("no unit installed")
    daemon_ok, daemon_detail = _systemctl("daemon-reload")
    if not daemon_ok:
        lines.append(f"systemctl --user daemon-reload failed: {daemon_detail}")
        return (False, lines)
    return (True, lines)


def _query(verb: str) -> str:
    ok, detail = _systemctl(verb, UNIT)
    return detail if not ok else ""


def facts() -> dict:
    path = target()
    tool = shutil.which("systemctl")
    enabled = active = ""
    if tool:
        try:
            done = subprocess.run(
                [tool, "--user", "is-enabled", UNIT],
                capture_output=True,
                text=True,
                timeout=5,
            )
            enabled = done.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            enabled = ""
        try:
            done = subprocess.run(
                [tool, "--user", "is-active", UNIT],
                capture_output=True,
                text=True,
                timeout=5,
            )
            active = done.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            active = ""
    return {
        "path": str(path),
        "installed": path.exists(),
        "enabled": enabled or "unknown",
        "active": active or "unknown",
        "systemd": bool(tool),
    }
