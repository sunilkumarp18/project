/**
 * Everything the deck asks of the laptop: battery, sound, backlight, radios,
 * GNOME toggles and the media players. Every path is one that works on a plain
 * GNOME Wayland session without root; every probe fails soft, so one missing
 * tool never takes the deck down.
 */

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { hostname } from "node:os";

import { exec } from "./exec.ts";
import { KeyboardLight } from "./keyboard.ts";
import * as mpris from "./mpris.ts";
import * as power from "./profile.ts";
import type { Status, VolumeStatus } from "./types.ts";

const COLOR_SCHEME = ["org.gnome.desktop.interface", "color-scheme"] as const;
const BANNERS = ["org.gnome.desktop.notifications", "show-banners"] as const;
const NIGHT_LIGHT = ["org.gnome.settings-daemon.plugins.color", "night-light-enabled"] as const;

export function parseVolume(output: string): VolumeStatus {
  const match = output.match(/Volume:\s*([0-9.]+)/);
  const percent = match ? Math.round(Number(match[1]) * 100) : 0;
  return { percent: Math.max(0, Math.min(100, percent)), muted: /\[MUTED\]/i.test(output) };
}

export function parseGsettingsBool(output: string): boolean {
  return /^\s*true\s*$/i.test(output) || /'prefer-dark'/.test(output);
}

export function parseWifiRadio(output: string): boolean {
  return /\benabled\b/i.test(output) && !/\bdisabled\b/i.test(output);
}

export function parseNmcliDevice(output: string): string {
  if (!/GENERAL\.STATE:100/.test(output)) return "";
  const raw = output.match(/GENERAL\.CONNECTION:(.*)/)?.[1]?.trim() ?? "";
  return raw.replace(/\\:/g, ":").replace(/^--$/, "");
}

export function parseBluetoothPowered(output: string): boolean {
  return /Powered:\s*yes/i.test(output);
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(100, Math.round(value)));
}

/** Absolute brightness may be 0 (off); relative steps still use 1 as their floor. */
export function brightnessTarget(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function brightnessRaw(max: number, target: number): number {
  return Math.max(0, Math.round((max * target) / 100));
}

export interface BrightnessDevice {
  name: string;
  max: number;
  raw: number;
  percent: number;
}

export class System {
  private cache = new Map<string, { at: number; value: unknown; inflight?: Promise<unknown> }>();
  private last: { at: number; value: Status } | null = null;
  private readonly keyboardLight = new KeyboardLight();

  private async cached<T>(key: string, ttlMs: number, probe: () => Promise<T>): Promise<T | undefined> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < ttlMs) return hit.value as T;
    if (hit?.inflight) return hit.inflight as Promise<T>;
    const inflight = probe()
      .catch(() => undefined as T | undefined)
      .then((value) => {
        this.cache.set(key, { at: Date.now(), value });
        return value;
      });
    this.cache.set(key, { at: hit?.at ?? 0, value: hit?.value, inflight });
    return inflight;
  }

  invalidate(): void {
    this.cache.clear();
    this.last = null;
  }

  // -- probes ------------------------------------------------------------

  async battery(): Promise<Status["battery"]> {
    return this.cached("battery", 5000, async () => {
      let names: string[] = [];
      try {
        names = await readdir("/sys/class/power_supply");
      } catch {
        return undefined;
      }
      const batteryName = names.find((name) => name.startsWith("BAT"));
      if (!batteryName) return undefined;
      const capacity = await readFile(`/sys/class/power_supply/${batteryName}/capacity`, "utf8").catch(() => "");
      if (!capacity.trim()) return undefined;
      const state = await readFile(`/sys/class/power_supply/${batteryName}/status`, "utf8").catch(() => "");
      const adapter = names.find((name) => name.startsWith("AC") || name.startsWith("ADP"));
      const online = adapter
        ? (await readFile(`/sys/class/power_supply/${adapter}/online`, "utf8").catch(() => "0")).trim() === "1"
        : false;
      return {
        percent: Number(capacity.trim()),
        charging: online || /charging|full/i.test(state),
      };
    });
  }

  async volume(): Promise<VolumeStatus | undefined> {
    return this.cached("volume", 1500, async () => {
      const result = await exec(["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"], { timeoutMs: 2500 });
      if (!result.ok || !result.out) return undefined;
      return parseVolume(result.out);
    });
  }

  async brightnessDevices(): Promise<BrightnessDevice[]> {
    const found = await this.cached("brightness", 1500, async () => {
      let names: string[] = [];
      try {
        names = await readdir("/sys/class/backlight");
      } catch {
        return [] as BrightnessDevice[];
      }
      names.sort((a, b) => (a === "intel_backlight" ? -1 : b === "intel_backlight" ? 1 : a.localeCompare(b)));
      const devices: BrightnessDevice[] = [];
      for (const name of names) {
        const rawText = await readFile(`/sys/class/backlight/${name}/brightness`, "utf8").catch(() => "");
        const maxText = await readFile(`/sys/class/backlight/${name}/max_brightness`, "utf8").catch(() => "");
        const raw = Number(rawText.trim());
        const max = Number(maxText.trim());
        if (!Number.isFinite(raw) || !Number.isFinite(max) || max <= 0) continue;
        devices.push({ name, max, raw, percent: Math.round((raw / max) * 100) });
      }
      return devices;
    });
    return found ?? [];
  }

  async brightnessPercent(): Promise<number | undefined> {
    const devices = await this.brightnessDevices();
    return devices[0]?.percent;
  }

  async wifi(): Promise<Status["wifi"]> {
    return this.cached("wifi", 12000, async () => {
      const radio = await exec(["nmcli", "radio", "wifi"], { timeoutMs: 2500 });
      if (!radio.ok) return undefined;
      const enabled = parseWifiRadio(radio.out);
      let ssid = "";
      if (enabled) {
        const ifaces = await readdir("/sys/class/net").catch(() => [] as string[]);
        const wireless = ifaces.find((name) => existsSync(`/sys/class/net/${name}/wireless`));
        if (wireless) {
          const device = await exec(
            ["nmcli", "-t", "-f", "GENERAL.STATE,GENERAL.CONNECTION", "device", "show", wireless],
            { timeoutMs: 2500 },
          );
          if (device.ok) ssid = parseNmcliDevice(device.out);
        }
      }
      return { enabled, ssid };
    });
  }

  async bluetooth(): Promise<Status["bluetooth"]> {
    return this.cached("bluetooth", 8000, async () => {
      const result = await exec(["bluetoothctl", "show"], { timeoutMs: 2500 });
      if (!result.ok) return undefined;
      return { enabled: parseBluetoothPowered(result.out) };
    });
  }

  async media(): Promise<Status["media"]> {
    return this.cached("media", 1500, async () => mpris.state());
  }

  async performance(): Promise<Status["performance"]> {
    return this.cached("performance", 5000, async () => power.profileStatus());
  }

  async toggles(): Promise<Status["toggles"]> {
    return this.cached("toggles", 3000, async () => {
      const [scheme, banners, night] = await Promise.all([
        this.gsettingsGet(...COLOR_SCHEME),
        this.gsettingsGet(...BANNERS),
        this.gsettingsGet(...NIGHT_LIGHT),
      ]);
      if (scheme == null && banners == null && night == null) return undefined;
      return {
        dark_mode: scheme === "prefer-dark",
        dnd: banners === "false",
        night_light: String(night) === "true",
      };
    });
  }

  async snapshot(force = false): Promise<Status> {
    if (!force && this.last && Date.now() - this.last.at < 900) return this.last.value;
    const [battery, volume, brightness, wifi, bluetooth, keyboard, media, performance, toggles] = await Promise.all([
      this.battery(),
      this.volume(),
      this.brightnessPercent(),
      this.wifi(),
      this.bluetooth(),
      this.keyboard(),
      this.media(),
      this.performance(),
      this.toggles(),
    ]);
    const status: Status = { at: new Date().toISOString(), machine: hostname() };
    if (battery) status.battery = battery;
    if (volume) status.volume = volume;
    if (brightness != null) status.brightness = { percent: brightness };
    if (wifi) status.wifi = wifi;
    if (bluetooth) status.bluetooth = bluetooth;
    if (keyboard) status.keyboard = keyboard;
    if (media) status.media = media;
    if (performance) status.performance = performance;
    if (toggles) status.toggles = toggles;
    this.last = { at: Date.now(), value: status };
    return status;
  }

  // -- settings ----------------------------------------------------------

  async gsettingsGet(schema: string, key: string): Promise<string | null> {
    const result = await exec(["gsettings", "get", schema, key], { timeoutMs: 2500 });
    if (!result.ok) return null;
    return result.out.replace(/^'|'$/g, "");
  }

  async gsettingsSet(schema: string, key: string, value: string): Promise<boolean> {
    const result = await exec(["gsettings", "set", schema, key, value], { timeoutMs: 2500 });
    return result.ok;
  }

  // -- actions -----------------------------------------------------------

  async volumeStep(direction: "up" | "down", step = 5): Promise<{ ok: boolean; message: string }> {
    const amount = `${clampPercent(step)}%${direction === "up" ? "+" : "-"}`;
    const result = await exec(
      ["wpctl", "set-volume", "--limit", "1.0", "@DEFAULT_AUDIO_SINK@", amount],
      { timeoutMs: 2500 },
    );
    if (!result.ok) return { ok: false, message: result.err || "wpctl refused the volume change" };
    this.cache.delete("volume");
    const after = await this.volume();
    if (!after) return { ok: true, message: direction === "up" ? "Volume up" : "Volume down" };
    return {
      ok: true,
      message: `${after.muted ? "Muted · " : ""}Volume ${after.percent}%`,
    };
  }

  async setVolume(percent: number): Promise<{ ok: boolean; message: string }> {
    const target = Math.max(0, Math.min(100, Math.round(Number.isFinite(percent) ? percent : 50)));
    const result = await exec(
      ["wpctl", "set-volume", "--limit", "1.0", "@DEFAULT_AUDIO_SINK@", `${target}%`],
      { timeoutMs: 2500 },
    );
    if (!result.ok) return { ok: false, message: result.err || "wpctl refused the volume change" };
    this.cache.delete("volume");
    const after = await this.volume();
    return { ok: true, message: after?.muted ? `Muted · Volume ${after.percent}%` : `Volume ${after?.percent ?? target}%` };
  }

  async cyclePerformance() {
    const result = await power.cycleProfile();
    if (result.ok) this.cache.delete("performance");
    return result;
  }

  async setPerformance(profile: "quiet" | "balanced" | "turbo") {
    const key = profile === "quiet" ? "power-saver" : profile === "turbo" ? "performance" : "balanced";
    const result = await power.setProfile(key);
    if (result.ok) this.cache.delete("performance");
    return result;
  }

  async volumeMute(mode: "mute" | "unmute" | "toggle" = "toggle"): Promise<{ ok: boolean; message: string }> {
    const value = mode === "toggle" ? "toggle" : mode === "mute" ? "1" : "0";
    const result = await exec(["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", value], { timeoutMs: 2500 });
    if (!result.ok) return { ok: false, message: result.err || "wpctl refused the mute change" };
    this.cache.delete("volume");
    const after = await this.volume();
    if (mode === "mute" && after && !after.muted) return { ok: false, message: "The speaker stayed unmuted" };
    if (mode === "unmute" && after?.muted) return { ok: false, message: "The speaker stayed muted" };
    return { ok: true, message: after?.muted ? "Muted" : `Sound on · ${after?.percent ?? "?"}%` };
  }

  async setBrightness(percent: number): Promise<{ ok: boolean; message: string; percent?: number }> {
    const target = brightnessTarget(percent);
    const devices = await this.brightnessDevices();

    for (const device of devices) {
      const raw = brightnessRaw(device.max, target);
      const result = await exec(
        [
          "gdbus",
          "call",
          "--system",
          "--dest",
          "org.freedesktop.login1",
          "--object-path",
          "/org/freedesktop/login1/session/auto",
          "--method",
          "org.freedesktop.login1.Session.SetBrightness",
          "backlight",
          device.name,
          String(raw),
        ],
        { timeoutMs: 3000 },
      );
      if (result.ok) {
        this.cache.delete("brightness");
        const after = await this.brightnessPercent();
        if (after != null && Math.abs(after - target) <= 3) {
          return { ok: true, message: `Brightness ${after}%`, percent: after };
        }
      }
    }

    const brightnessctl = Bun.which("brightnessctl");
    if (brightnessctl) {
      const result = await exec([brightnessctl, "set", `${target}%`], { timeoutMs: 3000 });
      if (result.ok) {
        this.cache.delete("brightness");
        const after = await this.brightnessPercent();
        if (after != null) return { ok: true, message: `Brightness ${after}%`, percent: after };
      }
    }

    for (const device of devices) {
      const raw = brightnessRaw(device.max, target);
      try {
        await Bun.write(`/sys/class/backlight/${device.name}/brightness`, String(raw));
        this.cache.delete("brightness");
        const after = await this.brightnessPercent();
        if (after != null) return { ok: true, message: `Brightness ${after}%`, percent: after };
      } catch {
        /* the next device or the honest failure below */
      }
    }

    return { ok: false, message: "The system refused every brightness control" };
  }

  async brightnessStep(direction: "up" | "down", step = 10): Promise<{ ok: boolean; message: string; percent?: number }> {
    const current = await this.brightnessPercent();
    const base = current ?? 50;
    return this.setBrightness(direction === "up" ? base + step : base - step);
  }

  private async toggleBoolean(
    schema: string,
    key: string,
    onValue: string,
    offValue: string,
    label: string,
  ): Promise<{ ok: boolean; message: string }> {
    const current = await this.gsettingsGet(schema, key);
    if (current == null) return { ok: false, message: `gsettings cannot read ${schema} ${key}` };
    const isOn = current === onValue;
    const ok = await this.gsettingsSet(schema, key, isOn ? offValue : onValue);
    if (!ok) return { ok: false, message: `gsettings refused to change ${label}` };
    this.cache.delete("toggles");
    return { ok: true, message: `${label} ${isOn ? "off" : "on"}` };
  }

  async toggleDarkMode() {
    return this.toggleBoolean(COLOR_SCHEME[0], COLOR_SCHEME[1], "prefer-dark", "default", "Dark mode");
  }

  async toggleDnd() {
    return this.toggleBoolean(BANNERS[0], BANNERS[1], "false", "true", "Focus mode");
  }

  async toggleNightLight() {
    return this.toggleBoolean(NIGHT_LIGHT[0], NIGHT_LIGHT[1], "true", "false", "Night light");
  }

  async keyboard(): Promise<Status["keyboard"]> {
    return this.cached("keyboard", 1500, async () => {
      const reading = await this.keyboardLight.read();
      return reading ? { on: reading.on, brightness: reading.brightness } : undefined;
    });
  }

  async setKeyboardLight(mode: "toggle" | "on" | "off"): Promise<{ ok: boolean; message: string }> {
    const result = await this.keyboardLight.apply(mode);
    if (result.ok) {
      this.cache.delete("keyboard");
      this.last = null;
    }
    return result;
  }

  /** Restore the keyboard light and drop the lease when the deck stops. */
  shutdown(): void {
    this.keyboardLight.close();
    this.invalidate();
  }

  async setWifi(on: boolean): Promise<{ ok: boolean; message: string }> {
    const result = await exec(["nmcli", "radio", "wifi", on ? "on" : "off"], { timeoutMs: 5000 });
    if (!result.ok) return { ok: false, message: result.err || "nmcli refused the Wi-Fi switch" };
    this.cache.delete("wifi");
    const after = await this.wifi();
    const actual = after?.enabled;
    if (actual === undefined) return { ok: true, message: on ? "Wi-Fi on" : "Wi-Fi off" };
    if (actual !== on) return { ok: false, message: `Wi-Fi stayed ${actual ? "on" : "off"}` };
    return {
      ok: true,
      message: on ? `Wi-Fi on${after?.ssid ? ` · ${after.ssid}` : ""}` : "Wi-Fi off · the iPad will lose the deck",
    };
  }

  async toggleWifi(): Promise<{ ok: boolean; message: string }> {
    const current = await this.wifi();
    if (!current) return { ok: false, message: "nmcli cannot read the Wi-Fi state" };
    return this.setWifi(!current.enabled);
  }

  async setBluetooth(on: boolean): Promise<{ ok: boolean; message: string }> {
    let ok = false;
    if (Bun.which("rfkill")) {
      const result = await exec(["rfkill", on ? "unblock" : "block", "bluetooth"], { timeoutMs: 3000 });
      ok = result.ok;
    }
    if (!ok && Bun.which("bluetoothctl")) {
      const result = await exec(["bluetoothctl", "power", on ? "on" : "off"], { timeoutMs: 3000 });
      ok = result.ok;
    }
    if (!ok) return { ok: false, message: "Neither rfkill nor bluetoothctl would switch Bluetooth" };
    this.cache.delete("bluetooth");
    const after = await this.bluetooth();
    if (after && after.enabled !== on) {
      return { ok: false, message: `Bluetooth stayed ${after.enabled ? "on" : "off"}` };
    }
    return { ok: true, message: `Bluetooth ${on ? "on" : "off"}` };
  }

  async toggleBluetooth(): Promise<{ ok: boolean; message: string }> {
    const current = await this.bluetooth();
    if (!current) return { ok: false, message: "Bluetooth state is unavailable" };
    return this.setBluetooth(!current.enabled);
  }

  async lock(): Promise<{ ok: boolean; message: string }> {
    let result = await exec(["loginctl", "lock-session"], { timeoutMs: 3000 });
    if (!result.ok) {
      result = await exec(
        [
          "gdbus",
          "call",
          "--session",
          "--dest",
          "org.gnome.ScreenSaver",
          "--object-path",
          "/org/gnome/ScreenSaver",
          "--method",
          "org.gnome.ScreenSaver.Lock",
        ],
        { timeoutMs: 3000 },
      );
    }
    return result.ok ? { ok: true, message: "Screen locked" } : { ok: false, message: result.err || "The session refused to lock" };
  }

  async suspend(): Promise<{ ok: boolean; message: string }> {
    const result = await exec(["systemctl", "suspend"], { timeoutMs: 3000 });
    return result.ok ? { ok: true, message: "Suspending" } : { ok: false, message: result.err || "Suspend was refused" };
  }
}
