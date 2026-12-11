import { describe, expect, test } from "bun:test";

import { DEFAULT_DECK } from "../src/deck.ts";
import { BRAND_ICONS } from "../public/brand-icons.js";

describe("web brand marks", () => {
  test("every Web tile has a filled symbol", () => {
    const web = DEFAULT_DECK.pages.find((page) => page.id === "web");
    expect(web).toBeDefined();
    for (const tile of web!.tiles) {
      expect(tile.icon?.startsWith("brand-")).toBe(true);
      const brand = (BRAND_ICONS as Record<string, { viewBox: string; body: string }>)[tile.icon!];
      expect(brand).toBeDefined();
      expect(brand.viewBox).toMatch(/^0 0 \d+ \d+$/);
      expect(brand.body.length).toBeGreaterThan(40);
      expect(brand.body).toContain("fill=");
      expect(brand.body).not.toContain("currentColor");
    }
  });

  test("cutout marks use white negative space", () => {
    const fill = (name: string) => (BRAND_ICONS as Record<string, { body: string }>)[name]!.body;
    for (const name of ["brand-youtube", "brand-whatsapp", "brand-moodle"]) {
      expect(fill(name)).toMatch(/#fff|#FFFFFF|white/i);
    }
  });
});
