import { describe, expect, test } from "bun:test";

import { BROWSERS, browserLabel, resolveBrowser } from "../src/browsers.ts";

describe("browser resolution", () => {
  test("the deck only knows the three browsers and the default", () => {
    expect(BROWSERS).toEqual(["default", "chrome", "brave", "firefox"]);
    expect(browserLabel("default")).toBe("the default browser");
    expect(browserLabel("brave")).toBe("Brave");
  });

  test("the default browser is left to xdg-open", () => {
    expect(resolveBrowser("default", "https://example.com")).toBeNull();
  });

  test("Brave finds the snap binary", () => {
    const launch = resolveBrowser("brave", "https://example.com");
    if (!launch) return; // Brave is not installed on a machine without it
    expect(launch.label).toBe("Brave");
    expect(launch.args[0]).toBe("/snap/bin/brave");
    expect(launch.args).toContain("https://example.com");
  });

  test("a running browser gets a tab, never a forced new window", () => {
    for (const name of ["chrome", "brave", "firefox"] as const) {
      const launch = resolveBrowser(name, "https://example.com");
      if (!launch) continue;
      expect(launch.args).not.toContain("--new-window");
      expect(launch.args.at(-1)).toBe("https://example.com");
    }
  });
});
