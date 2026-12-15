import { expect, test } from "bun:test";
import { join } from "node:path";

test("the display helper's Python checks pass", async () => {
  const proc = Bun.spawn({
    cmd: ["python3", "-m", "unittest", "discover", "-s", join(import.meta.dir, "..", "helper"), "-p", "test_*.py"],
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect(code, `${out}\n${err}`).toBe(0);
  expect(out + err).toContain("OK");
});
