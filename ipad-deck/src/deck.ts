import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { ACTION_ARGS } from "./types.ts";
import type { Accent, ActionKind, Deck, IdleRules, Page, Tile } from "./types.ts";

const ACCENTS: Accent[] = ["slate", "blue", "green", "amber", "violet", "rose", "cyan"];

export const ACTION_KINDS: ActionKind[] = [
  "volume",
  "media",
  "brightness",
  "toggle",
  "wifi",
  "bluetooth",
  "lock",
  "sleep",
  "app",
  "url",
  "command",
  "keys",
  "page",
];

/**
 * The default deck is deliberately about the things a laptop actually does:
 * sound, brightness, media, two GNOME toggles, apps and the sites that are
 * usually buried in a browser tab. Every tile can be replaced in
 * ~/.config/ipad-deck/deck.json (see `ipad-deck init-config`).
 */
export const DEFAULT_DECK: Deck = {
  idle: { dimAfter: 60, sleepAfter: 300 },
  pages: [
    {
      id: "desk",
      title: "Desk",
      tiles: [
        { id: "vol-down", label: "Volume −", icon: "volume-1", action: "volume", arg: "down", step: 5, accent: "slate" },
        { id: "mute", label: "Mute", icon: "volume-x", action: "volume", arg: "toggle", accent: "slate" },
        { id: "vol-up", label: "Volume +", icon: "volume-2", action: "volume", arg: "up", step: 5, accent: "slate" },
        { id: "dim", label: "Dimmer", icon: "sun-down", action: "brightness", arg: "down", step: 10, accent: "amber" },
        { id: "bright", label: "Brighter", icon: "sun", action: "brightness", arg: "up", step: 10, accent: "amber" },
        { id: "prev", label: "Previous", icon: "skip-back", action: "media", arg: "previous", accent: "slate" },
        { id: "play", label: "Play / pause", icon: "play", action: "media", arg: "play_pause", accent: "green" },
        { id: "next", label: "Next", icon: "skip-forward", action: "media", arg: "next", accent: "slate" },
        { id: "dark", label: "Dark mode", icon: "moon", action: "toggle", arg: "dark_mode", accent: "violet" },
        { id: "night", label: "Night light", icon: "sunset", action: "toggle", arg: "night_light", accent: "amber" },
        { id: "focus", label: "Focus", icon: "bell-off", action: "toggle", arg: "dnd", accent: "violet" },
        { id: "wifi", label: "Wi-Fi", icon: "wifi", action: "wifi", arg: "toggle", accent: "cyan", confirm: true },
        { id: "lock", label: "Lock", icon: "lock", action: "lock", accent: "blue" },
        { id: "files", label: "Files", action: "app", app: "org.gnome.Nautilus", accent: "slate" },
        { id: "sleep", label: "Sleep", icon: "power", action: "sleep", accent: "rose", confirm: true },
      ],
    },
    {
      id: "apps",
      title: "Apps",
      tiles: [
        { id: "chrome", label: "Chrome", action: "app", app: "com.google.Chrome", accent: "blue" },
        { id: "brave", label: "Brave", action: "app", app: "brave_brave", accent: "rose" },
        { id: "firefox", label: "Firefox", action: "app", app: "firefox_firefox", accent: "amber" },
        { id: "code", label: "VS Code", action: "app", app: "code_code", accent: "blue" },
        { id: "editor", label: "Text Editor", action: "app", app: "org.gnome.TextEditor", accent: "slate" },
        { id: "nautilus", label: "Files", action: "app", app: "org.gnome.Nautilus", accent: "slate" },
        { id: "settings", label: "Settings", action: "app", app: "org.gnome.Settings", accent: "slate" },
        { id: "calculator", label: "Calculator", action: "app", app: "org.gnome.Calculator", accent: "green" },
        { id: "claude", label: "Claude", action: "app", app: "com.anthropic.Claude", accent: "amber" },
        { id: "freebuff", label: "Freebuff", action: "app", app: "freebuff", accent: "violet" },
      ],
    },
    {
      id: "web",
      title: "Web",
      tiles: [
        { id: "youtube", label: "YouTube", icon: "youtube", action: "url", arg: "https://www.youtube.com", accent: "rose" },
        { id: "whatsapp", label: "WhatsApp", icon: "message", action: "url", arg: "https://web.whatsapp.com", accent: "green" },
        { id: "gmail", label: "Gmail", icon: "mail", action: "url", arg: "https://mail.google.com", accent: "rose" },
        { id: "github", label: "GitHub", icon: "github", action: "url", arg: "https://github.com", accent: "slate" },
        { id: "chatgpt", label: "ChatGPT", icon: "sparkles", action: "url", arg: "https://chatgpt.com", accent: "green" },
        { id: "claude-web", label: "Claude", icon: "sparkles", action: "url", arg: "https://claude.ai", accent: "amber" },
        { id: "prime", label: "Prime Video", icon: "film", action: "url", arg: "https://www.primevideo.com", accent: "blue" },
        { id: "drive", label: "Drive", icon: "hard-drive", action: "url", arg: "https://drive.google.com", accent: "blue" },
        { id: "calendar", label: "Calendar", icon: "calendar", action: "url", arg: "https://calendar.google.com", accent: "blue" },
        { id: "maps", label: "Maps", icon: "map-pin", action: "url", arg: "https://maps.google.com", accent: "green" },
      ],
    },
  ],
};

export class DeckError extends Error {}

export function configDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "ipad-deck");
}

export function deckPath(): string {
  return join(configDir(), "deck.json");
}

// App tiles name their desktop entry in `app`; the rest use `arg`.
const REQUIRED_ARG = new Set<ActionKind>([
  "volume",
  "brightness",
  "media",
  "toggle",
  "url",
  "command",
  "keys",
]);

function fail(message: string): never {
  throw new DeckError(message);
}

function checkTile(tile: Tile, where: string, pageIds: Set<string>): void {
  if (!tile || typeof tile !== "object") fail(`${where}: a tile must be an object`);
  if (typeof tile.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(tile.id)) {
    fail(`${where}: id must be lowercase letters, digits and dashes`);
  }
  if (typeof tile.label !== "string" || !tile.label.trim()) fail(`${where} (${tile.id}): label is required`);
  if (tile.label.length > 40) fail(`${where} (${tile.id}): label is longer than 40 characters`);
  if (!ACTION_KINDS.includes(tile.action)) fail(`${where} (${tile.id}): unknown action "${tile.action}"`);
  if (tile.accent && !ACCENTS.includes(tile.accent)) fail(`${where} (${tile.id}): unknown accent "${tile.accent}"`);
  if (tile.step != null && (!Number.isFinite(tile.step) || tile.step < 1 || tile.step > 50)) {
    fail(`${where} (${tile.id}): step must be between 1 and 50`);
  }
  if (REQUIRED_ARG.has(tile.action) && (typeof tile.arg !== "string" || !tile.arg.trim())) {
    fail(`${where} (${tile.id}): action "${tile.action}" needs arg`);
  }
  const allowedArgs = ACTION_ARGS[tile.action];
  if (tile.arg != null && allowedArgs.length > 0 && !allowedArgs.includes(tile.arg)) {
    fail(`${where} (${tile.id}): ${tile.action} must be ${allowedArgs.join(", ")}`);
  }
  if (tile.action === "app" && (typeof tile.app !== "string" || !tile.app.trim())) {
    fail(`${where} (${tile.id}): app tiles need the desktop id in "app"`);
  }
  if (tile.action === "url") {
    let parsed: URL;
    try {
      parsed = new URL(tile.arg!);
    } catch {
      fail(`${where} (${tile.id}): url "${tile.arg}" is not a URL`);
    }
    if (parsed!.protocol !== "http:" && parsed!.protocol !== "https:") {
      fail(`${where} (${tile.id}): only http and https URLs are allowed`);
    }
  }
  if (tile.action === "page") {
    if (tile.page != null && typeof tile.page !== "string") {
      fail(`${where} (${tile.id}): page must be a page id`);
    }
    if (tile.arg != null && tile.page != null && tile.arg !== tile.page) {
      fail(`${where} (${tile.id}): page and arg disagree`);
    }
    const target = tile.page ?? tile.arg;
    if (!target) fail(`${where} (${tile.id}): page tiles need arg or page`);
    if (!pageIds.has(target)) fail(`${where} (${tile.id}): page "${target}" does not exist`);
  }
}

/** Validate a deck definition, with errors that name the exact tile. */
export function validateDeck(value: unknown): Deck {
  if (!value || typeof value !== "object") fail("the deck must be an object");
  const raw = value as Partial<Deck>;
  if (!Array.isArray(raw.pages) || raw.pages.length === 0) fail("the deck needs at least one page");
  if (raw.pages.length > 8) fail("a deck can have at most 8 pages");

  const pageIds = new Set<string>();
  for (const page of raw.pages) {
    if (!page || typeof page !== "object") fail("every page must be an object");
    if (typeof page.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(page.id)) {
      fail(`page id "${page.id}" must be lowercase letters, digits and dashes`);
    }
    if (pageIds.has(page.id)) fail(`duplicate page id "${page.id}"`);
    pageIds.add(page.id);
    if (typeof page.title !== "string" || !page.title.trim()) fail(`page "${page.id}" needs a title`);
    if (page.columns != null && (!Number.isInteger(page.columns) || page.columns < 2 || page.columns > 8)) {
      fail(`page "${page.id}": columns must be between 2 and 8`);
    }
    if (!Array.isArray(page.tiles) || page.tiles.length === 0) fail(`page "${page.id}" has no tiles`);
    if (page.tiles.length > 30) fail(`page "${page.id}" has more than 30 tiles`);
  }

  const seen = new Map<string, string>();
  for (const page of raw.pages as Page[]) {
    page.tiles.forEach((tile, index) => {
      checkTile(tile, `page "${page.id}" tile ${index + 1}`, pageIds);
      const previous = seen.get(tile.id);
      if (previous) fail(`duplicate tile id "${tile.id}" (also on page "${previous}")`);
      seen.set(tile.id, page.id);
    });
  }

  if (raw.idle != null && (typeof raw.idle !== "object" || Array.isArray(raw.idle))) {
    fail("idle must be an object with dimAfter and sleepAfter");
  }
  const idleInput = (raw.idle ?? {}) as Partial<IdleRules>;
  for (const name of ["dimAfter", "sleepAfter"] as const) {
    const value = idleInput[name];
    if (value != null && (typeof value !== "number" || !Number.isFinite(value))) {
      fail(`idle.${name} must be a number of seconds`);
    }
  }
  // A partial idle block keeps the missing half's default instead of disabling
  // the idle clock, which is the whole "when not using the iPad" behaviour.
  const idle: IdleRules = {
    dimAfter: idleInput.dimAfter ?? DEFAULT_DECK.idle.dimAfter,
    sleepAfter: idleInput.sleepAfter ?? DEFAULT_DECK.idle.sleepAfter,
  };
  for (const [name, value] of Object.entries(idle)) {
    if (!Number.isFinite(value) || value < 5 || value > 86400) {
      fail(`idle.${name} must be between 5 and 86400 seconds`);
    }
  }
  if (idle.sleepAfter <= idle.dimAfter) fail("idle.sleepAfter must be larger than idle.dimAfter");

  return { pages: raw.pages as Page[], idle };
}

export async function loadDeck(path?: string): Promise<Deck> {
  const target = path || deckPath();
  if (!existsSync(target)) {
    if (path) throw new DeckError(`deck file not found: ${target}`);
    return validateDeck(structuredClone(DEFAULT_DECK));
  }
  let text: string;
  try {
    text = await readFile(target, "utf8");
  } catch (error) {
    throw new DeckError(`${target}: ${String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new DeckError(`${target}: ${String(error)}`);
  }
  return validateDeck(parsed);
}

export function tilesById(deck: Deck): Map<string, Tile> {
  const map = new Map<string, Tile>();
  for (const page of deck.pages) for (const tile of page.tiles) map.set(tile.id, tile);
  return map;
}

export function deckToJson(deck: Deck): string {
  return JSON.stringify(deck, null, 2) + "\n";
}
