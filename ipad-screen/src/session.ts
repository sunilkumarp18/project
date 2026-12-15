/** The running session file shared by run, pair, status and doctor. */

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { configDir } from "./config.ts";

export interface SessionFile {
  pid: number;
  port: number;
  host: string;
  urls: string[];
  code: string;
  session: string;
  startedAt: string;
}

export function sessionPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), "session.json");
}

export async function readSessionFile(path: string): Promise<SessionFile | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as SessionFile;
    if (!parsed || typeof parsed.pid !== "number" || typeof parsed.port !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function looksLikeScreen(pid: number): boolean {
  try {
    // A recycled PID must not be mistaken for the screen after a crash/reboot.
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    return (cmdline.includes("ipad-screen") || cmdline.includes("cli.ts")) && cmdline.includes("run");
  } catch {
    return false;
  }
}

export function sessionAlive(session: SessionFile | null): boolean {
  if (!session) return false;
  try {
    process.kill(session.pid, 0);
  } catch {
    return false;
  }
  return looksLikeScreen(session.pid);
}

export async function fetchState(session: SessionFile, timeoutMs = 4000): Promise<Record<string, unknown>> {
  const response = await fetch(`http://127.0.0.1:${session.port}/api/state`, {
    headers: { authorization: `Bearer ${session.session}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`status error: HTTP ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}
