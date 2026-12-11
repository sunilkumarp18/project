/**
 * GNOME power profiles: the same three modes as the laptop's power menu.
 * `powerprofilesctl` uses the upstream names (power-saver / balanced /
 * performance); the deck shows the friendly Quiet / Balanced / Turbo labels.
 */

import { exec } from "./exec.ts";

export type PowerProfileKey = "power-saver" | "balanced" | "performance";

export interface PowerProfileStatus {
  key: PowerProfileKey;
  label: string;
  available: boolean;
}

export const POWER_PROFILES: PowerProfileKey[] = ["power-saver", "balanced", "performance"];

const LABELS: Record<PowerProfileKey, string> = {
  "power-saver": "Quiet",
  balanced: "Balanced",
  performance: "Turbo",
};

export function profileLabel(key: PowerProfileKey): string {
  return LABELS[key];
}

export function normalizeProfile(text: string): PowerProfileKey | undefined {
  const value = text.trim().toLowerCase();
  if (value === "power-saver" || value === "power_saver" || value === "quiet") return "power-saver";
  if (value === "balanced" || value === "balance") return "balanced";
  if (value === "performance" || value === "turbo") return "performance";
  return undefined;
}

export function nextProfile(key: PowerProfileKey): PowerProfileKey {
  const index = POWER_PROFILES.indexOf(key);
  return POWER_PROFILES[(index + 1) % POWER_PROFILES.length] ?? "balanced";
}

export async function currentProfile(): Promise<PowerProfileKey | undefined> {
  if (!Bun.which("powerprofilesctl")) return undefined;
  const result = await exec(["powerprofilesctl", "get"], { timeoutMs: 2500 });
  return result.ok ? normalizeProfile(result.out) : undefined;
}

export async function profileStatus(): Promise<PowerProfileStatus | undefined> {
  const key = await currentProfile();
  if (!key) return undefined;
  return { key, label: profileLabel(key), available: true };
}

export async function setProfile(profile: PowerProfileKey): Promise<{ ok: boolean; message: string }> {
  if (!Bun.which("powerprofilesctl")) return { ok: false, message: "powerprofilesctl is not installed" };
  const result = await exec(["powerprofilesctl", "set", profile], { timeoutMs: 3000 });
  if (!result.ok) return { ok: false, message: result.err || "The power profile did not change" };
  return { ok: true, message: `Power profile ${profileLabel(profile)}` };
}

export async function cycleProfile(): Promise<{ ok: boolean; message: string; profile?: PowerProfileKey }> {
  const current = await currentProfile();
  if (!current) return { ok: false, message: "Power profiles are not available on this laptop" };
  const next = nextProfile(current);
  const result = await setProfile(next);
  return { ...result, ...(result.ok ? { profile: next } : {}) };
}
