"""Configuration: defaults, TOML loading, validation and writing."""

from __future__ import annotations

import os
import tomllib
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .color import hex_to_rgb

APP = "kbd-dashboard"

VALID_MODES = ("battery",)


class ConfigError(ValueError):
    pass


def config_home() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return Path(base) / APP


def state_home() -> Path:
    base = os.environ.get("XDG_STATE_HOME") or os.path.join(
        os.path.expanduser("~"), ".local", "state"
    )
    return Path(base) / APP


def default_config_path() -> Path:
    return config_home() / "config.toml"


def _expand(path: str) -> str:
    return os.path.expandvars(os.path.expanduser(path)) if path else path


@dataclass
class OutputConfig:
    #: Override the linuwu-sense sysfs attribute path.
    sysfs_path: str = ""
    #: Put the keyboard back the way it was when the daemon exits.
    restore: bool = True


@dataclass
class ColorConfig:
    #: Steady base colour for all four zones. No screen capture is involved.
    #: The default is a dim blue, so the ambient-off idle reads as a blue
    #: battery bar; use #000000 for a dark keyboard.
    base: str = "#0a2140"
    #: Firmware brightness of the four zones, 0..100.
    brightness: int = 100
    #: Time constants, in seconds, for brightening and darkening.
    attack: float = 0.18
    release: float = 0.55
    #: Ignore channel changes smaller than this (0..255) when writing.
    min_delta: int = 3
    #: Rewrite the hardware state this often even when nothing changes.
    keepalive: float = 3.0
    #: Hard cap on hardware writes per second.
    max_writes_per_sec: float = 24.0


@dataclass
class StatusConfig:
    enabled: bool = True
    #: The whole keyboard is one left-to-right battery bar. The old Wi-Fi
    #: strength mode was removed; Wi-Fi only reports connection edges.
    mode: str = "battery"
    #: A hot CPU colours the left zone red; a hot GPU colours the right.
    cpu_hot: float = 85.0
    gpu_hot: float = 83.0
    #: On battery, strictly below this percentage a yellow/red wave fires and
    #: the whole keyboard breathes bright blue; plugging in stops the breathing
    #: and the blue battery bar returns. At 10% or above the normal battery bar is shown.
    battery_low: float = 10.0


@dataclass
class EventsConfig:
    enabled: bool = True
    #: A command is "long" from this many seconds upward.
    slow_seconds: float = 10.0
    #: How many temporary animations may wait behind the visible one.
    queue: int = 8
    #: Drop repeated events of the same kind inside this window.
    min_gap: float = 0.8
    #: A fan speed change of this many RPM produces one wave.
    fan_delta: float = 120.0


@dataclass
class NotificationConfig:
    enabled: bool = True
    #: At most one notification wave in this many seconds.
    min_gap: float = 2.0


@dataclass
class WaterConfig:
    enabled: bool = True
    #: Minutes between reminders; yellow then red wave, then the bar resumes.
    interval: float = 45.0


@dataclass
class VoiceConfig:
    enabled: bool = True
    #: How long a listening/chase/wave animation lives without a new event.
    timeout: float = 30.0


@dataclass
class TypingConfig:
    enabled: bool = True
    #: Explicit input device; empty means the built-in AT keyboard.
    device: str = ""
    #: Keystrokes per second that count as full heat.
    full_speed: float = 8.0
    #: Half-life of the cool-down, in seconds.
    half_life: float = 1.4
    #: Maximum alpha of the warm typing glow (0..1).
    heat: float = 0.4
    color: str = "#ff8c28"


@dataclass
class WeatherConfig:
    #: Tint the idle colour with the current weather after a full charge.
    enabled: bool = True
    #: Set both to a coordinate to skip IP geolocation; 0/0 means look it up.
    latitude: float = 0.0
    longitude: float = 0.0
    #: How often Open-Meteo is asked for a new reading.
    refresh_seconds: float = 900.0
    #: Network timeout for the weather and geolocation requests.
    timeout: float = 4.0


@dataclass
class WatchConfig:
    #: Read the journal for sudo commands and Howdy face results.
    enabled: bool = True
    sudo: bool = True
    face: bool = True
    #: How long the white scanning chase runs without a result.
    face_timeout: float = 12.0


@dataclass
class DashboardConfig:
    fps: float = 30.0
    #: The event socket the shell hook and nc use.
    socket: str = "/tmp/kbd.sock"
    http: bool = True
    http_port: int = 8780


@dataclass
class Config:
    output: OutputConfig = field(default_factory=OutputConfig)
    color: ColorConfig = field(default_factory=ColorConfig)
    status: StatusConfig = field(default_factory=StatusConfig)
    events: EventsConfig = field(default_factory=EventsConfig)
    notifications: NotificationConfig = field(default_factory=NotificationConfig)
    water: WaterConfig = field(default_factory=WaterConfig)
    voice: VoiceConfig = field(default_factory=VoiceConfig)
    typing: TypingConfig = field(default_factory=TypingConfig)
    weather: WeatherConfig = field(default_factory=WeatherConfig)
    watch: WatchConfig = field(default_factory=WatchConfig)
    dashboard: DashboardConfig = field(default_factory=DashboardConfig)
    #: Path this configuration was loaded from, for doctor.
    path: Path | None = None
    #: Keys present in the file but not understood; reported once at startup.
    unknown: list[str] = field(default_factory=list)

    def validate(self) -> None:
        try:
            hex_to_rgb(self.color.base)
        except (TypeError, ValueError) as exc:
            raise ConfigError(f"color.base: {exc}") from exc
        if not 0 <= int(self.color.brightness) <= 100:
            raise ConfigError("color.brightness must be 0..100")
        if not 0.0 < float(self.color.attack) <= 3.0:
            raise ConfigError("color.attack must be in (0, 3]")
        if not 0.0 < float(self.color.release) <= 5.0:
            raise ConfigError("color.release must be in (0, 5]")
        if not 0 <= int(self.color.min_delta) <= 64:
            raise ConfigError("color.min_delta must be 0..64")
        if not 0.5 <= float(self.color.keepalive) <= 120.0:
            raise ConfigError("color.keepalive must be between 0.5 and 120")
        if not 1.0 <= float(self.color.max_writes_per_sec) <= 60.0:
            raise ConfigError("color.max_writes_per_sec must be between 1 and 60")
        if self.status.mode not in VALID_MODES:
            raise ConfigError("status.mode must be battery")
        for name in ("cpu", "gpu"):
            hot = float(getattr(self.status, f"{name}_hot"))
            if not 0.0 < hot <= 120.0:
                raise ConfigError(f"status.{name}_hot must be in (0, 120]")
        if not 1.0 <= float(self.status.battery_low) <= 100.0:
            raise ConfigError("status.battery_low must be 1..100")
        if not 1.0 <= float(self.events.slow_seconds) <= 3600.0:
            raise ConfigError("events.slow_seconds must be between 1 and 3600")
        if not 10.0 <= float(self.events.fan_delta) <= 1000.0:
            raise ConfigError("events.fan_delta must be between 10 and 1000 RPM")
        if not 1 <= int(self.events.queue) <= 32:
            raise ConfigError("events.queue must be between 1 and 32")
        if not 0.0 <= float(self.events.min_gap) <= 60.0:
            raise ConfigError("events.min_gap must be 0..60")
        if not 0.0 <= float(self.notifications.min_gap) <= 120.0:
            raise ConfigError("notifications.min_gap must be 0..120")
        if not 1.0 <= float(self.water.interval) <= 1440.0:
            raise ConfigError("water.interval must be between 1 and 1440 minutes")
        if not 1.0 <= float(self.voice.timeout) <= 600.0:
            raise ConfigError("voice.timeout must be between 1 and 600")
        if not 0.5 <= float(self.typing.full_speed) <= 50.0:
            raise ConfigError("typing.full_speed must be 0.5..50")
        if not 0.05 <= float(self.typing.half_life) <= 30.0:
            raise ConfigError("typing.half_life must be 0.05..30")
        if not 0.0 <= float(self.typing.heat) <= 1.0:
            raise ConfigError("typing.heat must be 0..1")
        try:
            hex_to_rgb(self.typing.color)
        except ValueError as exc:
            raise ConfigError(f"typing.color: {exc}") from exc
        latitude = float(self.weather.latitude)
        longitude = float(self.weather.longitude)
        if not -90.0 <= latitude <= 90.0:
            raise ConfigError("weather.latitude must be -90..90")
        if not -180.0 <= longitude <= 180.0:
            raise ConfigError("weather.longitude must be -180..180")
        if (latitude == 0.0) != (longitude == 0.0):
            raise ConfigError(
                "weather.latitude and weather.longitude must both be set, "
                "or both 0 to look the location up by IP"
            )
        if not 60.0 <= float(self.weather.refresh_seconds) <= 86400.0:
            raise ConfigError("weather.refresh_seconds must be 60..86400")
        if not 1.0 <= float(self.weather.timeout) <= 30.0:
            raise ConfigError("weather.timeout must be 1..30")
        if not 3.0 <= float(self.watch.face_timeout) <= 120.0:
            raise ConfigError("watch.face_timeout must be 3..120")
        if not 5.0 <= float(self.dashboard.fps) <= 60.0:
            raise ConfigError("dashboard.fps must be between 5 and 60")
        if not self.dashboard.socket or "\n" in self.dashboard.socket:
            raise ConfigError("dashboard.socket must be a non-empty path")
        if not 1024 <= int(self.dashboard.http_port) <= 65535:
            raise ConfigError("dashboard.http_port must be between 1024 and 65535")

    def to_toml(self) -> str:
        lines: list[str] = ["# Effective kbd-dashboard configuration.", ""]

        def value_text(value) -> str:
            if isinstance(value, bool):
                return "true" if value else "false"
            if isinstance(value, float):
                return f"{value:g}"
            if isinstance(value, int):
                return str(value)
            if isinstance(value, str):
                return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
            raise TypeError(f"cannot render {value!r}")

        def section(name: str, table: dict) -> None:
            lines.append(f"[{name}]")
            for key, value in table.items():
                lines.append(f"{key} = {value_text(value)}")
            lines.append("")

        section("output", asdict(self.output))
        section("color", asdict(self.color))
        section("status", asdict(self.status))
        section("events", asdict(self.events))
        section("notifications", asdict(self.notifications))
        section("water", asdict(self.water))
        section("voice", asdict(self.voice))
        section("typing", asdict(self.typing))
        section("weather", asdict(self.weather))
        section("watch", asdict(self.watch))
        section("dashboard", asdict(self.dashboard))
        return "\n".join(lines).rstrip() + "\n"


def _apply(table: dict, target, prefix: str, unknown: list[str]) -> None:
    for key, value in table.items():
        name = key.replace("-", "_")
        if not hasattr(target, name):
            unknown.append(f"{prefix}.{key}")
            continue
        current = getattr(target, name)
        try:
            if isinstance(current, bool):
                value = bool(value)
            elif isinstance(current, int) and not isinstance(current, bool):
                value = int(value)
            elif isinstance(current, float):
                value = float(value)
            elif isinstance(current, str):
                value = _expand(str(value))
        except (TypeError, ValueError) as exc:
            raise ConfigError(f"{prefix}.{key}: {exc}") from exc
        setattr(target, name, value)


def _apply_notifications(table: dict, cfg: Config, unknown: list[str]) -> None:
    for key, value in table.items():
        name = key.replace("-", "_")
        if name not in ("enabled", "min_gap"):
            unknown.append(f"notifications.{key}")
            continue
        try:
            if name == "enabled":
                cfg.notifications.enabled = bool(value)
            else:
                cfg.notifications.min_gap = float(value)
        except (TypeError, ValueError) as exc:
            raise ConfigError(f"notifications.{key}: {exc}") from exc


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
        "output": cfg.output,
        "color": cfg.color,
        "status": cfg.status,
        "events": cfg.events,
        "water": cfg.water,
        "voice": cfg.voice,
        "typing": cfg.typing,
        "weather": cfg.weather,
        "watch": cfg.watch,
        "dashboard": cfg.dashboard,
    }
    for name, table in data.items():
        if name == "notifications":
            if not isinstance(table, dict):
                raise ConfigError("[notifications] must be a table")
            _apply_notifications(table, cfg, unknown)
            continue
        target = sections.get(name)
        if target is None:
            unknown.append(name)
            continue
        if not isinstance(table, dict):
            raise ConfigError(f"[{name}] must be a table")
        _apply(table, target, name, unknown)

    if cfg.status.mode in ("zones", "vu", "wifi"):
        # The four-zone and Wi-Fi strength modes were removed; old files now
        # open in the battery bar instead of refusing to start.
        cfg.status.mode = "battery"
    cfg.path = candidate
    cfg.unknown = unknown
    cfg.validate()
    return cfg
