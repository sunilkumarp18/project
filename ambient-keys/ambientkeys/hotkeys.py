"""The laptop's own keyboard-backlight key, without root.

Two devices can carry the key on this machine:

* ``Acer WMI hotkeys`` publishes ``KEY_KBDILLUMTOGGLE`` (228) from the EC
  hotkey path (scancode 0x84). The ``linuwu_sense`` driver maps it, but this
  Nitro AN515-57 never sends that event.
* The built-in ``AT Translated Set 2 keyboard`` sends them as raw PS/2
  scancodes: 0xf0 for Fn+F9 (which the kernel drops as unknown) and 0xef for
  Fn+F10 (which the default keymap reads as screen-brightness down). A hwdb
  entry maps them to ``KEY_KBDILLUMTOGGLE`` and ``KEY_KBDILLUMUP``; see
  ``README.md`` for the one-time install. The ladder in
  :mod:`ambientkeys.control` decides what each one does.

Reading the keyboard needs read permission on the node. The installed udev rule
makes the built-in keyboard owned by the desktop user (``uaccess`` is not
granted for keyboards); the Acer node uses ``uaccess`` as before.
"""

from __future__ import annotations

import os
import select
import struct
import threading
import time
from pathlib import Path
from typing import Callable

EVENT = struct.Struct("@llHHi")
EV_KEY = 1
KEY_PRESS = 1

KEY_KBDILLUMTOGGLE = 228
KEY_KBDILLUMDOWN = 229
KEY_KBDILLUMUP = 230

#: Key code -> control action.
KEY_ACTIONS = {
    KEY_KBDILLUMTOGGLE: "cycle",
    KEY_KBDILLUMDOWN: "down",
    KEY_KBDILLUMUP: "up",
}

DEFAULT_DEVICE = "Acer WMI hotkeys"
BUILTIN_DEVICE = "AT Translated Set 2 keyboard"

#: The nodes that can report the key. The mouse receiver advertises the same
#: codes but is not a keyboard and stays out of the list.
DEVICE_NAMES = (DEFAULT_DEVICE, BUILTIN_DEVICE)

#: hwdb match for the PS/2 keyboard. The broad match is the one that takes
#: effect on this machine; a model-scoped DMI pattern did not, so it is kept
#: simple rather than narrow.
HWDB_MATCH = "evdev:atkbd:*"


def key_setup_files(user: str) -> tuple[str, str]:
    """The hwdb entry and udev rule that make the backlight key usable.

    ``user`` owns the built-in keyboard node, because the app runs as that
    user and needs to read the node. ``ambient-keys install-key`` writes both.
    """
    hwdb = (
        "# ambient-keys: the Nitro AN515-57 sends its keyboard-backlight keys\n"
        "# as raw PS/2 scancodes 0xf0 (Fn+F9, unknown to the default keymap)\n"
        "# and 0xef (Fn+F10, which defaults to screen-brightness down).\n"
        f"{HWDB_MATCH}\n"
        " KEYBOARD_KEY_f0=kbdillumtoggle\n"
        " KEYBOARD_KEY_ef=kbdillumup\n"
    )
    rules = (
        "# ambient-keys: let the desktop user read the devices that carry the\n"
        "# keyboard-backlight key.\n"
        'SUBSYSTEM=="input", KERNEL=="event*", ATTRS{name}=="Acer WMI hotkeys", TAG+="uaccess"\n'
        'SUBSYSTEM=="input", KERNEL=="event*", ATTRS{name}=="AT Translated Set 2 keyboard", '
        f'OWNER="{user}", MODE="0600"\n'
    )
    return hwdb, rules


def _device_name(entry: Path) -> str | None:
    try:
        return (entry / "device" / "name").read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return None


def device_label(node: Path, root: str = "/sys/class/input") -> str:
    """The input device's name for ``/dev/input/eventN``."""
    return _device_name(Path(root) / node.name) or ""


def find_devices(
    preferred: str = DEFAULT_DEVICE,
    root: str = "/sys/class/input",
    dev: str = "/dev/input",
) -> list[Path]:
    """Every readable node that can report a backlight key.

    The configured ``preferred`` device comes first; the built-in keyboard and
    the other known nodes follow. A name outside the defaults is still honoured
    when it is readable, so ``[control] device`` can point at another keyboard.
    A node is included only when it is readable *now*, so a missing udev rule
    shows up as "no hotkeys" instead of a listener that fails in the background.
    """
    names = set(DEVICE_NAMES)
    if preferred:
        names.add(preferred)
    base = Path(root)
    found: list[tuple[str, Path]] = []
    for entry in sorted(base.glob("event*")):
        name = _device_name(entry)
        if name not in names:
            continue
        node = Path(dev) / entry.name
        if not os.access(node, os.R_OK):
            continue
        found.append((name, node))
    found.sort(key=lambda item: (item[0] != preferred, item[0]))
    return [node for _name, node in found]


def parse_events(buffer: bytes) -> tuple[list[tuple[int, int, int]], bytes]:
    """Split a byte buffer into ``(type, code, value)`` events and a remainder."""
    events: list[tuple[int, int, int]] = []
    offset = 0
    while len(buffer) - offset >= EVENT.size:
        _sec, _usec, kind, code, value = EVENT.unpack_from(buffer, offset)
        events.append((kind, code, value))
        offset += EVENT.size
    return events, buffer[offset:]


class HotkeyListener(threading.Thread):
    """Reads the backlight devices in the background and reports actions."""

    def __init__(
        self,
        on_action: Callable[[str], str],
        preferred: str = DEFAULT_DEVICE,
        log: Callable[[str], None] | None = None,
        debounce: float = 0.25,
        retry: float = 2.0,
    ) -> None:
        super().__init__(name="hotkeys", daemon=True)
        self.on_action = on_action
        self.preferred = preferred
        self.log = log or (lambda message: None)
        self.debounce = max(0.0, float(debounce))
        self.retry = max(0.2, float(retry))
        self.devices: list[Path] = []
        self._stop = threading.Event()
        self._last: dict[int, float] = {}
        self._warned = False

    def stop(self) -> None:
        self._stop.set()

    def close(self) -> None:
        self.stop()
        self.join(timeout=1.5)

    def handle(self, kind: int, code: int, value: int, now: float | None = None) -> str | None:
        """Apply one input event. Returns the control label when it acted."""
        if kind != EV_KEY or value != KEY_PRESS:
            return None
        action = KEY_ACTIONS.get(code)
        if action is None:
            return None
        moment = time.monotonic() if now is None else now
        previous = self._last.get(code)
        if previous is not None and moment - previous < self.debounce:
            return None
        self._last[code] = moment
        try:
            return self.on_action(action)
        except Exception as exc:  # noqa: BLE001 - a bad action must not kill the thread
            self.log(f"hotkey action failed: {exc}")
            return None

    def _read_loop(self, devices: list[Path]) -> None:
        buffers: dict[int, bytes] = {}
        try:
            for device in devices:
                buffers[os.open(device, os.O_RDONLY | os.O_NONBLOCK)] = b""
            while not self._stop.is_set() and buffers:
                ready, _, _ = select.select(list(buffers), [], [], 0.5)
                for descriptor in ready:
                    chunk = os.read(descriptor, EVENT.size * 32)
                    if not chunk:
                        # One device went away: keep reading the others rather
                        # than dropping the keyboard the user is pressing.
                        os.close(descriptor)
                        del buffers[descriptor]
                        continue
                    events, buffers[descriptor] = parse_events(buffers[descriptor] + chunk)
                    for kind, code, value in events:
                        self.handle(kind, code, value)
        finally:
            for descriptor in buffers:
                os.close(descriptor)

    def run(self) -> None:
        while not self._stop.is_set():
            devices = find_devices(self.preferred)
            if not devices:
                if not self._warned:
                    self._warned = True
                    self.log("no readable keyboard-backlight device; use the page buttons")
                self._stop.wait(self.retry)
                continue
            try:
                self.devices = devices
                self._warned = False
                self._read_loop(devices)
            except OSError:
                pass
            self._stop.wait(self.retry)
