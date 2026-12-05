"""A tiny local monitor so you can watch the zones react.

Serves one page plus a server sent events stream on 127.0.0.1. No framework,
no templating, no external assets: it has to work on a laptop with no network.
"""

from __future__ import annotations

import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

from .color import RGB
from .config import state_home
from .png import encode_png

_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ambient Keys</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; background: #05060a;
    color: #e8ecf5; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 32px 20px;
  }
  .wrap { width: 100%; max-width: 860px; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
  h1 { margin: 0; font-size: 15px; letter-spacing: .34em; text-transform: uppercase; font-weight: 600; color: #8b96ad; }
  .model { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: #4d576b; text-align: right; }
  .stage {
    position: relative; border-radius: 18px; overflow: hidden;
    border: 1px solid #171c28; background: #080a10;
    box-shadow: 0 30px 80px -40px rgba(0,0,0,.9);
  }
  .shot { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; opacity: .92; }
  .shot.off { opacity: 0; }
  .badge {
    position: absolute; top: 12px; left: 12px; padding: 4px 9px; border-radius: 999px;
    background: rgba(5,6,10,.72); border: 1px solid #1c2230; font: 11px/1.4 ui-monospace, monospace;
    color: #7d8798; letter-spacing: .08em; text-transform: uppercase;
  }
  .zones { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 22px; }
  .zone { text-align: center; }
  .pad {
    height: 62px; border-radius: 12px; background: #0c0f16;
    border: 1px solid #1b2130; transition: background .12s linear, box-shadow .12s linear;
  }
  .zone small { display: block; margin-top: 9px; font: 11px/1.4 ui-monospace, monospace; color: #566076; letter-spacing: .06em; }
  .rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-top: 26px; }
  .stat { padding: 12px 14px; border-radius: 12px; background: #080b12; border: 1px solid #151b27; }
  .stat b { display: block; font: 20px/1.2 ui-monospace, monospace; font-weight: 500; }
  .stat span { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #4f596c; }
  .controls { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 18px; }
  .controls button {
    appearance: none; border: 1px solid #1e2637; background: #0b0f18; color: #d7deec;
    border-radius: 12px; padding: 14px 16px; font: 13px/1.4 system-ui, sans-serif;
    cursor: pointer; transition: background .12s linear, border-color .12s linear;
  }
  .controls button:hover { background: #111726; border-color: #2a3549; }
  .controls button:active { background: #161d2e; }
  .controls button.toggle { grid-column: 1 / -1; font-weight: 600; letter-spacing: .04em; }
  .controls button.toggle.on { border-color: #2b5c42; background: #0c1a13; color: #c8f3d8; }
  .controls .state {
    grid-column: 1 / -1; text-align: center; font: 12px/1.4 ui-monospace, monospace;
    color: #6c7789; letter-spacing: .08em; text-transform: uppercase;
  }
  footer { margin-top: 18px; font: 11px/1.6 ui-monospace, monospace; color: #394253; display: flex; justify-content: space-between; gap: 12px; }
  .stale { color: #b4553f; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Ambient Keys</h1>
    <div class="model" id="model"></div>
  </header>
  <div class="stage">
    <img class="shot off" id="shot" alt="Sampled screen">
    <div class="badge" id="badge">connecting</div>
  </div>
  <div class="controls">
    <button type="button" id="up">Brighter</button>
    <button type="button" id="down">Dimmer · off</button>
    <button type="button" id="toggle" class="toggle">Turn off</button>
    <div class="state" id="power">—</div>
  </div>
  <div class="zones" id="zones"></div>
  <div class="rows">
    <div class="stat"><b id="fps">0</b><span>poll/s</span></div>
    <div class="stat"><b id="frames">0</b><span>frames</span></div>
    <div class="stat"><b id="writes">0</b><span>writes</span></div>
    <div class="stat"><b id="level">0%</b><span>screen level</span></div>
    <div class="stat"><b id="bright">0</b><span>brightness</span></div>
  </div>
  <footer><span id="source"></span><span id="hint"></span></footer>
</div>
<script>
const zoneBoxes = [];
for (let i = 0; i < 4; i++) {
  const cell = document.createElement('div');
  cell.className = 'zone';
  const pad = document.createElement('div');
  pad.className = 'pad';
  const label = document.createElement('small');
  label.textContent = 'z' + (i + 1) + ' · ------';
  cell.append(pad, label);
  document.getElementById('zones').append(cell);
  zoneBoxes.push({pad, label});
}
function hex(c) { return c.map(v => v.toString(16).padStart(2, '0')).join(''); }
function setPower(power) {
  const label = document.getElementById('power');
  if (!power) { label.textContent = 'no control'; return; }
  label.textContent = (power.enabled ? 'on · ' + power.level + '%' : 'off') +
    '  ·  Fn+F9 cycles on/brighter/off';
  document.getElementById('bright').textContent = power.brightness;
  const toggle = document.getElementById('toggle');
  toggle.textContent = power.enabled ? 'Turn off' : 'Turn on';
  toggle.classList.toggle('on', power.enabled);
}
async function act(action) {
  try {
    const response = await fetch('/control?action=' + action, { method: 'POST' });
    if (response.ok) setPower(await response.json());
  } catch (error) {
    /* the next state tick corrects the display */
  }
}
document.getElementById('up').addEventListener('click', () => act('up'));
document.getElementById('down').addEventListener('click', () => act('down'));
document.getElementById('toggle').addEventListener('click', () => act('toggle'));
let lastFrame = -1, lastShot = 0;
const shot = document.getElementById('shot');
function apply(state) {
  document.getElementById('model').textContent = state.machine || '';
  document.getElementById('badge').textContent = (state.stale ? 'stale' : state.badge) || '';
  document.getElementById('badge').className = 'badge' + (state.stale ? ' stale' : '');
  document.getElementById('fps').textContent = state.fps;
  document.getElementById('frames').textContent = state.frames;
  document.getElementById('writes').textContent = state.writes;
  document.getElementById('level').textContent =
    state.badge === 'waiting' ? '—' : Math.round(state.level * 100) + '%';
  if (state.power) setPower(state.power); else document.getElementById('bright').textContent = state.brightness;
  document.getElementById('source').textContent = state.source + ' → ' + state.sink;
  document.getElementById('hint').textContent = state.hint || '';
  state.zones.forEach((zone, i) => {
    const item = zoneBoxes[i];
    if (!item) return;
    const colour = 'rgb(' + zone.join(',') + ')';
    const lit = Math.max.apply(null, zone) > 6;
    item.pad.style.background = lit ? colour : '#0c0f16';
    item.pad.style.boxShadow = lit ? '0 0 26px -2px ' + colour + ', inset 0 0 18px rgba(255,255,255,.10)' : 'none';
    item.label.textContent = 'z' + (i + 1) + ' · ' + hex(zone);
  });
  if (state.frame !== lastFrame) {
    lastFrame = state.frame;
    const now = performance.now();
    if (now - lastShot > 220) {
      lastShot = now;
      shot.src = '/frame.png?v=' + state.frame;
      shot.className = 'shot';
    }
  }
}
function connect() {
  const source = new EventSource('/events');
  source.onmessage = event => apply(JSON.parse(event.data));
  source.onerror = () => {
    document.getElementById('badge').textContent = 'disconnected';
    document.getElementById('badge').className = 'badge stale';
    source.close();
    setTimeout(connect, 1500);
  };
}
fetch('/state').then(r => r.json()).then(apply).catch(() => {});
connect();
</script>
</body>
</html>
"""


class Monitor:
    """Serves the monitor page and the live state stream."""

    def __init__(
        self,
        port: int = 8778,
        host: str = "127.0.0.1",
        meta: dict[str, Any] | None = None,
        control=None,
    ):
        self.port = int(port)
        self.host = host
        self.meta = dict(meta or {})
        self.control = control
        self._lock = threading.Lock()
        self._condition = threading.Condition(self._lock)
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self._frame = None
        self._frame_id = 0
        self._png: tuple[int, float, bytes] | None = None
        self._updated = time.monotonic()
        self._state: dict[str, Any] = {
            "zones": [[0, 0, 0]] * 4,
            "level": 0.0,
            "fps": 0.0,
            "writes": 0,
            "frame": 0,
            "badge": "starting",
        }

    # -- data path ------------------------------------------------------

    def push(self, zones: list[RGB], level: float, frame, stats, badge: str = "live") -> None:
        now = time.monotonic()
        with self._condition:
            self._state.update(
                {
                    "zones": [list(zone) for zone in zones],
                    "level": level,
                    "fps": round(stats.fps, 1),
                    "frames": stats.frames,
                    "writes": stats.writes,
                    "uptime": round(now - stats.started, 0),
                    "badge": badge,
                }
            )
            if frame is not None and frame is not self._frame:
                self._frame = frame
                self._frame_id += 1
                self._state["frame"] = self._frame_id
            self._updated = now
            self._condition.notify_all()

    def heartbeat(self, stats) -> None:
        """Mark the engine loop alive without changing the displayed colour.

        The loop runs while the effect is switched off and while the screen is
        static, so this is what ``age``/``stale`` mean: the engine stopped, not
        "the user turned the lighting off".
        """
        now = time.monotonic()
        with self._condition:
            if now - self._updated < 0.5:
                return
            self._updated = now
            self._state.update(
                {
                    "fps": round(stats.fps, 1),
                    "frames": stats.frames,
                    "writes": stats.writes,
                    "uptime": round(now - stats.started, 0),
                }
            )

    def state(self) -> dict[str, Any]:
        with self._lock:
            data = dict(self._state)
        data.update(self.meta)
        data["zones"] = [list(zone) for zone in data.get("zones", [])]
        age = max(0.0, time.monotonic() - self._updated)
        data["age"] = round(age, 1)
        # The engine touches this at least every keepalive (3 s); twice that
        # means the loop has stopped even though the page can still reach us.
        data["stale"] = age > 6.0
        if self.control is not None:
            power = self.control.snapshot()
            data["power"] = power.as_dict()
            # ``meta`` carries the startup level; the live value is the truth.
            data["brightness"] = power.brightness
        return data

    def frame_png(self) -> bytes | None:
        with self._lock:
            frame = self._frame
            frame_id = self._frame_id
            cached = self._png
        if frame is None:
            return None
        if cached is not None and cached[0] == frame_id:
            return cached[1]
        payload = encode_png(frame.width, frame.height, frame.data, level=1)
        with self._lock:
            self._png = (frame_id, time.monotonic(), payload)
        return payload

    # -- server ---------------------------------------------------------

    def start(self) -> "Monitor":
        monitor = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            server_version = "ambient-keys"

            def log_message(self, *args):  # noqa: A003 - silence the default log
                pass

            def do_GET(self):  # noqa: N802 - http.server API
                path = self.path.split("?", 1)[0]
                try:
                    if path == "/":
                        self._send(200, "text/html; charset=utf-8", _PAGE.encode("utf-8"))
                    elif path == "/state":
                        body = json.dumps(monitor.state()).encode("utf-8")
                        self._send(200, "application/json", body)
                    elif path == "/frame.png":
                        payload = monitor.frame_png()
                        if payload is None:
                            self._send(204, "image/png", b"")
                        else:
                            self._send(200, "image/png", payload, cache="no-store")
                    elif path == "/events":
                        self._stream()
                    else:
                        self._send(404, "text/plain", b"not found")
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as exc:  # noqa: BLE001 - never kill the monitor
                    try:
                        self._send(500, "text/plain", str(exc).encode("utf-8"))
                    except Exception:  # noqa: BLE001
                        pass

            def do_POST(self):  # noqa: N802 - http.server API
                path = self.path.split("?", 1)[0]
                if path != "/control":
                    self._send(404, "text/plain", b"not found")
                    return
                try:
                    origin = self.headers.get("Origin")
                    if origin and urlparse(origin).netloc != self.headers.get("Host", ""):
                        self._send(
                            403,
                            "application/json",
                            b'{"error": "cross-origin request refused"}',
                        )
                        return
                    length = int(self.headers.get("Content-Length") or 0)
                    if length:
                        self.rfile.read(min(length, 1024))
                    if monitor.control is None:
                        self._send(503, "application/json", b'{"error": "no control"}')
                        return
                    query = parse_qs(urlparse(self.path).query)
                    action = (query.get("action") or [""])[0]
                    monitor.control.apply(action)
                    body = json.dumps(monitor.control.snapshot().as_dict()).encode("utf-8")
                    self._send(200, "application/json", body)
                except ValueError as exc:
                    self._send(400, "application/json", json.dumps({"error": str(exc)}).encode())
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as exc:  # noqa: BLE001 - never kill the monitor
                    try:
                        self._send(500, "text/plain", str(exc).encode("utf-8"))
                    except Exception:  # noqa: BLE001
                        pass

            def _send(self, status: int, content_type: str, body: bytes, cache: str = "no-store") -> None:
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", cache)
                self.end_headers()
                self.wfile.write(body)

            def _stream(self) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                while True:
                    with monitor._condition:  # noqa: SLF001 - same module
                        monitor._condition.wait(timeout=0.5)  # noqa: SLF001
                    payload = json.dumps(monitor.state()).encode("utf-8")
                    chunk = b"data: " + payload + b"\n\n"
                    self.wfile.write(b"%x\r\n" % len(chunk) + chunk + b"\r\n")
                    self.wfile.flush()

        server = ThreadingHTTPServer((self.host, self.port), Handler)
        server.daemon_threads = True
        self._server = server
        self.port = server.server_address[1]
        self._thread = threading.Thread(target=server.serve_forever, name="monitor", daemon=True)
        self._thread.start()
        return self

    @property
    def url(self) -> str:
        return f"http://{self.host}:{self.port}/"

    def stop(self) -> None:
        if self._server is not None:
            try:
                self._server.shutdown()
                self._server.server_close()
            except Exception:  # noqa: BLE001
                pass
            self._server = None


def free_port(preferred: int) -> int:
    """Return ``preferred`` unless something is already listening there."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", preferred))
            return preferred
        except OSError:
            return 0


def port_file():
    """Where the running daemon records the port it actually bound."""
    return state_home() / "web.port"


def running_port(preferred: int) -> int:
    """The live monitor port: the one the daemon recorded, else ``preferred``."""
    try:
        return int(port_file().read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return int(preferred or 8778)
