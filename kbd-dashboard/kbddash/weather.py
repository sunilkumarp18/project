"""Open-Meteo weather for the idle keyboard colour. No API key.

The keyboard's idle colour after a full charge follows the current weather:
cold temperatures tint it blue, warm ones orange, rain makes it flicker
slowly, and a thunderstorm gets a brief yellow/white flash. The data comes
from Open-Meteo's free endpoint; the location is either configured or found
once by IP geolocation (Open-Meteo itself does not geolocate an address).
Everything here is decorative and best effort: a network failure keeps the
last reading and never blocks the frame loop.
"""

from __future__ import annotations

import json
import math
import os
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable

from .color import RGB, clamp, mix, scale
from .config import WeatherConfig, state_home

OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
#: Keyless IP geolocation services, tried in order. The second accepts IPv4
#: only, so it is the fallback for hosts where the first is unreachable.
GEO_URLS = (
    "https://get.geojs.io/v1/ip/geo.json",
    "https://ipapi.co/json/",
)

#: Cold end and warm end of the idle tint, both dim enough to sit on a desk.
COLD = (20, 54, 140)
WARM = (178, 68, 18)
SNOW = (132, 156, 196)
STORM = (28, 24, 54)


def kind_for(code: int) -> str:
    """Map a WMO weather code to the six kinds the keyboard distinguishes."""
    code = int(code)
    if 95 <= code <= 99:
        return "thunder"
    if code in (45, 48):
        return "fog"
    if 71 <= code <= 77 or code in (85, 86):
        return "snow"
    if 51 <= code <= 67 or 80 <= code <= 82:
        return "rain"
    if code == 0:
        return "clear"
    return "clouds"


@dataclass(frozen=True)
class Weather:
    temperature: float
    code: int
    is_day: bool = True
    precipitation: float = 0.0
    wind: float = 0.0
    latitude: float = 0.0
    longitude: float = 0.0
    place: str = ""
    fetched: float = 0.0

    @property
    def kind(self) -> str:
        return kind_for(self.code)

    def facts(self) -> dict:
        return {
            "temperature": round(float(self.temperature), 1),
            "code": int(self.code),
            "kind": self.kind,
            "is_day": bool(self.is_day),
            "precipitation": round(float(self.precipitation), 2),
            "wind": round(float(self.wind), 1),
            "latitude": round(float(self.latitude), 4),
            "longitude": round(float(self.longitude), 4),
            "place": self.place,
            "fetched": round(float(self.fetched), 1),
        }


def parse_current(
    payload: dict | str,
    latitude: float,
    longitude: float,
    place: str = "",
    now: float | None = None,
) -> Weather:
    """Parse Open-Meteo's ``current`` block. Raises ValueError when unusable."""
    if isinstance(payload, str):
        payload = json.loads(payload)
    if not isinstance(payload, dict):
        raise ValueError("weather payload is not an object")
    current = payload.get("current")
    if not isinstance(current, dict):
        raise ValueError("weather payload has no current block")
    try:
        temperature = float(current["temperature_2m"])
        code = int(current["weather_code"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(f"weather payload is missing data: {exc}") from exc
    precipitation = 0.0
    for key in ("precipitation", "rain", "showers", "snowfall"):
        try:
            precipitation += float(current.get(key) or 0.0)
        except (TypeError, ValueError):
            continue
    try:
        wind = float(current.get("wind_speed_10m") or 0.0)
    except (TypeError, ValueError):
        wind = 0.0
    try:
        is_day = bool(int(current.get("is_day", 1)))
    except (TypeError, ValueError):
        is_day = True
    return Weather(
        temperature=temperature,
        code=code,
        is_day=is_day,
        precipitation=precipitation,
        wind=wind,
        latitude=float(latitude),
        longitude=float(longitude),
        place=place,
        fetched=time.time() if now is None else float(now),
    )


def parse_location(payload: dict | str) -> tuple[float, float, str]:
    """Read a latitude/longitude/place from either geolocation service."""
    if isinstance(payload, str):
        payload = json.loads(payload)
    if not isinstance(payload, dict):
        raise ValueError("location payload is not an object")
    latitude = payload.get("latitude", payload.get("lat"))
    longitude = payload.get("longitude", payload.get("lon"))
    try:
        lat = float(latitude)
        lon = float(longitude)
    except (TypeError, ValueError) as exc:
        raise ValueError("location payload has no coordinates") from exc
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        raise ValueError("location coordinates are out of range")
    place = payload.get("city") or payload.get("region") or ""
    return (lat, lon, str(place).strip()[:48])


def base_color(weather: Weather) -> RGB:
    """Cold blue through warm orange, with snow and storms dimmed."""
    span = clamp((float(weather.temperature) - 4.0) / 20.0)
    color = mix(COLD, WARM, span)
    if weather.kind == "snow":
        color = mix(color, SNOW, 0.55)
    elif weather.kind == "thunder":
        color = mix(color, STORM, 0.55)
    elif weather.kind == "fog":
        color = mix(color, (96, 100, 108), 0.35)
    return color


def flicker(weather: Weather, now: float) -> float:
    """Slow rain flicker, a faster storm rumble, steady for everything else."""
    phase = 2.0 * math.pi * float(now)
    if weather.kind == "rain":
        return 0.58 + 0.42 * (0.5 + 0.5 * math.sin(phase / 4.6))
    if weather.kind == "thunder":
        return 0.42 + 0.30 * (0.5 + 0.5 * math.sin(phase / 1.35))
    if weather.kind == "snow":
        return 0.82 + 0.18 * (0.5 + 0.5 * math.sin(phase / 7.0))
    return 1.0


def tint(weather: Weather, now: float) -> list[RGB]:
    """The four idle zones for this weather at this moment."""
    color = scale(base_color(weather), flicker(weather, now))
    return [color] * 4


class WeatherWatcher:
    """Refresh the weather in the background and keep the last good reading."""

    def __init__(
        self,
        cfg: WeatherConfig,
        callback: Callable[[Weather], None] | None = None,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.cfg = cfg
        self.callback = callback or (lambda weather: None)
        self.log = log or (lambda message: None)
        self.weather: Weather | None = None
        self.error = ""
        self.updated_at = 0.0
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._warned = False
        self._path = state_home() / "weather.json"

    # -- cache -----------------------------------------------------------

    def load(self) -> None:
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            block = data.get("weather")
            if isinstance(block, dict):
                self.weather = Weather(**block)
                # `fetched` is wall-clock time, not the monotonic clock used
                # for `updated` in the status output. Leave it unknown.
                self.updated_at = 0.0
        except (OSError, ValueError, TypeError):
            pass

    def save(self) -> None:
        if self.weather is None:
            return
        try:
            # Preserve the geolocation cache written by `_save_location`;
            # otherwise every refresh would geolocate again.
            data: dict = {}
            try:
                loaded = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except (OSError, ValueError):
                pass
            data["version"] = 1
            data["weather"] = asdict(self.weather)
            self._path.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(data, sort_keys=True) + "\n"
            handle, temporary = tempfile.mkstemp(
                prefix=".weather-", dir=self._path.parent
            )
            with os.fdopen(handle, "w", encoding="utf-8") as stream:
                stream.write(payload)
            os.replace(temporary, self._path)
        except OSError:
            pass

    # -- fetching --------------------------------------------------------

    def _get_json(self, url: str) -> dict:
        request = urllib.request.Request(
            url,
            headers={"User-Agent": "kbd-dashboard/1.0 (weather idle)"},
        )
        with urllib.request.urlopen(
            request, timeout=max(1.0, float(self.cfg.timeout))
        ) as response:
            body = response.read(65536)
        data = json.loads(body.decode("utf-8", "replace"))
        if not isinstance(data, dict):
            raise ValueError("the server sent an object that is not JSON")
        return data

    def locate(self) -> tuple[float, float, str]:
        if float(self.cfg.latitude) or float(self.cfg.longitude):
            return (
                float(self.cfg.latitude),
                float(self.cfg.longitude),
                "",
            )
        cached = self._cached_location()
        if cached is not None:
            return cached
        last_error = ""
        for url in GEO_URLS:
            try:
                lat, lon, place = parse_location(self._get_json(url))
            except (OSError, ValueError, urllib.error.URLError) as exc:
                last_error = str(exc)
                continue
            self._save_location(lat, lon, place)
            return (lat, lon, place)
        raise ValueError(f"could not determine the current location: {last_error}")

    def _cached_location(self) -> tuple[float, float, str] | None:
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            location = data.get("location")
            if not isinstance(location, dict):
                return None
            if time.time() - float(location.get("at") or 0.0) > 86400.0:
                return None
            return (
                float(location["latitude"]),
                float(location["longitude"]),
                str(location.get("place") or ""),
            )
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def _save_location(self, latitude: float, longitude: float, place: str) -> None:
        try:
            data: dict = {}
            try:
                loaded = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except (OSError, ValueError):
                pass
            data["version"] = 1
            data["location"] = {
                "latitude": latitude,
                "longitude": longitude,
                "place": place,
                "at": time.time(),
            }
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(json.dumps(data, sort_keys=True) + "\n", encoding="utf-8")
        except OSError:
            pass

    def fetch(self) -> Weather:
        latitude, longitude, place = self.locate()
        query = urllib.parse.urlencode(
            {
                "latitude": f"{latitude:.4f}",
                "longitude": f"{longitude:.4f}",
                "current": (
                    "temperature_2m,weather_code,is_day,precipitation,"
                    "rain,showers,snowfall,wind_speed_10m"
                ),
                "timezone": "auto",
            }
        )
        return parse_current(
            self._get_json(f"{OPEN_METEO}?{query}"),
            latitude,
            longitude,
            place,
        )

    def refresh(self) -> bool:
        try:
            weather = self.fetch()
        except (OSError, ValueError, urllib.error.URLError) as exc:
            self.error = str(exc)
            if not self._warned:
                self._warned = True
                self.log(f"  weather   {self.error}")
            return False
        self.weather = weather
        self.error = ""
        self.updated_at = time.monotonic()
        self.save()
        try:
            self.callback(weather)
        except Exception as exc:  # noqa: BLE001 - a callback must not kill the thread
            self.log(f"  weather   callback failed: {exc}")
        return True

    # -- lifecycle -------------------------------------------------------

    def _run(self) -> None:
        delay = 0.0
        failures = 0
        while not self._stop.wait(delay):
            if self.refresh():
                failures = 0
                delay = max(30.0, float(self.cfg.refresh_seconds))
            else:
                failures += 1
                delay = min(900.0, 60.0 * (2 ** min(failures - 1, 3)))
        self._stop.clear()

    def start(self) -> None:
        if not self.cfg.enabled:
            return
        self.load()
        self._thread = threading.Thread(
            target=self._run, name="kbd-weather", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None

    def facts(self) -> dict:
        return {
            "enabled": bool(self.cfg.enabled),
            "running": bool(self._thread is not None and self._thread.is_alive()),
            "error": self.error,
            "updated": round(
                max(0.0, time.monotonic() - self.updated_at), 1
            )
            if self.updated_at
            else None,
            "current": self.weather.facts() if self.weather is not None else None,
        }


__all__ = [
    "COLD",
    "GEO_URLS",
    "OPEN_METEO",
    "STORM",
    "WARM",
    "Weather",
    "WeatherWatcher",
    "base_color",
    "flicker",
    "kind_for",
    "parse_current",
    "parse_location",
    "tint",
]
