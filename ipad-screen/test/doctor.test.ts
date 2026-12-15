import { describe, expect, test } from "bun:test";

import { blockingFacts, renderDoctor, type DoctorFact } from "../src/doctor.ts";
import { startedBySystemd, unit, UNIT_NAME } from "../src/service.ts";

describe("the doctor report", () => {
  test("separates working facts from blocking ones", () => {
    const facts: DoctorFact[] = [
      { label: "session", value: "Wayland · GNOME 50.1", level: "ok" },
      { label: "gstreamer", value: "missing jpegenc", level: "block" },
      { label: "screen", value: "not running", level: "note" },
    ];
    expect(blockingFacts(facts)).toHaveLength(1);
    const blocked = renderDoctor(facts);
    expect(blocked).toContain("✗ gstreamer");
    expect(blocked).toContain("1 blocking issue");
    expect(blocked).not.toContain("ready:");
    const ready = renderDoctor(facts.filter((fact) => fact.level !== "block"));
    expect(ready).toContain("• screen");
    expect(ready).toContain("✓ session");
    expect(ready).toContain("ready: ./bin/ipad-screen run");
    const running = renderDoctor([
      { label: "session", value: "Wayland", level: "ok" },
      { label: "screen", value: "already running on port 8779 (http://192.168.0.60:8779)", level: "ok" },
    ]);
    expect(running).toContain("screen is already running: ./bin/ipad-screen pair");
    expect(running).not.toContain("ready: ./bin/ipad-screen run");
  });
});

describe("the systemd user unit", () => {
  test("detects the service process, not a shell the service manages", () => {
    expect(startedBySystemd({ INVOCATION_ID: "abc" }, 42)).toBe(false);
    expect(startedBySystemd({ SYSTEMD_EXEC_PID: "42" }, 42)).toBe(true);
    expect(startedBySystemd({ SYSTEMD_EXEC_PID: "41" }, 42)).toBe(false);
    expect(startedBySystemd({}, 42)).toBe(false);
  });

  test("runs this project with a bounded restart policy", () => {
    const text = unit("/home/sunil/necro/ipad-screen", 8779);
    expect(UNIT_NAME).toBe("ipad-screen.service");
    expect(text).toContain("/src/cli.ts run --port 8779");
    expect(text).toContain("Restart=on-failure");
    expect(text).toContain("RestartSec=3");
    expect(text).toContain("StartLimitIntervalSec=30");
    expect(text).toContain("StartLimitBurst=3");
    expect(text).toContain("WantedBy=graphical-session.target");
    expect(text).toContain("Environment=XDG_RUNTIME_DIR=%t");
  });
});
