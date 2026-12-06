"""The tiny event protocol.

One line in, one JSON line out, over a Unix socket or HTTP::

    echo "event build_done success" | nc -U /tmp/kbd.sock
    event command_finished failure 42
    event notification telegram
    event voice listening

The parser is deliberately strict about control characters and line length,
but forgiving about the words people actually type (``success``, ``ok``,
``failed``, ``error``).
"""

from __future__ import annotations

import json
import math
import socket
import urllib.error
import urllib.request
from dataclasses import dataclass

from .color import hex_to_rgb

MAX_LINE = 512
MAX_RESPONSE = 16384
MAX_APP = 48

EVENT_ALIASES = {
    "build_done": "command_finished",
    "build": "command_finished",
    "command": "command_finished",
    "command_finished": "command_finished",
    "notification": "notification",
    "notify": "notification",
    "mode": "mode",
    "display": "mode",
    "voice": "voice",
    "flash": "flash",
    "charger_plugged": "charger_plugged",
    "power_plugged": "charger_plugged",
    "charger_unplugged": "charger_unplugged",
    "power_unplugged": "charger_unplugged",
    "fan_change": "fan_change",
    "fan": "fan_change",
    "wifi_change": "wifi_change",
    "wifi_connected": "wifi_change",
    "wifi_disconnected": "wifi_change",
    "wifi": "wifi_change",
    "danger": "danger",
    "sudo": "danger",
    "face": "face",
    "facelock": "face",
    "charge_complete": "charge_complete",
    "charge_full": "charge_complete",
    "water_due": "water_due",
    "water_drank": "water_drank",
    "water_drunk": "water_drank",
    "water": "water_drank",
    "drank": "water_drank",
}

SUCCESS_WORDS = {"success", "ok", "pass", "passed", "done", "0"}
FAILURE_WORDS = {"failure", "fail", "failed", "error", "1"}
VOICE_STATES = {"listening", "thinking", "speaking", "idle", "stop"}
FACE_STATES = {"scanning", "success", "failure", "idle"}


class ProtocolError(ValueError):
    """The line, or the reply, was not valid."""


@dataclass(frozen=True)
class Action:
    event: str
    args: tuple[str, ...] = ()


def clean(text: str, limit: int = MAX_APP) -> str:
    """Remove control characters, trim and cap a user supplied label."""
    if not isinstance(text, str):
        return ""
    value = "".join(ch for ch in text if ch >= " " and ch != "\x7f").strip()
    return value[:limit]


def parse_line(line: str) -> Action:
    """Parse ``event <name> [args]`` into a canonical action."""
    if not isinstance(line, str):
        raise ProtocolError("the event must be text")
    text = line.strip()
    if not text:
        raise ProtocolError("the event is empty")
    if len(text) > MAX_LINE:
        raise ProtocolError(f"the event is longer than {MAX_LINE} characters")
    parts = text.split()
    if parts[0].lower() != "event":
        raise ProtocolError("the line must start with `event`, for example: event build_done success")
    if len(parts) < 2:
        raise ProtocolError("the event needs a name, for example: event build_done success")

    token = parts[1].lower()
    event = EVENT_ALIASES.get(token)
    if event is None:
        names = ", ".join(sorted(set(EVENT_ALIASES.values())))
        raise ProtocolError(f"unknown event {parts[1]!r}; try {names}")

    if event == "command_finished":
        state = parts[2].lower() if len(parts) > 2 else "success"
        if state in SUCCESS_WORDS:
            normalized = "success"
        elif state in FAILURE_WORDS:
            normalized = "failure"
        elif state.isascii() and state.isdigit():
            # The shell hook sends the command's raw exit status. Any
            # non-zero status is a failure (2 from make, 127 from a
            # missing command, 130 from Ctrl+C), not only "1".
            normalized = "success" if int(state) == 0 else "failure"
        else:
            raise ProtocolError(
                "command_finished needs success, failure or an exit status"
            )
        seconds = ""
        if len(parts) > 3:
            try:
                value = float(parts[3])
            except ValueError as exc:
                raise ProtocolError("the command duration must be a number of seconds") from exc
            if not math.isfinite(value) or value < 0.0 or value > 86400.0:
                raise ProtocolError("the command duration is out of range")
            seconds = parts[3]
        if len(parts) > 4:
            raise ProtocolError("too many words after command_finished")
        return Action(event, (normalized, seconds))

    if event == "notification":
        app = clean(" ".join(parts[2:])) if len(parts) > 2 else "notification"
        return Action(event, (app or "notification",))

    if event == "mode":
        target = clean(" ".join(parts[2:])).lower() if len(parts) > 2 else "next"
        if target not in ("battery", "next"):
            raise ProtocolError("mode needs battery or next")
        return Action(event, (target or "next",))

    if event == "fan_change":
        words = [clean(word) for word in parts[2:]]
        side = "left"
        if words and words[0].lower() in (
            "left", "right", "left_fan", "right_fan", "fan1", "fan2",
            "1", "2",
        ):
            first = words.pop(0).lower()
            if first in ("right", "right_fan", "fan2", "2"):
                side = "right"
        speed = words[0] if words else "changed"
        return Action(event, (side, speed or "changed"))

    if event == "wifi_change":
        words = [clean(word) for word in parts[2:]]
        state = "disconnected" if token == "wifi_disconnected" else "connected"
        if words and words[0].lower() in ("connected", "disconnected"):
            state = words.pop(0).lower()
        ssid = " ".join(word for word in words if word)[:MAX_APP]
        return Action(event, (state, ssid))

    if event == "danger":
        reason = clean(" ".join(parts[2:])) if len(parts) > 2 else "danger"
        return Action(event, (reason or "danger",))

    if event == "face":
        state = parts[2].lower() if len(parts) > 2 else "scanning"
        if state not in FACE_STATES:
            raise ProtocolError(
                "face needs scanning, success, failure or idle"
            )
        if len(parts) > 3:
            raise ProtocolError("too many words after the face state")
        return Action(event, (state,))

    if event == "charge_complete":
        if len(parts) > 2:
            raise ProtocolError("charge_complete takes no arguments")
        return Action(event, ())

    if event == "water_due":
        return Action(event, ())

    if event == "voice":
        state = parts[2].lower() if len(parts) > 2 else "listening"
        if state not in VOICE_STATES:
            raise ProtocolError("voice needs listening, thinking, speaking or idle")
        if len(parts) > 3:
            raise ProtocolError("too many words after the voice state")
        return Action(event, ("idle" if state == "stop" else state,))

    if event == "flash":
        color = parts[2] if len(parts) > 2 else "#ffffff"
        try:
            hex_to_rgb(color)
        except ValueError as exc:
            raise ProtocolError(f"flash needs a hex colour: {exc}") from exc
        if len(parts) > 3:
            raise ProtocolError("too many words after the flash colour")
        return Action(event, (color,))

    if len(parts) > 2:
        raise ProtocolError(f"{event} takes no arguments")
    return Action(event)


def _read_reply(sock: socket.socket) -> dict:
    chunks = b""
    while b"\n" not in chunks and len(chunks) < MAX_RESPONSE:
        data = sock.recv(4096)
        if not data:
            break
        chunks += data
    if not chunks.strip():
        raise ProtocolError("the daemon closed the connection without a reply")
    try:
        reply = json.loads(chunks.decode("utf-8", "replace").splitlines()[0])
    except (ValueError, IndexError) as exc:
        raise ProtocolError(f"the daemon sent an unreadable reply: {exc}") from exc
    if not isinstance(reply, dict):
        raise ProtocolError("the daemon sent a reply that is not an object")
    return reply


def send_unix(path: str, line: str, timeout: float = 1.5) -> dict:
    """Send one line to the daemon's Unix socket and read its JSON reply."""
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(max(0.1, float(timeout)))
    try:
        sock.connect(path)
        sock.sendall((line.strip() + "\n").encode("utf-8"))
        try:
            sock.shutdown(socket.SHUT_WR)
        except OSError:
            pass
        return _read_reply(sock)
    except socket.timeout as exc:
        raise ProtocolError(f"the daemon at {path} did not answer in time") from exc
    except OSError as exc:
        raise ProtocolError(f"cannot reach the daemon at {path}: {exc}") from exc
    finally:
        sock.close()


def send_http(port: int, line: str, timeout: float = 2.0) -> dict:
    """Fallback for a daemon whose socket has a different path."""
    request = urllib.request.Request(
        f"http://127.0.0.1:{int(port)}/event",
        data=(line.strip() + "\n").encode("utf-8"),
        method="POST",
        headers={"Content-Type": "text/plain; charset=utf-8"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(MAX_RESPONSE)
    except urllib.error.HTTPError as exc:
        body = exc.read(MAX_RESPONSE)
        try:
            return json.loads(body.decode("utf-8", "replace"))
        except ValueError as parse_exc:
            raise ProtocolError(f"HTTP {exc.code}: {exc.reason}") from parse_exc
    except (urllib.error.URLError, OSError) as exc:
        raise ProtocolError(f"cannot reach the daemon on 127.0.0.1:{port}: {exc}") from exc
    try:
        reply = json.loads(body.decode("utf-8", "replace"))
    except ValueError as exc:
        raise ProtocolError(f"the daemon sent an unreadable reply: {exc}") from exc
    if not isinstance(reply, dict):
        raise ProtocolError("the daemon sent a reply that is not an object")
    return reply


def get_status_http(port: int, timeout: float = 1.5) -> dict:
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{int(port)}/status", timeout=timeout
        ) as response:
            body = response.read(MAX_RESPONSE)
    except (urllib.error.URLError, OSError) as exc:
        raise ProtocolError(f"cannot reach the daemon on 127.0.0.1:{port}: {exc}") from exc
    try:
        reply = json.loads(body.decode("utf-8", "replace"))
    except ValueError as exc:
        raise ProtocolError(f"the daemon sent unreadable status: {exc}") from exc
    if not isinstance(reply, dict):
        raise ProtocolError("the daemon sent status that is not an object")
    return reply
