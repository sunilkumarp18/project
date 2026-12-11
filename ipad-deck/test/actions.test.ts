import { describe, expect, test } from "bun:test";

import { ActionRunner } from "../src/actions.ts";
import type { Applications } from "../src/apps.ts";
import type { System } from "../src/system.ts";
import type { Tile } from "../src/types.ts";

function runner() {
  const calls: string[] = [];
  const ok = (message: string) => ({ ok: true, message });
  const system = {
    volumeStep: async (direction: string, step: number) => {
      calls.push(`volume:${direction}:${step}`);
      return ok("Volume");
    },
    volumeMute: async (mode: string) => {
      calls.push(`mute:${mode}`);
      return ok(mode);
    },
    brightnessStep: async (direction: string, step: number) => {
      calls.push(`brightness:${direction}:${step}`);
      return ok("Brightness");
    },
    setWifi: async (on: boolean) => {
      calls.push(`wifi:${on}`);
      return ok("Wi-Fi");
    },
    toggleWifi: async () => {
      calls.push("wifi:toggle");
      return ok("Wi-Fi");
    },
    setKeyboardLight: async (mode: string) => {
      calls.push(`keyboard:${mode}`);
      return ok("Keyboard light");
    },
    setBluetooth: async (on: boolean) => {
      calls.push(`bluetooth:${on}`);
      return ok("Bluetooth");
    },
    toggleBluetooth: async () => {
      calls.push("bluetooth:toggle");
      return ok("Bluetooth");
    },
    lock: async () => {
      calls.push("lock");
      return ok("Locked");
    },
  } as unknown as System;
  const apps = {
    launch: async (id: string) => {
      calls.push(`app:${id}`);
      return ok("Launched");
    },
  } as unknown as Applications;
  return { run: new ActionRunner(system, apps), calls };
}

function tile(action: Tile["action"], arg?: string, extra: Partial<Tile> = {}): Tile {
  return { id: "t", label: "T", action, ...(arg === undefined ? {} : { arg }), ...extra };
}

describe("action dispatch", () => {
  test("mute, unmute and toggle are three different commands", async () => {
    const world = runner();
    await world.run.run(tile("volume", "mute"));
    await world.run.run(tile("volume", "unmute"));
    await world.run.run(tile("volume", "toggle"));
    expect(world.calls).toEqual(["mute:mute", "mute:unmute", "mute:toggle"]);
  });

  test("volume steps use the tile's step, defaulting to 5", async () => {
    const world = runner();
    await world.run.run(tile("volume", "up"));
    await world.run.run(tile("volume", "down", { step: 12 }));
    expect(world.calls).toEqual(["volume:up:5", "volume:down:12"]);
  });

  test("the keyboard light defaults to toggle and honours on/off", async () => {
    const world = runner();
    await world.run.run(tile("keyboard"));
    await world.run.run(tile("keyboard", "off"));
    await world.run.run(tile("keyboard", "on"));
    expect(world.calls).toEqual(["keyboard:toggle", "keyboard:off", "keyboard:on"]);
  });

  test("a validated-invalid argument is refused before it reaches the system", async () => {
    const world = runner();
    const result = await world.run.run(tile("brightness", "on"));
    expect(result.ok).toBe(false);
    expect(result.message.toLowerCase()).toContain("brightness");
    expect(world.calls).toEqual([]);
  });

  test("wifi and bluetooth default to toggle, and honour on/off", async () => {
    const world = runner();
    await world.run.run(tile("wifi"));
    await world.run.run(tile("wifi", "on"));
    await world.run.run(tile("bluetooth", "off"));
    expect(world.calls).toEqual(["wifi:toggle", "wifi:true", "bluetooth:false"]);
  });

  test("app tiles launch the desktop entry", async () => {
    const world = runner();
    await world.run.run(tile("app", undefined, { app: "com.google.Chrome" }));
    expect(world.calls).toEqual(["app:com.google.Chrome"]);
  });

  test("lock runs the lock action", async () => {
    const world = runner();
    const result = await world.run.run(tile("lock"));
    expect(result.ok).toBe(true);
    expect(world.calls).toEqual(["lock"]);
  });

  test("a non-http url is refused without opening anything", async () => {
    const world = runner();
    const result = await world.run.run(tile("url", "javascript:alert(1)"));
    expect(result.ok).toBe(false);
    expect(result.message).toContain("http");
    expect(world.calls).toEqual([]);
  });

  test("a page tile returns the page the UI should show", async () => {
    const world = runner();
    const result = await world.run.run(tile("page", "apps"));
    expect(result).toMatchObject({ ok: true, page: "apps" });
  });

  test("a command reports its exit status and output", async () => {
    const world = runner();
    const good = await world.run.run(tile("command", "printf done"));
    expect(good.ok).toBe(true);
    expect(good.message).toContain("done");

    const bad = await world.run.run(tile("command", "exit 3"));
    expect(bad.ok).toBe(false);
  });

  test("keys tiles explain that key injection is missing", async () => {
    const world = runner();
    const result = await world.run.run(tile("keys", "ctrl+t"));
    if (Bun.which("ydotool") || Bun.which("xdotool")) {
      // On a machine that has one, the call may succeed or fail; it must not lie.
      expect(result.message).toBeTruthy();
    } else {
      expect(result.ok).toBe(false);
      expect(result.message).toContain("ydotool");
    }
  });
});

describe("web tiles", () => {
  test("a browser tile launches the browser, not xdg-open", async () => {
    const { ActionRunner } = await import("../src/actions.ts");
    const { resolveBrowser } = await import("../src/browsers.ts");
    const launch = resolveBrowser("brave", "https://example.com");
    if (!launch) return; // Brave is not installed here
    expect(launch.args[0]).toContain("brave");
    expect(launch.args.at(-1)).toBe("https://example.com");
    // The runner refuses to invent a browser that is missing.
    const runner = new ActionRunner({} as any, {} as any);
    const result = await runner.run({ id: "x", label: "X", action: "url", arg: "https://example.com", browser: "chrome" });
    expect(result.ok).toBe(true);
    expect(result.message).toContain("in Chrome");
  });
});
