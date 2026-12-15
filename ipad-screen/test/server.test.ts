import { describe, expect, test } from "bun:test";

import { Auth } from "../src/auth.ts";
import type { BridgeEvents, DisplayBridgeLike, ScreenInfo } from "../src/bridge.ts";
import type { HelperInput } from "../src/input.ts";
import { createScreenServer } from "../src/server.ts";

const INFO: ScreenInfo = {
  width: 1440,
  height: 960,
  fps: 15,
  quality: 70,
  connector: "Meta-0",
  x: 1920,
  y: 0,
  logicalWidth: 1440,
  logicalHeight: 960,
  scale: 1,
  node: 86,
};

class FakeBridge implements DisplayBridgeLike {
  info: ScreenInfo | null = { ...INFO };
  ready = true;
  latestFrame: Uint8Array | null = null;
  frames = 0;
  lastFrameAt = 0;
  received: HelperInput[] = [];
  accepted = true;
  events: BridgeEvents = {};
  stopped = false;

  setEvents(events: BridgeEvents): void {
    this.events = events;
  }

  sendInput(input: HelperInput): boolean {
    if (!this.accepted) return false;
    this.received.push(input);
    return true;
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  emitFrame(data: Uint8Array): void {
    this.latestFrame = data;
    this.frames += 1;
    this.lastFrameAt = Date.now();
    this.events.onFrame?.(data);
  }

  emitExit(code: number, message: string): void {
    this.ready = false;
    this.events.onExit?.(code, message);
  }
}

interface World {
  server: ReturnType<typeof createScreenServer>;
  base: string;
  auth: Auth;
  bridge: FakeBridge;
  exits: [number, string][];
  logs: string[];
  stop: () => void;
}

function start(options: { viewOnly?: boolean; heartbeatMs?: number } = {}): World {
  const auth = new Auth("a".repeat(64), "ABC123");
  const bridge = new FakeBridge();
  const exits: [number, string][] = [];
  const logs: string[] = [];
  const server = createScreenServer({
    bridge,
    auth,
    viewOnly: options.viewOnly ?? false,
    host: "127.0.0.1",
    port: 0,
    heartbeatMs: options.heartbeatMs ?? 60_000,
    log: (line) => logs.push(line),
    onBridgeExit: (code, message) => exits.push([code, message]),
  });
  return {
    server,
    base: `http://127.0.0.1:${server.port}`,
    auth,
    bridge,
    exits,
    logs,
    stop: () => server.stop(),
  };
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function pair(world: World): Promise<string> {
  const response = await post(world.base, "/api/pair", { code: "ABC123" });
  expect(response.status).toBe(200);
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0];
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for condition");
    await Bun.sleep(10);
  }
}

interface SocketWorld {
  ws: WebSocket;
  texts: any[];
  frames: Uint8Array[];
  send: (payload: unknown) => void;
  close: () => void;
}

async function connectSocket(base: string, token: string): Promise<SocketWorld> {
  const url = base.replace(/^http/, "ws") + "/ws?k=" + token;
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const texts: any[] = [];
  const frames: Uint8Array[] = [];
  ws.onmessage = (event) => {
    if (typeof event.data === "string") {
      try {
        texts.push(JSON.parse(event.data));
      } catch {
        /* ignore */
      }
    } else if (event.data instanceof ArrayBuffer) {
      frames.push(new Uint8Array(event.data));
    } else if (event.data instanceof Uint8Array) {
      frames.push(event.data);
    } else if (event.data instanceof Blob) {
      void event.data.arrayBuffer().then((buffer) => frames.push(new Uint8Array(buffer)));
    }
  };
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("websocket did not open")), 2000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error("websocket failed"));
    };
  });
  return {
    ws,
    texts,
    frames,
    send: (payload) => ws.send(typeof payload === "string" ? payload : JSON.stringify(payload)),
    close: () => ws.close(),
  };
}

describe("the screen server", () => {
  test("health is public and the static UI carries strict headers", async () => {
    const world = start();
    try {
      const health = await fetch(`${world.base}/health`);
      const body = (await health.json()) as any;
      expect(health.status).toBe(200);
      expect(body).toMatchObject({ ok: true, app: "ipad-screen" });

      const page = await fetch(`${world.base}/`);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toContain("text/html");
      expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(page.headers.get("x-frame-options")).toBe("DENY");
      expect(page.headers.get("x-content-type-options")).toBe("nosniff");
      expect(page.headers.get("permissions-policy")).toContain("camera=()");
      expect(page.headers.get("permissions-policy")).toContain("microphone=()");
      expect(await page.text()).toContain("Nothing is installed on this iPad");

      for (const path of [
        "/app.js",
        "/app.css",
        "/manifest.webmanifest",
        "/favicon.svg",
        "/icon-180.png",
        "/apple-touch-icon.png",
        "/icon-512.png",
      ]) {
        const response = await fetch(world.base + path);
        expect(response.status, path).toBe(200);
        await response.arrayBuffer();
      }
      const head = await fetch(`${world.base}/`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect((await fetch(`${world.base}/nope`)).status).toBe(404);
      expect((await post(world.base, "/api/nope", {})).status).toBe(401);
      expect(
        (await post(world.base, "/api/nope", {}, { authorization: `Bearer ${world.auth.session}` })).status,
      ).toBe(404);
    } finally {
      world.stop();
    }
  });

  test("state and socket are closed until paired, and the token cannot travel in an HTTP URL", async () => {
    const world = start();
    try {
      const state = await fetch(`${world.base}/api/state`);
      const body = (await state.json()) as any;
      expect(state.status).toBe(401);
      expect(body.pairing).toBe(true);
      expect(state.headers.get("cache-control")).toBe("no-store");

      const query = await fetch(`${world.base}/api/state?k=${world.auth.session}`);
      expect(query.status).toBe(401);

      const socket = await fetch(`${world.base}/ws`);
      expect(socket.status).toBe(401);
    } finally {
      world.stop();
    }
  });

  test("pairing checks origin, JSON, the code and sets an HttpOnly cookie", async () => {
    const world = start();
    try {
      const wrong = await post(world.base, "/api/pair", { code: "ZZZZZZ" });
      expect(wrong.status).toBe(401);
      expect(wrong.headers.get("set-cookie")).toBeNull();

      const cross = await post(world.base, "/api/pair", { code: "ABC123" }, { origin: "http://evil.example" });
      expect(cross.status).toBe(403);

      const plain = await post(world.base, "/api/pair", "code=ABC123", { "content-type": "text/plain" });
      expect(plain.status).toBe(400);

      const big = await post(world.base, "/api/pair", { code: "ABC123", pad: "x".repeat(10_000) });
      expect(big.status).toBe(413);

      const right = await post(world.base, "/api/pair", { code: "abc-123" }, { origin: world.base });
      expect(right.status).toBe(200);
      const header = right.headers.get("set-cookie") ?? "";
      expect(header).toContain("ipad_screen=");
      expect(header).toContain("HttpOnly");
      expect(header).toContain("SameSite=Lax");
      expect(header).toContain("Max-Age=34560000");

      const cookie = header.split(";")[0];
      const state = await fetch(`${world.base}/api/state`, { headers: { cookie } });
      const body = (await state.json()) as any;
      expect(state.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.app).toBe("ipad-screen");
      expect(body.viewOnly).toBe(false);
      expect(body.screen).toMatchObject({ width: 1440, height: 960, connector: "Meta-0" });
      expect(body.presence.connected).toBe(false);
      expect(JSON.stringify(body)).not.toContain(world.auth.session);

      const bearer = await fetch(`${world.base}/api/state`, { headers: { authorization: `Bearer ${world.auth.session}` } });
      expect(bearer.status).toBe(200);
      expect(world.logs.some((line) => line.includes("pair") && line.includes("wrong code"))).toBe(true);
    } finally {
      world.stop();
    }
  });

  test("wrong pair attempts are rate limited per address", async () => {
    const world = start();
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await post(world.base, "/api/pair", { code: "ZZZZZZ" });
        expect(response.status).toBe(401);
      }
      const blocked = await post(world.base, "/api/pair", { code: "ABC123" });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      world.stop();
    }
  });

  test("a paired iPad gets the latest frame, live frames, hello and pong", async () => {
    const world = start();
    const first = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
    const second = new Uint8Array([0xff, 0xd8, 4, 5, 6, 0xff, 0xd9]);
    let socket: SocketWorld | null = null;
    try {
      world.bridge.emitFrame(first);
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello") && socket!.frames.length >= 1);
      const hello = socket.texts.find((message) => message.type === "hello");
      expect(hello).toMatchObject({ app: "ipad-screen", viewOnly: false, screen: { width: 1440, height: 960 } });
      expect(hello.screen).not.toHaveProperty("session");
      expect(socket.frames[0]).toEqual(first);

      world.bridge.emitFrame(second);
      await waitFor(() => socket!.frames.length >= 2);
      expect(socket.frames[1]).toEqual(second);

      socket.send({ type: "ping" });
      await waitFor(() => socket!.texts.some((message) => message.type === "pong"));

      const state = await fetch(`${world.base}/api/state`, { headers: { authorization: `Bearer ${world.auth.session}` } });
      const body = (await state.json()) as any;
      expect(body.presence).toMatchObject({ connected: true, clients: 1 });
      expect(body.frames).toBe(2);
      expect(body.lastFrameAt).not.toBe("");

      socket.close();
      await waitFor(() => world.logs.some((line) => line.includes("ipad disconnected")));
      socket = null;
    } finally {
      socket?.close();
      world.stop();
    }
  });

  test("valid input is forwarded and unknown input is ignored", async () => {
    const world = start();
    let socket: SocketWorld | null = null;
    try {
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello"));
      socket.send({ type: "pointer", x: 0.5, y: 0.25 });
      socket.send({ type: "button", button: 0, down: true });
      socket.send({ type: "button", button: 0, down: false });
      socket.send({ type: "scroll", dx: 3, dy: -10, source: "touch" });
      socket.send({ type: "scrollEnd", source: "touch" });
      socket.send({ type: "key", key: "c", code: "KeyC", ctrl: true });
      socket.send({ type: "exec", command: "rm -rf /" });
      socket.send({ type: "pointer", x: "bad", y: 0 });
      socket.send("not json");
      await waitFor(() => world.bridge.received.length >= 6);
      await Bun.sleep(50);
      expect(world.bridge.received).toEqual([
        { type: "pointer", x: 0.5, y: 0.25 },
        { type: "button", button: 0, down: true },
        { type: "button", button: 0, down: false },
        { type: "scroll", dx: 3, dy: -10, source: "touch" },
        { type: "scrollEnd", source: "touch" },
        { type: "tap", key: 46, mods: ["ctrl"] },
      ]);
      socket.close();
      socket = null;
    } finally {
      socket?.close();
      world.stop();
    }
  });

  test("a button held when the iPad drops is released", async () => {
    const world = start();
    let socket: SocketWorld | null = null;
    try {
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello"));
      socket.send({ type: "button", button: 0, down: true });
      await waitFor(() => world.bridge.received.length === 1);
      socket.close();
      socket = null;
      await waitFor(() => world.bridge.received.length === 2);
      expect(world.bridge.received[1]).toEqual({ type: "button", button: 0, down: false });
    } finally {
      socket?.close();
      world.stop();
    }
  });

  test("an unfinished scroll is ended when the iPad drops", async () => {
    const world = start();
    let socket: SocketWorld | null = null;
    try {
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello"));
      socket.send({ type: "scroll", dx: 2, dy: -6, source: "touch" });
      await waitFor(() => world.bridge.received.length === 1);
      socket.close();
      socket = null;
      await waitFor(() => world.bridge.received.length === 2);
      expect(world.bridge.received).toEqual([
        { type: "scroll", dx: 2, dy: -6, source: "touch" },
        { type: "scrollEnd", source: "touch" },
      ]);
    } finally {
      socket?.close();
      world.stop();
    }
  });

  test("view-only mode refuses all input and tells the iPad once", async () => {
    const world = start({ viewOnly: true });
    let socket: SocketWorld | null = null;
    try {
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello"));
      const hello = socket.texts.find((message) => message.type === "hello");
      expect(hello.viewOnly).toBe(true);
      socket.send({ type: "pointer", x: 0.5, y: 0.5 });
      socket.send({ type: "key", key: "a", code: "KeyA" });
      socket.send({ type: "button", button: 0, down: true });
      await waitFor(() => socket!.texts.some((message) => message.type === "notice" && message.code === "view-only"));
      await Bun.sleep(40);
      expect(world.bridge.received).toEqual([]);
      expect(socket.texts.filter((message) => message.code === "view-only")).toHaveLength(1);
      socket.close();
      socket = null;
    } finally {
      socket?.close();
      world.stop();
    }
  });

  test("failed input and an exited display are reported cleanly", async () => {
    const world = start();
    let socket: SocketWorld | null = null;
    try {
      world.bridge.accepted = false;
      socket = await connectSocket(world.base, world.auth.session);
      await waitFor(() => socket!.texts.some((message) => message.type === "hello"));
      socket.send({ type: "pointer", x: 0.2, y: 0.2 });
      await waitFor(() => socket!.texts.some((message) => message.code === "input-unavailable"));
      world.bridge.emitExit(1, "capture stopped");
      await waitFor(() => socket!.texts.some((message) => message.type === "display-stopped"));
      expect(world.exits).toEqual([[1, "capture stopped"]]);
      socket.close();
      socket = null;
    } finally {
      socket?.close();
      world.stop();
    }
  });
});
