"""Liveness: stop face auth from accepting a closed-eyes (or photo) pose.

Howdy matches a face; it does not ask you to be awake. What it does provide is
a hook — "rubberstamps" — that runs after a successful match and can refuse the
authentication. This module installs an `eyes` stamp into Howdy's stamps
directory and switches the feature on.

The stamp needs dlib's 68-point landmark model, which Howdy does not ship (it
uses the 5-point one). It is downloaded here once, ~99 MB unpacked.
"""

from __future__ import annotations

import bz2
import os
import shutil
import urllib.request

from . import howdy
from .common import Root, dim, note, run_ok, say

MODEL_NAME = "shape_predictor_68_face_landmarks.dat"
MODEL_URL = (
    "https://github.com/davisking/dlib-models/raw/master/"
    "shape_predictor_68_face_landmarks.dat.bz2"
)
STAMP_NAME = "eyes"
# Howdy's `failsafe` token is the strict one: it denies when the stamp cannot
# confirm. `faildeadly` would allow on timeout, which is the hole we are closing.
RULE = "eyes  5s  failsafe  ear_threshold=0.20"

RUBBERSTAMPS = "/usr/lib/x86_64-linux-gnu/howdy/rubberstamps"
SOURCE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stamps", "eyes.py")


def model_path(root: Root = Root("/")) -> str:
    return root.p(howdy.STAMP_MODEL)


def model_present(root: Root = Root("/")) -> bool:
    path = model_path(root)
    return os.path.exists(path) and os.path.getsize(path) > 1_000_000


def stamp_dir(root: Root = Root("/")) -> str:
    return root.p(RUBBERSTAMPS)


def stamp_path(root: Root = Root("/")) -> str:
    return os.path.join(stamp_dir(root), STAMP_NAME + ".py")


def stamp_installed(root: Root = Root("/")) -> bool:
    return os.path.exists(stamp_path(root))


def enabled(root: Root = Root("/")) -> bool:
    return howdy.read_settings(root).get("enabled") == "true" and stamp_installed(root)


def rules(root: Root = Root("/")) -> list[str]:
    return howdy.read_stamp_rules(root)


def download_model(root: Root = Root("/")) -> bool:
    """Fetch and unpack the 68-point predictor, atomically."""
    target = model_path(root)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    archive = target + ".bz2"
    say(f"  downloading {MODEL_NAME} (~64 MB compressed)")
    try:
        with urllib.request.urlopen(MODEL_URL, timeout=60) as response, open(
            archive, "wb"
        ) as handle:
            total = int(response.headers.get("Content-Length") or 0)
            done = 0
            step = 10 * 1024 * 1024
            while True:
                chunk = response.read(1024 * 256)
                if not chunk:
                    break
                handle.write(chunk)
                done += len(chunk)
                if done // step != (done - len(chunk)) // step:
                    if total:
                        say(dim(f"    {done * 100 // total}% ({done // 1048576} MiB)"))
                    else:
                        say(dim(f"    {done // 1048576} MiB"))
    except Exception as error:  # noqa: BLE001 - network failures are reported
        print(f"  download failed: {error}")
        return False

    say("  unpacking")
    try:
        with bz2.BZ2File(archive) as source, open(target + ".tmp", "wb") as out:
            shutil.copyfileobj(source, out)
        os.replace(target + ".tmp", target)
    except Exception as error:  # noqa: BLE001
        print(f"  unpack failed: {error}")
        return False
    finally:
        try:
            os.unlink(archive)
        except OSError:
            pass
    return model_present(root)


def verify_model(root: Root = Root("/")) -> tuple[bool, str]:
    """Ask the venv that Howdy runs to actually load the predictor."""
    python = root.p(howdy.VENV_PY)
    if not os.path.exists(python):
        return False, f"{howdy.VENV_PY} missing"
    code = (
        "import dlib,sys; "
        f"dlib.shape_predictor({model_path(root)!r}); "
        "print('loaded')"
    )
    status, out, err = run_ok([python, "-c", code], timeout=120)
    if status != 0:
        return False, (err or out).strip().splitlines()[-1] if (err or out).strip() else "load failed"
    return True, out.strip()


def install_stamp(root: Root = Root("/")) -> bool:
    directory = stamp_dir(root)
    if not os.path.isdir(directory):
        say(f"  {RUBBERSTAMPS} not found; is Howdy installed?")
        return False
    shutil.copyfile(SOURCE, stamp_path(root))
    os.chmod(stamp_path(root), 0o644)
    return True


def enable(root: Root = Root("/")) -> tuple[bool, list[str]]:
    messages: list[str] = []
    if not model_present(root):
        say(f"  {MODEL_NAME} not found; downloading")
        if not download_model(root):
            return False, ["could not install the 68-point landmark model"]
        messages.append(f"installed {MODEL_NAME}")
    ok, detail = verify_model(root)
    if not ok:
        return False, messages + [f"the landmark model does not load: {detail}"]

    if not install_stamp(root):
        return False, messages + ["could not install the eyes stamp"]
    messages.append(f"installed {stamp_path(root)}")

    if howdy.set_option(root, "rubberstamps", "enabled", "true"):
        messages.append("rubberstamps enabled")
    if howdy.set_stamp_rules(root, [RULE]):
        messages.append(f"stamp_rules -> {RULE}")
    if not messages:
        messages.append("already configured")
    return True, messages


def disable(root: Root = Root("/")) -> tuple[bool, list[str]]:
    if howdy.set_option(root, "rubberstamps", "enabled", "false"):
        return True, ["rubberstamps disabled; the stamp stays on disk"]
    return True, ["rubberstamps were already disabled"]


def rule_is_strict(root: Root = Root("/")) -> bool:
    """True when the eyes rule is the denying (Howdy `failsafe`) kind."""
    for rule in rules(root):
        parts = rule.split()
        if parts and parts[0] == STAMP_NAME:
            return len(parts) > 2 and parts[2].lower() != "faildeadly"
    return False


def status(root: Root = Root("/")) -> dict[str, object]:
    return {
        "model": model_present(root),
        "stamp": stamp_installed(root),
        "enabled": howdy.read_settings(root).get("enabled") == "true",
        "rules": rules(root),
        "strict": rule_is_strict(root),
    }


def summary(root: Root = Root("/")) -> str:
    info = status(root)
    if info["enabled"] and info["stamp"] and info["model"]:
        if not info["strict"]:
            return "on, but the rule allows a timeout to authenticate: use the `failsafe` token"
        return "on: eyes must be open (" + ", ".join(info["rules"]) + ")"
    if info["enabled"] and not info["stamp"]:
        return "on, but the eyes stamp is missing"
    if info["enabled"] and not info["model"]:
        return "on, but the 68-point model is missing"
    return "off: a closed-eyes pose still authenticates"
