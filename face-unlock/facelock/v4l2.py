"""V4L2 camera enumeration with the standard library only.

No v4l-utils, no OpenCV: just the two ioctls that identify a camera and the
pixel formats it offers. Formats are what separate a colour webcam from the
monochrome IR sensor Windows Hello uses, so this is the honest way to answer
"does this laptop have an IR camera?" without installing anything.

`ctypes`-free on purpose: buffers are declared as bytearrays with explicit
field offsets, which keeps working when the kernel grows a struct.
"""

from __future__ import annotations

import fcntl
import glob
import os
import struct
from dataclasses import dataclass, field

# _IOC(dir, 'V', nr, size) -> ioctl request numbers
VIDIOC_QUERYCAP = 0x80685600  # _IOR ('V',  0, struct v4l2_capability)   104 bytes
VIDIOC_ENUM_FMT = 0xC0405602  # _IOWR('V',  2, struct v4l2_fmtdesc)      64 bytes

V4L2_BUF_TYPE_VIDEO_CAPTURE = 1

# Mono formats an IR sensor reports. GREY is what most UVC IR cameras expose;
# Y10/Y12/Y16 are the raw 10/12/16-bit monochrome sensors mentioned in Howdy's
# own config.ini.
MONO_FORMATS = {"GREY", "Y8", "Y10", "Y11", "Y12", "Y14", "Y16", "Y10P", "Y12P"}

VIDEO_NODES = "/sys/class/video4linux"
BY_ID = "/dev/v4l/by-id"


@dataclass
class Camera:
    """One /dev/videoN node, as far as it can be inspected."""

    node: str
    card: str = ""
    driver: str = ""
    index: int = 0
    formats: list[str] = field(default_factory=list)
    vendor_id: str = ""
    model_id: str = ""
    usb_interface: str = ""
    usb_device: str = ""
    by_id: list[str] = field(default_factory=list)
    error: str = ""

    @property
    def mono_formats(self) -> list[str]:
        return [fmt for fmt in self.formats if fmt in MONO_FORMATS]

    @property
    def colour_formats(self) -> list[str]:
        return [fmt for fmt in self.formats if fmt not in MONO_FORMATS]

    @property
    def is_mono_only(self) -> bool:
        return bool(self.formats) and not self.colour_formats

    @property
    def product(self) -> str:
        ident = ":".join(part for part in (self.vendor_id, self.model_id) if part)
        return f"{ident} {self.card}".strip()

    def stable_path(self) -> str:
        """A /dev/v4l/by-id path, which survives /dev/videoN renumbering."""
        preferred = [p for p in self.by_id if p.endswith("-video-index0")]
        chosen = (preferred or self.by_id or [None])[0]
        return chosen or self.node


def _read(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            return handle.read().strip()
    except OSError:
        return ""


def _fourcc(raw: bytes) -> str:
    return raw.decode("ascii", "replace").strip("\x00").strip()


def _querycap(node: str) -> tuple[str, str, int, str]:
    """Return (card, driver, device_index, error)."""
    try:
        fd = os.open(node, os.O_RDWR | os.O_NONBLOCK)
    except PermissionError:
        return "", "", -1, "permission denied to this user"
    except OSError as exc:
        return "", "", -1, exc.strerror or str(exc)
    try:
        buf = bytearray(128)
        fcntl.ioctl(fd, VIDIOC_QUERYCAP, buf)
        card = buf[16:48].split(b"\x00", 1)[0].decode("utf-8", "replace")
        driver = buf[0:16].split(b"\x00", 1)[0].decode("utf-8", "replace")
        device_caps = struct.unpack_from("=I", buf, 88)[0]
        # V4L2_CAP_DEVICE_CAPS means device_caps is authoritative; the
        # multi-planar capture bit is bit 9, single-planar capture is bit 0.
        caps = device_caps if device_caps else struct.unpack_from("=I", buf, 84)[0]
        index = 0 if (caps & 0x1 or caps & 0x200) else -1
        return card, driver, index, ""
    except OSError as exc:
        return "", "", -1, exc.strerror or str(exc)
    finally:
        os.close(fd)


def _enum_formats(node: str) -> list[str]:
    formats: list[str] = []
    try:
        fd = os.open(node, os.O_RDWR | os.O_NONBLOCK)
    except OSError:
        return formats
    try:
        for index in range(32):
            buf = bytearray(64)
            struct.pack_into("=II", buf, 0, index, V4L2_BUF_TYPE_VIDEO_CAPTURE)
            try:
                fcntl.ioctl(fd, VIDIOC_ENUM_FMT, buf)
            except OSError:
                break  # EINVAL == no more formats
            pixelformat = buf[44:48]
            formats.append(_fourcc(pixelformat))
    finally:
        os.close(fd)
    return formats


def _usb_facts(node: str) -> dict[str, str]:
    """Vendor/model/interface from sysfs, no udevadm needed."""
    name = os.path.basename(node)
    dev_link = f"{VIDEO_NODES}/{name}/device"  # .../3-9:1.0
    interface = os.path.basename(os.path.realpath(dev_link)) if os.path.exists(dev_link) else ""
    usb_device = interface.split(":")[0] if ":" in interface else ""
    base = f"/sys/bus/usb/devices/{usb_device}" if usb_device else ""
    return {
        "vendor_id": _read(f"{base}/idVendor"),
        "model_id": _read(f"{base}/idProduct"),
        "interface": interface,
        "usb_device": usb_device,
    }


def _by_id_paths(node: str) -> list[str]:
    if not os.path.isdir(BY_ID):
        return []
    try:
        target = os.path.realpath(node)
    except OSError:
        return []
    links = []
    for link in sorted(glob.glob(os.path.join(BY_ID, "*"))):
        if os.path.realpath(link) == target:
            links.append(link)
    return links


def node_index(node: str) -> int:
    raw = _read(f"{VIDEO_NODES}/{os.path.basename(node)}/index")
    try:
        return int(raw)
    except ValueError:
        return 0


def enumerate_cameras() -> list[Camera]:
    cameras: list[Camera] = []
    for node in sorted(glob.glob("/dev/video*")):
        if not os.path.exists(node):
            continue
        card, driver, _capture, err = _querycap(node)
        facts = _usb_facts(node)
        cameras.append(
            Camera(
                node=node,
                card=card,
                driver=driver,
                index=node_index(node),
                formats=_enum_formats(node),
                vendor_id=facts["vendor_id"],
                model_id=facts["model_id"],
                usb_interface=facts["interface"],
                usb_device=facts["usb_device"],
                by_id=_by_id_paths(node),
                error=err,
            )
        )
    return cameras


def ir_emitter_leds() -> list[str]:
    """LED class devices that look like an IR emitter."""
    leds_dir = "/sys/class/leds"
    hits: list[str] = []
    try:
        entries = sorted(os.listdir(leds_dir))
    except OSError:
        return hits
    for entry in entries:
        low = entry.lower()
        if low.startswith(("input", "enp", "phy", "wlan", "mmc", "rfkill")):
            continue
        if "ir" in low.split("::")[0] or "infrared" in low or "emitter" in low:
            hits.append(entry)
    return hits


# --------------------------------------------------------------------------
# Verdict
# --------------------------------------------------------------------------


@dataclass
class IrReport:
    verdict: str  # "yes" | "no" | "unknown"
    reason: str
    ir_nodes: list[str] = field(default_factory=list)
    leds: list[str] = field(default_factory=list)


def assess_ir(cameras: list[Camera], leds: list[str] | None = None) -> IrReport:
    """Decide whether a real IR (dark-capable) camera is present.

    An IR camera is identified by monochrome pixel formats. Windows Hello
    modules also advertise a second video function on the same USB device.
    A device we could not open is 'unknown', never a confident 'yes'.
    """
    leds = ir_emitter_leds() if leds is None else leds
    if not cameras:
        return IrReport("no", "no video device found", [], leds)

    mono = [cam for cam in cameras if cam.mono_formats]
    mono_only = [cam for cam in cameras if cam.is_mono_only]

    if mono_only:
        return IrReport(
            "yes",
            f"monochrome capture on {', '.join(cam.node for cam in mono_only)}"
            f" ({', '.join(sorted({f for c in mono_only for f in c.mono_formats}))})",
            [cam.node for cam in mono_only],
            leds,
        )
    if mono:
        return IrReport(
            "yes",
            "a mono pixel format is offered on "
            + ", ".join(cam.node for cam in mono),
            [cam.node for cam in mono],
            leds,
        )
    if leds:
        return IrReport("yes", f"IR emitter LED present ({', '.join(leds)})", [], leds)

    unreadable = [cam for cam in cameras if cam.error]
    if unreadable and len(unreadable) == len(cameras):
        return IrReport(
            "unknown",
            "camera nodes could not be inspected without root"
            f" ({unreadable[0].error}); re-run with sudo",
            [],
            leds,
        )

    colour = sorted({fmt for cam in cameras for fmt in cam.formats})
    return IrReport(
        "no",
        "no monochrome pixel format and no IR emitter; formats offered: "
        + (", ".join(colour) if colour else "unknown"),
        [],
        leds,
    )
