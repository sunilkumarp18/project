import { describe, expect, test } from "bun:test";

import { Auth } from "../src/auth.ts";
import { validateDeck } from "../src/deck.ts";
import { createDeckServer } from "../src/server.ts";

const deck = validateDeck({
  idle: { dimAfter: 60, sleepAfter: 300 },
  pages: [
    {
      id: "main",
      title: "Main",
      tiles: [
        { id: "vol", label: "Volume", icon: "volume-2", action: "volume", arg: "up" },
        { id: "sleep", label: "Sleep", icon: "power", action: "sleep", confirm: true },
        { id: "fail", label: "Fail", icon: "grid", action: "command", arg: "false" },
        { id: "jump", label: "Jump", icon: "grid", action: "page", arg: "main" },
      ],
    },
  ],
});

interface World {
  server: ReturnType<typeof createDeckServer>;
  base: string;
  auth: Auth;
  calls: string[];
  stop: () => void;
}

function start(options: { tickMs?: number } = {}): World {
  const auth = new Auth("a".repeat(64), "ABC123");
  const calls: string[] = [];
  const system = {
    snapshot: async () => ({
      at: new Date().toISOString(),
      machine: "testbook",
      volume: { percent: 42, muted: false },
    }),
    invalidate: () => undefined,
    media: async () => undefined,
  };
  const actions = {
    run: async (tile: any) => {
      calls.push(tile.id);
      if (tile.id === "fail") return { ok: false, message: "the command failed" };
      if (tile.id === "jump") return { ok: true, message: "Page main", page: "main" };
      return { ok: true, message: `ran ${tile.id}` };
    },
  };
  const apps = { icon: async () => null };
  const server = createDeckServer({
    deck,
    auth,
    system: system as any,
    actions: actions as any,
    apps: apps as any,
    host: "127.0.0.1",
    port: 0,
    log: () => undefined,
    tickMs: options.tickMs ?? 60_000,
  });
  return {
    server,
    base: `http://127.0.0.1:${server.port}`,
    auth,
    calls,
    stop: () => server.stop(),
  };
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function paired(world: World): Promise<string> {
  const response = await post(world.base, "/api/pair", { code: "ABC123" });
  expect(response.status).toBe(200);
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0];
}

describe("the deck server", () => {
  test("health needs no token", async () => {
    const world = start();
    try {
      const response = await fetch(`${world.base}/health`);
      const body = (await response.json()) as any;
      expect(response.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.app).toBe("ipad-deck");
    } finally {
      world.stop();
    }
  });

  test("the state is closed until the iPad is paired", async () => {
    const world = start();
    try {
      const response = await fetch(`${world.base}/api/state`);
      const body = (await response.json()) as any;
      expect(response.status).toBe(401);
      expect(body.pairing).toBe(true);
    } finally {
      world.stop();
    }
  });

  test("the session token in a query string only works for the socket", async () => {
    const world = start();
    try {
      const response = await fetch(`${world.base}/api/state?k=${world.auth.session}`);
      expect(response.status).toBe(401);
    } finally {
      world.stop();
    }
  });

  test("HEAD is answered like GET", async () => {
    const world = start();
    try {
      const response = await fetch(`${world.base}/`, { method: "HEAD" });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    } finally {
      world.stop();
    }
  });

  test("a malformed icon name is a 404, not a crash", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await fetch(`${world.base}/api/icon/%`, { headers: { cookie } });
      expect(response.status).toBe(404);
    } finally {
      world.stop();
    }
  });

  test("the removed media and presence endpoints are gone", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      for (const path of ["/api/media", "/api/presence"]) {
        const response = await fetch(`${world.base}${path}`, { headers: { cookie } });
        expect(response.status).toBe(404);
      }
    } finally {
      world.stop();
    }
  });

  test("a wrong code is refused and the right one sets a cookie", async () => {
    const world = start();
    try {
      const wrong = await post(world.base, "/api/pair", { code: "ZZZZZZ" });
      expect(wrong.status).toBe(401);
      expect(wrong.headers.get("set-cookie")).toBeNull();

      const right = await post(world.base, "/api/pair", { code: "abc-123" });
      expect(right.status).toBe(200);
      const header = right.headers.get("set-cookie") ?? "";
      expect(header).toContain("ipad_deck=");
      expect(header).toContain("HttpOnly");
    } finally {
      world.stop();
    }
  });

  test("the deck and its live status are served to a paired iPad", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await fetch(`${world.base}/api/state`, { headers: { cookie } });
      const body = (await response.json()) as any;
      expect(response.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.deck.pages[0].tiles.map((tile: any) => tile.id)).toEqual(["vol", "sleep", "fail", "jump"]);
      expect(body.status.volume.percent).toBe(42);
      expect(body.idle.sleepAfter).toBe(300);
      expect(response.headers.get("cache-control")).toBe("no-store");
    } finally {
      world.stop();
    }
  });

  test("pressing a tile runs its action and returns the new status", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await post(world.base, "/api/press", { tile: "vol" }, { cookie });
      const body = (await response.json()) as any;
      expect(response.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.message).toBe("ran vol");
      expect(body.status.volume.percent).toBe(42);
      expect(world.calls).toEqual(["vol"]);
    } finally {
      world.stop();
    }
  });

  test("a failing action reports why", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await post(world.base, "/api/press", { tile: "fail" }, { cookie });
      const body = (await response.json()) as any;
      expect(response.status).toBe(200);
      expect(body.ok).toBe(false);
      expect(body.message).toBe("the command failed");
    } finally {
      world.stop();
    }
  });

  test("a page tile answers with the target page", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await post(world.base, "/api/press", { tile: "jump" }, { cookie });
      const body = (await response.json()) as any;
      expect(body.ok).toBe(true);
      expect(body.page).toBe("main");
    } finally {
      world.stop();
    }
  });

  test("unknown tiles are a 404", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await post(world.base, "/api/press", { tile: "nope" }, { cookie });
      expect(response.status).toBe(404);
    } finally {
      world.stop();
    }
  });

  test("a cross-origin press is refused", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await post(
        world.base,
        "/api/press",
        { tile: "vol" },
        { cookie, origin: "http://evil.example" },
      );
      expect(response.status).toBe(403);
      expect(world.calls).toEqual([]);
    } finally {
      world.stop();
    }
  });

  test("a form-encoded body is refused", async () => {
    const world = start();
    try {
      const cookie = await paired(world);
      const response = await fetch(`${world.base}/api/press`, {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: "tile=vol",
      });
      expect(response.status).toBe(400);
    } finally {
      world.stop();
    }
  });

  test("the bearer token works for the local CLI", async () => {
    const world = start();
    try {
      const response = await fetch(`${world.base}/api/state`, {
        headers: { authorization: `Bearer ${world.auth.session}` },
      });
      expect(response.status).toBe(200);
    } finally {
      world.stop();
    }
  });

  test("too many wrong codes get a 429", async () => {
    const world = start();
    try {
      let last = 0;
      for (let attempt = 0; attempt < 11; attempt += 1) {
        last = (await post(world.base, "/api/pair", { code: "NOPE99" })).status;
      }
      expect(last).toBe(429);
    } finally {
      world.stop();
    }
  });

  test("the web socket pushes state to a paired client", async () => {
    const world = start();
    try {
      const url = `ws://127.0.0.1:${world.server.port}/ws?k=${world.auth.session}`;
      const message = await new Promise<string>((resolve, reject) => {
        const socket = new WebSocket(url);
        const timer = setTimeout(() => {
          socket.close();
          reject(new Error("no state arrived"));
        }, 3000);
        socket.addEventListener("message", (event) => {
          clearTimeout(timer);
          socket.close();
          resolve(String(event.data));
        });
        socket.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("the socket failed"));
        });
      });
      const payload = JSON.parse(message);
      expect(payload.type).toBe("state");
      expect(payload.status.volume.percent).toBe(42);
    } finally {
      world.stop();
    }
  });

  test("the socket is closed to an unpaired client", async () => {
    const world = start();
    try {
      const url = `ws://127.0.0.1:${world.server.port}/ws`;
      const outcome = await new Promise<string>((resolve) => {
        const socket = new WebSocket(url);
        const timer = setTimeout(() => resolve("open"), 1500);
        socket.addEventListener("open", () => {
          clearTimeout(timer);
          socket.close();
          resolve("open");
        });
        socket.addEventListener("error", () => {
          clearTimeout(timer);
          resolve("refused");
        });
      });
      expect(outcome).toBe("refused");
    } finally {
      world.stop();
    }
  });

  test("the deck page and its assets are served", async () => {
    const world = start();
    try {
      const page = await fetch(`${world.base}/`);
      const html = await page.text();
      expect(page.status).toBe(200);
      expect(html).toContain("ipad deck");
      expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");

      const script = await fetch(`${world.base}/app.js`);
      expect(script.headers.get("content-type")).toContain("javascript");
      expect(await script.text()).toContain("ipad-deck");

      const icon = await fetch(`${world.base}/icon-180.png`);
      expect(icon.status).toBe(200);
      expect(icon.headers.get("content-type")).toBe("image/png");
    } finally {
      world.stop();
    }
  });
});
