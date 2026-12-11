/** A deck tile: one key of the virtual Stream Deck. */
export type Theme = "classic";

export type Accent = "slate" | "blue" | "green" | "amber" | "violet" | "rose" | "cyan";

export type Browser = "default" | "chrome" | "brave" | "firefox";

export type ActionKind =
  | "volume"
  | "media"
  | "brightness"
  | "toggle"
  | "wifi"
  | "bluetooth"
  | "keyboard"
  | "lock"
  | "sleep"
  | "app"
  | "url"
  | "command"
  | "keys"
  | "page"
  | "fader"
  | "performance";

export interface Tile {
  /** Stable id used by the browser when it presses the key. */
  id: string;
  /** Text under the icon on the iPad. */
  label: string;
  /** Glyph name from public/app.js; app tiles use the app's real icon instead. */
  icon?: string;
  /** Desktop-entry id for `app` tiles (also used for the real icon). */
  app?: string;
  action: ActionKind;
  /** Action-specific argument: up/down, play_pause, dark_mode, an app id, a URL, ... */
  arg?: string;
  /** Page tiles may name their target here instead of in `arg`. */
  page?: string;
  /** URL tiles only: open in a named browser instead of the desktop default. */
  browser?: Browser;
  /** Volume/brightness step in percent. */
  step?: number;
  /** The iPad asks for a press-and-hold before running it. */
  confirm?: boolean;
  accent?: Accent;
}

export interface Page {
  id: string;
  title: string;
  /** A stats page is a live dashboard, not a grid of keys. */
  kind?: "stats";
  /** Override the automatic grid (5 landscape, 4 portrait). */
  columns?: number;
  tiles: Tile[];
}

export interface IdleRules {
  /** Seconds without a touch before the deck dims into its clock. */
  dimAfter: number;
  /** Seconds without a touch before the screen goes black. */
  sleepAfter: number;
}

export interface Deck {
  theme: Theme;
  pages: Page[];
  idle: IdleRules;
}

export interface BatteryStatus {
  percent: number;
  charging: boolean;
}

export interface VolumeStatus {
  percent: number;
  muted: boolean;
}

export interface WifiStatus {
  enabled: boolean;
  ssid: string;
}

export interface MediaStatus {
  player: string;
  playing: boolean;
  title: string;
  artist: string;
  /** Album or series name, when the player shares one. */
  album?: string;
  /** MPRIS art URL, usually file:// or https://. The deck proxies it. */
  artUrl?: string;
  /** Track length and current position, in microseconds. */
  lengthUs?: number;
  positionUs?: number;
  /** MPRIS object path used by SetPosition. */
  trackId?: string;
}

export interface Status {
  at: string;
  machine: string;
  battery?: BatteryStatus;
  volume?: VolumeStatus;
  brightness?: { percent: number };
  wifi?: WifiStatus;
  bluetooth?: { enabled: boolean };
  keyboard?: { on: boolean; brightness: number };
  media?: MediaStatus;
  performance?: { key: "power-saver" | "balanced" | "performance"; label: string; available: boolean };
  toggles?: {
    dark_mode: boolean;
    dnd: boolean;
    night_light: boolean;
  };
}

export interface ActionResult {
  ok: boolean;
  message: string;
  /** Ask the browser to switch pages (used by `page` tiles). */
  page?: string;
}

/**
 * The arguments each action understands. Config validation and the action
 * runner both read this table, so a tile that starts is a tile that can run.
 * An empty list means the argument is free text (a URL, a command, a page id).
 */
export const ACTION_ARGS: Record<ActionKind, readonly string[]> = {
  volume: ["up", "down", "toggle", "mute", "unmute"],
  brightness: ["up", "down"],
  media: ["play_pause", "next", "previous", "stop"],
  toggle: ["dark_mode", "dnd", "night_light"],
  wifi: ["toggle", "on", "off"],
  bluetooth: ["toggle", "on", "off"],
  keyboard: ["toggle", "on", "off"],
  lock: [],
  sleep: [],
  app: [],
  url: [],
  command: [],
  keys: [],
  page: [],
  fader: [],
  performance: ["cycle", "quiet", "balanced", "turbo"],
};
