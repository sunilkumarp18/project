"""Wayland screen capture through the XDG desktop portal.

On a Wayland session nothing can read the framebuffer directly; the
compositor hands out a PipeWire stream through ``org.freedesktop.portal
.ScreenCast`` instead. This module negotiates that stream (asking for a
persistent permission so the dialog only appears once) and reads downscaled
RGB frames out of it with GStreamer.
"""

from __future__ import annotations

import json
import os
import select
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from ..config import state_home
from ..frame import Frame
from .base import CaptureRefused, SourceError, ThreadedSource
from .ffmpeg import _terminate

PORTAL_BUS = "org.freedesktop.portal.Desktop"
PORTAL_PATH = "/org/freedesktop/portal/desktop"
SCREENCAST_IFACE = "org.freedesktop.portal.ScreenCast"
REQUEST_IFACE = "org.freedesktop.portal.Request"
SESSION_IFACE = "org.freedesktop.portal.Session"
PROPERTIES_IFACE = "org.freedesktop.DBus.Properties"

SOURCE_MONITOR = 1
CURSOR_HIDDEN = 1
CURSOR_EMBEDDED = 2
PERSIST_PERSISTENT = 2

#: How long a user has to answer the "share your screen" dialog.
PERMISSION_TIMEOUT = float(os.environ.get("AMBIENT_KEYS_PORTAL_TIMEOUT", "120"))


def token_path() -> Path:
    return state_home() / "portal-restore-token"


def load_token() -> str:
    try:
        return token_path().read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def save_token(token: str) -> None:
    if not token:
        return
    try:
        token_path().parent.mkdir(parents=True, exist_ok=True)
        token_path().write_text(token + "\n", encoding="utf-8")
    except OSError:
        pass


def gst_binary() -> str | None:
    return shutil.which("gst-launch-1.0")


class PortalSource(ThreadedSource):
    """Monitor capture via the portal's PipeWire screencast."""

    name = "portal"
    description = "XDG portal screencast (Wayland)"

    def __init__(
        self,
        width: int = 240,
        height: int = 135,
        fps: float = 15.0,
        cursor: bool = False,
        timeout: float | None = None,
    ) -> None:
        super().__init__()
        self.width = int(width)
        self.height = int(height)
        self.fps = max(1.0, float(fps))
        self.cursor = bool(cursor)
        self.timeout = PERMISSION_TIMEOUT if timeout is None else float(timeout)
        self.bus = None
        self.session_handle: str | None = None
        self.node_property = ""
        self._proc: subprocess.Popen[bytes] | None = None
        self._pipewire_fd: int | None = None
        self.client_name = f"ambient-keys-{os.getpid()}"
        self._stderr: list[str] = []
        self._stderr_lock = threading.Lock()
        self._counter = 0
        self._frames = 0
        self._checks = 0
        self._guarded = False

    # -- portal plumbing ------------------------------------------------

    def _connect(self):
        try:
            import dbus
            from dbus.mainloop.glib import DBusGMainLoop
        except ImportError as exc:  # pragma: no cover - depends on the host
            raise SourceError(
                "Wayland capture needs python3-dbus and python3-gi: "
                "sudo apt install python3-dbus python3-gi"
            ) from exc
        DBusGMainLoop(set_as_default=True)
        try:
            self.bus = dbus.SessionBus()
        except Exception as exc:  # noqa: BLE001
            raise SourceError(f"cannot reach the session bus: {exc}") from exc
        return dbus

    def _proxy(self, path: str, interface: str):
        import dbus

        return dbus.Interface(self.bus.get_object(PORTAL_BUS, path), interface)

    def _sender_token(self) -> str:
        unique = self.bus.get_unique_name()
        return unique[1:].replace(".", "_") if unique.startswith(":") else unique.replace(".", "_")

    def _token(self) -> str:
        self._counter += 1
        return f"ak{os.getpid()}{self._counter}{uuid.uuid4().hex[:6]}"

    def _call_request(self, method: str, options: dict, *args) -> dict:
        """Call a ScreenCast method that answers on its request object.

        The portal can emit ``Response`` before the method call returns, so the
        signal receiver is installed on the predicted request path first.
        """
        token = self._token()
        request_path = f"{PORTAL_PATH}/request/{self._sender_token()}/{token}"
        options = dict(options)
        options["handle_token"] = token
        box: dict[str, Any] = {}

        def on_response(response, results):
            box["response"] = int(response)
            box["results"] = results

        self.bus.add_signal_receiver(
            on_response,
            signal_name="Response",
            dbus_interface=REQUEST_IFACE,
            path=request_path,
        )
        try:
            getattr(self._proxy(PORTAL_PATH, SCREENCAST_IFACE), method)(*args, options)
            return self._await(request_path, box, self.timeout)
        finally:
            try:
                self.bus.remove_signal_receiver(
                    on_response, signal_name="Response", dbus_interface=REQUEST_IFACE
                )
            except Exception:  # noqa: BLE001 - best effort
                pass

    def _await(self, request_path: str, box: dict[str, Any], timeout: float) -> dict:
        from gi.repository import GLib

        state = {"elapsed": 0.0, "timed_out": False, "done": False}
        if "response" not in box:
            loop = GLib.MainLoop()

            def poll() -> bool:
                if "response" in box:
                    state["done"] = True
                    loop.quit()
                    return False
                state["elapsed"] += 0.1
                if state["elapsed"] >= timeout:
                    state["timed_out"] = True
                    state["done"] = True
                    loop.quit()
                    return False
                return True

            timer = GLib.timeout_add(100, poll)
            loop.run()
            # The callback removes its own source by returning False; this only
            # catches a loop that stopped for another reason.
            if not state["done"] and timer:
                GLib.source_remove(timer)

        if state["timed_out"]:
            try:
                self._proxy(request_path, REQUEST_IFACE).Close()
            except Exception:  # noqa: BLE001 - best effort
                pass
            raise SourceError(
                "the screen sharing permission dialog was not answered. Run "
                "`ambient-keys run` from a terminal so the dialog is visible, then "
                "allow the share when it appears."
            )
        code = int(box.get("response", 2))
        if code == 1:
            raise SourceError("screen sharing was cancelled at the permission dialog")
        if code != 0:
            raise SourceError(f"the portal refused the screen cast request (code {code})")
        return box.get("results", {})

    def _version(self) -> int:
        properties = self._proxy(PORTAL_PATH, PROPERTIES_IFACE)
        try:
            value = properties.Get(SCREENCAST_IFACE, "version")
            return int(value)
        except Exception as exc:  # noqa: BLE001
            raise SourceError(f"the screen cast portal is unavailable: {exc}") from exc

    def _negotiate(self) -> tuple[int, int]:
        """Negotiate a stream, dropping a rejected restore token and retrying.

        A restore token that the compositor no longer accepts would otherwise
        wedge every later run until the file was deleted by hand.
        """
        had_token = bool(load_token())
        try:
            return self._negotiate_once()
        except SourceError as exc:
            if not had_token or "cancelled" in str(exc).lower():
                raise
            if self.session_handle:
                try:
                    self._proxy(self.session_handle, SESSION_IFACE).Close()
                except Exception:  # noqa: BLE001 - best effort
                    pass
                self.session_handle = None
            try:
                token_path().unlink()
            except OSError:
                pass
            return self._negotiate_once()

    def _negotiate_once(self) -> tuple[int, int]:
        dbus = self._connect()
        version = self._version()
        if version < 3:
            raise SourceError(
                f"the screen cast portal is too old (v{version}); Wayland capture needs v3+"
            )

        session_token = self._token()
        created = self._call_request(
            "CreateSession",
            {
                "handle_token": dbus.String(session_token),
                "session_handle_token": dbus.String(session_token),
            },
        )
        session = str(created.get("session_handle", ""))
        if not session:
            raise SourceError("the portal did not return a session handle")
        self.session_handle = session

        select: dict[str, Any] = {
            "types": dbus.UInt32(SOURCE_MONITOR),
            "multiple": dbus.Boolean(False),
            "cursor_mode": dbus.UInt32(CURSOR_EMBEDDED if self.cursor else CURSOR_HIDDEN),
            "persist_mode": dbus.UInt32(PERSIST_PERSISTENT),
        }
        token = load_token()
        if token:
            select["restore_token"] = dbus.String(token)
        self._call_request("SelectSources", select, dbus.ObjectPath(session))

        started = self._call_request("Start", {}, dbus.ObjectPath(session), "")
        save_token(str(started.get("restore_token", "")))

        streams = started.get("streams") or []
        if not streams:
            raise SourceError("the portal returned no screen streams")
        node_id = int(streams[0][0])
        properties = streams[0][1]
        size = properties.get("size")
        if size:
            self.description = f"portal screencast {int(size[0])}x{int(size[1])}"

        handle = self._proxy(PORTAL_PATH, SCREENCAST_IFACE).OpenPipeWireRemote(
            dbus.ObjectPath(session), dbus.Dictionary({}, signature="sv")
        )
        fd = handle.take() if hasattr(handle, "take") else int(handle)
        return int(fd), node_id

    # -- gstreamer ------------------------------------------------------

    def _node_property(self) -> str:
        """The property that takes the portal's numeric node id.

        ``path`` carries the node id. ``target-object`` looks up the source by
        *name*, so handing it the numeric id resolves nothing and
        ``pipewiresrc`` falls back to autoconnect — which on a laptop selects
        the webcam as the default video source. ``path`` is marked deprecated
        but it is the property the portal recipe needs, so it stays first.
        """
        if self.node_property:
            return self.node_property
        self.node_property = "path"
        try:
            listing = subprocess.run(
                [shutil.which("gst-inspect-1.0") or "gst-inspect-1.0", "pipewiresrc"],
                capture_output=True,
                text=True,
                timeout=10,
            ).stdout
            if "path" not in listing:
                raise CaptureRefused(
                    "this pipewiresrc has no `path` property, and `target-object` "
                    "with a node id silently captures the default video source "
                    "(the camera). Refusing to guess; install the GStreamer "
                    "PipeWire plugin that matches your GStreamer."
                )
        except (OSError, subprocess.SubprocessError):
            pass
        return self.node_property

    def command(self, fd: int, node: int) -> list[str]:
        """Build the gst-launch pipeline.

        The portal stream is damage driven and reports a variable framerate, so
        neither ``videorate`` nor separate ``videoscale``/``videoconvert``
        negotiate; ``videoconvertscale`` does the format change and the
        downscale in one pass. A leaky queue keeps latency bounded when the
        reader thread is slow: stale frames are dropped, never mangled.
        """
        gst = gst_binary() or "gst-launch-1.0"
        return [
            gst,
            "-q",
            "pipewiresrc",
            f"fd={fd}",
            f"{self._node_property()}={node}",
            f"client-name={self.client_name}",
            "!",
            "videoconvertscale",
            "!",
            f"video/x-raw,format=RGB,width={self.width},height={self.height}",
            "!",
            "queue",
            "max-size-buffers=2",
            "max-size-bytes=0",
            "max-size-time=0",
            "leaky=downstream",
            "!",
            "fdsink",
            "fd=1",
        ]

    def _drain_stderr(self, proc: subprocess.Popen[bytes]) -> None:
        assert proc.stderr is not None
        for raw in proc.stderr:
            text = raw.decode("utf-8", "replace").strip()
            if text:
                with self._stderr_lock:
                    self._stderr.append(text)
                    del self._stderr[:-5]

    def _refuse_camera(self) -> None:
        """Fail loudly if the capture was linked to a webcam.

        ``pipewiresrc`` autoconnects to the default video source when its
        target cannot be resolved, and that default is the camera on a laptop.
        A wrong target must stop the run, not quietly turn the camera on.
        """
        dump = shutil.which("pw-dump")
        if dump is None:
            return
        try:
            result = subprocess.run([dump], capture_output=True, text=True, timeout=6)
            graph = json.loads(result.stdout)
        except (OSError, subprocess.SubprocessError, ValueError):
            return
        nodes: dict[int, dict] = {}
        for item in graph:
            if not str(item.get("type", "")).endswith(":Node"):
                continue
            info = item.get("info") or {}
            props = info.get("props") or {}
            nodes[int(item["id"])] = {
                "name": str(props.get("node.name", "")),
                "api": str(props.get("device.api", "")),
            }
        for item in graph:
            if not str(item.get("type", "")).endswith(":Link"):
                continue
            info = item.get("info") or {}
            source = info.get("output-node-id")
            sink = info.get("input-node-id")
            if source is None or sink is None:
                continue
            downstream = nodes.get(int(sink))
            upstream = nodes.get(int(source))
            if downstream is None or upstream is None:
                continue
            if not downstream["name"].startswith("ambient-keys"):
                continue
            if upstream["api"] == "v4l2" or upstream["name"].startswith("v4l2_input"):
                raise CaptureRefused(
                    "the capture was linked to the camera instead of the screen, so "
                    "it was stopped for good. Run `ambient-keys doctor` and check "
                    "the privacy section before trying again."
                )

    def _read_frame(self, stream, size: int) -> bytes | None:
        """Read one frame, checking the graph while the first one is pending.

        The camera guard cannot wait for a buffer: a camera that never delivers
        a frame would otherwise stay on unnoticed, so the PipeWire graph is
        inspected about once a second until frames flow, and at most sixty
        times if no frame ever arrives. After that the link is fixed, so the
        checks stop: a static screen must not spawn ``pw-dump`` forever.
        """
        buffer = bytearray()
        next_check = time.monotonic() + 0.8
        while len(buffer) < size:
            if self.stopping:
                return None
            ready, _, _ = select.select([stream], [], [], 0.2)
            if ready:
                chunk = os.read(stream.fileno(), size - len(buffer))
                if not chunk:
                    return None
                buffer += chunk
            elif not self._guarded and time.monotonic() >= next_check:
                self._refuse_camera()
                self._checks += 1
                if self._frames or self._checks >= 60:
                    self._guarded = True
                next_check = time.monotonic() + 1.0
        return bytes(buffer)

    def _stream_once(self, fd: int, node: int) -> str:
        """Run one gst pipeline to completion. Returns its stderr tail."""
        cmd = self.command(fd, node)
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                bufsize=0,
                pass_fds=(fd,),
            )
        except OSError as exc:
            raise SourceError(f"cannot start gstreamer: {exc}") from exc
        self._proc = proc
        drain = threading.Thread(target=self._drain_stderr, args=(proc,), daemon=True)
        drain.start()
        size = self.width * self.height * 3
        assert proc.stdout is not None
        try:
            while not self.stopping:
                data = self._read_frame(proc.stdout, size)
                if data is None:
                    break
                self._push(Frame(self.width, self.height, data))
                self._frames += 1
        finally:
            _terminate(proc)
            drain.join(timeout=1.0)
        with self._stderr_lock:
            return " | ".join(self._stderr)

    def _run(self) -> None:
        fd, node = self._negotiate()
        if fd < 0:
            raise SourceError("the portal did not hand over a PipeWire file descriptor")
        self._pipewire_fd = fd
        if gst_binary() is None:
            raise SourceError(
                "gst-launch-1.0 was not found; install gstreamer1.0-tools and "
                "gstreamer1.0-pipewire"
            )
        attempts = 0
        while not self.stopping:
            attempts += 1
            with self._stderr_lock:
                self._stderr.clear()
            detail = self._stream_once(fd, node)
            if self.stopping:
                return
            # The compositor publishes the node a moment after Start returns;
            # the first connection can lose that race.
            if "target not found" in detail and attempts <= 3:
                time.sleep(0.3)
                continue
            raise SourceError(f"the screen cast stream ended: {detail or 'no gstreamer output'}")

    def close(self) -> None:
        super().close()
        if self._proc is not None:
            _terminate(self._proc)
            self._proc = None
        if self._pipewire_fd is not None:
            try:
                os.close(self._pipewire_fd)
            except OSError:
                pass
            self._pipewire_fd = None
        if self.session_handle and self.bus is not None:
            try:
                self._proxy(self.session_handle, SESSION_IFACE).Close()
            except Exception:  # noqa: BLE001 - best effort
                pass
        self.session_handle = None
        self.bus = None
