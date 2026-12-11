import { describe, expect, test } from "bun:test";

import { nextProfile, normalizeProfile, profileLabel } from "../src/profile.ts";

describe("power profiles", () => {
  test("maps the deck labels and upstream names", () => {
    expect(normalizeProfile("power-saver\n")).toBe("power-saver");
    expect(normalizeProfile("quiet")).toBe("power-saver");
    expect(normalizeProfile("balanced")).toBe("balanced");
    expect(normalizeProfile("performance")).toBe("performance");
    expect(normalizeProfile("turbo")).toBe("performance");
    expect(normalizeProfile("nonsense")).toBeUndefined();
    expect(profileLabel("power-saver")).toBe("Quiet");
    expect(profileLabel("performance")).toBe("Turbo");
  });

  test("cycles Quiet to Balanced to Turbo and back", () => {
    expect(nextProfile("power-saver")).toBe("balanced");
    expect(nextProfile("balanced")).toBe("performance");
    expect(nextProfile("performance")).toBe("power-saver");
  });
});
