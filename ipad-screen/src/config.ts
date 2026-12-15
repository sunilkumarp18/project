/** Configuration for the virtual screen: defaults, JSON file, validation. */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface AppConfig {
  port: number;
  host: string;
  width: number;
  height: number;
  fps: number;
  quality: number;
  viewOnly: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const DEFAULT_CONFIG: AppConfig = {
  port: 8779,
  host: "0.0.0.0",
  width: 1440,
  height: 960,
  fps: 15,
  quality: 70,
  viewOnly: false,
};

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "ipad-screen");
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), "config.json");
}

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}`);
  }
  return value;
}

export function validateConfig(raw: unknown): AppConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConfigError("config must be a JSON object");
  }
  const input = raw as Record<string, unknown>;
  const port = integer(input.port ?? DEFAULT_CONFIG.port, "port", 1024, 65535);
  const hostRaw = input.host ?? DEFAULT_CONFIG.host;
  if (typeof hostRaw !== "string" || !/^[A-Za-z0-9.:_-]+$/.test(hostRaw.trim())) {
    throw new ConfigError("host must be an IP address or hostname such as 0.0.0.0 or 127.0.0.1");
  }
  const width = integer(input.width ?? DEFAULT_CONFIG.width, "width", 640, 3840);
  if (width % 2 !== 0) throw new ConfigError("width must be an even number");
  const height = integer(input.height ?? DEFAULT_CONFIG.height, "height", 480, 2160);
  if (height % 2 !== 0) throw new ConfigError("height must be an even number");
  const fps = integer(input.fps ?? DEFAULT_CONFIG.fps, "fps", 5, 30);
  const quality = integer(input.quality ?? DEFAULT_CONFIG.quality, "quality", 40, 95);
  const viewOnly = input.viewOnly ?? DEFAULT_CONFIG.viewOnly;
  if (typeof viewOnly !== "boolean") throw new ConfigError("viewOnly must be true or false");
  return { port, host: hostRaw.trim(), width, height, fps, quality, viewOnly };
}

export function applyOverrides(base: AppConfig, overrides: Partial<AppConfig>): AppConfig {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) merged[key] = value;
  }
  return validateConfig(merged);
}

export async function loadConfig(file?: string, env: NodeJS.ProcessEnv = process.env): Promise<AppConfig> {
  const path = file ?? configPath(env);
  if (!existsSync(path)) {
    if (file) throw new ConfigError(`config file not found: ${file}`);
    return validateConfig(DEFAULT_CONFIG);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return validateConfig(parsed);
}

export function configToJson(): string {
  return JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n";
}
