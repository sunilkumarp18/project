"""Sink selection."""

from __future__ import annotations

import socket

from ..config import OutputConfig
from .base import Sink, SinkError

__all__ = ["Sink", "SinkError", "build", "openrgb_reachable"]


def openrgb_reachable(host: str, port: int, timeout: float = 0.4) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def build(cfg: OutputConfig, dry_run: bool = False) -> Sink:
    choice = "log" if dry_run else cfg.sink
    if choice == "auto":
        from .acer import find_attribute

        if find_attribute(cfg.sysfs_path) is not None:
            choice = "acer"
        elif openrgb_reachable(cfg.openrgb_host, cfg.openrgb_port):
            choice = "openrgb"
        else:
            choice = "log"

    if choice == "acer":
        from .acer import AcerSink

        return AcerSink(path=cfg.sysfs_path, restore=cfg.restore)
    if choice == "openrgb":
        from .openrgb import OpenRgbSink

        return OpenRgbSink(
            host=cfg.openrgb_host,
            port=cfg.openrgb_port,
            device=cfg.openrgb_device,
            zones=cfg.openrgb_zones,
        )
    if choice == "log":
        from .log import LogSink

        return LogSink(verbose=dry_run)
    raise SinkError(f"unknown output sink: {choice}")
