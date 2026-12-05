"""Shared plumbing: an overridable filesystem root, process running, output.

The `Root` object exists so that every path the tool touches can be prefixed
with a temporary directory. That is what lets `selftest` exercise the PAM and
config editing logic for real, with no root and no hardware.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from dataclasses import dataclass

# --------------------------------------------------------------------------
# Filesystem root
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class Root:
    """A filesystem prefix. `/` is the real system, a temp dir is a test bed."""

    prefix: str = "/"

    def p(self, path: str) -> str:
        if self.prefix in ("", "/"):
            return path
        return os.path.join(self.prefix, path.lstrip("/"))


ROOT = Root()


# --------------------------------------------------------------------------
# Colours and messages
# --------------------------------------------------------------------------

_COLOUR = sys.stdout.isatty() and os.environ.get("NO_COLOR") is None


def _c(code: str, text: str) -> str:
    return f"\033[{code}m{text}\033[0m" if _COLOUR else text


def ok_tag() -> str:
    return _c("32", "ok  ")


def warn_tag() -> str:
    return _c("33", "warn")


def fail_tag() -> str:
    return _c("31", "fail")


def dim(text: str) -> str:
    return _c("2", text)


def bold(text: str) -> str:
    return _c("1", text)


def say(message: str = "") -> None:
    print(message)


def note(message: str) -> None:
    print(f"  {dim(message)}")


def warn(message: str) -> None:
    print(f"  {warn_tag()}  {message}")


def error(message: str) -> None:
    print(f"  {fail_tag()}  {message}")


def heading(title: str) -> None:
    print()
    print(bold(title))
    print(dim("-" * len(title)))


# --------------------------------------------------------------------------
# Processes
# --------------------------------------------------------------------------


def which(name: str) -> str | None:
    return shutil.which(name)


def run_ok(
    cmd: list[str],
    *,
    timeout: float = 60,
    cwd: str | None = None,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
) -> tuple[int, str, str]:
    """Run a command, never raise. Returns (code, stdout, stderr)."""
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=cwd,
            env=env,
            input=input_text,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError:
        return 127, "", f"{cmd[0]}: not found"
    except subprocess.TimeoutExpired:
        return 124, "", f"{cmd[0]}: timed out after {timeout}s"
    except PermissionError:
        return 126, "", f"{cmd[0]}: permission denied"


def run_live(cmd: list[str], *, cwd: str | None = None, env: dict[str, str] | None = None) -> int:
    """Run attached to the terminal (interactive: howdy add, pamtester)."""
    print(dim("+ " + " ".join(cmd)))
    try:
        return subprocess.call(cmd, cwd=cwd, env=env)
    except FileNotFoundError:
        error(f"{cmd[0]}: not found")
        return 127


def first_line(text: str) -> str:
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return ""


# --------------------------------------------------------------------------
# Privileges
# --------------------------------------------------------------------------


def is_root() -> bool:
    return os.geteuid() == 0


def require_root(command: str, why: str) -> bool:
    """Refuse politely rather than half-applying a privileged change."""
    if is_root():
        return True
    error(f"{why} needs root.")
    note(f"run it again as:  sudo ./face-unlock {command}")
    return False


def read_text(path: str, default: str = "") -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            return handle.read()
    except OSError:
        return default


def read_lines(path: str) -> list[str]:
    text = read_text(path)
    return text.splitlines() if text else []


def write_file(path: str, text: str, mode: int = 0o644) -> None:
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def exists(path: str) -> bool:
    return os.path.exists(path)


def human_list(items: list[str], empty: str = "none") -> str:
    return ", ".join(items) if items else empty
