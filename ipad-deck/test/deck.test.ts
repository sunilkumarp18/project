import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_DECK, DeckError, deckToJson, loadDeck, validateDeck } from "../src/deck.ts";

describe("the built-in deck", () => {
  test("validates and has unique ids", () => {
    const deck = validateDeck(structuredClone(DEFAULT_DECK));
    expect(deck.pages.length).toBe(3);
    const ids = deck.pages.flatMap((page) => page.tiles.map((tile) => tile.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every app tile has a desktop id", () => {
    for (const page of DEFAULT_DECK.pages) {
      for (const tile of page.tiles) {
        if (tile.action === "app") expect(tile.app).toBeTruthy();
      }
    }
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
    expect(validateDeck(dimOnly).idle).toEqual({ dimAfter: 10, sleepAfter: 300 });

    const empty: any = base();
    empty.idle = {};
    expect(validateDeck(empty).idle).toEqual({ dimAfter: 60, sleepAfter: 300 });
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
