"""PAM wiring: one profile, every service, and a way back.

Howdy 3.x exposes a compiled module, `pam_howdy.so`. On Debian/Ubuntu the
supported way to place it in every authentication stack (login, unlock,
polkit dialogs, su) is a pam-auth-update profile in /usr/share/pam-configs,
not hand-editing /etc/pam.d/sudo and friends.

Every step here backs up /etc/pam.d/common-auth first and verifies afterwards
that the password path still exists. A face module must never be the only way
in.
"""

from __future__ import annotations

import os
import shutil
import time

from . import howdy
from .common import Root, read_text, run_ok, write_file

PROFILE = "/usr/share/pam-configs/howdy"
COMMON_AUTH = "/etc/pam.d/common-auth"
SCRATCH_SERVICE = "/etc/pam.d/face-unlock-test"
BACKUP_DIR = "/var/backups/face-unlock"
PAM_AUTH_UPDATE = "/usr/sbin/pam-auth-update"

PROFILE_TEMPLATE = """Name: Howdy
Default: yes
Priority: 512
Auth-Type: Primary
Auth:
\t[success=end default=ignore]        {module}
"""

SCRATCH_TEMPLATE = """#%PAM-1.0
# Temporary service written by face-unlock test. Safe to delete.
auth    [success=end default=ignore]    {module}
auth    include                         common-auth
account include                         common-account
"""

DEBCONF_ENV = {
    "DEBIAN_FRONTEND": "noninteractive",
    "PATH": os.environ.get("PATH", "/usr/sbin:/usr/bin:/sbin:/bin"),
}


def module_dir(root: Root = Root("/")) -> str:
    present = howdy.pam_module_path(root)
    if present:
        return os.path.dirname(root.p(present))
    return "/lib/x86_64-linux-gnu/security"


def profile_text(root: Root = Root("/")) -> str:
    return PROFILE_TEMPLATE.format(module=os.path.join(module_dir(root), "pam_howdy.so"))


def enabled_in(text: str) -> bool:
    return "pam_howdy" in text


def password_fallback_in(text: str) -> bool:
    """A working PAM stack still reaches pam_unix after the face module."""
    return "pam_unix" in text


def is_enabled(root: Root = Root("/")) -> bool:
    return enabled_in(read_text(root.p(COMMON_AUTH)))


def password_fallback_intact(root: Root = Root("/")) -> bool:
    return password_fallback_in(read_text(root.p(COMMON_AUTH)))


def capabilities() -> dict[str, bool]:
    """What this pam-auth-update can do (Ubuntu 23.04+ has --enable/--disable)."""
    script = read_text(PAM_AUTH_UPDATE)
    return {
        "present": bool(script),
        "enable": "--enable" in script,
        "disable": "--disable" in script,
    }


def backup_common_auth(root: Root = Root("/")) -> str:
    source = root.p(COMMON_AUTH)
    directory = root.p(BACKUP_DIR)
    os.makedirs(directory, mode=0o700, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    target = os.path.join(directory, f"common-auth.{stamp}")
    shutil.copy2(source, target)
    latest = os.path.join(directory, "common-auth.latest")
    shutil.copy2(source, latest)
    return target


def latest_backup(root: Root = Root("/")) -> str:
    latest = root.p(os.path.join(BACKUP_DIR, "common-auth.latest"))
    return latest if os.path.exists(latest) else ""


def write_profile(root: Root = Root("/")) -> str:
    path = root.p(PROFILE)
    write_file(path, profile_text(root), mode=0o644)
    return path


def enable(root: Root = Root("/")) -> tuple[bool, list[str]]:
    """Register the profile and activate it for every PAM service."""
    messages: list[str] = []
    module = howdy.pam_module_path(root)
    if not module:
        return False, ["pam_howdy.so is not installed; run install first"]
    caps = capabilities()
    if not caps["enable"]:
        return False, ["this pam-auth-update has no --enable; update libpam-runtime"]

    saved = backup_common_auth(root)
    messages.append(f"backed up {COMMON_AUTH} -> {saved}")
    write_profile(root)
    messages.append(f"wrote {PROFILE}")

    code, out, err = run_ok([PAM_AUTH_UPDATE, "--enable", "howdy"], timeout=180, env=DEBCONF_ENV)
    if code != 0:
        _restore(saved, root)
        detail = (err or out).strip().splitlines()
        return False, messages + [f"pam-auth-update failed: {detail[-1] if detail else code}",
                                  "restored the previous common-auth"]

    if not is_enabled(root):
        _restore(saved, root)
        return False, messages + ["pam_howdy did not appear in common-auth", "restored the previous common-auth"]
    if not password_fallback_intact(root):
        _restore(saved, root)
        return False, messages + [
            "common-auth lost pam_unix, which would remove password login",
            "restored the previous common-auth",
        ]

    messages.append("common-auth now runs pam_howdy, then pam_unix as the fallback")
    return True, messages


def disable(root: Root = Root("/")) -> tuple[bool, list[str]]:
    messages: list[str] = []
    caps = capabilities()
    if not caps["disable"]:
        return False, ["this pam-auth-update has no --disable; update libpam-runtime"]
    if not is_enabled(root):
        return True, ["face authentication is already off"]

    backup_common_auth(root)
    code, out, err = run_ok([PAM_AUTH_UPDATE, "--disable", "howdy"], timeout=180, env=DEBCONF_ENV)
    if code != 0:
        detail = (err or out).strip().splitlines()
        return False, [f"pam-auth-update failed: {detail[-1] if detail else code}"]

    if is_enabled(root):
        return False, ["pam_howdy is still in common-auth; run restore to use the backup"]
    messages.append("password authentication is the only method again")
    return True, messages


def _restore(backup_path: str, root: Root) -> None:
    if backup_path and os.path.exists(backup_path):
        shutil.copy2(backup_path, root.p(COMMON_AUTH))


def restore(root: Root = Root("/")) -> tuple[bool, list[str]]:
    latest = latest_backup(root)
    if not latest:
        return False, [f"no backup in {BACKUP_DIR}; nothing to restore"]
    shutil.copy2(latest, root.p(COMMON_AUTH))
    return True, [f"restored {COMMON_AUTH} from {latest}"]


def scratch_service_text(root: Root = Root("/")) -> str:
    """A throwaway stack: face first, then the normal password path."""
    return SCRATCH_TEMPLATE.format(module=os.path.join(module_dir(root), "pam_howdy.so"))


def write_scratch_service(root: Root = Root("/")) -> str:
    path = root.p(SCRATCH_SERVICE)
    write_file(path, scratch_service_text(root), mode=0o644)
    return path


def remove_scratch_service(root: Root = Root("/")) -> None:
    try:
        os.unlink(root.p(SCRATCH_SERVICE))
    except FileNotFoundError:
        pass


def stack_summary(root: Root = Root("/")) -> list[str]:
    """The auth lines that matter, in order."""
    lines = []
    for line in read_text(root.p(COMMON_AUTH)).splitlines():
        stripped = line.strip()
        if stripped.startswith("auth") and not stripped.startswith("auth\t#"):
            lines.append(stripped)
    return lines
