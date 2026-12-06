"""Where the four zone colours are delivered.

The preferred sink is the one in the sibling ``ambient-keys`` checkout: it
already speaks the linuwu-sense interface, reopens after a write error and puts
the previous state back on exit. A small native writer is kept as the fallback
so this project still works on its own, and a log sink makes ``--dry-run``
useful without touching the keyboard.
"""

from __future__ import annotations

import errno
import fcntl
import grp
import os
import pwd
import re
import stat
import sys
from pathlib import Path
from typing import Callable

from .color import RGB, hex_to_rgb, rgb_to_hex
from .config import OutputConfig, state_home
from . import sibling

PER_ZONE_PATH = Path("/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode")
FOUR_ZONE_PATH = Path("/sys/devices/platform/acer-wmi/four_zoned_kb/four_zone_mode")

_VALID = re.compile(r"^(?:[0-9a-fA-F]{6},){3}[0-9a-fA-F]{6},\d{1,3}$")


class OutputError(RuntimeError):
    """The keyboard interface could not be opened or written to."""


class OutputBusy(OutputError):
    """Another process currently owns the keyboard."""


class OutputLease:
    """Exclusive ownership of the keyboard for one live dashboard process."""

    def __init__(self) -> None:
        self._fd: int | None = None
        self.path = state_home() / "output.lock"

    def acquire(self) -> "OutputLease":
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
        except OSError as exc:
            raise OutputError(f"cannot create the output lock {self.path}: {exc}") from exc
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            os.close(fd)
            raise OutputBusy(
                "another kbd-dashboard is already writing the keyboard; "
                "stop it before starting this one"
            ) from exc
        self._fd = fd
        return self

    def release(self) -> None:
        if self._fd is None:
            return
        try:
            fcntl.flock(self._fd, fcntl.LOCK_UN)
        except OSError:
            pass
        try:
            os.close(self._fd)
        except OSError:
            pass
        self._fd = None

    def __enter__(self) -> "OutputLease":
        return self.acquire()

    def __exit__(self, *exc_info) -> None:
        self.release()


def candidates(override: str = "") -> list[Path]:
    paths: list[Path] = []
    if override:
        paths.append(Path(os.path.expanduser(override)))
    paths.extend([PER_ZONE_PATH, FOUR_ZONE_PATH])
    return paths


def find_attribute(override: str = "") -> Path | None:
    for path in candidates(override):
        if path.exists():
            return path
    return None


def group_hint(path: Path) -> str:
    try:
        info = path.stat()
    except OSError:
        return "the keyboard attribute does not exist"
    try:
        group = grp.getgrgid(info.st_gid).gr_name
    except KeyError:
        group = str(info.st_gid)
    try:
        user = pwd.getpwuid(os.getuid()).pw_name
    except KeyError:
        user = os.environ.get("USER", "you")
    if info.st_gid in os.getgroups() or os.getuid() == 0:
        return ""
    return (
        f"{path} belongs to group '{group}'. Add yourself to it once, then log "
        f"out and back in:\n    sudo usermod -aG {group} {user}"
    )


def read_zones(override: str = "") -> list[RGB] | None:
    """The four zone colours currently in the keyboard attribute.

    Used while ambient-keys owns the mimic: only the hot ends are repainted,
    so the rest of the keyboard keeps the last screen colour.
    """
    path = find_attribute(override)
    if path is None:
        return None
    try:
        text = path.read_text(encoding="ascii", errors="replace").strip()
    except OSError:
        return None
    parts = [part.strip() for part in text.split(",")]
    if len(parts) != 5:
        return None
    try:
        zones = [hex_to_rgb(part) for part in parts[:4]]
    except ValueError:
        return None
    return zones


def encode_zones(zones: list[RGB], brightness: int) -> str:
    bright = max(0, min(100, int(round(brightness))))
    return ",".join(rgb_to_hex(zone) for zone in zones) + f",{bright}"


def _payload(zones: list[RGB], brightness: int) -> bytes:
    if len(zones) != 4:
        raise OutputError("the keyboard needs exactly four zone colours")
    return encode_zones(zones, brightness).encode("ascii")


class AcerOutput:
    """Native per_zone_mode writer, used when ambient-keys is unavailable."""

    name = "acer"

    def __init__(self, cfg: OutputConfig) -> None:
        self.cfg = cfg
        self.path: Path | None = None
        self.description = "four-zone keyboard"
        self.writes = 0
        self.errors = 0
        self._fd: int | None = None
        self._previous: str | None = None
        self._payload = b""
        self._regular = False

    def open(self) -> None:
        path = find_attribute(self.cfg.sysfs_path)
        if path is None:
            raise OutputError(
                "the Acer four-zone keyboard interface was not found. Load the "
                "linuwu_sense driver (acer-wmi-linuwu) or run "
                "`./kbd-dashboard doctor` for a full report."
            )
        if not path.name.startswith("per_zone"):
            raise OutputError(
                f"{path} is the firmware effect interface, not the per-zone one; "
                "the dashboard needs per_zone_mode"
            )
        if not os.access(path, os.W_OK):
            hint = group_hint(path)
            raise OutputError(
                f"no write permission on {path}." + (f"\n  {hint}" if hint else "")
            )
        try:
            self._previous = path.read_text(encoding="ascii", errors="replace")
        except OSError:
            self._previous = None
        try:
            self._regular = stat.S_ISREG(path.stat().st_mode)
        except OSError:
            self._regular = False
        try:
            self._fd = os.open(path, os.O_WRONLY | os.O_CLOEXEC)
        except OSError as exc:
            raise OutputError(f"cannot open {path}: {exc.strerror}") from exc
        self.path = path
        self.description = str(path)
        self._payload = b""

    def _write_payload(self, payload: bytes) -> None:
        if self._fd is None:
            self.open()
        assert self._fd is not None
        os.lseek(self._fd, 0, os.SEEK_SET)
        written = os.write(self._fd, payload)
        if written != len(payload):
            raise OSError(errno.EIO, f"short write ({written}/{len(payload)} bytes)")
        if self._regular:
            # A sysfs attribute replaces its whole value on write; a regular
            # file used in tests would otherwise keep the tail of a longer
            # previous payload.
            try:
                os.ftruncate(self._fd, len(payload))
            except OSError:
                pass

    def _reopen(self) -> None:
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None
        if self.path is None:
            self.open()
            return
        self._fd = os.open(self.path, os.O_WRONLY | os.O_CLOEXEC)

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        payload = _payload(zones, brightness)
        if not force and payload == self._payload and self._fd is not None:
            return
        try:
            self._write_payload(payload)
        except OSError as exc:
            self.errors += 1
            try:
                self._reopen()
                self._write_payload(payload)
            except OSError as retry_exc:
                raise OutputError(
                    f"writing {self.path or 'the keyboard interface'} failed: "
                    f"{exc.strerror or exc} (after reopen: "
                    f"{retry_exc.strerror or retry_exc})"
                ) from retry_exc
        self._payload = payload
        self.writes += 1

    def close(self) -> None:
        if self.cfg.restore and self._fd is not None and self._previous:
            if _VALID.match(self._previous.strip()):
                try:
                    self._write_payload(self._previous.encode("ascii"))
                except OSError:
                    pass
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None
        self._payload = b""


class ReusedOutput:
    """The ambient-keys sink, wrapped so every error is an OutputError."""

    name = "acer"

    def __init__(self, sink) -> None:
        self.sink = sink
        self.description = getattr(sink, "description", "four-zone keyboard")

    @property
    def writes(self) -> int:
        return int(getattr(self.sink, "writes", 0))

    def open(self) -> None:
        try:
            self.sink.open()
        except Exception as exc:  # noqa: BLE001 - ambient-keys' SinkError
            raise OutputError(str(exc)) from exc

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        try:
            self.sink.write(zones, brightness, level, force=force)
        except Exception as exc:  # noqa: BLE001
            raise OutputError(str(exc)) from exc

    def close(self) -> None:
        try:
            self.sink.close()
        except Exception:  # noqa: BLE001 - best effort restore
            pass


class LogOutput:
    """Dry-run sink: prints every payload that would have been written."""

    name = "log"
    description = "log (no hardware)"

    def __init__(self, log: Callable[[str], None] | None = None) -> None:
        self.writes = 0
        self._payload = b""
        self._log = log or (lambda message: print(message, file=sys.stderr, flush=True))

    def open(self) -> None:
        pass

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        payload = _payload(zones, brightness)
        if not force and payload == self._payload:
            return
        self._payload = payload
        self.writes += 1
        self._log(f"  zones   {payload.decode('ascii')}")

    def close(self) -> None:
        pass


def build(
    cfg: OutputConfig,
    dry_run: bool = False,
    log: Callable[[str], None] | None = None,
) -> AcerOutput | ReusedOutput | LogOutput:
    if dry_run:
        return LogOutput(log)
    if sibling.ensure():
        try:
            from ambientkeys.output.acer import AcerSink

            sink = AcerSink(path=cfg.sysfs_path, restore=cfg.restore)
            if log is not None:
                log("  output    reusing ambient-keys' zone writer (output only)")
            return ReusedOutput(sink)
        except Exception as exc:  # noqa: BLE001 - fall back to the native writer
            if log is not None:
                log(f"  output    ambient-keys writer unavailable ({exc}); using native")
    return AcerOutput(cfg)


def probe(override: str = "") -> dict:
    """Facts about the keyboard interface, for `doctor`."""
    path = find_attribute(override)
    if path is None:
        return {
            "found": False,
            "error": "four_zoned_kb/per_zone_mode not present",
            "hint": "install acer-wmi-linuwu (the linuwu_sense DKMS module)",
        }
    info = path.stat()
    try:
        group = grp.getgrgid(info.st_gid).gr_name
    except KeyError:
        group = str(info.st_gid)
    try:
        current = path.read_text(encoding="ascii", errors="replace").strip()
    except OSError:
        current = ""
    return {
        "found": True,
        "path": str(path),
        "writable": os.access(path, os.W_OK),
        "mode": stat.filemode(info.st_mode),
        "group": group,
        "state": current,
        "hint": group_hint(path),
        "module": {
            "linuwu_sense": Path("/sys/module/linuwu_sense").exists(),
            "acer_wmi": Path("/sys/module/acer_wmi").exists(),
        },
        "reuse": sibling.available(),
    }


def set_static(
    zones: list[RGB],
    brightness: int,
    override: str = "",
    cfg: OutputConfig | None = None,
    restore: bool = False,
) -> str:
    """One shot write for `kbd-dashboard zones`."""
    settings = cfg or OutputConfig(sysfs_path=override, restore=restore)
    settings.sysfs_path = override or settings.sysfs_path
    settings.restore = restore
    with OutputLease():
        sink = AcerOutput(settings)
        sink.open()
        try:
            sink.write(zones, brightness, force=True)
        finally:
            sink.close()
    return encode_zones(zones, brightness)
