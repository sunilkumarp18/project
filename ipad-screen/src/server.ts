/**
 * The screen server: a small HTTP + WebSocket app on the LAN. It serves the
 * iPad page, sends JPEG frames from the virtual monitor, and forwards only the
 * closed set of pointer/keyboard actions the display helper understands.
 */

import { randomUUID } from "node:crypto";
import { hostname as osHostname } from "node:os";
import { join } from "node:path";

import type { Auth } from "./auth.ts";
import { cookieHeader } from "./auth.ts";
import type { BridgeEvents, DisplayBridgeLike, ScreenInfo } from "./bridge.ts";
import { parseInput } from "./input.ts";
import { VERSION } from "./version.ts";

export interface ScreenServerOptions {
  bridge: DisplayBridgeLike;
  auth: Auth;
  viewOnly?: boolean;
  host?: string;
  port?: number;
  hostname?: string;
  publicDir?: string;
  log?: (line: string) => void;
  onBridgeExit?: (code: number, message: string) => void;
  heartbeatMs?: number;
}

export interface ScreenServer {
  port: number;
  stop(): void;
}

interface Client {
  id: string;
  ip: string;
  ws: {
    send(data: string | Uint8Array): unknown;
    close(code?: number, reason?: string): void;
    getBufferedAmount?(): number;
  };
  since: number;
  warnedViewOnly: boolean;
  warnedRate: boolean;
  pressedButtons: Set<number>;
  scrollSources: Set<"touch" | "wheel">;
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

const STATIC_FILES: Record<string, { file: string; type: string; cache: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8", cache: "no-store" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8", cache: "no-store" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8", cache: "no-cache" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8", cache: "no-cache" },
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json", cache: "no-cache" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml", cache: "public, max-age=86400" },
  "/icon-180.png": { file: "icon-180.png", type: "image/png", cache: "public, max-age=86400" },
  "/apple-touch-icon.png": { file: "icon-180.png", type: "image/png", cache: "public, max-age=86400" },
  "/icon-512.png": { file: "icon-512.png", type: "image/png", cache: "public, max-age=86400" },
};

class RollingLimit {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...(init.headers ?? {}),
    },
  });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

async function readJson(request: Request, limit = 2048): Promise<Record<string, unknown> | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) return null;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function bufferedAmount(ws: Client["ws"]): number {
  try {
    return typeof ws.getBufferedAmount === "function" ? ws.getBufferedAmount() : 0;
  } catch {
    return 0;
  }
}

export function createScreenServer(options: ScreenServerOptions): ScreenServer {
  const {
    bridge,
    auth,
    viewOnly = false,
    publicDir = join(import.meta.dir, "..", "public"),
    log = () => undefined,
  } = options;
  const host = options.host ?? "0.0.0.0";
  const hostname = options.hostname ?? osHostname();
  const clients = new Map<string, Client>();
  const inputLimit = new RollingLimit(2400, 10_000);
  const startedAt = new Date().toISOString();
  let lastClientAt = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let frameTimes: number[] = [];

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  }

  function presence() {
    return {
      clients: clients.size,
      connected: clients.size > 0,
      lastSeen: lastClientAt ? new Date(lastClientAt).toISOString() : "",
    };
  }

  function frameFps(): number {
    const now = Date.now();
    frameTimes = frameTimes.filter((at) => now - at < 3000);
    if (frameTimes.length < 2) return 0;
    const span = (frameTimes[frameTimes.length - 1] - frameTimes[0]) / 1000;
    return span > 0 ? Math.round(((frameTimes.length - 1) / span) * 10) / 10 : 0;
  }

  function helloPayload(): Record<string, unknown> {
    return {
      type: "hello",
      app: "ipad-screen",
      version: VERSION,
      hostname,
      viewOnly,
      screen: bridge.info,
      heartbeatMs: options.heartbeatMs ?? 15_000,
    };
  }

  function sendJson(client: Client, payload: Record<string, unknown>): void {
    try {
      client.ws.send(JSON.stringify(payload));
    } catch {
      /* the socket is closing */
    }
  }

  function broadcastJson(payload: Record<string, unknown>): void {
    for (const client of clients.values()) sendJson(client, payload);
  }

  function broadcastFrame(frame: Uint8Array): void {
    frameTimes.push(Date.now());
    if (frameTimes.length > 180) frameTimes = frameTimes.slice(-180);
    for (const client of clients.values()) {
      // A slow or sleeping iPad must not make the server queue old frames.
      if (bufferedAmount(client.ws) > 2 * 1024 * 1024) continue;
      try {
        client.ws.send(frame);
      } catch {
        /* the socket is closing */
      }
    }
  }

  const bridgeEvents: BridgeEvents = {
    onFrame(frame) {
      broadcastFrame(frame);
    },
    onReady(info: ScreenInfo) {
      log(`display ready: ${info.connector} ${info.width}x${info.height} at ${info.x},${info.y}`);
      broadcastJson({ ...helloPayload(), screen: info });
    },
    onWarning(message) {
      log(`display warning: ${message}`);
      broadcastJson({ type: "notice", code: "display-warning", message });
    },
    onExit(code, message) {
      log(`display stopped: ${message}`);
      broadcastJson({ type: "display-stopped", message });
      options.onBridgeExit?.(code, message);
    },
  };
  bridge.setEvents(bridgeEvents);

  function clientIp(request: Request): string {
    try {
      return server.requestIP(request)?.address ?? "local";
    } catch {
      return "local";
    }
  }

  async function handlePair(request: Request): Promise<Response> {
    if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin pairing is not allowed" }, { status: 403 });
    const ip = clientIp(request);
    const gate = auth.limiter.allow(ip);
    if (!gate.allowed) {
      return json(
        { ok: false, error: `Too many attempts. Try again in ${Math.ceil((gate.retryAfter ?? 60) / 60)} min.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfter ?? 60) } },
      );
    }
    const body = await readJson(request);
    if (!body) return json({ ok: false, error: "Send the code as JSON" }, { status: 400 });
    if (!auth.codeMatches(body.code)) {
      auth.limiter.fail(ip);
      log(`pair ${ip} wrong code`);
      return json({ ok: false, error: "That code is not right. Check the laptop terminal." }, { status: 401 });
    }
    auth.limiter.success(ip);
    log(`pair ${ip} accepted`);
    return json(
      { ok: true, hostname, version: VERSION },
      { status: 200, headers: { "Set-Cookie": cookieHeader(auth.session, request.url.startsWith("https:")) } },
    );
  }

  function statePayload(): Record<string, unknown> {
    return {
      ok: true,
      app: "ipad-screen",
      version: VERSION,
      hostname,
      startedAt,
      viewOnly,
      screen: bridge.info,
      presence: presence(),
      frames: bridge.frames,
      frameFps: frameFps(),
      lastFrameAt: bridge.lastFrameAt ? new Date(bridge.lastFrameAt).toISOString() : "",
    };
  }

  function handleSocketMessage(client: Client, raw: unknown): void {
    if (typeof raw !== "string") return;
    if (raw.length > 2048) return;
    let message: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    lastClientAt = Date.now();
    if (message.type === "ping") {
      sendJson(client, { type: "pong", at: Date.now() });
      return;
    }
    if (message.type === "pong") return;

    const input = parseInput(message);
    if (!input) return;
    if (viewOnly) {
      if (!client.warnedViewOnly) {
        client.warnedViewOnly = true;
        sendJson(client, { type: "notice", code: "view-only", message: "This screen is view only." });
      }
      return;
    }
    if (!inputLimit.take(client.ip)) {
      if (!client.warnedRate) {
        client.warnedRate = true;
        sendJson(client, { type: "notice", code: "rate-limit", message: "Too many input events. Slow down." });
      }
      return;
    }
    if (input.type === "button") {
      if (input.down) client.pressedButtons.add(input.button);
      else client.pressedButtons.delete(input.button);
    } else if (input.type === "scroll") {
      client.scrollSources.add(input.source);
    } else if (input.type === "scrollEnd") {
      client.scrollSources.delete(input.source);
    }
    if (!bridge.sendInput(input)) {
      sendJson(client, { type: "notice", code: "input-unavailable", message: "The display is not ready for input." });
    }
  }

  const server = Bun.serve<{ id: string; ip: string }>({
    hostname: host,
    port: options.port ?? 0,
    maxRequestBodySize: 8 * 1024,
    async fetch(request, bunServer) {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method === "HEAD" ? "GET" : request.method;

      if (method === "GET" && path === "/health") {
        return json({ ok: true, app: "ipad-screen", version: VERSION, hostname });
      }

      if (method === "GET" && path === "/ws") {
        if (!auth.isAuthed(request, url, true)) {
          return json({ ok: false, error: "Pairing required", pairing: true }, { status: 401 });
        }
        let ip = "local";
        try {
          ip = bunServer.requestIP(request)?.address ?? "local";
        } catch {
          /* requestIP can be unavailable in tests */
        }
        const data = { id: randomUUID(), ip };
        if (bunServer.upgrade(request, { data })) return undefined;
        return json({ ok: false, error: "WebSocket upgrade failed" }, { status: 400 });
      }

      if (method === "POST" && path === "/api/pair") {
        return serial(() => handlePair(request));
      }

      if (path.startsWith("/api/") && !auth.isAuthed(request)) {
        return json({ ok: false, error: "Pairing required", pairing: true }, { status: 401 });
      }

      if (method === "GET") {
        const staticFile = STATIC_FILES[path];
        if (staticFile) {
          const file = Bun.file(join(publicDir, staticFile.file));
          if (!(await file.exists())) return json({ ok: false, error: "UI file missing" }, { status: 404 });
          return new Response(file, {
            headers: {
              "Content-Type": staticFile.type,
              "Cache-Control": staticFile.cache,
              ...SECURITY_HEADERS,
            },
          });
        }
        if (path === "/api/state") return json(statePayload());
        return json({ ok: false, error: "Not found" }, { status: 404 });
      }

      if (method === "POST") {
        return json({ ok: false, error: "Not found" }, { status: 404 });
      }

      return json({ ok: false, error: "Method not allowed" }, { status: 405 });
    },

    websocket: {
      open(ws) {
        const id = ws.data.id;
        const client: Client = {
          id,
          ip: ws.data.ip,
          ws,
          since: Date.now(),
          warnedViewOnly: false,
          warnedRate: false,
          pressedButtons: new Set(),
          scrollSources: new Set(),
        };
        clients.set(id, client);
        lastClientAt = Date.now();
        sendJson(client, helloPayload());
        if (bridge.latestFrame) {
          try {
            ws.send(bridge.latestFrame);
          } catch {
            /* the socket is closing */
          }
        }
        log(`ipad connected (${clients.size} open)`);
      },
      message(ws, raw) {
        const client = clients.get(ws.data.id);
        if (client) handleSocketMessage(client, raw);
      },
      close(ws) {
        const client = clients.get(ws.data.id);
        if (!client) return;
        // Never leave a mouse button held or a scroll gesture unfinished on
        // the laptop when an iPad drops mid-drag or mid-scroll. A tap's
        // modifiers are released atomically by the helper.
        if (!viewOnly) {
          for (const button of client.pressedButtons) {
            bridge.sendInput({ type: "button", button: button as 0 | 1 | 2, down: false });
          }
          for (const source of client.scrollSources) {
            bridge.sendInput({ type: "scrollEnd", source });
          }
        }
        client.pressedButtons.clear();
        client.scrollSources.clear();
        clients.delete(ws.data.id);
        log(`ipad disconnected (${clients.size} open)`);
      },
    },
  });

  const heartbeat = setInterval(() => {
    if (clients.size === 0) return;
    const payload = JSON.stringify({ type: "ping", at: Date.now() });
    for (const client of clients.values()) {
      try {
        client.ws.send(payload);
      } catch {
        /* the socket is closing */
      }
    }
  }, options.heartbeatMs ?? 15_000);

  log(`listening on http://${host}:${server.port} · ${viewOnly ? "view only" : "touch + keyboard"}`);

  return {
    port: server.port,
    stop() {
      clearInterval(heartbeat);
      for (const client of clients.values()) {
        try {
          client.ws.close(1001, "server stopping");
        } catch {
          /* already closed */
        }
      }
      clients.clear();
      server.stop(true);
    },
  };
}
