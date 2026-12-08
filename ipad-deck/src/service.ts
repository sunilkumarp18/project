import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { exec } from "./exec.ts";

export const UNIT_NAME = "ipad-deck.service";

export function unitDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "systemd", "user");
}

export function unitPath(): string {
  return join(unitDir(), UNIT_NAME);
}

export function bunPath(): string {
  return Bun.which("bun") ?? process.execPath;
}

export function unit(projectDir: string, port: number): string {
  return `[Unit]
Description=ipad-deck — an idle iPad as a Stream Deck for this laptop
Documentation=file://${projectDir}/README.md
After=graphical-session.target network-online.target
PartOf=graphical-session.target
StartLimitIntervalSec=30
StartLimitBurst=3

[Service]
Type=simple
WorkingDirectory=${projectDir}
ExecStart=${bunPath()} ${projectDir}/src/cli.ts run --port ${port}
Restart=on-failure
RestartSec=3
# The user manager imports the Wayland, DBus and PipeWire environment at login.
Environment=XDG_RUNTIME_DIR=%t

[Install]
WantedBy=graphical-session.target
`;
}

/** True only when systemd exec'd this exact process, not a shell it manages. */
export function startedBySystemd(env: NodeJS.ProcessEnv = process.env, pid = process.pid): boolean {
  return Boolean(env.SYSTEMD_EXEC_PID) && env.SYSTEMD_EXEC_PID === String(pid);
}

async function isActive(): Promise<boolean> {
  const result = await exec(["systemctl", "--user", "is-active", UNIT_NAME], { timeoutMs: 4000 });
  return result.ok && result.out.trim() === "active";
}

export async function install(projectDir: string, port: number): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  await mkdir(unitDir(), { recursive: true });
  await writeFile(unitPath(), unit(projectDir, port), "utf8");
  lines.push(`wrote ${unitPath()}`);

  const reload = await exec(["systemctl", "--user", "daemon-reload"], { timeoutMs: 8000 });
  if (!reload.ok) {
    lines.push(`daemon-reload failed: ${reload.err}`);
    return { ok: false, lines };
  }
  const enable = await exec(["systemctl", "--user", "enable", "--now", UNIT_NAME], { timeoutMs: 15000 });
  if (!enable.ok) {
    lines.push(`enable failed: ${enable.err}`);
    return { ok: false, lines };
  }

  // `enable --now` can exit 0 while the unit immediately stops (for example
  // because a manually started deck already owns the session file). Check the
  // unit itself instead of trusting the command's status.
  let running = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    running = await isActive();
    if (running) break;
    await Bun.sleep(300);
  }
  if (!running) {
    lines.push(`installed ${UNIT_NAME}, but it is not active`);
    lines.push(`stop any manually started deck, then: systemctl --user restart ${UNIT_NAME}`);
    return { ok: false, lines };
  }
  lines.push(`enabled and started ${UNIT_NAME}`);
  return { ok: true, lines };
}

export async function uninstall(): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  await exec(["systemctl", "--user", "disable", "--now", UNIT_NAME], { timeoutMs: 12000 });
  try {
    await rm(unitPath());
    lines.push(`removed ${unitPath()}`);
  } catch {
    lines.push("no unit file to remove");
  }
  const reload = await exec(["systemctl", "--user", "daemon-reload"], { timeoutMs: 8000 });
  lines.push(reload.ok ? "reloaded the user manager" : `daemon-reload failed: ${reload.err}`);
  return { ok: reload.ok, lines };
}

