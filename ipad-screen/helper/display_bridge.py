#!/usr/bin/env python3
"""The GNOME display bridge for ipad-screen.

Creates a temporary virtual monitor with Mutter's RemoteDesktop + ScreenCast
D-Bus APIs, captures it with GStreamer/PipeWire as JPEG frames, and sends
pointer/keyboard input only into that monitor. Everything is removed when the
session stops or this process exits.

stdout is the framed binary protocol (see src/frames.ts); stdin is JSON lines.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import math
import os
import queue
import re
import signal
import struct
import subprocess
import sys
import threading
import time
from collections import deque
from typing import Any

OUTPUT_BROKEN = False
_out_lock = threading.Lock()

try:
    import gi

    gi.require_version("Gio", "2.0")
    gi.require_version("GLib", "2.0")
    from gi.repository import Gio, GLib

    try:
        gi.require_version("GLibUnix", "2.0")
        from gi.repository import GLibUnix
    except Exception:
        GLibUnix = None  # type: ignore[assignment]

    GI_ERROR: Exception | None = None
except Exception as exc:  # pragma: no cover - exercised only without PyGObject
    Gio = None  # type: ignore[assignment]
    GLib = None  # type: ignore[assignment]
    GLibUnix = None  # type: ignore[assignment]
    GI_ERROR = exc


RD = "org.gnome.Mutter.RemoteDesktop"
RD_PATH = "/org/gnome/Mutter/RemoteDesktop"
RD_IFACE = "org.gnome.Mutter.RemoteDesktop"
RD_SESSION_IFACE = "org.gnome.Mutter.RemoteDesktop.Session"
SC = "org.gnome.Mutter.ScreenCast"
SC_PATH = "/org/gnome/Mutter/ScreenCast"
SC_IFACE = "org.gnome.Mutter.ScreenCast"
SC_SESSION_IFACE = "org.gnome.Mutter.ScreenCast.Session"
SC_STREAM_IFACE = "org.gnome.Mutter.ScreenCast.Stream"
DC = "org.gnome.Mutter.DisplayConfig"
DC_PATH = "/org/gnome/Mutter/DisplayConfig"

DISPLAY_STATE_TYPE = "(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})"
MAX_JPEG_BYTES = 8 * 1024 * 1024

# Linux evdev codes. Browser buttons: 0 left, 1 middle, 2 right.
EVDEV_BUTTONS = {0: 272, 1: 274, 2: 273}
MODIFIER_KEYS = (("ctrl", 29), ("alt", 56), ("meta", 125), ("shift", 42))
SCROLL_SOURCE_FLAGS = {"wheel": 2, "touch": 4}


class BridgeError(RuntimeError):
    pass


# --------------------------------------------------------------------------
# pure helpers (tested in test_display_bridge.py)


def write_frame(kind: bytes, payload: bytes) -> None:
    global OUTPUT_BROKEN
    with _out_lock:
        try:
            sys.stdout.buffer.write(kind + struct.pack(">I", len(payload)) + payload)
            sys.stdout.buffer.flush()
        except (BrokenPipeError, OSError):
            OUTPUT_BROKEN = True


def emit_meta(message: dict[str, Any]) -> None:
    write_frame(b"M", json.dumps(message, separators=(",", ":")).encode("utf-8"))


def emit_jpeg(data: bytes) -> None:
    write_frame(b"J", data)


def build_capture_argv(
    node: int,
    width: int,
    height: int,
    fps: int,
    quality: int,
    client_name: str = "ipad-screen",
) -> list[str]:
    # BGRx must be requested explicitly: Mother exposes BGRx/BGRA, and letting
    # pipewiresrc offer its own list fails format negotiation. max-framerate is
    # required because Mutter's stream is variable-rate; videorate then limits
    # the delivered frames to the configured fps.
    return [
        "gst-launch-1.0",
        "-q",
        "pipewiresrc",
        f"path={node}",
        f"client-name={client_name}",
        "!",
        f"video/x-raw,format=BGRx,width={width},height={height},max-framerate=60/1",
        "!",
        "videoconvert",
        "!",
        "videoscale",
        "!",
        f"video/x-raw,format=I420,width={width},height={height}",
        "!",
        "videorate",
        "drop-only=true",
        "!",
        f"video/x-raw,framerate={fps}/1",
        "!",
        "jpegenc",
        f"quality={quality}",
        "!",
        "multipartmux",
        "boundary=frame",
        "!",
        "fdsink",
        "fd=1",
    ]


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def translate_command(
    command: Any,
    logical_width: float,
    logical_height: float,
    view_only: bool = False,
) -> list[tuple[Any, ...]]:
    """Turn one validated JSON command into ordered low-level actions.

    Actions are descriptors applied by DisplaySession.apply():
      ("motion", x, y)
      ("button", evdev_button, down)
      ("axis", dx, dy, flags)
      ("key", evdev_keycode, down)
    Anything unknown or malformed produces no actions.
    """
    if view_only or not isinstance(command, dict):
        return []
    kind = command.get("type")

    if kind == "pointer":
        x, y = command.get("x"), command.get("y")
        if not _finite(x) or not _finite(y):
            return []
        px = _clamp(float(x), 0.0, 1.0) * logical_width
        py = _clamp(float(y), 0.0, 1.0) * logical_height
        return [("motion", px, py)]

    if kind == "button":
        button, down = command.get("button"), command.get("down")
        if isinstance(button, bool) or button not in EVDEV_BUTTONS or not isinstance(down, bool):
            return []
        return [("button", EVDEV_BUTTONS[button], down)]

    if kind in ("scroll", "scrollEnd"):
        source = command.get("source", "touch")
        if source not in SCROLL_SOURCE_FLAGS:
            source = "touch"
        flags = SCROLL_SOURCE_FLAGS[source]
        if kind == "scrollEnd":
            return [("axis", 0.0, 0.0, flags | 1)]
        dx, dy = command.get("dx"), command.get("dy")
        if not _finite(dx) or not _finite(dy):
            return []
        dx = _clamp(float(dx), -2000.0, 2000.0)
        dy = _clamp(float(dy), -2000.0, 2000.0)
        if dx == 0.0 and dy == 0.0:
            return []
        return [("axis", dx, dy, flags)]

    if kind == "tap":
        key = command.get("key")
        if isinstance(key, bool) or not isinstance(key, int) or key < 1 or key > 255:
            return []
        raw_mods = command.get("mods", [])
        if not isinstance(raw_mods, list):
            return []
        by_name = dict(MODIFIER_KEYS)
        mods = [name for name, _code in MODIFIER_KEYS if name in raw_mods]
        events: list[tuple[Any, ...]] = []
        for name in mods:
            events.append(("key", by_name[name], True))
        events.append(("key", key, True))
        events.append(("key", key, False))
        for name in reversed(mods):
            events.append(("key", by_name[name], False))
        return events

    return []


class MultipartParser:
    """Incremental parser for GStreamer's multipartmux MJPEG output."""

    def __init__(self, max_payload: int = MAX_JPEG_BYTES) -> None:
        self.buffer = bytearray()
        self.max_payload = max_payload

    def feed(self, chunk: bytes) -> list[bytes]:
        self.buffer.extend(chunk)
        frames: list[bytes] = []
        while True:
            header_end = self.buffer.find(b"\r\n\r\n")
            if header_end < 0:
                if len(self.buffer) > 65536:
                    del self.buffer[: len(self.buffer) - 1024]
                break
            headers = bytes(self.buffer[:header_end])
            match = re.search(rb"Content-Length:\s*(\d+)", headers, re.IGNORECASE)
            if not match:
                del self.buffer[: header_end + 4]
                continue
            length = int(match.group(1))
            start = header_end + 4
            if length <= 0 or length > self.max_payload:
                # Skip the unusable part header and try the next one.
                del self.buffer[:start]
                continue
            if len(self.buffer) < start + length:
                break
            frames.append(bytes(self.buffer[start : start + length]))
            del self.buffer[: start + length]
        return frames


# --------------------------------------------------------------------------
# capture process


class GstCapture:
    def __init__(self, argv: list[str]) -> None:
        self.argv = argv
        self.proc: subprocess.Popen[bytes] | None = None
        self.stopping = False
        self.failed_message = ""
        self._stderr_tail: deque[str] = deque(maxlen=12)

    def start(self) -> None:
        self.proc = subprocess.Popen(
            self.argv,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            # Keep gst-launch in the helper's process group so killing the
            # helper's tree also removes capture if the helper is killed.
            bufsize=0,
        )
        threading.Thread(target=self._read_stdout, name="gst-stdout", daemon=True).start()
        threading.Thread(target=self._read_stderr, name="gst-stderr", daemon=True).start()

    def _read_stdout(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        parser = MultipartParser()
        try:
            while True:
                chunk = self.proc.stdout.read(65536)
                if not chunk:
                    break
                for frame in parser.feed(chunk):
                    emit_jpeg(frame)
        except Exception as exc:
            if not self.stopping:
                self.failed_message = f"frame capture failed: {exc}"

    def _read_stderr(self) -> None:
        assert self.proc is not None and self.proc.stderr is not None
        try:
            for line in iter(self.proc.stderr.readline, b""):
                text = line.decode("utf-8", "replace").rstrip()
                if text:
                    self._stderr_tail.append(text)
                    print(f"gst: {text}", file=sys.stderr, flush=True)
        except Exception:
            pass

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def failure(self) -> str:
        if self.failed_message:
            return self.failed_message
        if self.proc is not None and self.proc.poll() is not None and not self.stopping:
            tail = " | ".join(list(self._stderr_tail)[-2:])
            message = f"capture pipeline exited with status {self.proc.returncode}"
            return f"{message}: {tail}" if tail else message
        return ""

    def stop(self) -> None:
        self.stopping = True
        proc = self.proc
        if proc is None:
            return
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except Exception:
                pass
            try:
                proc.wait(timeout=2)
            except Exception:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except Exception:
                    pass
                try:
                    proc.wait(timeout=1)
                except Exception:
                    pass
        for stream in (proc.stdout, proc.stderr):
            try:
                if stream is not None:
                    stream.close()
            except Exception:
                pass


# --------------------------------------------------------------------------
# Mutter session


class DisplaySession:
    def __init__(self, conn: Any, width: int, height: int, fps: int, quality: int, view_only: bool) -> None:
        self.conn = conn
        self.width = width
        self.height = height
        self.fps = fps
        self.quality = quality
        self.view_only = view_only
        self.rd_path: str | None = None
        self.sc_path: str | None = None
        self.stream_path: str | None = None
        self.node: int | None = None
        self.capture: GstCapture | None = None
        self.info: dict[str, Any] | None = None
        self.loop: Any = None
        self.closed = False
        self.stopping = False
        self.stopped = False
        self._node_event = False
        self._subscriptions: list[int] = []
        self.pressed_buttons: set[int] = set()
        self.pressed_keys: set[int] = set()
        self.active_scrolls: set[int] = set()

    def _call(
        self,
        dest: str,
        path: str,
        iface: str,
        method: str,
        params: Any = None,
        reply_type: str = "()",
        timeout: int = 15000,
    ) -> tuple[Any, ...]:
        params = params if params is not None else GLib.Variant("()", ())
        reply = GLib.VariantType.new(reply_type)
        result = self.conn.call_sync(
            dest,
            path,
            iface,
            method,
            params,
            reply,
            Gio.DBusCallFlags.NONE,
            timeout,
            None,
        )
        return result.unpack()

    def _get_prop(self, dest: str, path: str, iface: str, name: str) -> Any:
        result = self.conn.call_sync(
            dest,
            path,
            "org.freedesktop.DBus.Properties",
            "Get",
            GLib.Variant("(ss)", (iface, name)),
            GLib.VariantType.new("(v)"),
            Gio.DBusCallFlags.NONE,
            5000,
            None,
        )
        return result.unpack()[0]

    def _display_state(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        serial, monitors, logical, _props = self._call(
            DC,
            DC_PATH,
            DC,
            "GetCurrentState",
            reply_type=DISPLAY_STATE_TYPE,
        )
        parsed: list[dict[str, Any]] = []
        for monitor in monitors:
            specs, modes = monitor[0], monitor[1]
            current = None
            for mode in modes:
                if mode[6].get("is-current"):
                    current = {
                        "width": int(mode[1]),
                        "height": int(mode[2]),
                        "refresh": float(mode[3]),
                    }
            parsed.append(
                {
                    "id": specs,
                    "connector": specs[0],
                    "product": specs[2],
                    "mode": current,
                }
            )
        layouts = [
            {
                "x": int(entry[0]),
                "y": int(entry[1]),
                "scale": float(entry[2]),
                "primary": bool(entry[4]),
                "monitors": [spec[0] for spec in entry[5]],
            }
            for entry in logical
        ]
        return parsed, layouts

    def _on_stream_added(self, _conn: Any, _sender: str, _path: str, _iface: str, _signal: str, params: Any) -> None:
        self.node = int(params.unpack()[0])
        self._node_event = True

    def _on_closed(self, *_args: Any) -> None:
        self.closed = True
        if self.loop is not None:
            self.loop.quit()

    def _pump_once(self) -> None:
        GLib.MainContext.default().iteration(False)

    def create(self) -> dict[str, Any]:
        before, _before_layouts = self._display_state()
        before_ids = {monitor["id"] for monitor in before}

        self.rd_path = self._call(RD, RD_PATH, RD_IFACE, "CreateSession", reply_type="(o)")[0]
        session_id = self._get_prop(RD, self.rd_path, RD_SESSION_IFACE, "SessionId")
        self.sc_path = self._call(
            SC,
            SC_PATH,
            SC_IFACE,
            "CreateSession",
            GLib.Variant("(a{sv})", ({"remote-desktop-session-id": GLib.Variant("s", session_id)},)),
            "(o)",
        )[0]

        mode = {
            "size": GLib.Variant("(uu)", (self.width, self.height)),
            "refresh-rate": GLib.Variant("d", 60.0),
            "is-preferred": GLib.Variant("b", True),
        }
        properties = {
            "cursor-mode": GLib.Variant("u", 1),  # embedded cursor
            "is-platform": GLib.Variant("b", True),
            "modes": GLib.Variant("aa{sv}", [mode]),
        }
        self.stream_path = self._call(
            SC,
            self.sc_path,
            SC_SESSION_IFACE,
            "RecordVirtual",
            GLib.Variant("(a{sv})", (properties,)),
            "(o)",
        )[0]

        self._subscriptions.append(
            self.conn.signal_subscribe(
                SC, SC_STREAM_IFACE, "PipeWireStreamAdded", self.stream_path, None, Gio.DBusSignalFlags.NONE, self._on_stream_added
            )
        )
        self._subscriptions.append(
            self.conn.signal_subscribe(
                RD, RD_SESSION_IFACE, "Closed", self.rd_path, None, Gio.DBusSignalFlags.NONE, self._on_closed
            )
        )

        self._call(RD, self.rd_path, RD_SESSION_IFACE, "Start")
        deadline = time.time() + 5.0
        while self.node is None and time.time() < deadline:
            self._pump_once()
            if self.closed:
                raise BridgeError("the GNOME display session closed while starting")
            time.sleep(0.02)
        if self.node is None:
            raise BridgeError("GNOME did not announce a PipeWire stream within 5 s")
        if self.stream_path is None or self.rd_path is None:
            raise BridgeError("the display session was not created")

        argv = build_capture_argv(self.node, self.width, self.height, self.fps, self.quality)
        self.capture = GstCapture(argv)
        self.capture.start()

        # Mutter 50 sets the monitor mode from `modes`; wait until it appears so
        # the caller only reports the screen as ready when it really exists.
        monitor_deadline = time.time() + 6.0
        placement: dict[str, Any] | None = None
        while time.time() < monitor_deadline:
            try:
                monitors, layouts = self._display_state()
            except Exception:
                monitors, layouts = [], []
            new_monitors = [
                monitor
                for monitor in monitors
                if monitor["id"] not in before_ids and monitor["mode"] is not None
            ]
            ours = next(
                (
                    monitor
                    for monitor in new_monitors
                    if monitor["product"] == "Virtual remote monitor"
                    and monitor["mode"]["width"] == self.width
                    and monitor["mode"]["height"] == self.height
                ),
                None,
            )
            if ours is None:
                ours = next(
                    (
                        monitor
                        for monitor in new_monitors
                        if monitor["mode"]["width"] == self.width and monitor["mode"]["height"] == self.height
                    ),
                    None,
                )
            if ours is not None:
                layout = next((entry for entry in layouts if ours["connector"] in entry["monitors"]), None)
                placement = {
                    "connector": ours["connector"],
                    "x": layout["x"] if layout else 0,
                    "y": layout["y"] if layout else 0,
                    "scale": layout["scale"] if layout else 1.0,
                }
                break
            failure = self.capture.failure()
            if failure:
                raise BridgeError(failure)
            if self.closed:
                raise BridgeError("the GNOME display session closed before the monitor appeared")
            self._pump_once()
            time.sleep(0.05)
        if placement is None:
            raise BridgeError(
                f"GNOME did not add a {self.width}x{self.height} virtual monitor within 6 s; "
                "try ./bin/ipad-screen doctor"
            )

        scale = placement["scale"] if placement["scale"] > 0 else 1.0
        self.info = {
            "width": self.width,
            "height": self.height,
            "fps": self.fps,
            "quality": self.quality,
            "connector": placement["connector"],
            "x": placement["x"],
            "y": placement["y"],
            "logicalWidth": self.width / scale,
            "logicalHeight": self.height / scale,
            "scale": scale,
            "node": self.node,
        }
        return self.info

    def apply(self, descriptor: tuple[Any, ...]) -> None:
        if self.rd_path is None or self.stream_path is None:
            raise BridgeError("the display session is not ready")
        kind = descriptor[0]
        if kind == "motion":
            _, x, y = descriptor
            self._call(
                RD,
                self.rd_path,
                RD_SESSION_IFACE,
                "NotifyPointerMotionAbsolute",
                GLib.Variant("(sdd)", (self.stream_path, float(x), float(y))),
                timeout=2000,
            )
        elif kind == "button":
            _, button, down = descriptor
            evdev_button = int(button)
            self._call(
                RD,
                self.rd_path,
                RD_SESSION_IFACE,
                "NotifyPointerButton",
                GLib.Variant("(ib)", (evdev_button, bool(down))),
                timeout=2000,
            )
            if down:
                self.pressed_buttons.add(evdev_button)
            else:
                self.pressed_buttons.discard(evdev_button)
        elif kind == "axis":
            _, dx, dy, flags = descriptor
            flag = int(flags)
            self._call(
                RD,
                self.rd_path,
                RD_SESSION_IFACE,
                "NotifyPointerAxis",
                GLib.Variant("(ddu)", (float(dx), float(dy), flag)),
                timeout=2000,
            )
            source_flag = flag & ~1
            if flag & 1:
                self.active_scrolls.discard(source_flag)
            else:
                self.active_scrolls.add(source_flag)
        elif kind == "key":
            _, keycode, down = descriptor
            evdev_key = int(keycode)
            self._call(
                RD,
                self.rd_path,
                RD_SESSION_IFACE,
                "NotifyKeyboardKeycode",
                GLib.Variant("(ub)", (evdev_key, bool(down))),
                timeout=2000,
            )
            if down:
                self.pressed_keys.add(evdev_key)
            else:
                self.pressed_keys.discard(evdev_key)
        else:
            raise BridgeError(f"unknown input descriptor {kind!r}")

    def release_pressed(self) -> None:
        """Release anything still held, so input can never stick."""
        if self.rd_path is None:
            return
        for source_flag in list(self.active_scrolls):
            try:
                self._call(
                    RD,
                    self.rd_path,
                    RD_SESSION_IFACE,
                    "NotifyPointerAxis",
                    GLib.Variant("(ddu)", (0.0, 0.0, int(source_flag) | 1)),
                    timeout=1500,
                )
            except Exception:
                pass
            self.active_scrolls.discard(source_flag)
        for button in list(self.pressed_buttons):
            try:
                self._call(
                    RD,
                    self.rd_path,
                    RD_SESSION_IFACE,
                    "NotifyPointerButton",
                    GLib.Variant("(ib)", (int(button), False)),
                    timeout=1500,
                )
            except Exception:
                pass
            self.pressed_buttons.discard(button)
        for keycode in list(self.pressed_keys):
            try:
                self._call(
                    RD,
                    self.rd_path,
                    RD_SESSION_IFACE,
                    "NotifyKeyboardKeycode",
                    GLib.Variant("(ub)", (int(keycode), False)),
                    timeout=1500,
                )
            except Exception:
                pass
            self.pressed_keys.discard(keycode)

    def stop(self) -> None:
        if self.stopped:
            return
        self.stopped = True
        self.stopping = True
        if self.capture is not None:
            self.capture.stop()
        if self.rd_path is not None:
            self.release_pressed()
            try:
                self._call(RD, self.rd_path, RD_SESSION_IFACE, "Stop", timeout=3000)
            except Exception:
                pass
        for subscription in self._subscriptions:
            try:
                self.conn.signal_unsubscribe(subscription)
            except Exception:
                pass


# --------------------------------------------------------------------------
# entry point


def _set_parent_death_signal() -> None:
    """Ask Linux to send SIGTERM if the Bun parent dies."""
    try:
        libc = ctypes.CDLL("libc.so.6", use_errno=True)
        libc.prctl(1, signal.SIGTERM)  # PR_SET_PDEATHSIG
    except Exception:
        pass


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--width", type=int, required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--fps", type=int, required=True)
    parser.add_argument("--quality", type=int, required=True)
    parser.add_argument("--view-only", action="store_true")
    args, _unknown = parser.parse_known_args(argv)

    if GI_ERROR is not None or Gio is None or GLib is None:
        emit_meta({"type": "error", "message": f"PyGObject Gio/GLib is not available: {GI_ERROR}"})
        return 1

    _set_parent_death_signal()

    commands: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=2048)

    def enqueue(item: dict[str, Any]) -> None:
        try:
            commands.put_nowait(item)
        except queue.Full:
            try:
                commands.get_nowait()
                commands.put_nowait(item)
            except Exception:
                pass

    def read_stdin() -> None:
        try:
            for raw in sys.stdin.buffer:
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    item = json.loads(raw)
                except Exception:
                    continue
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "stop":
                    enqueue({"type": "stop"})
                    return
                enqueue(item)
        except Exception:
            pass
        finally:
            enqueue({"type": "eof"})

    session: DisplaySession | None = None
    exit_code = 0
    failure_message = ""
    try:
        conn = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        session = DisplaySession(conn, args.width, args.height, args.fps, args.quality, args.view_only)
        info = session.create()
        emit_meta({"type": "ready", **info})

        threading.Thread(target=read_stdin, name="stdin", daemon=True).start()

        loop = GLib.MainLoop()
        session.loop = loop
        ui_state = {"done": False, "failed": False}

        def request_quit() -> None:
            if not ui_state["done"]:
                ui_state["done"] = True
                loop.quit()

        try:
            signal_add = GLibUnix.signal_add if GLibUnix is not None else GLib.unix_signal_add
            signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, lambda *_: request_quit())
            signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, lambda *_: request_quit())
        except Exception:
            signal.signal(signal.SIGINT, lambda *_: GLib.idle_add(request_quit))
            signal.signal(signal.SIGTERM, lambda *_: GLib.idle_add(request_quit))

        last_warning = [0.0]

        def warn_input(error: Exception) -> None:
            now = time.time()
            if now - last_warning[0] < 2.0:
                return
            last_warning[0] = now
            print(f"input: {error}", file=sys.stderr, flush=True)
            emit_meta({"type": "warning", "message": "One input event could not be sent"})

        def drain() -> bool:
            nonlocal failure_message
            if ui_state["done"]:
                return False
            if session is None:
                return False
            pending_pointer: dict[str, Any] | None = None

            def flush_pointer() -> None:
                nonlocal pending_pointer
                if pending_pointer is None:
                    return
                command = pending_pointer
                pending_pointer = None
                try:
                    for desc in translate_command(
                        command, session.info["logicalWidth"], session.info["logicalHeight"], args.view_only
                    ):
                        session.apply(desc)
                except Exception as exc:
                    session.release_pressed()
                    warn_input(exc)

            handled = 0
            stop_now = False
            while handled < 128:
                try:
                    command = commands.get_nowait()
                except queue.Empty:
                    break
                handled += 1
                kind = command.get("type")
                if kind in ("stop", "eof"):
                    flush_pointer()
                    stop_now = True
                    break
                if kind == "pointer":
                    # Coalesce fast drags into the newest pointer position,
                    # keeping ordering with buttons and scroll events.
                    pending_pointer = command
                    continue
                flush_pointer()
                try:
                    for desc in translate_command(
                        command, session.info["logicalWidth"], session.info["logicalHeight"], args.view_only
                    ):
                        session.apply(desc)
                except Exception as exc:
                    session.release_pressed()
                    warn_input(exc)
            flush_pointer()
            if stop_now:
                request_quit()
                return False
            return True

        def poll() -> bool:
            nonlocal failure_message
            if ui_state["done"]:
                return False
            if OUTPUT_BROKEN:
                request_quit()
                return False
            if session is None:
                return False
            if session.closed:
                failure_message = "the GNOME display session closed"
                request_quit()
                return False
            if session.capture is not None:
                why = session.capture.failure()
                if why:
                    failure_message = why
                    request_quit()
                    return False
            return True

        GLib.timeout_add(8, drain)
        GLib.timeout_add(150, poll)
        loop.run()

        if failure_message:
            exit_code = 1
            print(f"error: {failure_message}", file=sys.stderr, flush=True)
            emit_meta({"type": "error", "message": failure_message})
        else:
            emit_meta({"type": "stopped"})
    except Exception as exc:
        failure_message = str(exc) or exc.__class__.__name__
        exit_code = 1
        print(f"error: {failure_message}", file=sys.stderr, flush=True)
        emit_meta({"type": "error", "message": failure_message})
    finally:
        if session is not None:
            session.stop()
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
