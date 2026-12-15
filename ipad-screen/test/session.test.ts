import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readSessionFile, sessionAlive, sessionPath } from "../src/session.ts";

describe("session files", () => {
  test("reads valid files and rejects missing or malformed ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-screen-session-"));
    try {
      const file = join(dir, "session.json");
      expect(await readSessionFile(file)).toBeNull();
      await writeFile(file, JSON.stringify({ pid: 123, port: 8779, urls: ["http://x"], code: "ABC123", session: "x" }));
      expect((await readSessionFile(file))?.port).toBe(8779);
      await writeFile(file, JSON.stringify({ pid: "123" }));
      expect(await readSessionFile(file)).toBeNull();
      await writeFile(file, "{bad");
      expect(await readSessionFile(file)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a dead or unrelated PID is not treated as a running screen", () => {
    const base = {
      pid: 999_999_999,
      port: 8779,
      host: "0.0.0.0",
      urls: [],
      code: "ABC123",
      session: "x",
      startedAt: "",
    };
    expect(sessionAlive(null)).toBe(false);
    expect(sessionAlive(base)).toBe(false);
    expect(sessionPath({ XDG_CONFIG_HOME: "/tmp/example" } as NodeJS.ProcessEnv)).toBe(
      "/tmp/example/ipad-screen/session.json",
    );
  });
});
