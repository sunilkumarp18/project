import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyOverrides,
  configDir,
  configPath,
  configToJson,
  ConfigError,
  DEFAULT_CONFIG,
  loadConfig,
  validateConfig,
} from "../src/config.ts";

describe("configuration", () => {
  test("empty input uses the iPad-friendly defaults", () => {
    expect(validateConfig({})).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG).toMatchObject({ port: 8779, width: 1440, height: 960, fps: 15, quality: 70, viewOnly: false });
    expect(JSON.parse(configToJson())).toEqual(DEFAULT_CONFIG);
  });

  test("rejects impossible or unsafe values with a clear message", () => {
    expect(() => validateConfig(null)).toThrow(ConfigError);
    expect(() => validateConfig([])).toThrow("JSON object");
    expect(() => validateConfig({ port: 80 })).toThrow("port");
    expect(() => validateConfig({ width: 1441 })).toThrow("even");
    expect(() => validateConfig({ height: 961 })).toThrow("even");
    expect(() => validateConfig({ height: 200 })).toThrow("height");
    expect(() => validateConfig({ fps: 60 })).toThrow("fps");
    expect(() => validateConfig({ quality: 20 })).toThrow("quality");
    expect(() => validateConfig({ host: "http://bad host" })).toThrow("host");
    expect(() => validateConfig({ host: "" })).toThrow("host");
    expect(() => validateConfig({ viewOnly: "yes" })).toThrow("viewOnly");
  });

  test("overrides merge over the base and are validated again", () => {
    const next = applyOverrides(DEFAULT_CONFIG, { width: 1280, height: 800, fps: 10, viewOnly: true, port: undefined });
    expect(next).toMatchObject({ width: 1280, height: 800, fps: 10, viewOnly: true, quality: 70 });
    expect(() => applyOverrides(DEFAULT_CONFIG, { quality: 10 })).toThrow(ConfigError);
  });

  test("loads an explicit file, an XDG config path, and rejects missing or broken files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-screen-config-"));
    try {
      const env = { ...process.env, XDG_CONFIG_HOME: dir } as NodeJS.ProcessEnv;
      expect(configDir(env)).toBe(join(dir, "ipad-screen"));
      expect(configPath(env)).toBe(join(dir, "ipad-screen", "config.json"));
      expect(await loadConfig(undefined, env)).toEqual(DEFAULT_CONFIG);

      await mkdir(configDir(env), { recursive: true });
      await writeFile(configPath(env), JSON.stringify({ width: 1280, height: 800, fps: 12, viewOnly: true }));
      expect(await loadConfig(undefined, env)).toMatchObject({ width: 1280, height: 800, fps: 12, viewOnly: true, port: 8779 });

      const explicit = join(dir, "custom.json");
      await writeFile(explicit, JSON.stringify({ port: 8888 }));
      expect((await loadConfig(explicit)).port).toBe(8888);

      await expect(loadConfig(join(dir, "missing.json"))).rejects.toThrow("not found");
      await writeFile(join(dir, "broken.json"), "{ nope");
      await expect(loadConfig(join(dir, "broken.json"))).rejects.toThrow("cannot read");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
