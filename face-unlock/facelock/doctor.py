"""The audit: what this machine can do, and what is still missing."""

from __future__ import annotations

import os

from . import hardware, howdy, liveness, pam
from .common import Root, bold, dim, read_text, say

TICK = "ok  "
CROSS = "fail"
WARN = "warn"
UNKNOWN = "?   "


class Report:
    """Collected output, rendered in order once the audit is complete."""

    def __init__(self) -> None:
        self.entries: list[tuple] = []
        self.verdicts: list[tuple[str, str]] = []

    def section(self, title: str) -> None:
        self.entries.append(("section", title))

    def item(self, status: str, label: str, message: str = "") -> None:
        self.entries.append(("item", status, label, message))

    def verdict(self, status: str, message: str) -> None:
        self.verdicts.append((status, message))

    def failed(self) -> bool:
        return any(status == "fail" for status, _ in self.verdicts)


def _tag(status: str) -> str:
    return {"ok": TICK, "warn": WARN, "fail": CROSS}.get(status, UNKNOWN)


def _format_formats(camera) -> str:
    if camera.formats:
        return ", ".join(camera.formats)
    if camera.error:
        return f"cannot open ({camera.error})"
    return "metadata node, no capture formats"


def audit(root: Root = Root("/")) -> Report:
    machine = hardware.machine()
    cameras = hardware.cameras()
    state = howdy.state(root)
    report = Report()

    report.section("Machine")
    report.item("ok", machine.dmi_product or "unknown model",
                " · ".join(part for part in (machine.dmi_board, machine.os_name) if part))
    report.item("ok", machine.kernel,
                f"{machine.session or 'no session'} · {machine.desktop or 'no desktop'}"
                + (f" · {machine.gdm}" if machine.gdm else ""))
    report.item("ok", f"python {machine.python}", f"user {machine.user}")

    report.section("Cameras")
    if not cameras.cameras:
        report.item("fail", "none", "no /dev/video* nodes")
    for camera in cameras.cameras:
        ident = ":".join(part for part in (camera.vendor_id, camera.model_id) if part)
        report.item(
            "warn" if camera.error else "ok",
            camera.node,
            f"{camera.card or 'unknown'} · {_format_formats(camera)} · {ident or 'usb?'}"
            + (f" · index {camera.index}" if camera.index else ""),
        )

    report.section("Infrared")
    ir = cameras.ir
    if ir is None:
        report.item("fail", "unknown", "could not assess")
    elif ir.verdict == "yes":
        report.item("ok", "IR camera", ir.reason)
    elif ir.verdict == "unknown":
        report.item("warn", "IR camera", ir.reason)
    else:
        report.item("fail", "no IR camera", ir.reason)

    report.section("Howdy")
    if state.installed:
        report.item("ok", state.version or "installed", state.pam_module)
    else:
        report.item("warn", "not installed", "run ./face-unlock install to see the plan")
    if state.venv:
        runtime = f"dlib {state.dlib_version}" if state.dlib_version else "dlib missing"
        report.item("ok" if state.dlib_version else "fail", "venv",
                    f"{howdy.VENV} · {runtime}"
                    + (f" · cv2 {state.cv2_version}" if state.cv2_version else ""))
    if state.dlib_data:
        report.item("ok", "dlib models", f"{len(state.dlib_data)}/3 in {howdy.DLIB_DATA}")
    if state.config_exists:
        report.item("ok", "config",
                    f"device_path = {state.settings.get('device_path', 'none')}"
                    f" · timeout = {state.settings.get('timeout', '?')}s")
    if state.gtk_present:
        report.item("warn", "howdy-gtk",
                    "crashes when spawned from sudo; remove it or expect an "
                    "'internal error' dialog")
    if state.installed:
        report.item("ok" if state.polkit_override else "warn", "polkit helper",
                    "camera allowed" if state.polkit_override
                    else "sandbox hides the camera from GUI password dialogs")

    report.section("Enrolled faces")
    if not state.models_readable:
        report.item("warn", "unknown", f"{howdy.MODELS} is root-only; run sudo ./face-unlock doctor")
    elif state.models:
        for user, count in sorted(state.models.items()):
            report.item("ok" if count else "warn", user, f"{count} model(s)")
    elif state.installed:
        report.item("warn", "none", "run: sudo ./face-unlock enroll 3")
    else:
        report.item("warn", "none", "nothing to enroll until Howdy is installed")

    report.section("Liveness")
    live = liveness.status(root)
    if live["enabled"] and live["stamp"] and live["model"] and live["strict"]:
        report.item("ok", "eyes open", ", ".join(live["rules"]) or "rule missing")
    else:
        report.item("warn", "not enforced", liveness.summary(root))

    report.section("PAM")
    caps = pam.capabilities()
    if not caps["present"]:
        report.item("fail", "pam-auth-update", "missing")
    elif not caps["enable"]:
        report.item("warn", "pam-auth-update", "no --enable support")
    if pam.is_enabled(root):
        report.item("ok", "face auth enabled", "pam_howdy is in common-auth")
    else:
        report.item("warn", "face auth off", "password only")
    if not pam.password_fallback_intact(root):
        report.item("fail", "password fallback", "pam_unix is missing from common-auth")
    if os.path.exists(root.p(pam.PROFILE)):
        report.item("ok", "profile", pam.PROFILE)
    else:
        report.item("warn", "profile", "not written yet")

    report.section("Session notes")
    for line in _recent_howdy_logs():
        report.item("ok", "auth.log", line)
    report.item("warn", "keyring",
                "a face login does not unlock the GNOME keyring; Chrome and "
                "friends may still ask for the password")
    if machine.session == "wayland":
        report.item("ok", "wayland", "Howdy runs inside PAM, so the display "
                    "server does not matter")

    _verdicts(report, cameras, state, root)
    return report


def _recent_howdy_logs(lines: int = 3) -> list[str]:
    text = read_text("/var/log/auth.log")
    hits = [line for line in text.splitlines() if "howdy" in line.lower()]
    return hits[-lines:]


def _verdicts(report: Report, cameras, state, root: Root) -> None:
    if not cameras.cameras:
        report.verdict("fail", "No camera at all — face unlock is not possible here.")
        return

    if cameras.ir and cameras.ir.verdict == "yes":
        report.verdict("ok", "IR camera present: face unlock will work in the dark.")
    else:
        report.verdict(
            "warn",
            "No IR camera: Howdy can only work in a lit room on this machine. "
            "Dark operation needs an external Windows Hello IR camera.",
        )

    if not state.installed:
        report.verdict("warn", "Howdy is not installed yet: ./face-unlock install shows the plan.")
    elif not state.model_count and not state.models_readable:
        report.verdict("warn", "Enrolled faces could not be checked without root: sudo ./face-unlock doctor")
    elif not state.model_count:
        report.verdict("warn", "Howdy is installed but no face is enrolled: sudo ./face-unlock enroll 3")
    elif not pam.is_enabled(root):
        report.verdict("warn", "Face models exist but PAM is still password-only: sudo ./face-unlock enable")
    else:
        report.verdict("ok", "Face authentication is live for login, unlock and sudo.")
        if not (liveness.status(root)["enabled"] and liveness.status(root)["stamp"]):
            report.verdict("warn", "Liveness is off: a closed-eyes or photo pose can still unlock. "
                          "Fix with: sudo ./face-unlock liveness on")


def render(report: Report) -> None:
    for entry in report.entries:
        if entry[0] == "section":
            title = entry[1]
            print()
            print(bold(title))
            print(dim("-" * len(title)))
            continue
        _, status, label, message = entry
        shown = _tag(status)
        tail = dim(message) if status != "fail" else message
        if message:
            print(f"  {shown}  {label:<15} {tail}")
        else:
            print(f"  {shown}  {label}")

    print()
    print(bold("Verdict"))
    print(dim("-------"))
    for status, message in report.verdicts:
        print(f"  {_tag(status)}  {message}")
    print()
