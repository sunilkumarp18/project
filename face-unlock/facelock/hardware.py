"""What machine is this, and can it do dark-room face unlock at all?"""

from __future__ import annotations

import glob
import os
from dataclasses import dataclass, field

from . import v4l2
from .common import first_line, read_lines, read_text, run_ok, which


@dataclass
class Machine:
    os_name: str = ""
    os_id: str = ""
    os_version: str = ""
    kernel: str = ""
    session: str = ""
    desktop: str = ""
    gdm: str = ""
    gnome: str = ""
    python: str = ""
    user: str = ""
    in_video_group: bool = False
    dmi_product: str = ""
    dmi_board: str = ""

    def summary_line(self) -> str:
        return f"{self.os_name} · {self.kernel} · {self.session or 'no session'}"


def _os_release() -> dict[str, str]:
    facts: dict[str, str] = {}
    for line in read_lines("/etc/os-release"):
        if "=" not in line or line.startswith("#"):
            continue
        key, _, value = line.partition("=")
        facts[key.strip()] = value.strip().strip('"')
    return facts


def _dmi(field: str) -> str:
    return read_text(f"/sys/class/dmi/id/{field}").strip()


def machine() -> Machine:
    facts = _os_release()
    uname = os.uname()
    gdm = ""
    for candidate in ("gdm3", "gdm"):
        if which(candidate):
            code, out, _ = run_ok([candidate, "--version"], timeout=10)
            if code == 0:
                gdm = first_line(out)
                break
    gnome = ""
    if which("gnome-shell"):
        code, out, _ = run_ok(["gnome-shell", "--version"], timeout=10)
        gnome = first_line(out) if code == 0 else ""

    groups = []
    if which("id"):
        code, out, _ = run_ok(["id", "-nG"], timeout=5)
        if code == 0:
            groups = out.split()

    return Machine(
        os_name=facts.get("PRETTY_NAME", "unknown"),
        os_id=facts.get("ID", ""),
        os_version=facts.get("VERSION_ID", ""),
        kernel=f"{uname.sysname} {uname.release}",
        session=os.environ.get("XDG_SESSION_TYPE", ""),
        desktop=os.environ.get("XDG_CURRENT_DESKTOP", ""),
        gdm=gdm,
        gnome=gnome,
        python=f"{os.sys.version_info.major}.{os.sys.version_info.minor}",
        user=os.environ.get("SUDO_USER") or os.environ.get("USER") or "",
        in_video_group="video" in groups,
        dmi_product=_dmi("product_name"),
        dmi_board=_dmi("board_name"),
    )


@dataclass
class CameraReport:
    cameras: list[v4l2.Camera] = field(default_factory=list)
    ir: v4l2.IrReport | None = None
    nodes: list[str] = field(default_factory=list)

    @property
    def has_any(self) -> bool:
        return bool(self.cameras)

    def colour_camera(self) -> v4l2.Camera | None:
        for cam in self.cameras:
            if not cam.is_mono_only:
                return cam
        return self.cameras[0] if self.cameras else None

    def ir_camera(self) -> v4l2.Camera | None:
        if self.ir and self.ir.ir_nodes:
            for cam in self.cameras:
                if cam.node in self.ir.ir_nodes:
                    return cam
        return None

    def best_working_camera(self) -> v4l2.Camera | None:
        """The camera Howdy should be pointed at, preferring IR."""
        return self.ir_camera() or self.colour_camera()

    def static_nodes(self) -> list[str]:
        return sorted(glob.glob("/dev/video*"))


def cameras() -> CameraReport:
    found = v4l2.enumerate_cameras()
    leds = v4l2.ir_emitter_leds()
    return CameraReport(
        cameras=found,
        ir=v4l2.assess_ir(found, leds),
        nodes=sorted(glob.glob("/dev/video*")),
    )


def dark_capable(report: CameraReport) -> bool:
    """True only if the hardware can see a face with the lights off."""
    return bool(report.ir and report.ir.verdict == "yes" and report.ir_camera())
