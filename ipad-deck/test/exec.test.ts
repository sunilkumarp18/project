import { describe, expect, test } from "bun:test";

import { exec, firstLine } from "../src/exec.ts";

describe("exec", () => {
  test("returns output and the exit status", async () => {
    const result = await exec(["bash", "-lc", "printf out; printf err >&2; exit 0"]);
    expect(result).toMatchObject({ ok: true, code: 0, out: "out", err: "err", timedOut: false });

    const failed = await exec(["bash", "-lc", "exit 3"]);
    expect(failed).toMatchObject({ ok: false, code: 3, timedOut: false });
  });

  test("a command that ignores SIGTERM is killed with its children", async () => {
    const started = Date.now();
    const result = await exec(["bash", "-lc", "trap '' TERM; sleep 10 & wait"], { timeoutMs: 400 });
    const took = Date.now() - started;
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    // The old implementation waited out the whole child; this must return near
    // the timeout, not 10 seconds later.
    expect(took).toBeLessThan(2000);
  }, 10_000);

  test("a background child cannot hold the output pipe open", async () => {
    const started = Date.now();
    const result = await exec(["bash", "-lc", "sleep 10 &"], { timeoutMs: 5000 });
    const took = Date.now() - started;
    expect(result.timedOut).toBe(false);
    expect(result.ok).toBe(true);
    expect(took).toBeLessThan(2000);
  }, 10_000);

  test("a missing binary is a clean error", async () => {
    const result = await exec(["definitely-not-a-real-command-xyz"]);
    expect(result.ok).toBe(false);
    expect(result.code).toBe(-1);
    expect(result.err).toBeTruthy();
  });

  test("firstLine trims and clips the toast", () => {
    expect(firstLine("\n\n  hello  \nworld")).toBe("hello");
    expect(firstLine("x".repeat(200)).length).toBe(120);
    expect(firstLine("")).toBe("");
  });
});
