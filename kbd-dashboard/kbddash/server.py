"""The event socket and the small loopback HTTP endpoint.

Both speak the same protocol and both bind to this machine only: the Unix
socket is 0600, and the HTTP server listens on 127.0.0.1. The HTTP endpoint is
there for a browser or another program that cannot speak Unix sockets (a water
tracker, for example); the socket is what the shell hook and ``nc -U`` use.
"""

from __future__ import annotations

import asyncio
import json
import os
import socket
import stat
import urllib.parse
from pathlib import Path
from typing import Callable, Protocol

from .protocol import (
    MAX_LINE,
    MAX_RESPONSE,
    Action,
    ProtocolError,
    parse_line,
)


class EventSink(Protocol):
    def submit(self, action: Action) -> dict: ...

    def status(self) -> dict: ...


class ServerError(RuntimeError):
    pass


UI_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>kbd-dashboard</title>
<style>
:root { color-scheme: dark; --bg:#151210; --panel:#211b16; --ink:#f4ece2;
  --muted:#a99c8e; --line:#3a3028; --accent:#f2a33b; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink);
  font:16px/1.45 ui-sans-serif, system-ui, sans-serif; }
main { max-width:760px; margin:0 auto; padding:32px 20px 48px; }
h1 { font-size:1.45rem; margin:0 0 6px; letter-spacing:.01em; }
p { margin:0; color:var(--muted); }
.cards { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
article { background:var(--panel); border:1px solid var(--line); border-radius:14px;
  padding:14px 16px; }
article span { display:block; color:var(--muted); font-size:.72rem;
  text-transform:uppercase; letter-spacing:.12em; }
article strong { display:block; margin-top:5px; font-size:1.15rem;
  overflow-wrap:anywhere; }
.zones { height:10px; border-radius:999px; margin-top:8px; overflow:hidden;
  display:grid; grid-template-columns:repeat(4,1fr); background:#0d0b09; }
.zones i { display:block; }
#error { color:#ff8a75; min-height:1.4em; margin-top:16px; }
footer { color:var(--muted); font-size:.82rem; margin-top:28px; }
@media (max-width:520px) { .cards { grid-template-columns:1fr; } }
</style>
</head>
<body>
<main>
<h1>Keyboard dashboard</h1>
<p>The keyboard is a battery bar. Wi-Fi network connect and disconnect send a yellow wave; command completion and desktop notifications send a yellow wave followed by red.</p>
<section class="cards">
<article><span>Battery</span><strong id="battery">?</strong></article>
<article><span>Wi-Fi network</span><strong id="wifi">?</strong></article>
<article><span>CPU / GPU</span><strong id="thermal">?</strong></article>
</section>
<div class="zones" id="zones" aria-label="Current four zone colours"></div>
<p id="error" role="alert"></p>
<footer>Local loopback only · updates once a second · <code>kbd-dashboard status</code></footer>
</main>
<script>
const byId = (id) => document.getElementById(id);
const hex = (rgb) => '#' + rgb.map((v) => Number(v).toString(16).padStart(2, '0')).join('');
async function refresh() {
  try {
    const r = await fetch('/status', {cache: 'no-store'});
    const s = await r.json();
    if (!s.ok) throw new Error(s.error || 'status failed');
    const sensors = s.sensors || {};
    byId('battery').textContent = (sensors.battery == null ? '?' : sensors.battery + '%') + (sensors.plugged ? ' · charging' : ' · on battery');
    byId('wifi').textContent = sensors.wifi_connected == null ? 'state unknown' : (sensors.wifi_connected ? ('connected · ' + (sensors.wifi_ssid || sensors.wifi_iface || '?')) : 'disconnected');
    byId('thermal').textContent = (sensors.cpu_temp == null ? '?' : sensors.cpu_temp + '°C') + ' / ' + (sensors.gpu_temp == null ? '?' : sensors.gpu_temp + '°C');
    const zones = (s.frame && s.frame.zones) || [];
    const strip = byId('zones');
    strip.replaceChildren(...zones.map((colour) => {
      const cell = document.createElement('i');
      cell.style.background = colour;
      cell.title = colour;
      return cell;
    }));
    byId('error').textContent = '';
  } catch (err) {
    byId('error').textContent = 'Dashboard unreachable: ' + err.message;
  }
}
refresh();
setInterval(refresh, 1000);
</script>
</body>
</html>
"""


def _probe(path: Path) -> bool:
    """True when something at this socket answers, rather than being stale."""
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    probe.settimeout(0.6)
    try:
        probe.connect(str(path))
        probe.sendall(b"ping\n")
        data = probe.recv(256)
        return bool(data.strip())
    except (ConnectionRefusedError, FileNotFoundError):
        return False
    except socket.timeout as exc:
        raise ServerError(
            f"{path} exists but is not answering. If no kbd-dashboard is running, "
            "remove it and start again."
        ) from exc
    except PermissionError as exc:
        raise ServerError(
            f"{path} belongs to another user; leave it alone or choose another "
            "dashboard.socket"
        ) from exc
    except OSError:
        return False
    finally:
        probe.close()


class EventServer:
    def __init__(
        self,
        sink: EventSink,
        socket_path: str,
        http_enabled: bool = True,
        http_port: int = 8780,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.sink = sink
        self.path = Path(socket_path).expanduser()
        self.http_enabled = bool(http_enabled)
        self.requested_port = int(http_port)
        self.http_port = 0
        self.log = log or (lambda message: None)
        self._unix: asyncio.AbstractServer | None = None
        self._http: asyncio.AbstractServer | None = None

    @property
    def url(self) -> str:
        if not self.http_enabled or not self.http_port:
            return ""
        return f"http://127.0.0.1:{self.http_port}/"

    async def start(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._prepare_socket()
        try:
            self._unix = await asyncio.start_unix_server(
                self._unix_client, path=str(self.path)
            )
        except OSError as exc:
            raise ServerError(f"cannot listen on {self.path}: {exc}") from exc
        try:
            os.chmod(self.path, 0o600)
        except OSError as exc:
            await self._stop_unix()
            raise ServerError(f"cannot restrict {self.path} to this user: {exc}") from exc

        if self.http_enabled:
            try:
                self._http = await asyncio.start_server(
                    self._http_client, "127.0.0.1", self.requested_port
                )
            except OSError as exc:
                await self._stop_unix()
                raise ServerError(
                    f"cannot listen on 127.0.0.1:{self.requested_port}: {exc}"
                ) from exc
            sockets = self._http.sockets or []
            if sockets:
                self.http_port = int(sockets[0].getsockname()[1])

    def _prepare_socket(self) -> None:
        if not self.path.exists():
            return
        try:
            mode = self.path.stat().st_mode
        except OSError as exc:
            raise ServerError(f"cannot inspect {self.path}: {exc}") from exc
        if not stat.S_ISSOCK(mode):
            raise ServerError(
                f"{self.path} exists and is not a socket; choose another "
                "dashboard.socket"
            )
        if _probe(self.path):
            raise ServerError(
                f"a kbd-dashboard is already answering on {self.path}; stop it or "
                "use another socket"
            )
        try:
            self.path.unlink()
        except OSError as exc:
            raise ServerError(f"cannot remove the stale socket {self.path}: {exc}") from exc

    async def _stop_unix(self) -> None:
        if self._unix is not None:
            self._unix.close()
            await self._unix.wait_closed()
            self._unix = None
        try:
            self.path.unlink()
        except OSError:
            pass

    async def stop(self) -> None:
        await self._stop_unix()
        if self._http is not None:
            self._http.close()
            await self._http.wait_closed()
            self._http = None

    # -- dispatch --------------------------------------------------------

    async def _dispatch(self, line: str) -> dict:
        text = line.strip()
        if not text:
            return {"ok": False, "error": "the event is empty"}
        if len(text) > MAX_LINE:
            return {"ok": False, "error": f"the event is longer than {MAX_LINE} characters"}
        if text.lower() == "ping":
            return {"ok": True, "pong": True, "pid": os.getpid()}
        if text.lower() == "status":
            try:
                return self.sink.status()
            except Exception as exc:  # noqa: BLE001 - never break the socket
                self.log(f"  server    status failed: {exc}")
                return {"ok": False, "error": f"status failed: {exc}"}
        try:
            action = parse_line(text)
        except ProtocolError as exc:
            return {"ok": False, "error": str(exc)}
        try:
            reply = self.sink.submit(action)
        except Exception as exc:  # noqa: BLE001 - never break the socket
            self.log(f"  server    handling {action.event} failed: {exc}")
            return {"ok": False, "error": f"{action.event} failed: {exc}"}
        if not isinstance(reply, dict):
            reply = {"message": str(reply)}
        reply.setdefault("ok", True)
        reply.setdefault("event", action.event)
        return reply

    # -- unix ------------------------------------------------------------

    async def _unix_client(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            raw = await asyncio.wait_for(reader.readline(), 2.0)
            if not raw:
                return
            if len(raw) > MAX_LINE * 4:
                reply = {"ok": False, "error": "the event is too long"}
            else:
                reply = await self._dispatch(raw.decode("utf-8", "replace"))
            payload = json.dumps(reply, ensure_ascii=False)[:MAX_RESPONSE]
            writer.write(payload.encode("utf-8") + b"\n")
            await writer.drain()
        except (asyncio.TimeoutError, asyncio.LimitOverrunError, ConnectionError):
            pass
        except Exception as exc:  # noqa: BLE001
            self.log(f"  server    socket client failed: {exc}")
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:  # noqa: BLE001 - best effort
                pass

    # -- http ------------------------------------------------------------

    async def _http_client(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        code = 200
        reply: dict = {}
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5.0)
            if len(head) > 16384:
                code, reply = 431, {"ok": False, "error": "the request head is too large"}
            else:
                code, reply = await self._http_request(reader, head)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError):
            code, reply = 408, {"ok": False, "error": "the request timed out"}
        except asyncio.LimitOverrunError:
            code, reply = 431, {"ok": False, "error": "the request head is too large"}
        except Exception as exc:  # noqa: BLE001
            self.log(f"  server    HTTP client failed: {exc}")
            code, reply = 500, {"ok": False, "error": "internal server error"}
        finally:
            try:
                content_type = "application/json; charset=utf-8"
                if isinstance(reply, dict) and "__html__" in reply:
                    body = str(reply["__html__"]).encode("utf-8")[:MAX_RESPONSE]
                    content_type = "text/html; charset=utf-8"
                else:
                    body = json.dumps(reply, ensure_ascii=False).encode("utf-8")[:MAX_RESPONSE]
                reason = {
                    200: "OK",
                    400: "Bad Request",
                    404: "Not Found",
                    408: "Request Timeout",
                    413: "Payload Too Large",
                    431: "Request Header Fields Too Large",
                    500: "Internal Server Error",
                }.get(code, "OK")
                head = (
                    f"HTTP/1.1 {code} {reason}\r\n"
                    f"Content-Type: {content_type}\r\n"
                    f"Content-Length: {len(body)}\r\n"
                    "Connection: close\r\n"
                    "Cache-Control: no-store\r\n"
                    "\r\n"
                ).encode("ascii")
                writer.write(head + body)
                await writer.drain()
            except Exception:  # noqa: BLE001 - the client may be gone
                pass
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:  # noqa: BLE001 - best effort
                pass

    async def _http_request(
        self, reader: asyncio.StreamReader, head: bytes
    ) -> tuple[int, dict]:
        lines = head.decode("iso-8859-1", "replace").split("\r\n")
        try:
            method, target, _version = lines[0].split(" ", 2)
        except ValueError:
            return 400, {"ok": False, "error": "malformed request line"}
        headers: dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                key, value = line.split(":", 1)
                headers[key.strip().lower()] = value.strip()
        length = 0
        if headers.get("content-length"):
            try:
                length = int(headers["content-length"])
            except ValueError:
                length = -1
            if length < 0 or length > 4096:
                return 413, {"ok": False, "error": "the body is larger than 4096 bytes"}
        body = b""
        if length:
            body = await asyncio.wait_for(reader.readexactly(length), 2.0)

        split = urllib.parse.urlsplit(target)
        query = urllib.parse.parse_qs(split.query)
        path = split.path
        method = method.upper()

        if method == "GET":
            if path in ("/ui", "/ui/"):
                return 200, {"__html__": UI_HTML}
            if path in ("/status", "/"):
                return 200, await self._dispatch("status")
            if path == "/health":
                return 200, {"ok": True, "pid": os.getpid()}
            return 404, {"ok": False, "error": f"unknown path {path}"}

        if method != "POST":
            return 400, {"ok": False, "error": "only GET and POST are supported"}

        if path in ("/mode",) or path.startswith("/mode/"):
            target = path[len("/mode/") :] if path.startswith("/mode/") else ""
            text = body.decode("utf-8", "replace").strip()
            if text.startswith("{"):
                try:
                    data = json.loads(text)
                except ValueError as exc:
                    return 400, {"ok": False, "error": f"malformed JSON: {exc}"}
                if isinstance(data, dict) and data.get("mode"):
                    target = str(data["mode"])
            elif text and not target:
                target = text
            if not target:
                target = (query.get("mode") or ["next"])[0]
            target = target.strip()
            return 200, await self._dispatch("event mode " + (target or "next"))

        if path == "/event":
            line = ""
            text = body.decode("utf-8", "replace").strip()
            if text.startswith("{"):
                try:
                    data = json.loads(text)
                except ValueError as exc:
                    return 400, {"ok": False, "error": f"malformed JSON: {exc}"}
                if not isinstance(data, dict) or not data.get("event"):
                    return 400, {"ok": False, "error": "JSON needs an event name"}
                args = data.get("args") or []
                if not isinstance(args, list):
                    args = [args]
                line = "event " + str(data["event"]) + " " + " ".join(
                    str(arg) for arg in args
                )
            elif text:
                line = text if text.startswith("event ") else "event " + text
            else:
                name = (query.get("name") or query.get("event") or [""])[0]
                args = query.get("arg") or []
                line = "event " + name + (" " + " ".join(args) if args else "")
            return 200, await self._dispatch(line)

        if path.startswith("/event/"):
            name = urllib.parse.unquote(path[len("/event/") :]).strip()
            args = query.get("arg") or []
            line = "event " + name + (" " + " ".join(args) if args else "")
            return 200, await self._dispatch(line)

        return 404, {"ok": False, "error": f"unknown path {path}"}
