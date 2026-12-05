"""OpenRGB SDK output, for keyboards the Acer driver cannot reach.

Uses the original OpenRGB network protocol (version 0, index addressed) so it
works with every OpenRGB release: no negotiation is required, zone updates
need no device metadata, and ``SetCustomMode`` puts the controller into direct
control before colours are streamed.

Only the four numbers that matter are sent: one packet per zone per frame.
"""

from __future__ import annotations

import socket
import struct
from typing import Any

from ..color import RGB
from .base import Sink, SinkError

MAGIC = b"ORGB"
HEADER = struct.Struct("<4sIII")

PKT_REQUEST_CONTROLLER_COUNT = 0
PKT_SET_CLIENT_NAME = 50
PKT_UPDATE_ZONE_LEDS = 1051
PKT_SET_CUSTOM_MODE = 1100

CLIENT_NAME = b"ambient-keys\x00"


def _resample(zones: list[RGB], count: int) -> list[RGB]:
    if count <= 1:
        blended = (
            sum(zone[0] for zone in zones) // len(zones),
            sum(zone[1] for zone in zones) // len(zones),
            sum(zone[2] for zone in zones) // len(zones),
        )
        return [blended]
    if count == len(zones):
        return list(zones)
    out: list[RGB] = []
    for index in range(count):
        position = index * (len(zones) - 1) / max(1, count - 1)
        low = int(position)
        high = min(len(zones) - 1, low + 1)
        blend = position - low
        out.append(
            tuple(  # type: ignore[arg-type]
                int(round(zones[low][c] + (zones[high][c] - zones[low][c]) * blend))
                for c in range(3)
            )
        )
    return out


class OpenRgbSink(Sink):
    name = "openrgb"

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 6742,
        device: int = -1,
        zones: int = 1,
        timeout: float = 3.0,
    ) -> None:
        super().__init__()
        self.host = host
        self.port = int(port)
        self.device = int(device)
        self.zones = max(1, int(zones))
        self.timeout = timeout
        self._sock: socket.socket | None = None
        self._targets: list[int] = []

    # -- protocol -------------------------------------------------------

    def _send(self, packet_id: int, payload: bytes = b"", device: int = 0) -> None:
        assert self._sock is not None
        self._sock.sendall(HEADER.pack(MAGIC, device, packet_id, len(payload)) + payload)

    def _recv_exact(self, count: int) -> bytes:
        assert self._sock is not None
        chunks: list[bytes] = []
        remaining = count
        while remaining > 0:
            chunk = self._sock.recv(remaining)
            if not chunk:
                raise SinkError("the OpenRGB server closed the connection")
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def _read_packet(self) -> tuple[int, int, bytes]:
        raw = self._recv_exact(HEADER.size)
        magic, device, packet_id, size = HEADER.unpack(raw)
        if magic != MAGIC:
            raise SinkError("the OpenRGB server sent a malformed packet")
        body = self._recv_exact(size) if size else b""
        return device, packet_id, body

    def open(self) -> None:
        try:
            sock = socket.create_connection((self.host, self.port), timeout=self.timeout)
        except OSError as exc:
            raise SinkError(
                f"cannot reach the OpenRGB SDK server at {self.host}:{self.port} "
                f"({exc.strerror or exc}). Start OpenRGB with its SDK server enabled."
            ) from exc
        sock.settimeout(self.timeout)
        try:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass
        self._sock = sock

        self._send(PKT_SET_CLIENT_NAME, CLIENT_NAME)
        self._send(PKT_REQUEST_CONTROLLER_COUNT)
        _, _, body = self._read_packet()
        if len(body) < 4:
            raise SinkError("the OpenRGB server did not report any controllers")
        count = struct.unpack_from("<I", body)[0]
        if count == 0:
            raise SinkError("OpenRGB is running but sees no RGB controllers")
        if self.device >= 0:
            if self.device >= count:
                raise SinkError(
                    f"OpenRGB controller {self.device} does not exist (server has {count})"
                )
            targets = [self.device]
        else:
            targets = list(range(count))
        self._targets = targets
        try:
            sock.settimeout(0.4)
            for index in targets:
                self._send(PKT_SET_CUSTOM_MODE, b"", device=index)
            sock.settimeout(self.timeout)
        except OSError:
            pass
        self.description = f"openrgb {self.host}:{self.port} controllers={targets}"

    def _zone_payload(self, zone_index: int, color: RGB) -> bytes:
        payload = struct.pack("<IH", zone_index, 1) + bytes(
            (color[0] & 0xFF, color[1] & 0xFF, color[2] & 0xFF, 0)
        )
        return struct.pack("<I", len(payload)) + payload

    def _send_all(self, colors: list[RGB]) -> None:
        for index in self._targets:
            for zone_index in range(self.zones):
                self._send(
                    PKT_UPDATE_ZONE_LEDS,
                    self._zone_payload(zone_index, colors[zone_index]),
                    device=index,
                )

    def write(
        self,
        zones: list[RGB],
        brightness: int,
        level: float = 0.0,
        force: bool = False,
    ) -> None:
        """Send one frame; a dropped socket is reconnected once, not fatal."""
        if self._sock is None:
            self.open()
        colors = _resample(zones, self.zones)
        try:
            self._send_all(colors)
        except OSError as exc:
            self.errors += 1
            try:
                self.close()
                self.open()
                self._send_all(colors)
            except (OSError, SinkError) as retry_exc:
                raise SinkError(
                    f"writing to OpenRGB failed: {exc} (after reconnect: {retry_exc})"
                ) from retry_exc
        self.writes += 1

    def close(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None


def probe(host: str = "127.0.0.1", port: int = 6742, timeout: float = 0.4) -> dict[str, Any]:
    """Cheap reachability check for `doctor`."""
    try:
        with socket.create_connection((host, port), timeout=timeout) as sock:
            sock.settimeout(timeout)
            sock.sendall(HEADER.pack(MAGIC, 0, PKT_REQUEST_CONTROLLER_COUNT, 0))
            raw = sock.recv(HEADER.size)
            if len(raw) < HEADER.size:
                return {"reachable": True, "controllers": None}
            _, _, _, size = HEADER.unpack(raw)
            body = sock.recv(size) if size else b""
            count = struct.unpack_from("<I", body)[0] if len(body) >= 4 else None
            return {"reachable": True, "controllers": count}
    except OSError as exc:
        return {"reachable": False, "error": str(exc)}
