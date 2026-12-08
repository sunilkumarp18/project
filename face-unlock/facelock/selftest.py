"""Offline checks: no root, no camera, no Howdy installed.

These exercise the parts that are easy to get wrong — the PAM profile text,
comment-preserving config edits, model counting, IR heuristics — against a
temporary root so nothing on the system is touched.
"""

from __future__ import annotations

import os
import tempfile

from . import howdy, installer, keyboard, liveness, pam, v4l2
from .common import Root, bold, dim, heading, say, write_file

STAMP_CONFIG = """[rubberstamps]
# Enable specific extra checks after the user has been recognised
enabled = false

stamp_rules =
\tnod\t\t5s\t\tfailsafe     min_distance=12

[debug]
end_report = false
"""

SAMPLE_CONFIG = """# Howdy config file
[core]
# Print that face detection is being attempted
detection_notice = false

[video]
# The certainty of the detected face belonging to the user of the account
certainty = 3.5
timeout = 4

# The path of the device to capture frames from
device_path = none

[snapshots]
save_failed = false
"""


class Checks:
    def __init__(self) -> None:
        self.passed = 0
        self.failed = 0

    def check(self, name: str, condition: bool, detail: str = "") -> None:
        if condition:
            self.passed += 1
            say(f"  ok    {name}")
        else:
            self.failed += 1
            say(f"  fail  {name}" + (f"  {dim(detail)}" if detail else ""))


def run() -> int:
    checks = Checks()
    heading("PAM profile")
    profile = pam.profile_text(Root("/"))
    checks.check("names the compiled module", "pam_howdy.so" in profile, profile)
    checks.check("no legacy pam_python", "pam_python" not in profile)
    checks.check("falls through instead of denying", "[success=end default=ignore]" in profile)
    checks.check("Auth line is tab-indented", "\n\t[" in profile)
    checks.check("priority beats the default stack", "Priority: 512" in profile)
    checks.check("enable detection", pam.enabled_in("auth [success=end default=ignore] pam_howdy.so"))
    checks.check("plain unix stack is not 'enabled'", not pam.enabled_in("auth required pam_unix.so"))
    checks.check("password fallback detected", pam.password_fallback_in("auth [success=1 default=ignore] pam_unix.so"))
    scratch = pam.scratch_service_text(Root("/"))
    checks.check("scratch service runs the module", "pam_howdy.so" in scratch, scratch)
    checks.check("scratch service falls back to passwords", "auth    include                         common-auth" in scratch)

    heading("Keyboard feedback")
    checks.check(
        "the face event line",
        keyboard.line("scanning") == "event face scanning",
    )
    checks.check(
        "an absent dashboard socket is silent",
        keyboard.send("success", path=f"/tmp/kbd-no-daemon-{os.getpid()}") is False,
    )

    heading("Config editing")
    with tempfile.TemporaryDirectory() as tmp:
        root = Root(tmp)
        write_file(root.p(howdy.CONFIG), SAMPLE_CONFIG)
        changed = howdy.set_option(root, "video", "device_path", "/dev/video0")
        text = open(root.p(howdy.CONFIG), encoding="utf-8").read()
        checks.check("device_path updated", changed and "device_path = /dev/video0" in text, text)
        checks.check("certainty untouched", "certainty = 3.5" in text)
        checks.check("comments preserved", "# The path of the device" in text)
        checks.check("section order preserved", text.index("[video]") < text.index("[snapshots]"))
        checks.check("backup written", os.path.exists(root.p(howdy.CONFIG) + howdy.BACKUP_SUFFIX))
        again = howdy.set_option(root, "video", "device_path", "/dev/video0")
        checks.check("idempotent", again is False)
        inserted = howdy.set_option(root, "video", "max_height", "320")
        text = open(root.p(howdy.CONFIG), encoding="utf-8").read()
        checks.check("missing key inserted into its section", inserted and "max_height = 320" in text)
        checks.check(
            "inserted before the next section",
            text.index("max_height = 320") < text.index("[snapshots]"),
        )
        checks.check("unknown section is a no-op", howdy.set_option(root, "nope", "x", "1") is False)

    heading("Enrollment counting")
    with tempfile.TemporaryDirectory() as tmp:
        root = Root(tmp)
        models = root.p(howdy.MODELS)
        os.makedirs(os.path.join(models, "sunil"), exist_ok=True)
        for n in range(3):
            write_file(os.path.join(models, "sunil", f"{n}.dat"), "x")
        os.makedirs(os.path.join(models, "other"), exist_ok=True)
        counts = howdy.count_models(root)
        checks.check("three models found", counts.get("sunil") == 3, str(counts))
        checks.check("empty user counted as zero", counts.get("other") == 0)

    heading("Infrared heuristics")
    rgb = v4l2.Camera(node="/dev/video0", card="HD User Facing", formats=["MJPG", "YUYV"],
                      vendor_id="0408", model_id="a061")
    mono = v4l2.Camera(node="/dev/video2", card="IR Camera", formats=["GREY"],
                       vendor_id="056e", model_id="701e")
    mixed = v4l2.Camera(node="/dev/video4", card="Windows Hello", formats=["YUYV", "GREY"])
    blind = v4l2.Camera(node="/dev/video9", card="", formats=[], error="permission denied to this user")

    verdict = v4l2.assess_ir([rgb], [])
    checks.check("colour-only camera is not IR", verdict.verdict == "no", verdict.reason)
    verdict = v4l2.assess_ir([mono], [])
    checks.check("GREY node is IR", verdict.verdict == "yes" and verdict.ir_nodes == ["/dev/video2"])
    verdict = v4l2.assess_ir([mixed], [])
    checks.check("mixed formats still count as IR", verdict.verdict == "yes", verdict.reason)
    verdict = v4l2.assess_ir([blind], [])
    checks.check("unreadable node is unknown", verdict.verdict == "unknown", verdict.reason)
    verdict = v4l2.assess_ir([rgb], ["platform::ir_led"])
    checks.check("IR emitter LED implies IR", verdict.verdict == "yes", verdict.reason)
    checks.check("mono-only means no colour", not mono.colour_formats)

    heading("Liveness stamp")
    stamp_source = open(liveness.SOURCE, encoding="utf-8").read()
    checks.check("class name matches the file name", "class eyes(RubberStamp)" in stamp_source)
    checks.check("uses the 68-point model", "shape_predictor_68_face_landmarks" in stamp_source)
    checks.check("measures both eyes", "_ear(shape, 36)" in stamp_source and "_ear(shape, 42)" in stamp_source)
    checks.check("an exception denies instead of skipping",
                 "except Exception" in stamp_source and 'return not self.options["failsafe"]' in stamp_source)
    import re as _re
    parsed = _re.search(r"^(\w+)\s+([\w\.]+)\s+([a-z]+)(.*)?$", liveness.RULE, _re.IGNORECASE)
    checks.check("rule matches Howdy's parser", bool(parsed) and parsed.group(1) == "eyes", liveness.RULE)
    # Howdy's strict token is `failsafe` (it denies on timeout); faildeadly allows.
    checks.check("rule fails closed", bool(parsed) and parsed.group(3) == "failsafe")

    with tempfile.TemporaryDirectory() as tmp:
        root = Root(tmp)
        write_file(root.p(howdy.CONFIG), STAMP_CONFIG)
        changed = howdy.set_stamp_rules(root, [liveness.RULE])
        text = open(root.p(howdy.CONFIG), encoding="utf-8").read()
        checks.check("stamp_rules replaced", changed and liveness.RULE in text, text)
        checks.check("old rule removed", "min_distance=12" not in text)
        checks.check("later sections preserved", "[debug]" in text and "end_report = false" in text)
        checks.check("rule is tab-indented", "\t" + liveness.RULE in text)
        checks.check("rule read back", howdy.read_stamp_rules(root) == [liveness.RULE])
        checks.check("stamp_rules edit is idempotent", howdy.set_stamp_rules(root, [liveness.RULE]) is False)
        checks.check("liveness reported off by default",
                     liveness.status(root)["enabled"] is False)
        howdy.set_option(root, "rubberstamps", "enabled", "true")
        checks.check("liveness switches on", liveness.status(root)["enabled"] is True)

    heading("Install plan")
    steps = installer.plan("/dev/video0")
    flat = [" ".join(command) for step in steps for command in step.commands]
    joined = " ".join(flat)
    checks.check("installs meson and PAM headers", "meson" in joined and "libpam0g-dev" in joined)
    checks.check("no pam_python anywhere", "pam_python" not in joined)
    checks.check("venv is system-site-packages", "--system-site-packages" in joined)
    checks.check("builds dlib in the venv", "pip install dlib" in joined)
    checks.check("PAM module gets the venv python", f"-Dpython_path={howdy.VENV_PY}" in joined)
    checks.check("builds the howdy/ meson project, not the clone root",
                 f"{installer.MESON_SRC}/build" in joined and installer.MESON_SRC.endswith("/howdy"))
    checks.check("build paths are absolute",
                 "/opt/howdy-src/howdy/build /opt/howdy-src/howdy" in joined, joined)
    checks.check("dlib import is proved in the venv",
                 any("import dlib, cv2" in command for command in flat))
    checks.check("does not install Howdy's own pam profile", "-Dinstall_pam_config=false" in joined)
    checks.check("polkit override disables PrivateDevices", "PrivateDevices=no" in installer.POLKIT_OVERRIDE)
    checks.check("camera path is a stable by-id link",
                 v4l2.Camera(node="/dev/video0",
                             by_id=["/dev/v4l/by-id/usb-X-video-index0"]).stable_path()
                 == "/dev/v4l/by-id/usb-X-video-index0")

    heading("Install steps run")
    with tempfile.TemporaryDirectory() as tmp:
        root = Root(tmp)
        write_file(root.p(howdy.CONFIG), SAMPLE_CONFIG)
        tuned = installer.tune(root, "/dev/v4l/by-id/usb-X-video-index0")
        text = open(root.p(howdy.CONFIG), encoding="utf-8").read()
        checks.check("tuning points Howdy at the camera",
                     tuned and "device_path = /dev/v4l/by-id/usb-X-video-index0" in text, text)
        checks.check("tuning extends the timeout", "timeout = 6" in text)
        checks.check("tuning keeps the default certainty", "certainty = 3.5" in text)
        checks.check("tuning is idempotent", not howdy.set_option(
            root, "video", "device_path", "/dev/v4l/by-id/usb-X-video-index0"))

    print()
    if checks.failed:
        say(bold(f"{checks.failed} failed, {checks.passed} passed"))
        return 1
    say(bold(f"all {checks.passed} checks passed"))
    return 0
