"""The install path that actually works on Ubuntu 26.04 / Python 3.14.

Facts this plan is built on (checked in December 2026):

* `howdy` is not in the Ubuntu 26.04 archive, and the `ppa:boltgolt/howdy`
  series Howdy's README points at does not serve 26.04.
* There is no `python3-dlib` in the archive, and system pip is PEP 668
  managed, so dlib has to be built inside a root-owned venv.
* Howdy 3.x builds a C++ PAM module with meson, so `libpam0g-dev`, `libinih-dev`
  and `libevdev-dev` are build dependencies (no `pam_python.so` anywhere).
* Python 3.14 is the only system Python, so `-Dpython_path` must point at the
  venv that has dlib, or every authentication attempt fails on import.

Nothing here runs without `--apply`, and every step is idempotent: a re-run
after a failure picks up where it stopped.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from typing import Callable

from . import hardware, howdy
from .common import Root, dim, heading, note, run_ok, say, which, write_file

APT_PACKAGES = [
    "git",
    "curl",
    "build-essential",
    "cmake",
    "pkg-config",
    "meson",
    "ninja-build",
    "python3-dev",
    "python3-venv",
    "python3-numpy",
    "python3-opencv",
    "libpam0g-dev",
    "libinih-dev",
    "libevdev-dev",
    "v4l-utils",
    "pamtester",
]

HOWDY_REPO = "https://github.com/boltgolt/howdy.git"
# The clone has two projects in it (howdy/ and howdy-gtk/); the meson project
# we build is the one in howdy/.
MESON_SRC = os.path.join(howdy.SOURCE, "howdy")
BUILD_DIR = os.path.join(MESON_SRC, "build")
DLIB_MODELS = (
    "dlib_face_recognition_resnet_model_v1.dat",
    "mmod_human_face_detector.dat",
    "shape_predictor_5_face_landmarks.dat",
)

POLKIT_OVERRIDE = """# Written by face-unlock: polkit authentication helpers run in a sandbox
# that hides /dev/video*, which stops Howdy inside GUI privilege dialogs.
[Service]
PrivateDevices=no
DeviceAllow=char-video4linux rw
DeviceAllow=/dev/uinput rw
"""


@dataclass
class Step:
    title: str
    commands: list[list[str]] = field(default_factory=list)
    explanation: str = ""
    func: Callable[[], bool] | None = None
    env: dict[str, str] | None = None
    cwd: str | None = None


def dependencies() -> list[str]:
    return list(APT_PACKAGES)


def venv_command() -> list[str]:
    return ["python3", "-m", "venv", "--system-site-packages", howdy.VENV]


def meson_setup_command() -> list[str]:
    """Absolute paths, so the build never depends on the caller's cwd.

    `--reconfigure` is used when a build directory already exists, so a second
    run after a failure continues instead of erroring out.
    """
    command = ["meson", "setup"]
    if os.path.isdir(os.path.join(BUILD_DIR, "meson-private")):
        command.append("--reconfigure")
    return command + [
        BUILD_DIR,
        MESON_SRC,
        "--prefix=/usr",
        f"-Dpython_path={howdy.VENV_PY}",
        "-Dinstall_pam_config=false",
    ]


def plan(camera_path: str, root: Root = Root("/")) -> list[Step]:
    """The ordered recipe, independent of the current machine state."""
    steps: list[Step] = [
        Step(
            title="Install build and runtime packages",
            explanation="meson/ninja/PAM headers to build the module; OpenCV+NumPy "
            "from apt so the venv can see them; pamtester to verify safely.",
            commands=[
                ["apt-get", "update"],
                ["apt-get", "install", "-y", *APT_PACKAGES],
            ],
            env={"DEBIAN_FRONTEND": "noninteractive"},
        ),
        Step(
            title="Create a root venv and build dlib in it",
            explanation="No python3-dlib in the archive and pip is PEP 668 managed. "
            "dlib builds from source here; expect a few minutes at 100% CPU.",
            commands=[
                venv_command(),
                [os.path.join(howdy.VENV, "bin", "pip"), "install", "--upgrade", "pip"],
                [os.path.join(howdy.VENV, "bin", "pip"), "install", "dlib"],
                # Installed is not the same as importable on a new Python; prove
                # it here rather than at the login screen.
                [howdy.VENV_PY, "-c",
                 "import dlib, cv2; print('dlib', dlib.__version__, '| cv2', cv2.__version__)"],
            ],
        ),
        Step(
            title="Fetch Howdy 3.x",
            explanation=f"Shallow clone into {howdy.SOURCE}; the PPA is not usable on 26.04.",
            func=fetch_source,
        ),
        Step(
            title="Build and install Howdy",
            explanation="Compiles pam_howdy.so and installs the CLI/config to /usr. "
            "-Dpython_path makes the PAM module use the venv that has dlib.",
            commands=[
                meson_setup_command(),
                ["meson", "compile", "-C", BUILD_DIR],
                ["meson", "install", "-C", BUILD_DIR],
            ],
        ),
        Step(
            title="Install the dlib face models",
            explanation="Three models (~33 MB) downloaded from davisking/dlib-models.",
            func=install_models,
        ),
        Step(
            title="Point Howdy at this camera and give it time",
            explanation="A laptop camera needs a moment to settle exposure; the "
            "default 4 s timeout is often too short.",
            func=lambda: tune(root, camera_path),
        ),
        Step(
            title="Unhide the camera from polkit auth helpers",
            explanation="polkit's helper is sandboxed with PrivateDevices=yes, so "
            "face auth in GUI password dialogs cannot see /dev/video*.",
            func=polkit_override,
        ),
    ]
    return steps


def fetch_source() -> bool:
    if os.path.isdir(os.path.join(howdy.SOURCE, ".git")):
        say(dim(f"updating {howdy.SOURCE}"))
        code, out, err = run_ok(["git", "-C", howdy.SOURCE, "pull", "--ff-only"], timeout=300)
    else:
        os.makedirs(os.path.dirname(howdy.SOURCE), exist_ok=True)
        code, out, err = run_ok(
            ["git", "clone", "--depth", "1", HOWDY_REPO, howdy.SOURCE], timeout=300
        )
    if code != 0:
        say((err or out).strip())
    return code == 0


def install_models() -> bool:
    target = howdy.DLIB_DATA
    os.makedirs(target, exist_ok=True)
    missing = [name for name in DLIB_MODELS if not os.path.exists(os.path.join(target, name))]
    if not missing:
        say(dim(f"models already present in {target}"))
        return True
    script = os.path.join(MESON_SRC, "src", "dlib-data", "install.sh")
    if not os.path.exists(script):
        say(f"{script} not found")
        return False
    code, out, err = run_ok(["bash", script], cwd=target, timeout=900)
    if code != 0:
        say((err or out).strip())
    return code == 0


def tune(root: Root, camera_path: str) -> bool:
    if not os.path.exists(root.p(howdy.CONFIG)):
        say(f"{howdy.CONFIG} does not exist yet; the build step installs it")
        return False
    os.makedirs(root.p(howdy.MODELS), mode=0o700, exist_ok=True)
    changed = howdy.apply_tuning(root, camera_path)
    for line in changed:
        say(f"  config: {line}")
    if not changed:
        say(dim("config already tuned"))
    return True


def polkit_override(root: Root = Root("/")) -> bool:
    if os.path.exists(root.p(howdy.POLKIT_OVERRIDE)):
        say(dim("polkit override already present"))
    else:
        write_file(howdy.POLKIT_OVERRIDE, POLKIT_OVERRIDE)
        say(f"wrote {howdy.POLKIT_OVERRIDE}")
    code, out, err = run_ok(["systemctl", "daemon-reload"], timeout=60)
    if code != 0:
        say(dim(f"systemctl daemon-reload: {(err or out).strip() or code}"))
    return True


def camera_path_for(report: hardware.CameraReport) -> str:
    camera = report.best_working_camera()
    return camera.stable_path() if camera else "none"


def show(steps: list[Step]) -> None:
    for number, step in enumerate(steps, 1):
        say(f"{number}. {step.title}")
        if step.explanation:
            note(step.explanation)
        for command in step.commands:
            say(dim("     + " + " ".join(command)))


def execute(steps: list[Step]) -> int:
    for number, step in enumerate(steps, 1):
        heading(f"{number}/{len(steps)}  {step.title}")
        if step.explanation:
            note(step.explanation)
        env = dict(os.environ)
        if step.env:
            env.update(step.env)
        for command in step.commands:
            say(dim("+ " + " ".join(command)))
            code, out, err = run_ok(command, cwd=step.cwd, env=env, timeout=1800)
            if out.strip():
                print(out.rstrip())
            if code != 0:
                say((err or "").rstrip())
                say(f"step failed: {' '.join(command)}")
                return code
        if step.func and not step.func():
            say(f"step failed: {step.title}")
            return 1
    return 0


def next_steps(user: str, dark: bool) -> None:
    heading("What to do now")
    say("1. Enroll your face three times, at the distance you normally sit.")
    note("sudo ./face-unlock enroll 3")
    say("2. Prove the module works without touching your login yet.")
    note("sudo ./face-unlock test")
    say("3. Keep a root shell open, then enable it everywhere.")
    note("sudo -i          (leave this open in window 2)")
    note("sudo ./face-unlock enable")
    say("4. Then try the real thing.")
    note("sudo -k; sudo -v")
    if not dark:
        say()
        say("This machine has no IR camera, so the room needs light. Adding a")
        say("Windows Hello IR camera gets you face auth in the dark.")
    say()
    say("To undo everything:  sudo ./face-unlock disable")


def preflight(report: hardware.CameraReport) -> list[str]:
    problems: list[str] = []
    if not report.has_any:
        problems.append("no /dev/video* device; there is nothing to enroll with")
    if not which("apt-get"):
        problems.append("apt-get not found; this installer targets Debian/Ubuntu")
    free = shutil.disk_usage("/").free / 1e9 if os.path.exists("/") else 0
    if free and free < 5:
        problems.append(f"only {free:.1f} GB free on /; dlib and the models need ~3 GB")
    return problems
