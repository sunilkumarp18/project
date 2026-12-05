"""Configuration loading: defaults, TOML file, validation."""

from __future__ import annotations

import os
import tomllib
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .color import ColorConfig

APP = "ambient-keys"

VALID_SOURCES = ("auto", "portal", "x11", "video", "demo")
VALID_SINKS = ("auto", "acer", "openrgb", "log")


class ConfigError(ValueError):
    pass


def config_home() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return Path(base) / APP


#: Mutter setting that keeps the compositor producing frames for screen
#: captures while a fullscreen surface would otherwise be scanned out.
SCANOUT_PAINT = "MUTTER_DEBUG_PAINT=disable-direct-scanout"


def scanout_env_path() -> Path:
    """The environment.d file that turns GNOME's direct scanout off."""
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return Path(base) / "environment.d" / "90-ambient-keys.conf"


def state_home() -> Path:
    base = os.environ.get("XDG_STATE_HOME") or os.path.join(os.path.expanduser("~"), ".local", "state")
    return Path(base) / APP


def default_config_path() -> Path:
    return config_home() / "config.toml"


def _expand(path: str) -> str:
    return os.path.expandvars(os.path.expanduser(path)) if path else path


@dataclass
class CaptureConfig:
    #: auto | portal | x11 | video | demo
    source: str = "auto"
    #: How often the screen is sampled and the keyboard updated.
    fps: float = 15.0
    #: Size the screen is downscaled to before analysis.
    width: int = 240
    height: int = 135
    #: X11 display for the x11 fallback, empty means $DISPLAY.
    display: str = ""
    #: Video file for the video source (also the best way to test).
    video: str = ""
    #: Ask the compositor to include the mouse pointer in the capture.
    cursor: bool = False


@dataclass
class OutputConfig:
    #: auto | acer | openrgb | log
    sink: str = "auto"
    #: Override the linuwu-sense sysfs attribute path.
    sysfs_path: str = ""
    #: Put the keyboard back the way it was when ambient-keys exits.
    restore: bool = True
    #: OpenRGB SDK server, for keyboards the Acer driver cannot reach.
    openrgb_host: str = "127.0.0.1"
    openrgb_port: int = 6742
    #: -1 means every controller the server reports.
    openrgb_device: int = -1
    #: Zones on the target device; 1 spreads one blended colour over it.
    openrgb_zones: int = 1


@dataclass
class WebConfig:
    #: The control page is the button the user asked for, so it is on by default.
    enabled: bool = True
    port: int = 8778


@dataclass
class ControlConfig:
    #: Listen for the laptop's own keyboard-backlight key.
    hotkeys: bool = True
    #: Brightness ladder in percent, dimmest first. The key walks it and wraps to off.
    levels: tuple = (60, 80, 100)
    #: Preferred input device for the key; the built-in keyboard is watched too.
    device: str = "Acer WMI hotkeys"


@dataclass
class Config:
    capture: CaptureConfig = field(default_factory=CaptureConfig)
    color: ColorConfig = field(default_factory=ColorConfig)
    output: OutputConfig = field(default_factory=OutputConfig)
    control: ControlConfig = field(default_factory=ControlConfig)
    web: WebConfig = field(default_factory=WebConfig)
    #: Path this configuration was loaded from, for diagnostics.
    path: Path | None = None
    #: Keys present in the file but not understood; reported once at startup.
    unknown: list[str] = field(default_factory=list)

    def validate(self) -> None:
        if self.capture.source not in VALID_SOURCES:
            raise ConfigError(
                f"capture.source must be one of {', '.join(VALID_SOURCES)}"
            )
        if self.output.sink not in VALID_SINKS:
            raise ConfigError(f"output.sink must be one of {', '.join(VALID_SINKS)}")
        if not 1.0 <= float(self.capture.fps) <= 60.0:
            raise ConfigError("capture.fps must be between 1 and 60")
        if self.capture.width < 8 or self.capture.height < 8:
            raise ConfigError("capture.width/height must be at least 8")
        if not 0 <= int(self.color.brightness) <= 100:
            raise ConfigError("color.brightness must be 0..100")
        if not 0.0 <= float(self.color.vivid) <= 1.0:
            raise ConfigError("color.vivid must be 0..1")
        if not 0.0 <= float(self.color.saturation) <= 3.0:
            raise ConfigError("color.saturation must be 0..3")
        lift = float(self.color.lift)
        if not 0.0 <= lift <= 1.0:
            raise ConfigError("color.lift must be 0..1")
        if 0.0 < lift < 0.05:
            raise ConfigError("color.lift must be 0, or at least 0.05")
        for name in ("attack", "release"):
            if not 0.0 < float(getattr(self.color, name)) <= 1.0:
                raise ConfigError(f"color.{name} must be in (0, 1]")
        if not 0.0 < float(self.color.max_updates_per_sec) <= 60.0:
            raise ConfigError("color.max_updates_per_sec must be in (0, 60]")
        if self.web.enabled and not (1024 <= int(self.web.port) <= 65535):
            raise ConfigError("web.port must be between 1024 and 65535")
        levels = [int(value) for value in self.control.levels]
        if not levels or len(levels) > 8:
            raise ConfigError("control.levels needs 1 to 8 values")
        if any(not 1 <= value <= 100 for value in levels):
            raise ConfigError("control.levels values must be between 1 and 100")
        if levels != sorted(set(levels)):
            raise ConfigError("control.levels must be sorted and unique")

    def to_toml(self) -> str:
        lines: list[str] = ["# Effective ambient-keys configuration.", ""]

        def emit(section: str, table: dict) -> None:
            lines.append(f"[{section}]")
            for key, value in table.items():
                if isinstance(value, bool):
                    rendered = "true" if value else "false"
                elif isinstance(value, float):
                    rendered = f"{value:g}"
                elif isinstance(value, str):
                    rendered = '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
                elif isinstance(value, (list, tuple)):
                    rendered = "[" + ", ".join(f"{v:g}" for v in value) + "]"
                else:
                    rendered = str(value)
                lines.append(f"{key} = {rendered}")
            lines.append("")

        emit("capture", asdict(self.capture))
        emit("color", asdict(self.color))
        emit("output", asdict(self.output))
        emit("control", asdict(self.control))
        emit("web", asdict(self.web))
        return "\n".join(lines).rstrip() + "\n"


def _apply(target, table: dict, prefix: str, unknown: list[str]) -> None:
    for key, value in table.items():
        attr = key.replace("-", "_")
        if not hasattr(target, attr):
            unknown.append(f"{prefix}.{key}")
            continue
        current = getattr(target, attr)
        try:
            if isinstance(current, bool):
                value = bool(value)
            elif isinstance(current, int) and not isinstance(current, bool):
                value = int(value)
            elif isinstance(current, float):
                value = float(value)
            elif isinstance(current, tuple):
                value = tuple(float(v) for v in value)
                # ``control.levels`` is a ladder of variable length; the other
                # tuples (white_balance) are per-channel and fixed.
                if attr != "levels" and len(value) != len(current):
                    raise ValueError(f"expected {len(current)} values")
            elif isinstance(current, str):
                value = _expand(str(value))
        except (TypeError, ValueError) as exc:
            raise ConfigError(f"{prefix}.{key}: {exc}") from exc
        setattr(target, attr, value)


def load(path: str | os.PathLike | None = None) -> Config:
    """Load configuration, falling back to defaults when the file is absent."""
    cfg = Config()
    candidate = Path(path).expanduser() if path else default_config_path()
    if not candidate.exists():
        if path:
            raise ConfigError(f"config file not found: {candidate}")
        cfg.validate()
        return cfg
    try:
        with candidate.open("rb") as handle:
            data = tomllib.load(handle)
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"{candidate}: {exc}") from exc
    except OSError as exc:
        raise ConfigError(f"{candidate}: {exc}") from exc

    unknown: list[str] = []
    sections = {
        "capture": cfg.capture,
        "color": cfg.color,
        "output": cfg.output,
        "control": cfg.control,
        "web": cfg.web,
    }
    for name, table in data.items():
        if name not in sections:
            unknown.append(name)
            continue
        if not isinstance(table, dict):
            raise ConfigError(f"[{name}] must be a table")
        _apply(sections[name], table, name, unknown)

    cfg.path = candidate
    cfg.unknown = unknown
    cfg.validate()
    return cfg
