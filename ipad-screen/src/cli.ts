#!/usr/bin/env bun
/** ipad-screen: use an iPad as a real second screen for this laptop. */

import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { Auth } from "./auth.ts";
import { DisplayBridge, type ScreenInfo } from "./bridge.ts";
import {
  applyOverrides,
  configDir,
  configPath,
  configToJson,
  ConfigError,
  loadConfig,
  type AppConfig,
} from "./config.ts";
import { blockingFacts, collectDoctor, renderDoctor } from "./doctor.ts";
import { screenUrls } from "./net.ts";
import { createScreenServer, type ScreenServer } from "./server.ts";
import * as service from "./service.ts";
import { fetchState, readSessionFile, sessionAlive, sessionPath, type SessionFile } from "./session.ts";
import { VERSION } from "./version.ts";

function usage(): string {
  return `ipad-screen ${VERSION} — use an iPad as a real second screen for this laptop

  ipad-screen run [--port 8779] [--host 0.0.0.0] [--width 1440] [--height 960]
                  [--fps 15] [--quality 70] [--view-only] [--config PATH]
      create a temporary virtual monitor and serve it to Safari on the iPad

  ipad-screen pair
      show the URL and the six-character code of the running screen

  ipad-screen status [--json]
      show the virtual screen, connected iPads and frame rate

  ipad-screen doctor [--port 8779] [--config PATH]
      check the session, Mutter, helper, GStreamer, network and port

  ipad-screen init-config [--force] [--stdout]
      write the default settings to ~/.config/ipad-screen/config.json

  ipad-screen install-service [--apply|--remove] [--port 8779]
      a systemd user unit so the second screen starts with the desktop

  ipad-screen --version
      print the version
`;
}

async function writeSession(file: string, session: SessionFile): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
}

function banner(info: ScreenInfo, urls: string[], code: string, viewOnly: boolean): string {
  const lines = [
    "",
    `  ipad-screen ${VERSION} · ${hostname()}`,
    `  screen    ${urls[0] ?? "?"}`,
    ...urls.slice(1).map((url) => `            ${url}`),
    `  code      ${code}      type this once on the iPad`,
    `  display   ${info.width}×${info.height} · ${info.connector} at x=${info.x}, y=${info.y} (extended desktop)`,
    `  mode      ${viewOnly ? "view only" : "touch + keyboard"}`,
    "",
    "  iPad      open the screen URL in Safari, type the code, then",
    "            Share → Add to Home Screen and set Auto-Lock → Never",
    "  safe      no app, profile or setting is installed on the iPad;",
    "            no camera, microphone, photos or files are used",
    "  stop      Ctrl-C closes the extra screen and removes it",
    "",
  ];
  return lines.join("\n");
}

function humanStatus(data: Record<string, any>, session: SessionFile): string {
  const screen = data.screen || {};
  const presence = data.presence || {};
  const lines: string[] = [];
  lines.push(`ipad-screen ${data.version ?? VERSION} · ${data.hostname ?? hostname()} · up since ${data.startedAt ?? "?"}`);
  if (screen.width) {
    lines.push(
      `  display   ${screen.width}×${screen.height} @ ${screen.fps} fps · ${screen.connector} at x=${screen.x}, y=${screen.y} · JPEG ${screen.quality}`,
    );
  } else {
    lines.push("  display   not ready");
  }
  lines.push(`  mode      ${data.viewOnly ? "view only" : "touch + keyboard"}`);
  lines.push(
    `  ipad      ${presence.connected ? "connected" : "not connected"} · ${presence.clients ?? 0} open${presence.lastSeen ? ` · last seen ${presence.lastSeen}` : ""}`,
  );
  lines.push(
    `  frames    ${data.frames ?? 0} captured · ${data.frameFps ?? 0} fps now${data.lastFrameAt ? ` · last ${data.lastFrameAt}` : ""}`,
  );
  lines.push(`  url       ${session.urls?.[0] ?? `http://127.0.0.1:${session.port}`}`);
  return lines.join("\n");
}

function numberOption(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  return Number(value);
}

async function commandRun(values: Record<string, any>): Promise<number> {
  let config: AppConfig;
  try {
    const base = await loadConfig(values.config);
    config = applyOverrides(base, {
      port: numberOption(values.port),
      host: values.host,
      width: numberOption(values.width),
      height: numberOption(values.height),
      fps: numberOption(values.fps),
      quality: numberOption(values.quality),
      viewOnly: values["view-only"] ? true : undefined,
    });
  } catch (error) {
    console.error(`  config error: ${error instanceof ConfigError ? error.message : String(error)}`);
    return 2;
  }

  const file = sessionPath();
  const existing = await readSessionFile(file);
  if (sessionAlive(existing)) {
    // systemd starts with Restart=on-failure; exit 0 instead of looping when
    // a manually started screen already owns the session.
    if (service.startedBySystemd()) {
      console.log(`  a screen is already running on port ${existing!.port}; the service has nothing to start`);
      return 0;
    }
    console.error(`  ipad-screen is already running on port ${existing!.port} (pid ${existing!.pid}).`);
    console.error("  stop it first: Ctrl-C in its terminal, or systemctl --user stop ipad-screen");
    return 1;
  }

  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  const auth = await Auth.load(configDir());
  const log = (line: string) => {
    const time = new Date().toLocaleTimeString(undefined, { hour12: false });
    console.log(`  ${time}  ${line}`);
  };

  const bridge = new DisplayBridge({
    width: config.width,
    height: config.height,
    fps: config.fps,
    quality: config.quality,
    viewOnly: config.viewOnly,
    log,
  });

  let info: ScreenInfo;
  try {
    info = await bridge.start();
  } catch (error) {
    console.error(`  screen error: ${error instanceof Error ? error.message : String(error)}`);
    console.error("  run: ./bin/ipad-screen doctor");
    await bridge.stop().catch(() => undefined);
    return 1;
  }

  let stopping = false;
  let resolveExit!: (code: number) => void;
  const exitPromise = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });

  let server: ScreenServer;
  try {
    server = createScreenServer({
      bridge,
      auth,
      viewOnly: config.viewOnly,
      host: config.host,
      port: config.port,
      log,
      onBridgeExit: (_code, message) => {
        if (stopping) return;
        console.error(`  display stopped: ${message}`);
        void finish(1);
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`  server error: ${message}`);
    if (/address already in use|EADDRINUSE/i.test(message)) {
      console.error(`  port ${config.port} is busy; another program owns it. Try: ipad-screen run --port ${config.port + 1}`);
    }
    await bridge.stop().catch(() => undefined);
    return 1;
  }

  async function finish(code: number): Promise<void> {
    if (stopping) return;
    stopping = true;
    try {
      server.stop();
      await bridge.stop();
    } finally {
      await rm(file, { force: true }).catch(() => undefined);
      resolveExit(code);
    }
  }

  const onSignal = () => {
    if (stopping) return;
    console.log("\n  closing the extra screen…");
    void finish(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const urls = screenUrls(server.port, config.host);
  console.log(banner(info, urls, auth.code, config.viewOnly));

  await writeSession(file, {
    pid: process.pid,
    port: server.port,
    host: config.host,
    urls,
    code: auth.code,
    session: auth.session,
    startedAt: new Date().toISOString(),
  });

  return exitPromise;
}

async function commandPair(): Promise<number> {
  const session = await readSessionFile(sessionPath());
  if (!sessionAlive(session)) {
    console.error("  the screen is not running. Start it with: ipad-screen run");
    return 1;
  }
  const urls = session!.urls?.length ? session!.urls : [`http://127.0.0.1:${session!.port}`];
  console.log(`\n  screen    ${urls[0]}`);
  for (const url of urls.slice(1)) console.log(`            ${url}`);
  console.log(`  code      ${session!.code}      type this once on the iPad\n`);
  return 0;
}

async function commandStatus(values: Record<string, any>): Promise<number> {
  const session = await readSessionFile(sessionPath());
  if (!sessionAlive(session)) {
    console.error("  ipad-screen is not running. Start it with: ipad-screen run");
    return 1;
  }
  let data: Record<string, any>;
  try {
    data = await fetchState(session!);
  } catch (error) {
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (values.json) {
    // Never print the session token: `status --json` is safe to share.
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanStatus(data, session!));
  }
  return 0;
}

async function commandDoctor(values: Record<string, any>): Promise<number> {
  const port = values.port !== undefined ? Number(values.port) : undefined;
  if (port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535)) {
    console.error("  error: --port must be between 1024 and 65535");
    return 2;
  }
  const facts = await collectDoctor(port, values.config);
  console.log(renderDoctor(facts));
  return blockingFacts(facts).length > 0 ? 1 : 0;
}

async function commandInitConfig(values: Record<string, any>): Promise<number> {
  if (values.stdout) {
    console.log(configToJson().trimEnd());
    return 0;
  }
  const path = configPath();
  if (existsSync(path) && !values.force) {
    console.error(`  ${path} already exists; re-run with --force to replace it`);
    return 1;
  }
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(path, configToJson(), "utf8");
  console.log(`  wrote ${path}`);
  console.log("  edit it there, then restart the screen (ipad-screen run)");
  return 0;
}

async function commandService(values: Record<string, any>): Promise<number> {
  const projectDir = resolve(import.meta.dir, "..");
  const port = values.port ? Number(values.port) : 8779;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("  error: --port must be between 1024 and 65535");
    return 2;
  }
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
  if (result.ok) console.log("  journalctl --user -u ipad-screen -f");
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
        width: { type: "string" },
        height: { type: "string" },
        fps: { type: "string" },
        quality: { type: "string" },
        "view-only": { type: "boolean" },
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
