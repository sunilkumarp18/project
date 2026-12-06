"""CPU, GPU, network, battery and the optional typing heat.

psutil covers the CPU, memory, battery and network counters. Temperatures come
from hwmon through psutil, and the GTX 1650 is read with nvidia-smi (pynvml is
not installed here, and nvidia-smi is the tool the driver already ships). The
typing counter reads the input device directly, so it needs no evdev package.
"""

from __future__ import annotations

import os
import re
import select
import shutil
import struct
import subprocess
import threading
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .config import StatusConfig, TypingConfig

try:  # psutil is the one small dependency; doctor still works without it.
    import psutil
except ImportError:  # pragma: no cover - depends on the host
    psutil = None  # type: ignore[assignment]

EV_KEY = 1
_EVENT = struct.Struct("@llHHi")
_KEYBOARD_BY_PATH = Path("/dev/input/by-path/platform-i8042-serio-0-event-kbd")
_KEY_NAMES_SKIP = (
    "consumer control",
    "system control",
    "video bus",
    "sleep button",
    "power button",
    "wireless radio",
    "wmi hotkeys",
    "mouse",
    "touchpad",
)


@dataclass(frozen=True)
class Snapshot:
    at: float = 0.0
    cpu_temp: float | None = None
    cpu_load: float = 0.0
    gpu_temp: float | None = None
    gpu_load: float | None = None
    gpu_memory: float | None = None
    net_down: float = 0.0
    net_up: float = 0.0
    net_iface: str = ""
    wifi_connected: bool | None = None
    wifi_ssid: str = ""
    wifi_iface: str = ""
    fan_rpm: float | None = None
    fan2_rpm: float | None = None
    fan_label: str = ""
    battery_percent: float | None = None
    battery_plugged: bool | None = None
    typing_heat: float = 0.0
    typing_rate: float = 0.0

    def is_battery_low(self, threshold: float) -> bool:
        """Strictly below the threshold while running on battery.

        Plugging the charger in stops the low-battery breathing at once,
        even at 9%: the normal blue battery bar takes its place. Crossing below
        the threshold sends one yellow/red wave before the breath.
        """
        return (
            self.battery_percent is not None
            and self.battery_percent < float(threshold)
            and self.battery_plugged is not True
        )


def default_interface() -> str:
    """The interface that owns the IPv4 default route, if there is one."""
    try:
        for line in Path("/proc/net/route").read_text(encoding="utf-8").splitlines()[1:]:
            fields = line.split()
            if len(fields) >= 4 and fields[1] == "00000000":
                flags = int(fields[3], 16)
                if flags & 0x1:
                    return fields[0]
    except (OSError, ValueError):
        pass
    return ""


def _wifi_phy(
    interface: str, net_root: str | Path = "/sys/class/net"
) -> str:
    """The rfkill/phy name for an interface, e.g. phy0, or an empty string."""
    if not interface:
        return ""
    try:
        return (Path(net_root) / interface / "phy80211").resolve(
            strict=True
        ).name
    except OSError:
        return ""


def _wifi_radio_blocked(
    interface: str = "",
    root: str | Path = "/sys/class/rfkill",
    net_root: str | Path = "/sys/class/net",
) -> bool:
    """Whether the relevant WLAN radio is soft- or hard-blocked.

    Some hosts expose more than one WLAN rfkill node. Platform nodes such as
    Acer's ``acer-wireless`` are global: if one is blocked, the radio is off.
    Independent ``phy*`` radios are matched to a specific interface through
    its ``phy80211`` link, so a blocked secondary radio cannot hide a working
    primary connection. Without an interface, independent radios count as off
    only when every one of them is blocked.
    """
    try:
        entries = sorted(Path(root).glob("rfkill*"))
    except OSError:
        return False
    radios: list[tuple[str, bool]] = []
    for entry in entries:
        try:
            kind = (entry / "type").read_text(encoding="utf-8").strip()
        except OSError:
            continue
        if kind != "wlan":
            continue
        name = ""
        try:
            name = (entry / "name").read_text(encoding="utf-8").strip()
        except OSError:
            pass
        blocked = False
        for flag in ("soft", "hard"):
            try:
                state = (entry / flag).read_text(encoding="utf-8").strip()
            except OSError:
                continue
            if state == "1":
                blocked = True
                break
        radios.append((name, blocked))
    if not radios:
        return False
    if any(blocked for name, blocked in radios if not name.startswith("phy")):
        return True
    phy = _wifi_phy(interface, net_root)
    if phy:
        for name, blocked in radios:
            if name == phy:
                return blocked
    independent = [blocked for name, blocked in radios if name.startswith("phy")]
    if not interface:
        return bool(independent) and all(independent)
    return False


def wifi_link(interface: str = "") -> tuple[bool | None, str, str]:
    """Whether a Wi-Fi interface is associated, and its SSID.

    This replaces the old strength reading: a network is either connected or
    not, and the daemon sends one yellow wave on that edge. ``iw`` is part of
    the wireless tools already on the machine; no root and no signal level are
    needed. ``None`` means the state could not be determined, including while
    the WLAN radio is switched off in firmware (rfkill): turning the radio off
    must not look like losing a network.
    """
    if _wifi_radio_blocked(interface):
        return (None, "", interface)
    tool = shutil.which("iw")
    candidates: list[str] = []
    if interface:
        candidates.append(interface)
    if tool:
        try:
            listing = subprocess.run(
                [tool, "dev"], capture_output=True, text=True, timeout=3
            )
            if listing.returncode == 0:
                for line in listing.stdout.splitlines():
                    name = line.strip()
                    if name.startswith("Interface "):
                        found = name[len("Interface ") :].strip()
                        if found and found not in candidates:
                            candidates.append(found)
        except (OSError, subprocess.SubprocessError):
            pass
    if not tool:
        return (None, "", interface)
    for target in candidates:
        if _wifi_radio_blocked(target):
            continue
        try:
            link = subprocess.run(
                [tool, "dev", target, "link"],
                capture_output=True,
                text=True,
                timeout=3,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        if link.returncode != 0:
            continue
        output = link.stdout
        if "Not connected" in output:
            return (False, "", target)
        match = re.search(r"^\s*SSID:\s*(.+?)\s*$", output, re.MULTILINE)
        if match:
            return (True, match.group(1), target)
        return (True, "", target)
    return (None, "", interface)


def fan_speeds() -> tuple[float | None, float | None, str]:
    """Read the Acer hwmon fan inputs without needing root."""
    base = Path("/sys/class/hwmon")
    groups: list[tuple[str, list[float], str]] = []
    try:
        folders = sorted(base.glob("hwmon*"))
    except OSError:
        return (None, None, "")
    for folder in folders:
        try:
            name = (folder / "name").read_text(
                encoding="utf-8", errors="replace"
            ).strip()
        except OSError:
            name = ""
        values: list[float] = []
        for path in sorted(folder.glob("fan*_input")):
            try:
                values.append(float(path.read_text(encoding="ascii").strip()))
            except (OSError, ValueError):
                continue
        if values:
            groups.append((name or folder.name, values, str(folder)))
    if not groups:
        return (None, None, "")
    name, values, folder = next(
        (group for group in groups if group[0].lower() == "acer"), groups[0]
    )
    first = values[0] if values else None
    second = values[1] if len(values) > 1 else None
    return (first, second, f"{name} {folder}")


def input_device_for(name_hint: str = "") -> str:
    """Find a keyboard event node without opening it."""
    if name_hint:
        return os.path.expanduser(name_hint)
    if _KEYBOARD_BY_PATH.exists():
        try:
            return str(_KEYBOARD_BY_PATH.resolve())
        except OSError:
            return str(_KEYBOARD_BY_PATH)
    try:
        blocks = Path("/proc/bus/input/devices").read_text(
            encoding="utf-8", errors="replace"
        )
    except OSError:
        return ""
    exact = ""
    loose = ""
    for block in blocks.split("\n\n"):
        if "event" not in block:
            continue
        name = ""
        handlers = ""
        for line in block.splitlines():
            if line.startswith("N: Name="):
                name = line.split("=", 1)[1].strip().strip('"')
            elif line.startswith("H: Handlers="):
                handlers = line.split("=", 1)[1]
        lower = name.lower()
        if not name or any(skip in lower for skip in _KEY_NAMES_SKIP):
            continue
        match = re.search(r"\bevent(\d+)\b", handlers)
        if not match:
            continue
        path = f"/dev/input/event{match.group(1)}"
        if lower == "at translated set 2 keyboard" and not exact:
            exact = path
        elif "keyboard" in lower and not loose:
            loose = path
    return exact or loose


class TypingWatcher:
    """Typing speed as heat, read from the keyboard's evdev node.

    No evdev package is required: the input_event struct is fixed and small.
    If the device cannot be opened the watcher is simply off; the rest of the
    dashboard keeps working.
    """

    def __init__(
        self,
        cfg: TypingConfig,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.cfg = cfg
        self.log = log or (lambda message: None)
        self.rate_hint = 0.0
        self.path = ""
        self.error = ""
        self._fd: int | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._stamps: deque[float] = deque()
        self._last_key = 0.0
        self._heat = 0.0
        self._heat_at = time.monotonic()
        self._warned = False

    def open(self) -> None:
        if not self.cfg.enabled:
            self.error = "disabled"
            return
        path = input_device_for(self.cfg.device)
        if not path:
            self.error = "no keyboard input device found"
            self._warn(self.error)
            return
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
        except OSError as exc:
            self.error = f"cannot read {path}: {exc.strerror or exc}"
            self._warn(
                f"{self.error}. Typing heat is off; the status zones still work. "
                "A udev rule or the input group fixes it (see README)."
            )
            return
        self._fd = fd
        self.path = path
        self._thread = threading.Thread(
            target=self._run, name="kbd-typing", daemon=True
        )
        self._thread.start()

    def _warn(self, message: str) -> None:
        if not self._warned:
            self._warned = True
            self.log(f"  typing    {message}")

    def _run(self) -> None:
        assert self._fd is not None
        buffer = b""
        while not self._stop.is_set():
            try:
                ready, _, _ = select.select([self._fd], [], [], 0.25)
            except (OSError, ValueError):
                break
            if not ready:
                continue
            try:
                chunk = os.read(self._fd, 4096)
            except BlockingIOError:
                continue
            except OSError:
                break
            if not chunk:
                break
            buffer += chunk
            while len(buffer) >= _EVENT.size:
                _, _, kind, code, value = _EVENT.unpack_from(buffer)
                buffer = buffer[_EVENT.size :]
                if kind != EV_KEY or value != 1:
                    continue
                if not 0 < code < 0x100:
                    continue  # mouse buttons and media keys are not typing
                now = time.monotonic()
                with self._lock:
                    self._stamps.append(now)
                    cutoff = now - 3.0
                    while self._stamps and self._stamps[0] < cutoff:
                        self._stamps.popleft()
                    self._last_key = now

    def _rate(self, now: float) -> float:
        with self._lock:
            cutoff = now - 2.0
            while self._stamps and self._stamps[0] < cutoff:
                self._stamps.popleft()
            count = len(self._stamps)
            last = self._last_key
        if count <= 0 or now - last > 2.5:
            return 0.0
        return count / 2.0

    def heat(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else float(now)
        rate = self._rate(now)
        self.rate_hint = rate
        target = min(1.0, rate / max(0.5, float(self.cfg.full_speed)))
        dt = max(0.0, min(1.0, now - self._heat_at))
        self._heat_at = now
        decay = 0.5 ** (dt / max(0.05, float(self.cfg.half_life)))
        self._heat = max(target, self._heat * decay)
        if self._heat < 0.01:
            self._heat = 0.0
        return self._heat

    def close(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None

    def facts(self) -> dict:
        return {
            "enabled": bool(self.cfg.enabled),
            "path": self.path,
            "error": self.error,
            "rate": round(self.rate_hint, 1),
            "heat": round(self._heat, 2),
            "full_speed": float(self.cfg.full_speed),
        }


class NetworkMeter:
    """Bytes per second on the default interface, with a light EMA."""

    def __init__(self) -> None:
        self.interface = ""
        self.down = 0.0
        self.up = 0.0
        self._prev: tuple[float, float] | None = None
        self._at = 0.0
        self._picked_at = 0.0

    @staticmethod
    def _totals(counters, interface: str) -> tuple[float, float, str]:
        if interface and interface in counters:
            entry = counters[interface]
            return (float(entry.bytes_recv), float(entry.bytes_sent), interface)
        recv = 0.0
        sent = 0.0
        for name, entry in counters.items():
            if name == "lo" or name.startswith(("veth", "docker", "br-")):
                continue
            recv += float(entry.bytes_recv)
            sent += float(entry.bytes_sent)
        return (recv, sent, "all")

    def update(self, now: float, counters, interface: str = "") -> tuple[float, float, str]:
        if not counters:
            self.down = self.up = 0.0
            return (0.0, 0.0, self.interface or "none")
        if not interface and (not self.interface or now - self._picked_at > 30.0):
            self.interface = default_interface()
            self._picked_at = now
        recv, sent, label = self._totals(counters, interface or self.interface)
        now = float(now)
        if self._prev is None:
            self._prev = (recv, sent)
            self._at = now
            return (0.0, 0.0, label)
        dt = max(0.0, now - self._at)
        self._at = now
        previous_recv, previous_sent = self._prev
        self._prev = (recv, sent)
        if dt < 0.05:
            return (self.down, self.up, label)
        if recv < previous_recv or sent < previous_sent:
            # The counter went backwards: the interface was reset or a VPN
            # replaced it. The old baseline is meaningless; start again.
            self.down = self.up = 0.0
            return (0.0, 0.0, label)
        down = max(0.0, (recv - previous_recv) / dt)
        up = max(0.0, (sent - previous_sent) / dt)
        # Smooth the rate: a single packet burst should not jerk the breathing.
        self.down = down * 0.45 + self.down * 0.55
        self.up = up * 0.45 + self.up * 0.55
        return (self.down, self.up, label)


class SensorHub:
    def __init__(
        self,
        status: StatusConfig,
        typing: TypingConfig,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.status = status
        self.log = log or (lambda message: None)
        self.typing = TypingWatcher(typing, self.log)
        self.snapshot = Snapshot()
        self.network = NetworkMeter()
        self.cpu_source = ""
        self.gpu_error = ""
        self._gpu_cmd = shutil.which("nvidia-smi") or ""
        self._gpu_name = ""
        self._gpu_at = 0.0
        self._gpu_temp: float | None = None
        self._gpu_load: float | None = None
        self._gpu_memory: float | None = None
        self._warned: set[str] = set()
        if psutil is not None:
            try:
                psutil.cpu_percent(interval=None)  # prime the delta
            except Exception:  # noqa: BLE001
                pass

    def start(self) -> None:
        self.typing.open()

    def stop(self) -> None:
        self.typing.close()

    def _warn(self, key: str, message: str) -> None:
        if key in self._warned:
            return
        self._warned.add(key)
        self.log(f"  sensors   {message}")

    # -- temperatures ----------------------------------------------------

    def _cpu_temperature(self) -> tuple[float | None, str]:
        if psutil is None:
            return (None, "")
        try:
            groups = psutil.sensors_temperatures()
        except Exception as exc:  # noqa: BLE001
            self._warn("temps", f"temperatures unavailable: {exc}")
            return (None, "")
        cores = groups.get("coretemp") or []
        if cores:
            for sensor in cores:
                label = (sensor.label or "").lower()
                if "package" in label and sensor.current is not None:
                    return (float(sensor.current), f"coretemp {sensor.label}")
            values = [float(s.current) for s in cores if s.current is not None]
            if values:
                return (max(values), "coretemp max core")
        for name in ("acer", "acpitz"):
            sensors = groups.get(name) or []
            values = [float(s.current) for s in sensors if s.current is not None]
            if values:
                return (max(values), name)
        return (None, "")

    def _gpu_label(self) -> str:
        if self._gpu_name or not self._gpu_cmd:
            return self._gpu_name
        try:
            done = subprocess.run(
                [self._gpu_cmd, "--query-gpu=name", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                timeout=2,
            )
            if done.returncode == 0:
                self._gpu_name = done.stdout.strip().splitlines()[0]
        except (OSError, subprocess.SubprocessError, IndexError):
            pass
        return self._gpu_name

    def _poll_gpu(self, now: float) -> None:
        if not self._gpu_cmd or now - self._gpu_at < 1.8:
            return
        self._gpu_at = now
        query = "utilization.gpu,temperature.gpu,memory.used,memory.total"
        try:
            done = subprocess.run(
                [
                    self._gpu_cmd,
                    f"--query-gpu={query}",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=2,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            self.gpu_error = str(exc)
            self._warn("gpu", f"nvidia-smi failed: {exc}")
            self._gpu_temp = self._gpu_load = self._gpu_memory = None
            return
        if done.returncode != 0 or not done.stdout.strip():
            self.gpu_error = (done.stderr or "no GPU output").strip().splitlines()[0]
            self._warn("gpu", f"GPU unavailable: {self.gpu_error}")
            self._gpu_temp = self._gpu_load = self._gpu_memory = None
            return
        parts = [part.strip() for part in done.stdout.splitlines()[0].split(",")]
        if len(parts) < 4:
            return
        try:
            self._gpu_load = float(parts[0])
            self._gpu_temp = float(parts[1])
            used = float(parts[2])
            total = float(parts[3])
            self._gpu_memory = (used / total * 100.0) if total > 0 else None
            self.gpu_error = ""
        except ValueError:
            self.gpu_error = "GPU metrics were not numeric"
            self._warn("gpu", self.gpu_error)

    # -- polling ---------------------------------------------------------

    def poll(self, now: float | None = None) -> Snapshot:
        now = time.monotonic() if now is None else float(now)
        cpu_load = 0.0
        cpu_temp: float | None = None
        down = 0.0
        up = 0.0
        interface = ""
        wifi_connected: bool | None = None
        wifi_ssid = ""
        wifi_iface = ""
        fan_rpm: float | None = None
        fan2_rpm: float | None = None
        fan_label = ""
        battery_percent: float | None = None
        battery_plugged: bool | None = None

        if psutil is not None:
            try:
                cpu_load = float(psutil.cpu_percent(interval=None))
            except Exception as exc:  # noqa: BLE001
                self._warn("cpu", f"CPU load unavailable: {exc}")
            cpu_temp, self.cpu_source = self._cpu_temperature()
            self._poll_gpu(now)
            try:
                counters = psutil.net_io_counters(pernic=True)
                down, up, interface = self.network.update(now, counters)
            except Exception as exc:  # noqa: BLE001
                self._warn("network", f"network counters unavailable: {exc}")
            try:
                battery = psutil.sensors_battery()
                if battery is not None:
                    battery_percent = float(battery.percent)
                    battery_plugged = bool(battery.power_plugged)
            except Exception as exc:  # noqa: BLE001
                self._warn("battery", f"battery unavailable: {exc}")
        else:
            self._warn("psutil", "psutil is not installed; CPU, GPU and network are off")

        wifi_connected, wifi_ssid, wifi_iface = wifi_link(
            interface or default_interface()
        )
        fan_rpm, fan2_rpm, fan_label = fan_speeds()

        self.snapshot = Snapshot(
            at=now,
            cpu_temp=cpu_temp,
            cpu_load=cpu_load,
            gpu_temp=self._gpu_temp,
            gpu_load=self._gpu_load,
            gpu_memory=self._gpu_memory,
            net_down=down,
            net_up=up,
            net_iface=interface,
            wifi_connected=wifi_connected,
            wifi_ssid=wifi_ssid,
            wifi_iface=wifi_iface,
            fan_rpm=fan_rpm,
            fan2_rpm=fan2_rpm,
            fan_label=fan_label,
            battery_percent=battery_percent,
            battery_plugged=battery_plugged,
            typing_heat=self.typing.heat(now),
            typing_rate=self.typing.rate_hint,
        )
        return self.snapshot

    # -- diagnostics -----------------------------------------------------

    def facts(self) -> dict:
        cpu_temp, source = self._cpu_temperature()
        gpu_name = self._gpu_label()
        return {
            "psutil": getattr(psutil, "__version__", "missing"),
            "cpu_temp": cpu_temp,
            "cpu_source": source or "none",
            "gpu_tool": self._gpu_cmd,
            "gpu_name": gpu_name,
            "gpu_error": self.gpu_error,
            "net_iface": self.network.interface or default_interface(),
            "wifi": wifi_link(
                self.network.interface or default_interface()
            ),
            "fan": fan_speeds(),
            "typing": self.typing.facts(),
        }
