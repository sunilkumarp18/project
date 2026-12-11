import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_DECK, DeckError, deckToJson, loadDeck, validateDeck } from "../src/deck.ts";
import { ACTION_ARGS } from "../src/types.ts";

describe("the built-in deck", () => {
  test("validates and has unique ids", () => {
    const deck = validateDeck(structuredClone(DEFAULT_DECK));
    expect(deck.pages.length).toBe(4);
    const ids = deck.pages.flatMap((page) => page.tiles.map((tile) => tile.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(deck.theme).toBe("classic");
    expect(deck.pages.find((page) => page.id === "stats")?.kind).toBe("stats");
    expect(deck.pages.find((page) => page.id === "stats")?.tiles).toEqual([]);
  });

  test("the desk has the touch faders and power profile keys", () => {
    const desk = DEFAULT_DECK.pages.find((page) => page.id === "desk")!;
    expect(desk.tiles.find((tile) => tile.id === "faders")?.action).toBe("fader");
    expect(desk.tiles.find((tile) => tile.id === "power")?.action).toBe("performance");
  });

  test("the desk has the keyboard light and no Wi-Fi switch", () => {
    const desk = DEFAULT_DECK.pages.find((page) => page.id === "desk")!;
    const byId = new Map(desk.tiles.map((tile) => [tile.id, tile]));
    expect(byId.get("kbd")?.action).toBe("keyboard");
    expect(byId.has("wifi")).toBe(false);
    // The action still exists for custom decks that really want it.
    expect(ACTION_ARGS.wifi).toEqual(["toggle", "on", "off"]);
  });

  test("the desk has a terminal and no duplicate app", () => {
    const byId = new Map(DEFAULT_DECK.pages.flatMap((page) => page.tiles).map((tile) => [tile.id, tile]));
    expect(byId.get("terminal")?.app).toBe("org.gnome.Ptyxis");
    expect(byId.get("code")?.app).toBe("code_code");
    expect(byId.get("terminal")?.action).toBe("app");
    expect(DEFAULT_DECK.pages.find((page) => page.id === "apps")?.columns).toBe(4);
  });

  test("every web tile opens in a named browser", () => {
    const web = DEFAULT_DECK.pages.find((page) => page.id === "web")!;
    expect(web.tiles.length).toBe(11);
    expect(web.columns).toBe(4);
    for (const tile of web.tiles) expect(["chrome", "brave", "firefox"]).toContain(tile.browser);
    const byId = new Map(web.tiles.map((tile) => [tile.id, tile]));
    for (const id of ["youtube", "prime", "spotify"]) {
      expect(byId.get(id)?.browser).toBe("brave");
    }
    for (const id of ["whatsapp", "github", "chatgpt", "claude-web", "gemini", "gmail", "drive", "moodle"]) {
      expect(byId.get(id)?.browser).toBe("chrome");
    }
    expect(byId.get("gmail")?.arg).toBe("https://mail.google.com/mail/u/1/#inbox");
    expect(byId.get("drive")?.arg).toBe("https://drive.google.com/drive/u/1/home");
    expect(byId.get("moodle")?.arg).toBe("https://moodle.uni-siegen.de/my/");
    expect(byId.get("spotify")?.arg).toBe("https://open.spotify.com/");
    expect(byId.get("spotify")?.icon).toBe("brand-spotify");
    expect(byId.has("calendar")).toBe(false);
    expect(byId.has("maps")).toBe(false);
  });

  test("every app tile has a desktop id", () => {
    for (const page of DEFAULT_DECK.pages) {
      for (const tile of page.tiles) {
        if (tile.action === "app") expect(tile.app).toBeTruthy();
      }
    }
  });

  test("the example config matches the built-in deck", async () => {
    const text = await readFile(new URL("../config.example.json", import.meta.url), "utf8");
    const example = validateDeck(JSON.parse(text));
    expect(example.idle).toEqual(DEFAULT_DECK.idle);
    expect(example.pages).toEqual(DEFAULT_DECK.pages);
  });

  test("json round-trips", () => {
    const deck = validateDeck(JSON.parse(deckToJson(structuredClone(DEFAULT_DECK))));
    expect(deck.pages[0].tiles[0].id).toBe(DEFAULT_DECK.pages[0].tiles[0].id);
  });
});

describe("validation", () => {
  const base = () => ({
    idle: { dimAfter: 60, sleepAfter: 300 },
    pages: [{ id: "main", title: "Main", tiles: [{ id: "one", label: "One", icon: "grid", action: "lock" }] }],
  });

  test("refuses unknown actions", () => {
    const deck: any = base();
    deck.pages[0].tiles[0].action = "explode";
    expect(() => validateDeck(deck)).toThrow(DeckError);
  });

  test("refuses duplicate tile ids", () => {
    const deck: any = base();
    deck.pages[0].tiles.push({ ...deck.pages[0].tiles[0] });
    expect(() => validateDeck(deck)).toThrow(/duplicate tile id/);
  });

  test("refuses a browser on a non-url tile and unknown browser names", () => {
    const deck: any = base();
    deck.pages[0].tiles[0] = { id: "x", label: "X", action: "lock", browser: "chrome" };
    expect(() => validateDeck(deck)).toThrow(/url tiles/);

    deck.pages[0].tiles[0] = { id: "x", label: "X", action: "url", arg: "https://example.com", browser: "opera" };
    expect(() => validateDeck(deck)).toThrow(/browser must be/);
  });

  test("accepts only the classic theme", () => {
    const classic: any = base();
    expect(validateDeck(classic).theme).toBe("classic");
    classic.theme = "weather";
    expect(() => validateDeck(classic)).toThrow(/theme/);
  });

  test("a stats page has no tiles", () => {
    const stats: any = base();
    stats.pages.push({ id: "stats", title: "Stats", kind: "stats", tiles: [] });
    expect(validateDeck(stats).pages[1].kind).toBe("stats");
    stats.pages[1].kind = "mystery";
    expect(() => validateDeck(stats)).toThrow(/unknown kind/);
  });

  test("refuses javascript: urls", () => {
    const deck: any = base();
    deck.pages[0].tiles[0] = { id: "x", label: "X", action: "url", arg: "javascript:alert(1)" };
    expect(() => validateDeck(deck)).toThrow(/http/);
  });

  test("refuses an impossible idle order", () => {
    const deck: any = base();
    deck.idle = { dimAfter: 300, sleepAfter: 60 };
    expect(() => validateDeck(deck)).toThrow(/sleepAfter/);
  });

  test("refuses a page tile pointing at a missing page", () => {
    const deck: any = base();
    deck.pages[0].tiles[0] = { id: "jump", label: "Jump", action: "page", arg: "nope" };
    expect(() => validateDeck(deck)).toThrow(/does not exist/);
  });

  test("refuses an app tile without a desktop id", () => {
    const deck: any = base();
    deck.pages[0].tiles[0] = { id: "app", label: "App", action: "app" };
    expect(() => validateDeck(deck)).toThrow(/desktop id/);
  });

  test("merges a partial idle block instead of disabling the clock", () => {
    const dimOnly: any = base();
    dimOnly.idle = { dimAfter: 10 };
    expect(validateDeck(dimOnly).idle).toEqual({ dimAfter: 10, sleepAfter: 900 });

    const empty: any = base();
    empty.idle = {};
    expect(validateDeck(empty).idle).toEqual({ dimAfter: 600, sleepAfter: 900 });
  });

  test("refuses an idle value that is not a number", () => {
    const deck: any = base();
    deck.idle = { dimAfter: "10" };
    expect(() => validateDeck(deck)).toThrow(/dimAfter/);
  });

  test("only accepts arguments the action can actually run", () => {
    const withTile = (action: string, arg?: string) => ({
      idle: { dimAfter: 60, sleepAfter: 300 },
      pages: [
        {
          id: "main",
          title: "Main",
          tiles: [{ id: "t", label: "T", action, ...(arg === undefined ? {} : { arg }) }],
        },
      ],
    });
    expect(validateDeck(withTile("volume", "mute")).pages[0].tiles[0].arg).toBe("mute");
    expect(() => validateDeck(withTile("volume"))).toThrow(/needs arg/);
    expect(() => validateDeck(withTile("brightness", "on"))).toThrow(/brightness must be/);
    expect(() => validateDeck(withTile("volume", "on"))).toThrow(/volume must be/);
    expect(() => validateDeck(withTile("wifi", "up"))).toThrow(/wifi must be/);
    expect(() => validateDeck(withTile("toggle", "wifi"))).toThrow(/toggle must be/);
    expect(() => validateDeck(withTile("brightness", "down"))).not.toThrow();
  });

  test("accepts the documented page field for page tiles", () => {
    const deck: any = base();
    deck.pages.push({ id: "apps", title: "Apps", tiles: [{ id: "a", label: "A", action: "lock" }] });
    deck.pages[0].tiles[0] = { id: "jump", label: "Jump", action: "page", page: "apps" };
    const valid = validateDeck(deck);
    expect(valid.pages[0].tiles[0].page).toBe("apps");
  });

  test("refuses a page tile whose page and arg disagree", () => {
    const deck: any = base();
    deck.pages.push({ id: "apps", title: "Apps", tiles: [{ id: "a", label: "A", action: "lock" }] });
    deck.pages[0].tiles[0] = { id: "jump", label: "Jump", action: "page", page: "apps", arg: "main" };
    expect(() => validateDeck(deck)).toThrow(/disagree/);
  });
});

describe("loadDeck", () => {
  test("loads a deck file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-deck-"));
    try {
      const path = join(dir, "deck.json");
      await writeFile(path, deckToJson(validateDeck(structuredClone(DEFAULT_DECK))));
      const deck = await loadDeck(path);
      expect(deck.pages[1].title).toBe("Apps");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a missing explicit file is an error", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-deck-"));
    try {
      expect(loadDeck(join(dir, "missing.json"))).rejects.toThrow(/not found/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("invalid json names the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-deck-"));
    try {
      const path = join(dir, "deck.json");
      await writeFile(path, "{ nope");
      expect(loadDeck(path)).rejects.toThrow(/deck\.json/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
