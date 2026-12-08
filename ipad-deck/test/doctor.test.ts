import { describe, expect, test } from "bun:test";

import { blocking, problems, render, sessionAlive, type DoctorFacts } from "../src/doctor.ts";

function facts(overrides: Partial<DoctorFacts> = {}): DoctorFacts {
  return {
    version: "1.0.0",
    machine: "testbook",
    bun: "1.4.2",
    session: { type: "wayland", desktop: "ubuntu:GNOME", wayland: true },
    configDir: "/tmp/ipad-deck",
    deck: { path: "/tmp/ipad-deck/deck.json", custom: false, pages: 3, tiles: 35, error: "", idle: "60s dim · 300s sleep" },
    tools: { wpctl: true, nmcli: true, gsettings: true, gdbus: true, ydotool: false, xdotool: false },
    backlight: { devices: ["intel_backlight 19200/19200"], percent: 100 },
    volume: "70%",
    brightness: "100%",
    battery: "100% charging",
    wifi: "on · HomeNet",
    bluetooth: "on",
    media: "no player",
    toggles: "dark mode on · focus off · night light off",
    apps: [{ id: "com.google.Chrome", name: "Google Chrome", installed: true }],
    network: [{ iface: "wlp0s20f3", address: "192.168.0.60" }],
    port: { port: 8777, free: false },
    server: { running: true, url: "http://127.0.0.1:8777", code: "ABC123", error: "" },
    ...overrides,
  };
}

describe("doctor rendering", () => {
  test("a recycled PID that is not the deck does not count as running", () => {
    expect(sessionAlive(null)).toBe(false);
    expect(
      sessionAlive({
        pid: process.pid,
        port: 8777,
        urls: [],
        code: "ABC123",
        session: "x",
        startedAt: new Date().toISOString(),
      }),
    ).toBe(false);
  });
  test("renders a running deck without crashing", () => {
    const text = render(facts());
    expect(text).toContain("ipad-deck 1.0.0");
    expect(text).toContain("running on port 8777");
    expect(text).toContain("code ABC123");
    expect(text).toContain("in use by this deck");
    expect(text).toContain("key tiles are unavailable");
  });

  test("renders a stopped deck with a free port", () => {
    const text = render(
      facts({ server: { running: false, url: "", code: "", error: "not running" }, port: { port: 8777, free: true } }),
    );
    expect(text).toContain("not running");
    expect(text).toContain("8777 free");
  });

  test("a busy port only blocks when the deck is not the owner", () => {
    expect(blocking(facts())).toEqual([]);
    expect(blocking(facts({ server: { running: false, url: "", code: "", error: "" } }))).toContain(
      "port 8777 is in use",
    );
  });

  test("a missing backlight, LAN address or valid deck is blocking", () => {
    expect(blocking(facts({ backlight: { devices: [], percent: null } }))).toContain("no backlight");
    expect(blocking(facts({ network: [] }))).toContain("no LAN address");
    expect(blocking(facts({ deck: { ...facts().deck, error: "bad tile" } }))).toContain("bad tile");
  });

  test("missing apps and key tools are notes, not blockers", () => {
    const noted = facts({
      apps: [{ id: "x", name: "Missing App", installed: false }],
      tools: { ...facts().tools, ydotool: false, xdotool: false },
    });
    expect(blocking(noted)).toEqual([]);
    expect(problems(noted).join(" ")).toContain("Missing App");
    expect(problems(noted).join(" ")).toContain("key tiles");
  });
});
