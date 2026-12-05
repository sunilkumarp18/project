"""ffmpeg backed sources: a video file, or the X11 root window."""

from __future__ import annotations

import collections
import os
import re
import subprocess
import threading
from typing import Sequence

from ..frame import Frame
from .base import SourceError, ThreadedSource


def _ffmpeg() -> str:
    path = os.environ.get("AMBIENT_KEYS_FFMPEG") or "ffmpeg"
    return path


class FFmpegSource(ThreadedSource):
    """Reads fixed size RGB24 frames from an ffmpeg pipe."""

    def __init__(
        self,
        input_args: Sequence[str],
        width: int,
        height: int,
        name: str = "ffmpeg",
        description: str = "",
        extra_output_args: Sequence[str] = (),
    ) -> None:
        super().__init__()
        self.name = name
        self.description = description
        self.width = int(width)
        self.height = int(height)
        self._input_args = list(input_args)
        self._extra = list(extra_output_args)
        self._proc: subprocess.Popen[bytes] | None = None
        self._stderr: collections.deque[str] = collections.deque(maxlen=6)

    def command(self) -> list[str]:
        return [
            _ffmpeg(),
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            *self._input_args,
            "-an",
            "-sn",
            "-dn",
            "-vf",
            f"scale={self.width}:{self.height}:flags=bilinear",
            *self._extra,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ]

    def _drain_stderr(self, proc: subprocess.Popen[bytes]) -> None:
        assert proc.stderr is not None
        for raw in proc.stderr:
            text = raw.decode("utf-8", "replace").strip()
            if text:
                self._stderr.append(text)

    def _run(self) -> None:
        size = self.width * self.height * 3
        cmd = self.command()
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                bufsize=0,
            )
        except FileNotFoundError as exc:
            raise SourceError(
                "ffmpeg was not found; install it with: sudo apt install ffmpeg"
            ) from exc
        self._proc = proc
        drain = threading.Thread(target=self._drain_stderr, args=(proc,), daemon=True)
        drain.start()
        assert proc.stdout is not None
        try:
            while not self.stopping:
                data = _read_exact(proc.stdout, size)
                if data is None:
                    break
                self._push(Frame(self.width, self.height, data))
        finally:
            _terminate(proc)
            drain.join(timeout=1.0)

        if self.stopping:
            return
        code = proc.poll()
        detail = "; ".join(self._stderr) or "no ffmpeg output"
        raise SourceError(f"{self.name} capture stopped (ffmpeg exit {code}): {detail}")

    def close(self) -> None:
        super().close()
        if self._proc is not None:
            _terminate(self._proc)


def _read_exact(stream, size: int) -> bytes | None:
    """Read exactly ``size`` bytes; ``None`` on a clean EOF."""
    chunks: list[bytes] = []
    remaining = size
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    if len(chunks) == 1:
        return chunks[0]
    return b"".join(chunks)


def _terminate(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=2.0)
    except subprocess.TimeoutExpired:
        proc.kill()
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            pass
    except OSError:
        pass


class VideoSource(FFmpegSource):
    """Samples a video file on repeat, for previews and test runs."""

    def __init__(self, path: str, width: int, height: int, fps: float = 15.0) -> None:
        self.path = path
        super().__init__(
            input_args=["-re", "-stream_loop", "-1", "-i", path],
            width=width,
            height=height,
            name="video",
            description=f"video:{os.path.basename(path)}",
            extra_output_args=["-r", f"{max(1, int(round(fps)))}"],
        )

    def _run(self) -> None:
        if not os.path.exists(self.path):
            raise SourceError(f"video not found: {self.path}")
        super()._run()


class X11Source(FFmpegSource):
    """Captures the X11 root window.

    The grab size is the screen; the frames handed to the analyser are the
    small configured size, so the pipe carries kilobytes rather than megabytes.
    On a Wayland session this only sees XWayland clients, which is why the
    portal source exists; it is still the right choice on an X11 session.
    """

    def __init__(
        self,
        display: str,
        grab_width: int,
        grab_height: int,
        width: int,
        height: int,
        fps: float = 15.0,
    ) -> None:
        self.display = display
        self.grab_width = int(grab_width)
        self.grab_height = int(grab_height)
        super().__init__(
            input_args=[
                "-f",
                "x11grab",
                "-framerate",
                f"{max(1, int(round(fps)))}",
                "-video_size",
                f"{self.grab_width}x{self.grab_height}",
                "-i",
                display,
            ],
            width=width,
            height=height,
            name="x11",
            description=f"x11grab {display} {self.grab_width}x{self.grab_height}",
            extra_output_args=["-r", f"{max(1, int(round(fps)))}"],
        )


_MONITOR_RE = re.compile(r"^\s*(\S+)\s+connected(?:\s+primary)?\s+(\d+)x(\d+)\+(\d+)\+(\d+)", re.M)


def detect_display_size(display: str) -> tuple[str, int, int]:
    """Return (display, width, height) for the X11 root window."""
    env_display = display or os.environ.get("DISPLAY") or ":0"
    try:
        out = subprocess.run(
            ["xrandr", "--query"],
            capture_output=True,
            text=True,
            timeout=3,
            env={**os.environ, "DISPLAY": env_display},
        ).stdout
        matches = _MONITOR_RE.findall(out)
        if matches:
            name, w, h, *_ = matches[0]
            if int(w) > 0 and int(h) > 0:
                return env_display, int(w), int(h)
            del name
    except (OSError, subprocess.SubprocessError):
        pass

    try:
        out = subprocess.run(
            ["xdpyinfo"],
            capture_output=True,
            text=True,
            timeout=3,
            env={**os.environ, "DISPLAY": env_display},
        ).stdout
        match = re.search(r"dimensions:\s+(\d+)x(\d+)", out)
        if match:
            return env_display, int(match.group(1)), int(match.group(2))
    except (OSError, subprocess.SubprocessError):
        pass

    return env_display, 1920, 1080
