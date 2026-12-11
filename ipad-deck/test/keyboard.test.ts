import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { encodePerZone, KeyboardLight, parsePerZone } from "../src/keyboard.ts";

describe("the four-zone keyboard format", () => {
  test("reads the colours and the brightness", () => {
    expect(parsePerZone("112233,445566,778899,AABBCC,64\n")).toEqual({
      zones: ["112233", "445566", "778899", "aabbcc"],
      brightness: 64,
    });
  });

  test("rejects anything that is not five fields", () => {
    expect(parsePerZone("112233,445566,778899,64")).toBeNull();
    expect(parsePerZone("112233,445566,778899,gggggg,64")).toBeNull();
    expect(parsePerZone("112233,445566,778899,aabbcc,101")).toBeNull();
  });

  test("encodes exactly what the firmware wants, clamped", () => {
    expect(encodePerZone(["FF0000", "00ff00", "0000ff", "ffffff"], 140)).toBe("FF0000,00ff00,0000ff,ffffff,100");
    expect(() => encodePerZone(["ff0000"], 50)).toThrow();
  });
});

async function withFakeKeyboard(
  initial: string,
  run: (light: KeyboardLight, read: () => Promise<string>, dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "ipad-deck-kbd-"));
  const path = join(dir, "per_zone_mode");
  await writeFile(path, initial, "ascii");
  try {
    const light = new KeyboardLight({ path, runtimeDir: join(dir, "run"), refreshMs: 50 });
    await run(light, () => readFile(path, "ascii"), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("turning the light off and on", () => {
  test("off keeps the colours, and the lease holds it off against the dashboard", async () => {
    await withFakeKeyboard("aabbcc,aabbcc,aabbcc,aabbcc,100\n", async (light, read, dir) => {
      const off = await light.set(false);
      expect(off.ok).toBe(true);
      expect(await read()).toBe("aabbcc,aabbcc,aabbcc,aabbcc,0");
      const lease = JSON.parse(await readFile(join(dir, "run", "keyboard.lease"), "utf8"));
      expect(lease.owner).toBe("ipad-deck");
      expect(lease.priority).toBeGreaterThan(100);

      // A dashboard frame in the middle must be pushed back off.
      await writeFile(join(dir, "per_zone_mode"), "aabbcc,aabbcc,aabbcc,aabbcc,100", "ascii");
      await Bun.sleep(160);
      expect(await read()).toBe("aabbcc,aabbcc,aabbcc,aabbcc,0");

      const on = await light.set(true);
      expect(on.ok).toBe(true);
      expect(await read()).toBe("aabbcc,aabbcc,aabbcc,aabbcc,100");
    });
  });

  test("on restores the level the user last had", async () => {
    await withFakeKeyboard("112233,112233,112233,112233,60\n", async (light, read) => {
      await light.set(false);
      await light.set(true);
      expect(await read()).toBe("112233,112233,112233,112233,60");
    });
  });

  test("toggle follows the firmware, not a guess", async () => {
    await withFakeKeyboard("112233,223344,334455,445566,80\n", async (light, read) => {
      expect((await light.apply("toggle")).message).toBe("Keyboard light off");
      expect(await read()).toBe("112233,223344,334455,445566,0");
      expect((await light.apply("toggle")).message).toContain("Keyboard light on");
      expect(await read()).toBe("112233,223344,334455,445566,80");
    });
  });

  test("close restores the saved level and drops our lease", async () => {
    await withFakeKeyboard("102030,102030,102030,102030,90\n", async (light, read, dir) => {
      await light.set(false);
      light.close();
      expect(await read()).toBe("102030,102030,102030,102030,90");
      let lease = "";
      try {
        lease = await readFile(join(dir, "run", "keyboard.lease"), "utf8");
      } catch {
        /* gone, which is what we want */
      }
      expect(lease).toBe("");
    });
  });

  test("reports a missing interface instead of pretending", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-deck-kbd-"));
    try {
      const light = new KeyboardLight({ path: join(dir, "missing"), runtimeDir: join(dir, "run") });
      const result = await light.apply("toggle");
      expect(result.ok).toBe(false);
      expect(result.message).toContain("not found");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
