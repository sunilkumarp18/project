/**
 * The Acer Nitro keyboard light. The firmware exposes one attribute:
 *
 *   /sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode
 *   RRGGBB,RRGGBB,RRGGBB,RRGGBB,brightness      (brightness 0–100)
 *
 * Writing only the brightness switches the light off without touching the four
 * colours, so "on" brings back the colours you already had. kbd-dashboard writes
 * the same attribute every few seconds, so a one-shot off would be undone; the
 * two programs share a short lease in $XDG_RUNTIME_DIR/kbd-dashboard/ which the
 * dashboard yields to while a fresher higher-priority lease exists. This module
 * claims priority 120 and refreshes the lease while the light is off, then
 * releases it (and restores the saved brightness) when the light is switched on
 * or the deck stops.
 */

import { dlopen, FFIType } from "bun:ffi";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PER_ZONE_PATH = "/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode";

const LEASE_OWNER = "ipad-deck";
const LEASE_PRIORITY = 120;
const LEASE_TTL = 0.6;
const REFRESH_MS = 250;

export interface KeyboardReading {
  zones: string[];
  brightness: number;
  on: boolean;
}

export interface KeyboardOptions {
  path?: string;
  runtimeDir?: string;
  refreshMs?: number;
  now?: () => number;
}

export function parsePerZone(text: string): { zones: string[]; brightness: number } | null {
  const parts = text.trim().split(",").map((part) => part.trim());
  if (parts.length !== 5) return null;
  const zones = parts.slice(0, 4);
  if (!zones.every((zone) => /^[0-9a-fA-F]{6}$/.test(zone))) return null;
  if (!/^\d{1,3}$/.test(parts[4])) return null;
  const brightness = Number(parts[4]);
  if (!Number.isInteger(brightness) || brightness < 0 || brightness > 100) return null;
  return { zones: zones.map((zone) => zone.toLowerCase()), brightness };
}

export function encodePerZone(zones: string[], brightness: number): string {
  if (zones.length !== 4 || !zones.every((zone) => /^[0-9a-fA-F]{6}$/.test(zone))) {
    throw new Error("the keyboard needs four six-digit zone colours");
  }
  const level = Math.max(0, Math.min(100, Math.round(brightness)));
  return `${zones.join(",")},${level}`;
}

/**
 * Python's time.monotonic() and the lease file both count CLOCK_MONOTONIC
 * seconds since boot. Read the same clock through libc so the two programs agree.
 */
let monotonic: (() => number) | null = null;
function systemMonotonic(): number {
  if (!monotonic) {
    try {
      const lib = dlopen("libc.so.6", {
        clock_gettime: { args: [FFiType.i32, FFiType.ptr], returns: FFiType.i32 },
      });
      const spec = new BigInt64Array(2);
      if (lib.symbols.clock_gettime(1 /* CLOCK_MONOTONIC */, spec) === 0) {
        monotonic = () => {
          lib.symbols.clock_gettime(1, spec);
          return Number(spec[0]) + Number(spec[1]) / 1e9;
        };
      }
    } catch {
      /* fall through */
    }
    if (!monotonic) {
      monotonic = () => {
        try {
          return Number(readFileSync("/proc/uptime", "utf8").trim().split(/\s+/)[0]);
        } catch {
          return performance.now() / 1000;
        }
      };
    }
  }
  return monotonic();
}

function defaultRuntimeDir(): string {
  const base = process.env.XDG_RUNTIME_DIR?.trim();
  if (base) return join(base, "kbd-dashboard");
  const uid = typeof (process as { getuid?: () => number }).getuid === "function" ? process.getuid!() : 0;
  return join(tmpdir(), `kbd-dashboard-${uid}`);
}

export class KeyboardLight {
  private readonly path: string;
  private readonly runtimeDir: string;
  private readonly refreshMs: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private keeping = false;
  private generation = 0;
  private savedBrightness = 100;
  private lastZones: string[] | null = null;

  constructor(options: KeyboardOptions = {}) {
    this.path = options.path ?? PER_ZONE_PATH;
    this.runtimeDir = options.runtimeDir ?? defaultRuntimeDir();
    this.refreshMs = Math.max(50, options.refreshMs ?? REFRESH_MS);
    this.now = options.now ?? systemMonotonic;
  }

  private get leasePath(): string {
    return join(this.runtimeDir, "keyboard.lease");
  }

  async read(): Promise<KeyboardReading | null> {
    let text: string;
    try {
      text = await readFile(this.path, "ascii");
    } catch {
      return null;
    }
    const parsed = parsePerZone(text);
    if (!parsed) return null;
    return { ...parsed, on: parsed.brightness > 0 };
  }

  async apply(mode: "on" | "off" | "toggle"): Promise<{ ok: boolean; message: string }> {
    if (mode === "toggle") {
      const current = await this.read();
      if (!current) return { ok: false, message: "The keyboard light interface was not found" };
      return this.set(!current.on);
    }
    return this.set(mode === "on");
  }

  async set(on: boolean): Promise<{ ok: boolean; message: string }> {
    const current = await this.read();
    if (!current) return { ok: false, message: "The keyboard light interface was not found" };

    if (!on) {
      // Remember the level the user had, so "on" brings it back rather than
      // jumping to a brightness they never chose.
      if (current.brightness > 0) this.savedBrightness = current.brightness;
      // Claim before the write: a dashboard frame must not slip a 100 in
      // between the off write and the first keeper tick.
      this.keepOff(current.zones);
      try {
        await this.write(current.zones, 0);
      } catch (error) {
        await this.halt();
        return { ok: false, message: `The keyboard refused the change: ${String(error)}` };
      }
      return { ok: true, message: "Keyboard light off" };
    }

    await this.halt();
    const brightness = current.brightness > 0 ? current.brightness : this.savedBrightness;
    try {
      await this.write(current.zones, brightness);
    } catch (error) {
      return { ok: false, message: `The keyboard refused the change: ${String(error)}` };
    }
    const after = await this.read();
    if (!after || after.brightness === 0) {
      return { ok: false, message: "The keyboard light stayed off" };
    }
    return { ok: true, message: `Keyboard light on · ${after.brightness}%` };
  }

  /** Restore the saved level and release the lease; safe to call at shutdown. */
  close(): void {
    const wasKeeping = this.timer !== null;
    this.generation += 1;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.keeping = false;
    if (wasKeeping && this.lastZones) {
      try {
        writeFileSync(this.path, encodePerZone(this.lastZones, this.savedBrightness), "ascii");
      } catch {
        /* the light will come back when the lease expires */
      }
    }
    try {
      const lease = JSON.parse(readFileSync(this.leasePath, "utf8")) as { owner?: string };
      if (lease.owner === LEASE_OWNER) rmSync(this.leasePath, { force: true });
    } catch {
      /* no lease of ours */
    }
  }

  private async write(zones: string[], brightness: number): Promise<void> {
    await writeFile(this.path, encodePerZone(zones, brightness), "ascii");
  }

  private async halt(): Promise<void> {
    this.generation += 1;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.keeping = false;
    await this.releaseOurs();
  }

  private keepOff(zones: string[]): void {
    this.lastZones = zones;
    if (this.timer) clearInterval(this.timer);
    const generation = ++this.generation;
    this.claim();
    this.timer = setInterval(() => void this.refresh(zones, generation), this.refreshMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private async refresh(zones: string[], generation: number): Promise<void> {
    // A frame that started before an "on" (or a shutdown) must never write
    // after it: the generation is the only authority on whether off still is.
    if (this.keeping || generation !== this.generation) return;
    this.keeping = true;
    try {
      this.claim();
      if (generation !== this.generation) return;
      const current = await this.read();
      if (generation !== this.generation) return;
      if (!current) {
        // The hardware interface disappeared; stop fighting the dashboard.
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        return;
      }
      // Synchronous: there is no await between this check and the write, so a
      // turn-on or close cannot slip a 100 in front of a late 0.
      if (current.brightness !== 0) this.writeSync(current.zones, 0);
    } catch {
      /* a lost frame is retried on the next tick */
    } finally {
      this.keeping = false;
    }
  }

  private writeSync(zones: string[], brightness: number): void {
    writeFileSync(this.path, encodePerZone(zones, brightness), "ascii");
  }

  private async releaseOurs(): Promise<void> {
    try {
      const lease = JSON.parse(await readFile(this.leasePath, "utf8")) as { owner?: string };
      // Never delete the dashboard's own lease: it may be mid-frame.
      if (lease.owner === LEASE_OWNER) await rm(this.leasePath, { force: true });
    } catch {
      /* no lease, or one owned by someone else */
    }
  }

  private claim(): void {
    const until = this.now() + LEASE_TTL;
    const payload = JSON.stringify({
      owner: LEASE_OWNER,
      pid: process.pid,
      priority: LEASE_PRIORITY,
      reason: "ipad-deck key light off",
      until,
    });
    const target = this.leasePath;
    const temporary = join(this.runtimeDir, `.keyboard-lease-${process.pid}-${Date.now()}`);
    try {
      // The dashboard writes leases atomically too; a rename avoids reading a
      // half-written file. This is synchronous on purpose: it runs every
      // refresh tick and is smaller than a millisecond.
      mkdirSync(this.runtimeDir, { recursive: true, mode: 0o700 });
      writeFileSync(temporary, payload, { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, target);
    } catch {
      try {
        rmSync(temporary, { force: true });
      } catch {
        /* nothing to clean */
      }
    }
  }
}
