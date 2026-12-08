"""Command line interface for face-unlock."""

from __future__ import annotations

import argparse
import shutil
import sys

from . import (
    __version__,
    doctor as doctor_mod,
    hardware,
    howdy,
    installer,
    keyboard,
    liveness,
    pam,
    selftest,
)
from .common import Root, bold, dim, error, heading, note, require_root, run_live, say, warn


def _root(args) -> Root:
    return Root(getattr(args, "root", "/") or "/")


def _user() -> str:
    import os

    return os.environ.get("SUDO_USER") or os.environ.get("USER") or ""


# --------------------------------------------------------------------------
# doctor / status / ir
# --------------------------------------------------------------------------


def cmd_liveness(args) -> int:
    root = _root(args)
    action = args.action

    if action == "status":
        info = liveness.status(root)
        print(f"model      {'68-point landmarks present' if info['model'] else 'missing'}")
        print(f"stamp      {'eyes installed' if info['stamp'] else 'not installed'}")
        print(f"enabled    {'yes' if info['enabled'] else 'no'}")
        print(f"rules      {', '.join(info['rules']) or 'none'}")
        print()
        print(liveness.summary(root))
        return 0 if info["enabled"] and info["stamp"] and info["model"] else 1

    if not require_root(f"liveness {action}", "Changing Howdy's liveness checks"):
        return 1
    ok, messages = (liveness.enable(root) if action == "on" else liveness.disable(root))
    for message in messages:
        say(f"  {message}")
    if not ok:
        return 1
    if action == "on":
        say()
        say("Closed eyes no longer authenticate: the face is matched, then the")
        say("eyes stamp refuses to confirm and the password prompt appears.")
        note("Tune with ear_threshold: raise it if you wear glasses and get refused.")
        note("Verify with: sudo howdy test   (then look away / close your eyes)")
    return 0


def cmd_doctor(args) -> int:
    root = _root(args)
    report = doctor_mod.audit(root)
    say(bold("face-unlock doctor") + dim(f" — {howdy.CONFIG} · {pam.COMMON_AUTH}"))
    doctor_mod.render(report)

    cameras = hardware.cameras()
    state = howdy.state(root)
    if not cameras.cameras:
        return 2
    live = state.installed and state.model_count > 0 and pam.is_enabled(root)
    return 0 if live else 1


def cmd_status(args) -> int:
    root = _root(args)
    state = howdy.state(root)
    cameras = hardware.cameras()
    ir = cameras.ir.verdict if cameras.ir else "unknown"
    camera = cameras.best_working_camera()

    print(f"howdy      {state.version or 'not installed'}")
    print(f"camera     {camera.product if camera else 'none'} ({ir} IR)")
    if state.models_readable:
        detail = ", ".join(f"{u}:{n}" for u, n in state.models.items()) or "none"
        print(f"models     {state.model_count} ({detail})")
    else:
        print("models     unknown (/etc/howdy/models is root-only; run with sudo)")
    print(f"pam        {'face + password' if pam.is_enabled(root) else 'password only'}")
    if state.installed and state.settings:
        print(f"device     {state.settings.get('device_path', 'none')} "
              f"timeout {state.settings.get('timeout', '?')}s")
    return 0


def cmd_ir(args) -> int:
    cameras = hardware.cameras()
    heading("Video devices")
    if not cameras.cameras:
        error("no /dev/video* nodes found")
        return 2
    for camera in cameras.cameras:
        print(f"  {camera.node}  {camera.card or 'unknown'}  "
              f"{':'.join(p for p in (camera.vendor_id, camera.model_id) if p) or 'usb?'}")
        note(f"index {camera.index} · interface {camera.usb_interface or '?'} · "
             f"formats {', '.join(camera.formats) or 'none (metadata node)'}")
        if camera.error:
            note(f"not readable as {_user()}: {camera.error}")
        if camera.by_id:
            note("stable path: " + camera.stable_path())

    heading("Infrared")
    ir = cameras.ir
    print(f"  {ir.verdict:<8}{ir.reason}")
    if ir.verdict != "yes":
        note("Face unlock on this machine needs ambient light. A Windows Hello")
        note("IR camera exposes a mono (GREY) node and works in the dark.")
    return 0 if ir.verdict == "yes" else 1


# --------------------------------------------------------------------------
# install / enable / disable / restore
# --------------------------------------------------------------------------


def cmd_install(args) -> int:
    root = _root(args)
    cameras = hardware.cameras()
    camera_path = installer.camera_path_for(cameras)
    steps = installer.plan(camera_path, root)

    if not args.apply:
        say(bold("Face unlock install plan") + dim(f" (dry run, camera {camera_path})"))
        installer.show(steps)
        say()
        say("This machine has " + ("an IR camera" if hardware.dark_capable(cameras)
                                   else "no IR camera: results will need light"))
        problems = installer.preflight(cameras)
        for problem in problems:
            warn(problem)
        say()
        say("Run for real:  " + bold("sudo ./face-unlock install --apply"))
        return 0

    if not require_root("install --apply", "Installing Howdy"):
        return 1
    problems = installer.preflight(cameras)
    for problem in problems:
        error(problem)
    if problems:
        return 1

    code = installer.execute(steps)
    if code != 0:
        error("install stopped; the system is unchanged apart from completed steps")
        return code
    installer.next_steps(_user(), hardware.dark_capable(cameras))
    return 0


def cmd_enable(args) -> int:
    root = _root(args)
    if not require_root("enable", "Wiring face authentication into PAM"):
        return 1
    state = howdy.state(root)
    if not state.installed:
        error("Howdy is not installed; run sudo ./face-unlock install --apply")
        return 1
    if not state.model_count:
        warn("no face is enrolled yet; enabling now only adds a timeout to logins")

    enabled, messages = pam.enable(root)
    for message in messages:
        say(f"  {message}")
    if not enabled:
        return 1

    heading("PAM stack now")
    for line in pam.stack_summary(root):
        note(line.replace("\t", " "))
    say()
    say("Try it in a scratch service first:  " + bold("./face-unlock test"))
    return 0


def cmd_disable(args) -> int:
    root = _root(args)
    if not require_root("disable", "Removing face authentication from PAM"):
        return 1
    done, messages = pam.disable(root)
    for message in messages:
        say(f"  {message}")
    pam.remove_scratch_service(root)
    return 0 if done else 1


def cmd_restore(args) -> int:
    root = _root(args)
    if not require_root("restore", "Restoring the PAM configuration"):
        return 1
    done, messages = pam.restore(root)
    for message in messages:
        say(f"  {message}")
    if not done:
        note("Nothing was changed.")
        return 1
    say(dim("Face authentication is out of the stack; password login is back."))
    return 0


# --------------------------------------------------------------------------
# enroll / test
# --------------------------------------------------------------------------


def cmd_enroll(args) -> int:
    root = _root(args)
    if not require_root(f"enroll {args.count}", "Writing a face model into /etc/howdy/models"):
        return 1
    state = howdy.state(root)
    binary = state.cli if state.installed and shutil.which(state.cli) else shutil.which("howdy")
    if not binary:
        error("howdy is not installed; run sudo ./face-unlock install --apply")
        return 1
    if not state.dlib_data:
        warn("dlib models are missing; enrollment will fail until they are installed")
    cameras = hardware.cameras()
    if not cameras.has_any:
        error("no camera found")
        return 1
    if not hardware.dark_capable(cameras):
        warn("no IR camera: sit in decent light, or enrollment measures a noisy image")

    say(bold(f"Enrolling {args.count} models for {_user()}"))
    note("Look at the camera, normal posture, the distance you actually sit at.")
    for run in range(1, args.count + 1):
        say()
        say(bold(f"model {run}/{args.count}"))
        keyboard.scanning()
        code = run_live([binary, "-U", _user(), "add"])
        if code == 0:
            keyboard.success()
        else:
            keyboard.failure()
        if code != 0:
            error(f"howdy add exited with {code}")
            return code
    after = howdy.state(root)
    say()
    say(f"  {after.model_count} model(s) stored in {howdy.MODELS}")
    note("More models, taken with and without glasses, make a timeout less likely.")
    return 0


def cmd_test(args) -> int:
    root = _root(args)
    if not require_root("test", "Writing a temporary PAM service"):
        return 1
    if not howdy.pam_module_path(root):
        error("pam_howdy.so is not installed; run sudo ./face-unlock install --apply")
        return 1
    if not shutil.which("pamtester"):
        error("pamtester is missing; install it with: sudo apt install pamtester")
        return 1

    service = pam.write_scratch_service(root)
    say(bold("Testing face auth through a throwaway PAM service"))
    note(f"{service}: pam_howdy, then your normal password stack")
    note("your real login/sudo files are untouched")
    note("Look at the camera. If the face is not recognised, type your password.")
    say()
    keyboard.scanning()
    code = run_live(["pamtester", "face-unlock-test", _user(), "authenticate"])
    say()
    if code == 0:
        keyboard.success()
        say("  authenticated")
        note("Now try the real thing: sudo -k; sudo -v")
    else:
        keyboard.failure()
        say("  not authenticated")
        note("Check: sudo howdy test   (camera, detection, comparison)")
        note("Check: tail -n 20 /var/log/auth.log")
    pam.remove_scratch_service(root)
    return code


# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="face-unlock",
        description="Face authentication for this laptop, built on Howdy.",
        epilog="Start with:  ./face-unlock doctor",
    )
    parser.add_argument("--root", default="/", help=argparse.SUPPRESS)
    parser.add_argument("--version", action="version", version=f"face-unlock {__version__}")
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("doctor", help="audit hardware, Howdy, and PAM").set_defaults(func=cmd_doctor)
    sub.add_parser("status", help="one-line state summary").set_defaults(func=cmd_status)
    sub.add_parser("ir", help="camera and IR capability detail").set_defaults(func=cmd_ir)

    install = sub.add_parser("install", help="install Howdy (dry run unless --apply)")
    install.add_argument("--apply", action="store_true", help="actually change the system (root)")
    install.set_defaults(func=cmd_install)

    sub.add_parser("enable", help="enable face auth for every PAM service").set_defaults(func=cmd_enable)
    sub.add_parser("disable", help="return to password-only authentication").set_defaults(func=cmd_disable)
    sub.add_parser("restore", help="restore the backed-up common-auth").set_defaults(func=cmd_restore)

    enroll = sub.add_parser("enroll", help="record face models")
    enroll.add_argument("count", nargs="?", type=int, default=3, help="how many models (default 3)")
    enroll.set_defaults(func=cmd_enroll)

    liveness_cmd = sub.add_parser("liveness", help="require open eyes (block photo/closed-eye unlocks)")
    liveness_cmd.add_argument("action", nargs="?", choices=["status", "on", "off"], default="status")
    liveness_cmd.set_defaults(func=cmd_liveness)

    sub.add_parser("test", help="verify through a scratch PAM service").set_defaults(func=cmd_test)
    sub.add_parser("selftest", help="offline checks of this tool").set_defaults(func=lambda a: selftest.run())
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "command", None):
        parser.print_help()
        return 0
    return args.func(args)
