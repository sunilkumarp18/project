"""Howdy's on-disk state: is it installed, built, tuned, and does it work?

Howdy 3.x (the current series) is a Python CLI plus a small compiled PAM
module. The old 2.x world was `pam_python.so /lib/security/howdy/pam.py`;
anything you find on the web about that no longer applies.
"""

from __future__ import annotations

import configparser
import glob
import os
import re
import shutil
import time
from dataclasses import dataclass, field

from .common import Root, read_lines, read_text, run_ok, write_file

CONFIG = "/etc/howdy/config.ini"
MODELS = "/etc/howdy/models"
PAM_MODULE = "/lib/x86_64-linux-gnu/security/pam_howdy.so"
PAM_MODULE_ALT = "/usr/lib/x86_64-linux-gnu/security/pam_howdy.so"
CLI = "/usr/bin/howdy"
VENV = "/opt/howdy-venv"
VENV_PY = "/opt/howdy-venv/bin/python"
SOURCE = "/opt/howdy-src"
DLIB_DATA = "/usr/share/dlib-data"
LOG_DIR = "/var/log/howdy"
STAMP_MODEL = "/usr/share/dlib-data/shape_predictor_68_face_landmarks.dat"
GTK_BINARY = "/usr/bin/howdy-gtk"
POLKIT_OVERRIDE = "/etc/systemd/system/polkit-agent-helper@.service.d/howdy.conf"

BACKUP_SUFFIX = ".pre-facelock"


@dataclass
class HowdyState:
    installed: bool = False
    cli: str = ""
    version: str = ""
    pam_module: str = ""
    config: str = ""
    config_exists: bool = False
    dlib_data: list[str] = field(default_factory=list)
    venv: bool = False
    dlib_version: str = ""
    cv2_version: str = ""
    gtk_present: bool = False
    polkit_override: bool = False
    model_count: int = 0
    models: dict[str, int] = field(default_factory=dict)
    models_readable: bool = True
    settings: dict[str, str] = field(default_factory=dict)


def _parse_version(text: str) -> str:
    match = re.search(r"(\d+\.\d+(?:\.\d+)?)", text)
    return match.group(1) if match else ""


def pam_module_path(root: Root) -> str:
    for candidate in (PAM_MODULE, PAM_MODULE_ALT):
        if os.path.exists(root.p(candidate)):
            return candidate
    return ""


def count_models(root: Root) -> dict[str, int]:
    counts: dict[str, int] = {}
    base = root.p(MODELS)
    if not os.path.isdir(base):
        return counts
    try:
        users = sorted(os.listdir(base))
    except OSError:
        return counts
    for user in users:
        path = os.path.join(base, user)
        if os.path.isdir(path):
            counts[user] = len(glob.glob(os.path.join(path, "*.dat")))
    return counts


def read_settings(root: Root) -> dict[str, str]:
    text = read_text(root.p(CONFIG))
    if not text:
        return {}
    parser = configparser.ConfigParser(inline_comment_prefixes=None)
    try:
        parser.read_string(text)
    except configparser.Error:
        return {}
    settings: dict[str, str] = {}
    for section in parser.sections():
        for key, value in parser.items(section):
            settings[key] = value.strip()
    return settings


def venv_imports(root: Root) -> tuple[str, str]:
    """Return (dlib, cv2) versions as seen by the venv, empty if missing."""
    python = root.p(VENV_PY)
    if not os.path.exists(python):
        return "", ""
    code = "import dlib, cv2; print(dlib.__version__); print(cv2.__version__)"
    status, out, _err = run_ok([python, "-c", code], timeout=60)
    if status != 0:
        return "", ""
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    return (lines + ["", ""])[0], (lines + ["", ""])[1]


def state(root: Root = Root("/")) -> HowdyState:
    info = HowdyState()
    info.cli = root.p(CLI)
    info.config = root.p(CONFIG)
    info.config_exists = os.path.exists(root.p(CONFIG))
    info.pam_module = pam_module_path(root)
    info.installed = bool(info.pam_module) and bool(info.config_exists)
    info.dlib_data = sorted(
        os.path.basename(path) for path in glob.glob(os.path.join(root.p(DLIB_DATA), "*.dat"))
    )
    info.venv = os.path.exists(root.p(VENV_PY))
    info.dlib_version, info.cv2_version = venv_imports(root)
    info.gtk_present = os.path.exists(root.p(GTK_BINARY))
    info.polkit_override = os.path.exists(root.p(POLKIT_OVERRIDE))
    # /etc/howdy/models is 0700 root, so an unprivileged run cannot see it and
    # must not report "no face enrolled" when it simply cannot look.
    try:
        os.listdir(root.p(MODELS))
        info.models_readable = True
    except PermissionError:
        info.models_readable = False
    except OSError:
        info.models_readable = True
    info.models = count_models(root)
    info.model_count = sum(info.models.values())
    info.settings = read_settings(root)

    if os.path.exists(root.p(CLI)):
        status, out, _ = run_ok([root.p(CLI), "version"], timeout=30)
        if status == 0:
            info.version = _parse_version(out)
    if not info.version and info.pam_module:
        status, out, _ = run_ok(["strings", root.p(info.pam_module)], timeout=30)
        info.version = _parse_version(out) if status == 0 else ""
    return info


# --------------------------------------------------------------------------
# Config editing
# --------------------------------------------------------------------------


def set_option(root: Root, section: str, key: str, value: str) -> bool:
    """Set section/key, preserving comments and ordering. Idempotent.

    Returns True when the file changed.
    """
    path = root.p(CONFIG)
    lines = read_lines(path)
    if not lines:
        return False

    changed = False
    in_section = False
    section_end = None
    key_line = None
    header = f"[{section}]"

    for number, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            if in_section:
                section_end = section_end if section_end is not None else number
            in_section = stripped == header
            continue
        if in_section:
            if stripped and not stripped.startswith(("#", ";")):
                section_end = number + 1
            if stripped.startswith(f"{key}=") or stripped.startswith(f"{key} ="):
                key_line = number

    if key_line is not None:
        current = lines[key_line].split("=", 1)[1].strip() if "=" in lines[key_line] else ""
        if current != value:
            lines[key_line] = f"{key} = {value}"
            changed = True
    elif section_end is not None:
        lines.insert(section_end, f"{key} = {value}")
        changed = True

    if not changed:
        return False

    backup = path + BACKUP_SUFFIX
    if not os.path.exists(backup):
        shutil.copy2(path, backup)
    write_file(path, "\n".join(lines) + "\n")
    return True


def tune_for(camera_path: str, *, timeout: int = 6) -> list[tuple[str, str, str]]:
    """The options worth changing on a laptop camera."""
    settings = [
        ("video", "device_path", camera_path),
        ("video", "timeout", str(timeout)),
    ]
    return settings


def apply_tuning(root: Root, camera_path: str, *, timeout: int = 6) -> list[str]:
    changed: list[str] = []
    for section, key, value in tune_for(camera_path, timeout=timeout):
        if set_option(root, section, key, value):
            changed.append(f"{key} = {value}")
    return changed


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


# --------------------------------------------------------------------------
# Rubberstamp rules
# --------------------------------------------------------------------------


def read_stamp_rules(root: Root = Root("/")) -> list[str]:
    """The rules under `stamp_rules =`, which is a multi-line value."""
    rules: list[str] = []
    collecting = False
    for line in read_lines(root.p(CONFIG)):
        stripped = line.strip()
        if line[:1].strip():
            collecting = stripped.startswith("stamp_rules")
            continue
        if collecting and stripped:
            rules.append(stripped)
    return rules


def set_stamp_rules(root: Root, rules: list[str]) -> bool:
    """Replace the indented block under `stamp_rules =`, keeping the rest."""
    path = root.p(CONFIG)
    lines = read_lines(path)
    if not lines:
        return False

    start = None
    for number, line in enumerate(lines):
        if line.strip().startswith("stamp_rules"):
            start = number
            break
    if start is None:
        return False

    end = start + 1
    while end < len(lines) and lines[end][:1].isspace():
        end += 1

    block = [lines[start]] + ["\t" + rule.strip() for rule in rules if rule.strip()]
    if lines[start:end] == block:
        return False

    lines[start:end] = block
    backup = path + BACKUP_SUFFIX
    if not os.path.exists(backup):
        shutil.copy2(path, backup)
    write_file(path, "\n".join(lines) + "\n")
    return True
