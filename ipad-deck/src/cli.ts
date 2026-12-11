#!/usr/bin/env bun
/** ipad-deck: an idle iPad as a Stream Deck for this laptop. */

import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { ActionRunner } from "./actions.ts";
import { Applications } from "./apps.ts";
import { Auth } from "./auth.ts";
import { configDir, DEFAULT_DECK, DeckError, deckPath, deckToJson, loadDeck, validateDeck } from "./deck.ts";
import { blocking, collect, readSessionFile, render, sessionAlive, type DoctorSession } from "./doctor.ts";
import { deckUrls } from "./net.ts";
import { createDeckServer } from "./server.ts";
import * as service from "./service.ts";
import { System } from "./system.ts";
import { VERSION } from "./version.ts";

const DEFAULT_PORT = Number(process.env.IPAD_DECK_PORT || 8777);
const SESSION_FILE = join(configDir(), "session.json");

function usage(): string {
  return `ipad-deck ${VERSION} — an idle iPad as a Stream Deck for this laptop

  ipad-deck run [--port 8777] [--host 0.0.0.0] [--config PATH] [--open]
      serve the deck; the iPad opens the printed URL and pairs with the code

  ipad-deck pair
      show the URL and the six-character code of the running deck

  ipad-deck status [--json]
      what the deck is showing and whether the iPad is connected

  ipad-deck doctor [--config PATH]
      check the session, backlight, sound, radios, apps, port and deck file

  ipad-deck init-config [--force] [--stdout]
      write the built-in deck to ~/.config/ipad-deck/deck.json so it can be edited

  ipad-deck install-service [--apply|--remove] [--port 8777]
      a systemd user unit so the deck is there after login

  ipad-deck --version
      print the version
`;
}

async function writeSession(session: DoctorSession): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(SESSION_FILE, JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
}

function banner(deckPages: { title: string }[], tileCount: number, urls: string[], code: string): string {
  const lines = [
    "",
    `  ipad-deck ${VERSION} · ${hostname()}`,
    `  deck      ${urls[0] ?? "?"}`,
    ...urls.slice(1).map((url) => `            ${url}`),
    `  code      ${code}      type this once on the iPad`,
    `  pages     ${deckPages.map((page) => page.title).join(" · ")} · ${tileCount} tiles`,
    "",
    "  iPad      open the deck URL in Safari",
    "            Share → Add to Home Screen for the full-screen deck",
    "            Settings → Display & Brightness → Auto-Lock → Never",
    "            (or lock it to the deck with Guided Access)",
    "",
  ];
  return lines.join("\n");
}

function humanStatus(data: Record<string, any>, url: string): string {
  const status = data.status || {};
  const presence = data.presence || {};
  const server = data.server || {};
  const deck = data.deck || { pages: [] };
  const lines: string[] = [];
  lines.push(`ipad-deck ${server.version ?? VERSION} · ${server.hostname ?? hostname()} · up since ${server.startedAt ?? "?"}`);
  lines.push(`  deck      ${deck.pages.map((page: any) => page.title).join(" · ")} (${deck.pages.reduce((sum: number, page: any) => sum + page.tiles.length, 0)} tiles)`);

  const facts: string[] = [];
  if (status.volume) facts.push(`volume ${status.volume.percent}%${status.volume.muted ? " muted" : ""}`);
  if (status.brightness) facts.push(`brightness ${status.brightness.percent}%`);
  if (status.battery) facts.push(`battery ${status.battery.percent}% ${status.battery.charging ? "charging" : "on battery"}`);
  lines.push(`  now       ${facts.join(" · ") || "no sensors"}`);

  if (status.wifi) lines.push(`  network   wi-fi ${status.wifi.enabled ? status.wifi.ssid || "on" : "off"}`);
  if (status.media) {
    const track = [status.media.title, status.media.artist].filter(Boolean).join(" — ");
    lines.push(`  media     ${status.media.player} ${status.media.playing ? "playing" : "paused"}${track ? ` · ${track}` : ""}`);
  }
  if (status.toggles) {
    lines.push(
      `  gnome     dark mode ${status.toggles.dark_mode ? "on" : "off"} · focus ${status.toggles.dnd ? "on" : "off"} · night light ${status.toggles.night_light ? "on" : "off"}`,
    );
  }
  lines.push(
    `  ipad      ${presence.ipad ? "connected" : "not connected"} · active ${presence.active ?? 0} · idle ${presence.idle ?? 0} · away ${presence.away ?? 0}${presence.lastSeen ? ` · last seen ${presence.lastSeen}` : ""}`,
  );
  if (url) lines.push(`  url       ${url}`);
  return lines.join("\n");
}

async function commandRun(values: Record<string, any>): Promise<number> {
  let deck;
  try {
    deck = await loadDeck(values.config);
  } catch (error) {
    console.error(`  deck error: ${error instanceof DeckError ? error.message : String(error)}`);
    return 2;
  }

  const port = values.port ? Number(values.port) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("  error: --port must be between 1024 and 65535");
    return 2;
  }
  // One deck at a time: two servers would fight over the session file that
  // `pair` and `status` read.
  const existing = await readSessionFile(SESSION_FILE);
  if (sessionAlive(existing)) {
    // systemd starts with Restart=on-failure; exiting 0 here avoids a restart
    // loop when a manually started deck already owns the port.
    if (service.startedBySystemd()) {
      console.log(`  a deck is already running on port ${existing!.port}; the service has nothing to start`);
      return 0;
    }
    console.error(`  ipad-deck is already running on port ${existing!.port} (pid ${existing!.pid}).`);
    console.error("  stop it first: Ctrl-C in its terminal, or systemctl --user stop ipad-deck");
    return 1;
  }

  const host = String(values.host || "0.0.0.0");
  const dir = configDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const auth = await Auth.load(dir);
  const system = new System();
  const apps = new Applications();
  const actions = new ActionRunner(system, apps);

  let server;
  try {
    server = createDeckServer({
      deck,
      auth,
      system,
      actions,
      apps,
      host,
      port,
      log: (line) => {
        const time = new Date().toLocaleTimeString(undefined, { hour12: false });
        console.log(`  ${time}  ${line}`);
      },
    });
  } catch (error) {
    const message = String(error);
    console.error(`  server error: ${message}`);
    if (/address already in use|EADDRINUSE/i.test(message)) {
      console.error(`  port ${port} is busy; another program owns it. Try: ipad-deck run --port ${port + 1}`);
    }
    return 1;
  }

  const urls = deckUrls(server.port, host);
  const tiles = deck.pages.reduce((sum, page) => sum + page.tiles.length, 0);
  console.log(banner(deck.pages, tiles, urls, auth.code));

  await writeSession({
    pid: process.pid,
    port: server.port,
    host,
    urls,
    code: auth.code,
    session: auth.session,
    startedAt: new Date().toISOString(),
  });

  if (values.open) {
    try {
      Bun.spawn({ cmd: ["xdg-open", urls[0]], stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }).unref?.();
    } catch {
      console.error("  note: could not open a browser on the laptop");
    }
  }

  const code = await new Promise<number>((resolveExit) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      console.log("\n  closing the deck…");
      system.shutdown();
      server.stop();
      void rm(SESSION_FILE, { force: true }).finally(() => resolveExit(0));
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

  return code;
}

async function commandPair(): Promise<number> {
  const session = await readSessionFile(SESSION_FILE);
  if (!sessionAlive(session)) {
    console.error("  the deck is not running. Start it with: ipad-deck run");
    return 1;
  }
  const urls = session!.urls?.length ? session!.urls : [`http://127.0.0.1:${session!.port}`];
  console.log(`\n  deck      ${urls[0]}`);
  for (const url of urls.slice(1)) console.log(`            ${url}`);
  console.log(`  code      ${session!.code}      type this once on the iPad\n`);
  return 0;
}

async function commandStatus(values: Record<string, any>): Promise<number> {
  const session = await readSessionFile(SESSION_FILE);
  if (!sessionAlive(session)) {
    console.error("  ipad-deck is not running. Start it with: ipad-deck run");
    return 1;
  }
  const target = `http://127.0.0.1:${session!.port}/api/state`;
  let data: Record<string, any>;
  try {
    const response = await fetch(target, {
      headers: { authorization: `Bearer ${session!.session}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      console.error(`  status error: HTTP ${response.status}`);
      return 1;
    }
    data = (await response.json()) as Record<string, any>;
  } catch (error) {
    console.error(`  status error: ${String(error)}`);
    return 1;
  }
  if (values.json) {
    // Never print the session token: `status --json` is safe to share.
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanStatus(data, session!.urls?.[0] ?? `http://127.0.0.1:${session!.port}`));
  }
  return 0;
}

async function commandDoctor(values: Record<string, any>): Promise<number> {
  const port = values.port ? Number(values.port) : DEFAULT_PORT;
  const facts = await collect(port, SESSION_FILE, values.config);
  console.log(render(facts));
  return blocking(facts).length ? 1 : 0;
}

async function commandInitConfig(values: Record<string, any>): Promise<number> {
  const deck = validateDeck(structuredClone(DEFAULT_DECK));
  if (values.stdout) {
    console.log(deckToJson(deck).trimEnd());
    return 0;
  }
  const path = deckPath();
  if (existsSync(path) && !values.force) {
    console.error(`  ${path} already exists; re-run with --force to replace it`);
    return 1;
  }
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(path, deckToJson(deck), "utf8");
  console.log(`  wrote ${path}`);
  console.log("  edit tiles there, then restart the deck (ipad-deck run)");
  return 0;
}

async function commandService(values: Record<string, any>): Promise<number> {
  const projectDir = resolve(import.meta.dir, "..");
  const port = values.port ? Number(values.port) : DEFAULT_PORT;
  if (values.remove) {
    const result = await service.uninstall();
    for (const line of result.lines) (result.ok ? console.log : console.error)(`  ${line}`);
    return result.ok ? 0 : 1;
  }
  if (!values.apply) {
    console.log(service.unit(projectDir, port));
    console.error(`  -- ${service.unitPath()} (not written; re-run with --apply)`);
    return 0;
  }
  const result = await service.install(projectDir, port);
  for (const line of result.lines) (result.ok ? console.log : console.error)(`  ${line}`);
  if (result.ok) {
    console.log("  journalctl --user -u ipad-deck -f");
  }
  return result.ok ? 0 : 1;
}

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        port: { type: "string" },
        host: { type: "string" },
        config: { type: "string" },
        open: { type: "boolean" },
        json: { type: "boolean" },
        force: { type: "boolean" },
        stdout: { type: "boolean" },
        apply: { type: "boolean" },
        remove: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    console.error(`  ${String(error)}`);
    console.error(usage());
    return 2;
  }

  const values = parsed.values as Record<string, any>;
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  if (values.help) {
    console.log(usage());
    return 0;
  }

  const command = parsed.positionals[0] ?? "run";
  switch (command) {
    case "run":
      return commandRun(values);
    case "pair":
      return commandPair();
    case "status":
      return commandStatus(values);
    case "doctor":
      return commandDoctor(values);
    case "init-config":
      return commandInitConfig(values);
    case "install-service":
      return commandService(values);
    case "help":
      console.log(usage());
      return 0;
    default:
      console.error(`  unknown command "${command}"`);
      console.error(usage());
      return 2;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
