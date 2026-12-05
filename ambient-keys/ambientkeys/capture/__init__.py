"""Frame source selection."""

from __future__ import annotations

import os

from ..config import CaptureConfig, ConfigError
from .base import FrameSource, SourceError

__all__ = ["FrameSource", "SourceError", "build", "describe_options"]


def on_wayland() -> bool:
    if os.environ.get("WAYLAND_DISPLAY"):
        return True
    return os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland"


def build(cfg: CaptureConfig) -> FrameSource:
    """Create the configured source, resolving ``auto`` for this session."""
    choice = cfg.source
    if choice == "auto":
        if on_wayland():
            choice = "portal"
        elif os.environ.get("DISPLAY"):
            choice = "x11"
        else:
            choice = "demo"

    if choice == "portal":
        from .portal import PortalSource

        return PortalSource(
            width=cfg.width,
            height=cfg.height,
            fps=cfg.fps,
            cursor=cfg.cursor,
        )
    if choice == "x11":
        from .ffmpeg import X11Source, detect_display_size

        display, screen_w, screen_h = detect_display_size(cfg.display)
        return X11Source(display, screen_w, screen_h, cfg.width, cfg.height, cfg.fps)
    if choice == "video":
        from .ffmpeg import VideoSource

        if not cfg.video:
            raise ConfigError("capture.source = \"video\" needs capture.video = \"path/to/file.mp4\"")
        return VideoSource(cfg.video, cfg.width, cfg.height, cfg.fps)
    if choice == "demo":
        from .demo import DemoSource

        return DemoSource(cfg.width, cfg.height, cfg.fps)
    raise ConfigError(f"unknown capture source: {choice}")


def describe_options() -> list[str]:
    return ["auto", "portal", "x11", "video", "demo"]
