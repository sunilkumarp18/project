/**
 * The deck server: a tiny HTTP + WebSocket app on the LAN. It serves the iPad
 * UI, pushes fresh status twice a second, and runs the action a tapped tile
 * asks for. Everything that changes the laptop is authenticated, same-origin
 * and rate-limited; the short pairing code is the only unauthenticated write.
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { hostname as osHostname } from "node:os";
import { fileURLToPath } from "node:url";

import type { ActionRunner } from "./actions.ts";
import type { Applications } from "./apps.ts";
import type { Auth } from "./auth.ts";
import { cookieHeader } from "./auth.ts";
import { tilesById } from "./deck.ts";
import * as mpris from "./mpris.ts";
import { lookupPoster } from "./poster.ts";
import { StatsCollector } from "./stats.ts";
import type { System } from "./system.ts";
import type { Deck, MediaStatus, Status } from "./types.ts";
import { VERSION } from "./version.ts";

export interface MediaBridge {
  artSource(): Promise<string | undefined>;
  /** The current track, used to find a poster when MPRIS has no art. */
  state?(): Promise<MediaStatus | undefined>;
}

export interface DeckServerOptions {
  deck: Deck;
  auth: Auth;
  system: System;
  actions: ActionRunner;
  apps: Applications;
  /** Injectable for tests; production uses the real MPRIS bridge. */
  media?: MediaBridge;
  /** Injectable show-poster lookup; production uses TVmaze. */
  poster?: (title: string) => Promise<string | undefined>;
  host?: string;
  port?: number;
  hostname?: string;
  publicDir?: string;
  log?: (line: string) => void;
  tickMs?: number;
}

export interface DeckServer {
  port: number;
  stop(): void;
}

interface Client {
  id: string;
  state: "active" | "idle" | "away";
  since: number;
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const STATIC_FILES: Record<string, { file: string; type: string; cache: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8", cache: "no-store" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8", cache: "no-store" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8", cache: "no-cache" },
  "/brand-icons.js": { file: "brand-icons.js", type: "text/javascript; charset=utf-8", cache: "no-cache" },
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

/** Read the image type from its first bytes; cover files often have no suffix. */
export function imageType(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  return undefined;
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

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) return null;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > 8192) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createDeckServer(options: DeckServerOptions): DeckServer {
  const {
    deck,
    auth,
    system,
    actions,
    apps,
    media = mpris,
    poster = lookupPoster,
    publicDir = join(import.meta.dir, "..", "public"),
    log = () => undefined,
    tickMs = 2000,
  } = options;

  const host = options.host ?? "0.0.0.0";
  const hostname = options.hostname ?? osHostname();
  const tiles = tilesById(deck);
  const clients = new Map<string, Client>();
  const pressLimit = new RollingLimit(30, 10_000);
  const repeatLimit = new RollingLimit(180, 10_000);
  const setLimit = new RollingLimit(80, 10_000);
  const stats = new StatsCollector();
  const startedAt = new Date().toISOString();
  let lastStatus: Status | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  }

  async function currentStatus(force = false): Promise<Status> {
    const status = await system.snapshot(force);
    lastStatus = status;
    return status;
  }

  function presence() {
    const counts = { active: 0, idle: 0, away: 0 };
    let newest = 0;
    for (const client of clients.values()) {
      counts[client.state] += 1;
      newest = Math.max(newest, client.since);
    }
    return {
      clients: clients.size,
      active: counts.active,
      idle: counts.idle,
      away: counts.away,
      ipad: clients.size > 0,
      lastSeen: newest ? new Date(newest).toISOString() : "",
    };
  }

  async function statePayload(): Promise<Record<string, unknown>> {
    const status = await currentStatus();
    return {
      ok: true,
      deck,
      status,
      presence: presence(),
      idle: deck.idle,
      server: { hostname, version: VERSION, startedAt },
    };
  }

  async function broadcast(): Promise<void> {
    const payload = JSON.stringify({ type: "state", status: await currentStatus(), presence: presence() });
    try {
      server.publish("deck", payload);
    } catch {
      /* no clients */
    }
  }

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

  async function handlePress(request: Request): Promise<Response> {
    if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin actions are not allowed" }, { status: 403 });
    const body = await readJson(request);
    if (!body) return json({ ok: false, error: "Send {tile: id} as JSON" }, { status: 400 });
    const tile = tiles.get(String(body.tile ?? ""));
    if (!tile) return json({ ok: false, error: "Unknown tile" }, { status: 404 });
    const ip = clientIp(request);
    const repeat = (tile.action === "volume" || tile.action === "brightness") &&
      (tile.arg === "up" || tile.arg === "down");
    if (!(repeat ? repeatLimit : pressLimit).take(ip)) {
      return json({ ok: false, error: "Slow down: too many presses at once" }, { status: 429 });
    }

    const started = performance.now();
    const result = await serial(() => actions.run(tile));
    const took = Math.round(performance.now() - started);
    log(`press ${tile.id} ${result.ok ? "ok" : "failed"} ${took}ms${result.ok ? "" : ` · ${result.message}`}`);

    if (result.ok) system.invalidate();
    const status = result.ok ? await currentStatus(true) : lastStatus ?? (await currentStatus());
    if (result.ok) void broadcast();

    return json({
      ok: result.ok,
      message: result.message,
      page: result.page,
      status,
    });
  }

  async function handleSet(request: Request): Promise<Response> {
    if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin actions are not allowed" }, { status: 403 });
    if (!setLimit.take(clientIp(request))) {
      return json({ ok: false, error: "Slow down: too many slider changes" }, { status: 429 });
    }
    const body = await readJson(request);
    if (!body) return json({ ok: false, error: "Send {kind, percent} as JSON" }, { status: 400 });
    const kind = String(body.kind ?? "");
    const percent = Number(body.percent);
    if (!["volume", "brightness"].includes(kind) || !Number.isFinite(percent) || percent < 0 || percent > 100) {
      return json({ ok: false, error: "kind must be volume or brightness, and percent must be 0–100" }, { status: 400 });
    }
    const result = await serial(() =>
      kind === "volume" ? system.setVolume(percent) : system.setBrightness(percent),
    );
    if (result.ok) system.invalidate();
    const status = result.ok ? await currentStatus(true) : lastStatus ?? (await currentStatus());
    if (result.ok) void broadcast();
    return json({ ...result, status });
  }

  async function handleStats(): Promise<Response> {
    const sample = await stats.sample();
    return json({ ok: true, stats: sample, history: stats.history() });
  }

  /** Fetch a remote cover through the deck, so the iPad never loads a third party. */
  async function remoteImage(source: string, cache: string): Promise<Response> {
    if (!/^https?:/i.test(source)) {
      return json({ ok: false, error: "Unsupported art source" }, { status: 404 });
    }
    try {
      const response = await fetch(source, {
        signal: AbortSignal.timeout(6000),
        headers: { accept: "image/*" },
      });
      const type = response.headers.get("content-type") ?? "";
      const size = Number(response.headers.get("content-length") ?? "0");
      if (!response.ok || !type.startsWith("image/") || size > 8 * 1024 * 1024) {
        return json({ ok: false, error: "No album art" }, { status: 404 });
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 8 * 1024 * 1024) {
        return json({ ok: false, error: "Art is too large" }, { status: 413 });
      }
      return new Response(bytes, {
        headers: { "Content-Type": type, "Cache-Control": cache, ...SECURITY_HEADERS },
      });
    } catch {
      return json({ ok: false, error: "No album art" }, { status: 404 });
    }
  }

  async function handleArt(): Promise<Response> {
    // A streaming title gets its show poster even when MPRIS supplies art,
    // because a browser often sends its own square icon instead of the show.
    // The client asks for this route for every track; the server chooses.
    const now = await media.state?.().catch(() => undefined);
    if (now?.title) {
      const found = await poster(now.title);
      if (found) return remoteImage(found, "private, max-age=600");
    }
    const source = await media.artSource();
    if (!source) return json({ ok: false, error: "No album art" }, { status: 404 });
    if (source.startsWith("file://")) {
      let path: string;
      try {
        path = fileURLToPath(source);
      } catch {
        return json({ ok: false, error: "Bad art path" }, { status: 404 });
      }
      const file = Bun.file(path);
      if (!(await file.exists())) return json({ ok: false, error: "No album art" }, { status: 404 });
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const type = imageType(head) ?? (file.type?.startsWith("image/") ? file.type : "image/jpeg");
      return new Response(Bun.file(path), {
        headers: {
          "Content-Type": type,
          "Cache-Control": "no-store",
          ...SECURITY_HEADERS,
        },
      });
    }
    return remoteImage(source, "no-store");
  }

  async function handleIcon(pathname: string): Promise<Response> {
    let id: string;
    try {
      id = decodeURIComponent(pathname.slice("/api/icon/".length));
    } catch {
      return json({ ok: false, error: "Bad icon name" }, { status: 404 });
    }
    const tile = tiles.get(id);
    if (!tile?.app) return json({ ok: false, error: "No icon for that tile" }, { status: 404 });
    const icon = await apps.icon(tile.app);
    if (!icon) return json({ ok: false, error: "No icon found" }, { status: 404 });
    return new Response(Bun.file(icon.path), {
      headers: { "Content-Type": icon.type, "Cache-Control": "public, max-age=86400", ...SECURITY_HEADERS },
    });
  }

  const server = Bun.serve<{ id: string }>({
    hostname: host,
    port: options.port ?? 0,
    maxRequestBodySize: 64 * 1024,

    async fetch(request, bunServer) {
      const url = new URL(request.url);
      const path = url.pathname;
      // A HEAD is served like a GET; the body is ignored by the caller.
      const method = request.method === "HEAD" ? "GET" : request.method;

      if (method === "GET" && path === "/health") {
        return json({ ok: true, app: "ipad-deck", version: VERSION, hostname });
      }

      if (method === "GET" && path === "/ws") {
        if (!auth.isAuthed(request, url, true)) {
          return json({ ok: false, error: "Pairing required", pairing: true }, { status: 401 });
        }
        const data = { id: randomUUID() };
        if (bunServer.upgrade(request, { data })) return undefined;
        return json({ ok: false, error: "WebSocket upgrade failed" }, { status: 400 });
      }

      if (method === "POST" && path === "/api/pair") return handlePair(request);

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

        if (path === "/api/state") return json(await statePayload());

        if (path === "/api/stats") return handleStats();

        if (path === "/api/art") return handleArt();

        if (path.startsWith("/api/icon/")) return handleIcon(path);

        return json({ ok: false, error: "Not found" }, { status: 404 });
      }

      if (method === "POST") {
        if (path === "/api/press") return handlePress(request);
        if (path === "/api/set") return handleSet(request);

        return json({ ok: false, error: "Not found" }, { status: 404 });
      }

      return json({ ok: false, error: "Method not allowed" }, { status: 405 });
    },

    websocket: {
      open(ws) {
        const id = ws.data.id;
        clients.set(id, {
          id,
          state: "active",
          since: Date.now(),
        });
        ws.subscribe("deck");
        void currentStatus()
          .then((status) => ws.send(JSON.stringify({ type: "state", status, presence: presence() })))
          .catch(() => undefined);
        log(`ipad connected (${clients.size} open)`);
      },
      message(ws, raw) {
        const client = clients.get(ws.data.id);
        if (!client) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (payload.type === "presence") {
          const state = String(payload.state);
          if (["active", "idle", "away"].includes(state)) {
            client.state = state as Client["state"];
            client.since = Date.now();
          }
          return;
        }
        if (payload.type === "ping") ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
      },
      close(ws) {
        clients.delete(ws.data.id);
        log(`ipad disconnected (${clients.size} open)`);
      },
    },
  });

  const timer = setInterval(() => {
    // With no iPad attached there is nobody to update; don't wake the sensors.
    if (clients.size > 0) void broadcast().catch(() => undefined);
  }, tickMs);

  log(`listening on http://${host}:${server.port} · ${deck.pages.length} pages · ${tiles.size} tiles`);

  return {
    port: server.port,
    stop() {
      clearInterval(timer);
      clients.clear();
      server.stop(true);
    },
  };
}
