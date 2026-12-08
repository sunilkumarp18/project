import { describe, expect, test } from "bun:test";

import { startedBySystemd, unit } from "../src/service.ts";

describe("the systemd user unit", () => {
  test("detects the service process, not a shell the service manages", () => {
    expect(startedBySystemd({ INVOCATION_ID: "abc" }, 42)).toBe(false);
    expect(startedBySystemd({ SYSTEMD_EXEC_PID: "42" }, 42)).toBe(true);
    expect(startedBySystemd({ SYSTEMD_EXEC_PID: "41" }, 42)).toBe(false);
    expect(startedBySystemd({}, 42)).toBe(false);
  });

  test("runs this project with a bounded restart policy", () => {
    const text = unit("/home/sunil/necro/ipad-deck", 8777);
    expect(text).toContain("/src/cli.ts run --port 8777");
    expect(text).toContain("Restart=on-failure");
    expect(text).toContain("RestartSec=3");
    expect(text).toContain("StartLimitIntervalSec=30");
    expect(text).toContain("StartLimitBurst=3");
    expect(text).toContain("WantedBy=graphical-session.target");
  });
});
