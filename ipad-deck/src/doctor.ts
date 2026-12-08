/**
 * An honest report of what this laptop can and cannot do for the deck. It never
 * changes anything: no tile is pressed, no brightness is written.
 */

import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";

import { Applications } from "./apps.ts";
import { configDir, deckPath, DEFAULT_DECK, loadDeck } from "./deck.ts";
import type { Deck } from "./types.ts";
import { lanAddresses, preferredAddress } from "./net.ts";
import { System } from "./system.ts";
import { VERSION } from "./version.ts";

export interface DoctorSession {
  pid: number;
  port: number;
  host: string;
  urls: string[];
  code: string;
  session: string;
  startedAt: string;
}

export interface DoctorFacts {
  version: string;
  machine: string;
  bun: string;
  session: { type: string; desktop: string; wayland: boolean };
  configDir: string;
  deck: { path: string; custom: boolean; pages: number; tiles: number; error: string; idle: string };
  tools: Record<string, boolean>;
  backlight: { devices: string[]; percent: number | null };
  volume: string;
  brightness: string;
  battery: string;
  wifi: string;
  bluetooth: string;
  media: string;
  toggles: string;
  apps: { id: string; name: string; installed: boolean }[];
  network: { iface: string; address: string }[];
  port: { port: number; free: boolean };
  server: { running: boolean; url: string; code: string; error: string };
}

const TOOL_LIST = [
  "wpctl",
  "pactl",
  "nmcli",
  "gsettings",
  "gdbus",
  "loginctl",
  "systemctl",
  "xdg-open",
  "bluetoothctl",
  "rfkill",
  "brightnessctl",
  "ydotool",
  "xdotool",
  "bun",
];

function sessionFacts() {
  const type = process.env.XDG_SESSION_TYPE || "unknown";
  const desktop = process.env.XDG_CURRENT_DESKTOP || "unknown";
  return { type, desktop, wayland: type.toLowerCase() === "wayland" };
}

export async function readSessionFile(path: string): Promise<DoctorSession | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as DoctorSession;
    if (!parsed || typeof parsed.pid !== "number" || typeof parsed.port !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function looksLikeDeck(pid: number): boolean {
  try {
    // A recycled PID must not be mistaken for the deck after a crash/reboot.
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    return (cmdline.includes("ipad-deck") || cmdline.includes("cli.ts")) && cmdline.includes("run");
  } catch {
    return false;
  }
}

export function sessionAlive(session: DoctorSession | null): boolean {
  if (!session) return false;
  try {
    process.kill(session.pid, 0);
  } catch {
    return false;
  }
  return looksLikeDeck(session.pid);
}

export async function portIsFree(port: number): Promise<boolean> {
  let probe: Bun.Server | null = null;
  try {
    probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("probe") });
    return true;
  } catch {
    return false;
  } finally {
    try {
      probe?.stop(true);
    } catch {
      /* nothing to stop */
    }
  }
}

export async function collect(port: number, sessionPath: string, configPath?: string): Promise<DoctorFacts> {
  const system = new System();
  const apps = new Applications();
  const session = await readSessionFile(sessionPath);
  const running = sessionAlive(session);
  // A running deck knows the port it actually bound, which may differ from
  // the default or the flag passed here.
  const activePort = running && session ? session.port : port;

  let deck: Deck | null = null;
  let deckError = "";
  try {
    deck = await loadDeck(configPath);
  } catch (error) {
    deckError = String(error);
  }

  const [brightnessDevices, brightness, volume, wifi, bluetooth, media, toggles] = await Promise.all([
    system.brightnessDevices(),
    system.brightnessPercent(),
    system.volume(),
    system.wifi(),
    system.bluetooth(),
    system.media(),
    system.toggles(),
  ]);

  const appIds = [
    ...new Set((deck ?? DEFAULT_DECK).pages.flatMap((page) => page.tiles.filter((tile) => tile.app).map((tile) => tile.app!))),
  ];
  const installed = await apps.installed(appIds);
  const battery = await system.battery();

  const tools: Record<string, boolean> = {};
  for (const tool of [...new Set(TOOL_LIST)]) tools[tool] = Boolean(Bun.which(tool));
  tools.rfkill = Boolean(Bun.which("rfkill"));

  const free = await portIsFree(activePort);

  return {
    version: VERSION,
    machine: hostname(),
    bun: Bun.version,
    session: sessionFacts(),
    configDir: configDir(),
    deck: {
      path: configPath ?? deckPath(),
      custom: Boolean(configPath) || existsSync(deckPath()),
      pages: deck?.pages.length ?? 0,
      tiles: deck ? deck.pages.reduce((sum, page) => sum + page.tiles.length, 0) : 0,
      error: deckError,
      idle: deck ? `${deck.idle.dimAfter}s dim · ${deck.idle.sleepAfter}s sleep` : "",
    },
    tools,
    backlight: {
      devices: brightnessDevices.map((device) => `${device.name} ${device.raw}/${device.max}`),
      percent: brightness ?? null,
    },
    volume: volume ? `${volume.percent}%${volume.muted ? " muted" : ""}` : "unavailable",
    brightness: brightness != null ? `${brightness}%` : "unavailable",
    battery: battery ? `${battery.percent}% ${battery.charging ? "charging" : "on battery"}` : "not a laptop battery",
    wifi: wifi ? (wifi.enabled ? `on${wifi.ssid ? ` · ${wifi.ssid}` : ""}` : "off") : "unavailable",
    bluetooth: bluetooth ? (bluetooth.enabled ? "on" : "off") : "unavailable",
    media: media ? `${media.player}${media.playing ? " playing" : " paused"}${media.title ? ` · ${media.title}` : ""}` : "no player",
    toggles: toggles
      ? `dark mode ${toggles.dark_mode ? "on" : "off"} · focus ${toggles.dnd ? "on" : "off"} · night light ${toggles.night_light ? "on" : "off"}`
      : "unavailable",
    apps: installed,
    network: lanAddresses(),
    port: { port: activePort, free },
    server: {
      running,
      url: running && session ? `http://127.0.0.1:${session.port}` : "",
      code: running && session ? session.code : "",
      error: running ? "" : session ? `the last run (pid ${session.pid}) is gone` : "not running",
    },
  };
}

export function blocking(facts: DoctorFacts): string[] {
  const issues: string[] = [];
  if (facts.deck.error) issues.push(facts.deck.error);
  if (facts.backlight.percent == null) issues.push("no backlight");
  if (facts.network.length === 0) issues.push("no LAN address");
  if (!facts.port.free && !facts.server.running) issues.push(`port ${facts.port.port} is in use`);
  return issues;
}

export function problems(facts: DoctorFacts): string[] {
  const issues: string[] = [];
  if (facts.deck.error) issues.push(`the deck file is invalid: ${facts.deck.error}`);
  if (facts.backlight.percent == null) issues.push("no backlight: the brightness tiles cannot work");
  if (facts.volume === "unavailable") issues.push("wpctl cannot see the default speaker");
  if (facts.wifi === "unavailable") issues.push("nmcli cannot read the Wi-Fi state");
  if (facts.network.length === 0) issues.push("no LAN address: the iPad cannot reach this laptop");
  if (!facts.port.free && !facts.server.running) issues.push(`port ${facts.port.port} is already in use`);
  if (facts.tools.ydotool === false && facts.tools.xdotool === false) {
    issues.push("key tiles are unavailable (install ydotool or xdotool)");
  }
  const missing = facts.apps.filter((app) => !app.installed);
  if (missing.length) issues.push(`missing apps: ${missing.map((app) => app.name).join(", ")}`);
  return issues;
}

export function render(facts: DoctorFacts): string {
  const lines: string[] = [];
  lines.push(`ipad-deck ${facts.version} · ${facts.machine} · Bun ${facts.bun}`);
  lines.push(
    `  session   ${facts.session.type} (${facts.session.desktop}) · ${facts.session.wayland ? "Wayland" : "X11/unknown"}`,
  );
  lines.push(`  deck      ${facts.deck.custom ? facts.deck.path : "built-in defaults"} · ${facts.deck.pages} pages · ${facts.deck.tiles} tiles · ${facts.deck.idle}`);
  lines.push(`  display   backlight ${facts.brightness}${facts.backlight.devices.length ? ` (${facts.backlight.devices.join(", ")})` : ""}`);
  lines.push(`  sound     speaker ${facts.volume} · wpctl ${facts.tools.wpctl ? "present" : "missing"}`);
  lines.push(`  power     ${facts.battery}`);
  lines.push(`  network   ${facts.network.length ? facts.network.map((entry) => `${entry.iface} ${entry.address}`).join(" · ") : "no LAN address"}`);
  lines.push(`  radios    wi-fi ${facts.wifi} · bluetooth ${facts.bluetooth}`);
  lines.push(`  media     ${facts.media}`);
  lines.push(`  gnome     ${facts.toggles}`);
  lines.push(`  server    ${facts.server.running ? `running on port ${facts.port.port} · code ${facts.server.code}` : `not running · ${facts.server.error}`}`);
  lines.push(`  port      ${facts.port.port} ${facts.port.free ? "free" : facts.server.running ? "in use by this deck" : "in use"}`);
  lines.push(
    `  tools     ${Object.entries(facts.tools)
      .filter(([, present]) => present)
      .map(([name]) => name)
      .join(" ") || "none"}`,
  );
  const missingTools = Object.entries(facts.tools)
    .filter(([, present]) => !present)
    .map(([name]) => name);
  if (missingTools.length) lines.push(`            missing: ${missingTools.join(" ")}`);
  lines.push(`  apps      ${facts.apps.map((app) => `${app.installed ? "✓" : "✗"} ${app.name}`).join(" · ")}`);
  lines.push(`  config    ${facts.configDir}`);

  const issues = problems(facts);
  lines.push("");
  if (issues.length === 0) {
    lines.push("  verdict   the deck has everything it needs");
  } else {
    lines.push(`  verdict   ${issues.length} thing(s) to know:`);
    for (const issue of issues) lines.push(`            - ${issue}`);
  }
  lines.push(`  ipad      same Wi-Fi, then ${preferredAddress()}:${facts.port.port} in Safari`);
  lines.push("            Settings → Display & Brightness → Auto-Lock → Never (or use Guided Access)");
  return lines.join("\n");
}
