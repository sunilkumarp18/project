"""Frame source base classes.

A source runs its own reader thread and only keeps the newest frame. The
engine samples that slot at its own rate, so a slow keyboard can never make
the capture pipeline lag behind the screen.
"""

from __future__ import annotations

import threading
import time
from typing import Callable

from ..frame import Frame


class SourceError(RuntimeError):
    """The capture pipeline could not start or died while running."""


class CaptureRefused(SourceError):
    """Capture was refused on purpose (for example it was linked to a camera).

    Unlike a dropped stream this must never be retried: retrying would ask the
    compositor for a new stream and could turn the camera on again.
    """


class FrameSource:
    name = "base"
    description = "abstract source"

    def open(self) -> None:  # pragma: no cover - interface
        pass

    def latest(self) -> Frame | None:
        return None

    def close(self) -> None:
        pass

    @property
    def alive(self) -> bool:
        return False

    @property
    def error(self) -> BaseException | None:
        return None


def wait_for_frame(
    source: FrameSource,
    timeout: float,
    stop_at: float | None = None,
    on_wait: Callable[[], None] | None = None,
    wait_after: float = 2.5,
    on_tick: Callable[[], None] | None = None,
) -> Frame | None:
    """Block until a frame exists.

    Returns ``None`` when the timeout expires or ``stop_at`` (a monotonic
    deadline) is reached, so callers can tell "nothing arrived" from "we were
    asked to stop". ``on_tick`` runs on every poll, which lets a caller keep
    other hardware in step while it waits.
    """
    started = time.monotonic()
    announced = False
    while True:
        frame = source.latest()
        if frame is not None:
            return frame
        if source.error is not None:
            raise source.error
        if on_tick is not None:
            on_tick()
        now = time.monotonic()
        if stop_at is not None and now >= stop_at:
            return None
        if now - started > timeout:
            return None
        if on_wait is not None and not announced and now - started > wait_after:
            announced = True
            on_wait()
        time.sleep(0.02)


class ThreadedSource(FrameSource):
    """Base class for sources that decode frames on a worker thread."""

    def __init__(self) -> None:
        self._latest: Frame | None = None
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._error: BaseException | None = None

    def open(self) -> None:
        self._thread = threading.Thread(
            target=self._guard, name=f"{self.name}-capture", daemon=True
        )
        self._thread.start()

    def _guard(self) -> None:
        try:
            self._run()
        except BaseException as exc:  # noqa: BLE001 - surfaced through .error
            if not self._stop.is_set():
                self._error = exc

    def _run(self) -> None:  # pragma: no cover - interface
        raise NotImplementedError

    def _push(self, frame: Frame) -> None:
        with self._lock:
            self._latest = frame

    def latest(self) -> Frame | None:
        with self._lock:
            return self._latest

    def close(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=3.0)

    @property
    def stopping(self) -> bool:
        return self._stop.is_set()

    @property
    def alive(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    @property
    def error(self) -> BaseException | None:
        return self._error
