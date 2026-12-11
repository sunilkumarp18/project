import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { DEFAULT_DECK } from "../src/deck.ts";

const root = new URL("../", import.meta.url);
const app = await readFile(new URL("public/app.js", root), "utf8");
const css = await readFile(new URL("public/app.css", root), "utf8");
const page = await readFile(new URL("public/index.html", root), "utf8");

describe("key stories", () => {
  test("every animation name in app.js has a CSS rule", () => {
    const fn = app.slice(app.indexOf("function animationFor"), app.indexOf("function playTileAnimation"));
    const names = [...fn.matchAll(/return "([a-z-]+)"/g)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      expect(css).toContain(`.tile[data-anim="${name}"]`);
    }
  });

  test("every default app and web tile has its own named story", () => {
    const appStories = Object.fromEntries([...app.matchAll(/^  "?([a-z0-9-]+)"?: "(app-[a-z-]+)",$/gm)].map((m) => [m[1], m[2]]));
    const webStories = Object.fromEntries([...app.matchAll(/^  "?([a-z0-9-]+)"?: "(web-[a-z-]+)",$/gm)].map((m) => [m[1], m[2]]));
    const apps = DEFAULT_DECK.pages.find((page) => page.id === "apps")!.tiles;
    const web = DEFAULT_DECK.pages.find((page) => page.id === "web")!.tiles;
    for (const tile of apps) {
      if (tile.id === "nautilus") continue;
      expect(appStories[tile.id]).toBeTruthy();
    }
    for (const tile of web) expect(webStories[tile.id]).toBeTruthy();
    expect(Object.keys(appStories).length).toBe(11);
    expect(Object.keys(webStories).length).toBe(11);
    for (const name of [...Object.values(appStories), ...Object.values(webStories)]) {
      expect(css).toContain(`.tile[data-anim="${name}"]`);
    }
  });

  test("turning dark mode off draws the sun without the old moon ghost", () => {
    expect(css).toContain('.tile[data-anim="sun-rise"] .anim-shape');
    expect(css).not.toContain('.tile[data-anim="sun-rise"] .anim-ghost');
    expect(css).not.toContain("@keyframes moon-set");
    expect(css).toContain('.tile[data-anim="moon-rise"] .anim-ghost');
    expect(css).toContain("@keyframes stars-light");
  });

  test("the touch light and the stat counters work, and a missing sensor is a dash", () => {
    expect(app).toContain("function lightTile");
    expect(app).toContain("function countTo");
    expect(app).toContain("--spot-x");
    expect(css).toContain(".tile.lit::after");
    expect(css).toContain("@keyframes aurora-drift");
    expect(css).toContain("@keyframes tab-sheen");
    expect(css).toContain("@keyframes clock-glow");
    // A missing sensor is a dash, never 0 (Number(null) is 0).
    expect(app).toContain("value == null ? NaN : Number(value)");
    // The touch sparkle was removed on request; it must not come back.
    expect(app).not.toContain("sparkBurst");
    expect(css).not.toContain("spark-fly");
    expect(css).not.toContain(".spark-burst");
    expect(page).not.toContain('id="sparks"');
  });

  test("lock and sleep wait for the drawing, and not for reduced-motion users", () => {
    // The old fixed delay is the bug this guards against.
    expect(app).not.toContain("setTimeout(resolve, 640)");
    expect(app).toContain("prefers-reduced-motion: reduce");
    expect(app).toContain("storyFinished(button)");
    // The story comes from the state the press produced, and waits for every
    // CSS animation, including delayed pseudo-elements.
    expect(app).toContain("storyForState");
    expect(app).toContain("getComputedTiming");
    expect(app).toContain("endTime");
  });
});
