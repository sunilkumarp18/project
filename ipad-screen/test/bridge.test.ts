import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DisplayBridge, parseReadyMessage } from "../src/bridge.ts";

const FAKE_HELPER = String.raw`
import json, struct, sys, time

received_path = sys.argv[1]

def emit(kind, payload):
    sys.stdout.buffer.write(kind + struct.pack(">I", len(payload)) + payload)
    sys.stdout.buffer.flush()

def meta(obj):
    emit(b"M", json.dumps(obj).encode("utf-8"))

mode = sys.argv[2] if len(sys.argv) > 2 else "ok"

if mode == "bad-ready":
    meta({"type": "ready", "width": 1440})
    time.sleep(0.2)
    sys.exit(1)

meta({"type": "ready", "width": 1440, "height": 960, "fps": 15, "quality": 70,
      "connector": "Meta-0", "x": 1920, "y": 0, "logicalWidth": 1440,
      "logicalHeight": 960, "scale": 1.0, "node": 86})
meta({"type": "warning", "message": "fake warning"})
emit(b"J", b"\xff\xd8first\xff\xd9")
emit(b"J", b"\xff\xd8second\xff\xd9")
if mode == "crash":
    time.sleep(0.05)
    sys.stderr.write("fake boom" + chr(10))
    sys.stderr.flush()
    sys.exit(3)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    with open(received_path, "a", encoding="utf-8") as handle:
        handle.write(line + "\n")
        handle.flush()
    command = json.loads(line)
    if command.get("type") == "stop":
        meta({"type": "stopped"})
        break
`;

async function fakeBridge(mode = "ok") {
  const dir = await mkdtemp(join(tmpdir(), "ipad-screen-bridge-"));
  const script = join(dir, "fake_helper.py");
  const received = join(dir, "received.jsonl");
  await writeFile(script, FAKE_HELPER);
  const bridge = new DisplayBridge({
    width: 1440,
    height: 960,
    fps: 15,
    quality: 70,
    command: ["python3", "-u", script, received, mode],
    startupTimeoutMs: 3000,
  });
  return { dir, bridge, received, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for condition");
    await Bun.sleep(10);
  }
}

describe("the display bridge", () => {
  test("validates the ready message", () => {
    const info = parseReadyMessage({
      width: 1440,
      height: 960,
      fps: 15,
      quality: 70,
      logicalWidth: 1440,
      logicalHeight: 960,
    });
    expect(info).toMatchObject({ width: 1440, connector: "Meta-0", x: 0, scale: 1, node: 0 });
    expect(() => parseReadyMessage({ width: 1440 })).toThrow("height");
  });

  test("starts, collects frames and warnings, forwards input and stops", async () => {
    const world = await fakeBridge();
    const frames: Uint8Array[] = [];
    const warnings: string[] = [];
    let ready = 0;
    world.bridge.setEvents({
      onFrame: (frame) => frames.push(frame),
      onWarning: (message) => warnings.push(message),
      onReady: () => {
        ready += 1;
      },
    });
    try {
      const info = await world.bridge.start();
      expect(info).toMatchObject({ width: 1440, height: 960, connector: "Meta-0", x: 1920, node: 86 });
      expect(world.bridge.ready).toBe(true);

      await waitFor(() => frames.length >= 2 && warnings.length >= 1);
      expect(ready).toBe(1);
      expect(frames[0]).toEqual(new Uint8Array(Buffer.from("\xff\xd8first\xff\xd9", "latin1")));
      expect(frames[1]).toEqual(new Uint8Array(Buffer.from("\xff\xd8second\xff\xd9", "latin1")));
      expect(world.bridge.latestFrame).toEqual(frames[1]);
      expect(world.bridge.frames).toBe(2);
      expect(world.bridge.lastFrameAt).toBeGreaterThan(0);
      expect(warnings).toEqual(["fake warning"]);

      expect(world.bridge.sendInput({ type: "pointer", x: 0.5, y: 0.25 })).toBe(true);
      expect(world.bridge.sendInput({ type: "button", button: 0, down: true })).toBe(true);
      await waitFor(async () => {
        try {
          return (await readFile(world.received, "utf8")).includes("pointer");
        } catch {
          return false;
        }
      });
      const lines = (await readFile(world.received, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
      expect(lines[0]).toEqual({ type: "pointer", x: 0.5, y: 0.25 });
      expect(lines[1]).toEqual({ type: "button", button: 0, down: true });

      await world.bridge.stop();
      expect(world.bridge.ready).toBe(false);
      await waitFor(async () => (await readFile(world.received, "utf8")).includes('"stop"'));
      expect(world.bridge.sendInput({ type: "pointer", x: 0.1, y: 0.1 })).toBe(false);
    } finally {
      await world.bridge.stop().catch(() => undefined);
      await world.cleanup();
    }
  });

  test("rejects a broken ready message", async () => {
    const world = await fakeBridge("bad-ready");
    let exited = false;
    world.bridge.setEvents({
      onExit: () => {
        exited = true;
      },
    });
    try {
      await expect(world.bridge.start()).rejects.toThrow("height");
      await Bun.sleep(100);
      expect(exited).toBe(false);
      expect(world.bridge.ready).toBe(false);
    } finally {
      await world.bridge.stop().catch(() => undefined);
      await world.cleanup();
    }
  });

  test("reports an unexpected exit with stderr context", async () => {
    const world = await fakeBridge("crash");
    let exit: { code: number; message: string } | null = null;
    world.bridge.setEvents({
      onExit: (code, message) => {
        exit = { code, message };
      },
    });
    try {
      await world.bridge.start();
      await waitFor(() => exit !== null);
      expect(exit?.code).toBe(3);
      expect(exit?.message).toContain("fake boom");
      expect(world.bridge.ready).toBe(false);
    } finally {
      await world.bridge.stop().catch(() => undefined);
      await world.cleanup();
    }
  });
});
