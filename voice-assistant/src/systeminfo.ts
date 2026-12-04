import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statfsSync } from "node:fs";
import { cpus, hostname, release, uptime } from "node:os";
import { HOME } from "./paths.ts";

/**
 * Everything Necro reports about the machine is read locally: sysfs, /proc,
 * NetworkManager and PipeWire. No network calls are made here, so these answers
 * keep working with the wifi turned off.
 */

function sh(cmd: string, args: string[], timeout = 2500): string {
    try {
        const res = spawnSync(cmd, args, { encoding: "utf8", timeout });
        return (res.stdout ?? "").trim();
    } catch {
        return "";
    }
}

function file(path: string): string | null {
    try {
        return readFileSync(path, "utf8").trim();
    } catch {
        return null;
    }
}

function firstBattery(attr: string): string | null {
    try {
        for (const entry of readdirSync("/sys/class/power_supply")) {
            if (!/^BAT/i.test(entry)) continue;
            const value = file(`/sys/class/power_supply/${entry}/${attr}`);
            if (value) return value;
        }
    } catch { /* no battery */ }
    return null;
}

function onAc(): boolean | null {
    try {
        for (const entry of readdirSync("/sys/class/power_supply")) {
            if (!/^(AC|ADP|ACAD)/i.test(entry)) continue;
            const online = file(`/sys/class/power_supply/${entry}/online`);
            if (online !== null) return online === "1";
        }
    } catch { /* ignore */ }
    return null;
}

export interface BatteryInfo {
    percent: number;
    state: string;
    minutesLeft: number | null;
    onAc: boolean | null;
}

export function batteryInfo(): BatteryInfo | null {
    const capacity = firstBattery("capacity");
    if (!capacity) return null;
    const state = firstBattery("status") ?? "Unknown";
    let minutesLeft: number | null = null;
    const chargeNow = Number(firstBattery("charge_now"));
    const currentNow = Number(firstBattery("current_now"));
    const energyNow = Number(firstBattery("energy_now"));
    const powerNow = Number(firstBattery("power_now"));
    if (/discharg/i.test(state)) {
        const hours = chargeNow && currentNow
            ? chargeNow / currentNow
            : energyNow && powerNow
                ? energyNow / powerNow
                : 0;
        if (hours > 0 && hours < 48) minutesLeft = Math.round(hours * 60);
    }
    return { percent: Number(capacity), state, minutesLeft, onAc: onAc() };
}

export interface WifiInfo {
    ssid: string | null;
    signal: number | null;
    security: string | null;
    ipv4: string | null;
    gateway: string | null;
    dns: string[];
    interfaceName: string | null;
}

export function wifiInfo(): WifiInfo {
    const info: WifiInfo = { ssid: null, signal: null, security: null, ipv4: null, gateway: null, dns: [], interfaceName: null };

    const list = sh("nmcli", ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "no"]);
    const activeLine = list.split("\n").find((line) => line.startsWith("*:")) ?? list.split("\n").find((line) => line.startsWith("yes:"));
    if (activeLine) {
        // -t uses ':' but SSIDs may contain escaped colons.
        const parts = activeLine.split(/(?<!\\):/);
        const rest = activeLine.startsWith("*") || activeLine.startsWith("yes") ? parts.slice(1) : parts;
        info.ssid = (rest[0] ?? "").replace(/\\:/g, ":") || null;
        info.signal = rest[1] ? Number(rest[1]) : null;
        info.security = rest[2] && rest[2] !== "--" ? rest[2] : null;
    }

    const ipOut = sh("ip", ["-4", "-brief", "addr", "show", "scope", "global"]);
    const ipLine = ipOut.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("lo"));
    if (ipLine) {
        const [iface, state, addr] = ipLine.split(/\s+/);
        info.interfaceName = iface;
        info.ipv4 = (addr ?? "").split("/")[0] || null;
        if (!info.ssid && state === "UP" && /^wl/i.test(iface)) {
            const link = sh("iw", ["dev", iface, "link"]);
            info.ssid = link.match(/SSID:\s*(.+)/)?.[1]?.trim() ?? null;
            const dbm = Number(link.match(/signal:\s*(-?\d+)/)?.[1] ?? NaN);
            if (Number.isFinite(dbm)) info.signal = Math.max(0, Math.min(100, 2 * (dbm + 100)));
        }
    }

    const route = sh("ip", ["route", "show", "default"]);
    info.gateway = route.match(/default via (\S+)/)?.[1] ?? null;

    info.dns = (file("/etc/resolv.conf") ?? "")
        .split("\n")
        .map((line) => line.match(/^nameserver\s+(\S+)/)?.[1])
        .filter((v): v is string => Boolean(v))
        .slice(0, 3);

    return info;
}

export interface TimeInfo {
    clock: string;
    meridiem: string;
    date: string;
    timezone: string;
    uptimeHours: number;
}

/** 1st, 2nd, 3rd, 4th... so the date reads like speech, not like a log. */
function ordinal(day: number): string {
    if (day % 100 >= 11 && day % 100 <= 13) return `${day}th`;
    return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

export function timeInfo(): TimeInfo {
    const now = new Date();
    const h24 = now.getHours();
    return {
        clock: `${((h24 + 11) % 12) + 1}:${String(now.getMinutes()).padStart(2, "0")}`,
        meridiem: h24 < 12 ? "in the morning" : h24 < 18 ? "in the afternoon" : "in the evening",
        date: `${now.toLocaleDateString("en-GB", { weekday: "long" })} the ${ordinal(now.getDate())} of ${now.toLocaleDateString("en-GB", { month: "long" })}`,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        uptimeHours: Math.floor(uptime() / 3600),
    };
}

export function diskInfo(): { freeGb: number; totalGb: number; usedPercent: number } | null {
    try {
        const st = statfsSync(HOME, { bigint: true } as unknown as Parameters<typeof statfsSync>[1]);
        const total = Number(st.blocks) * Number(st.bsize);
        const available = Number(st.bavail) * Number(st.bsize);
        const used = total - Number(st.bfree) * Number(st.bsize);
        return {
            freeGb: Math.round((available / 1024 ** 3) * 10) / 10,
            totalGb: Math.round((total / 1024 ** 3) * 10) / 10,
            usedPercent: total ? Math.round((used / total) * 100) : 0,
        };
    } catch {
        return null;
    }
}

export function memoryInfo(): { usedPercent: number; usedGb: number; totalGb: number } | null {
    const mem = file("/proc/meminfo");
    if (!mem) return null;
    const total = Number(mem.match(/MemTotal:\s+(\d+)/)?.[1] ?? 0) / 1024 / 1024;
    const available = Number(mem.match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0) / 1024 / 1024;
    if (!total) return null;
    return {
        usedPercent: Math.round(((total - available) / total) * 100),
        usedGb: Math.round((total - available) * 10) / 10,
        totalGb: Math.round(total * 10) / 10,
    };
}

export function cpuInfo(): { load1: number; cores: number; tempC: number | null; mhz: number | null } {
    const load1 = Number(file("/proc/loadavg")?.split(" ")[0] ?? 0);
    let tempC: number | null = null;
    try {
        const zones = readdirSync("/sys/class/thermal").filter((d) => d.startsWith("thermal_zone"));
        for (const zone of zones) {
            const raw = Number(file(`/sys/class/thermal/${zone}/temp`));
            if (raw > 1000) {
                const c = Math.round(raw / 1000);
                if (c > 10 && c < 120 && (tempC === null || c > tempC)) tempC = c;
            }
        }
    } catch { /* ignore */ }
    const mhz = Number(file("/proc/cpuinfo")?.match(/cpu MHz\s*:\s*([\d.]+)/)?.[1] ?? NaN);
    return { load1, cores: cpus().length, tempC, mhz: Number.isFinite(mhz) ? Math.round(mhz) : null };
}

export function brightnessPercent(): number | null {
    try {
        for (const dev of readdirSync("/sys/class/backlight")) {
            const cur = Number(file(`/sys/class/backlight/${dev}/brightness`));
            const max = Number(file(`/sys/class/backlight/${dev}/max_brightness`));
            if (max > 0) return Math.round((cur / max) * 100);
        }
    } catch { /* ignore */ }
    return null;
}

export function volumePercent(): number | null {
    const out = sh("wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]);
    const match = out.match(/Volume:\s+([\d.]+)/);
    if (!match) return null;
    return Math.round(Number(match[1]) * 100);
}

export function machineInfo(): { hostname: string; distro: string; kernel: string; desktop: string; user: string } {
    const os = file("/etc/os-release") ?? "";
    return {
        hostname: hostname(),
        distro: os.match(/^PRETTY_NAME="?([^"\n]+)"?/m)?.[1] ?? "Linux",
        kernel: release(),
        desktop: process.env.XDG_CURRENT_DESKTOP ?? process.env.DESKTOP_SESSION ?? "unknown",
        user: process.env.USER ?? "user",
    };
}

/*
 * These sentences are spoken aloud, so they are written the way a person would
 * answer a question: contractions, round numbers, no abbreviations, no log lines.
 * A "metrics dump" is exactly what made Necro sound like a computer.
 */

function humanMinutes(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h && m) return `${h} hour${h === 1 ? "" : "s"} ${m} minutes`;
    if (h) return `${h} hour${h === 1 ? "" : "s"}`;
    return `${m} minutes`;
}

export function humanTime(): string {
    const t = timeInfo();
    return `It's ${t.clock} ${t.meridiem}, on ${t.date}.`;
}

export function humanBattery(): string | null {
    const b = batteryInfo();
    if (!b) return null;
    const plug = b.onAc ? ", and it's plugged in" : b.onAc === false ? ", and it's unplugged" : "";
    if (b.percent >= 100) return `Your battery's full${plug}.`;
    const left = b.minutesLeft ? `, with about ${humanMinutes(b.minutesLeft)} left` : "";
    if (b.percent <= 10) return `Your battery's down to ${b.percent} percent${left}${plug} — you might want to plug it in.`;
    return `Your battery's at ${b.percent} percent${left}${plug}.`;
}

export function humanWifi(): string {
    const w = wifiInfo();
    if (!w.ssid && !w.ipv4) return "You're offline — there's no wifi connection.";
    const head = [w.ssid ? `You're on "${w.ssid}"` : "You're not on a wifi network"];
    if (w.signal !== null) head.push(`the signal's around ${w.signal} percent`);
    if (w.security) head.push(w.security === "WPA2" ? "it's a secure network" : `it's ${w.security}`);
    const tail: string[] = [];
    if (w.ipv4) tail.push(`Your address is ${w.ipv4}`);
    if (w.gateway) tail.push(`your router's at ${w.gateway}`);
    const headText = `${head.join(", ")}.`;
    return tail.length ? `${headText} ${tail.join(", ")}.` : headText;
}

/** Just the network name, for "what's the wifi name?" — no address dump. */
export function humanWifiName(): string {
    const w = wifiInfo();
    return w.ssid ? `You're on ${w.ssid}.` : "You're not on a Wi-Fi network.";
}

export function humanDisk(): string | null {
    const d = diskInfo();
    if (!d) return null;
    if (d.freeGb < 5) return `Only ${d.freeGb} gigabytes of ${d.totalGb} left — the disk is getting full.`;
    return `You have ${d.freeGb} gigabytes free out of ${d.totalGb}, so about ${d.usedPercent} percent used.`;
}

export function humanMemory(): string | null {
    const m = memoryInfo();
    if (!m) return null;
    return `Memory's at ${m.usedPercent} percent, ${m.usedGb} of ${m.totalGb} gigabytes.`;
}

export function humanCpu(): string {
    const c = cpuInfo();
    const bits = [c.load1 > c.cores ? "It's pretty busy" : c.load1 > c.cores / 2 ? "It's fairly busy" : "It's running quietly"];
    bits.push(`load's about ${c.load1.toFixed(1)} across ${c.cores} threads`);
    if (c.tempC !== null) bits.push(c.tempC >= 80 ? `and it's warm at ${c.tempC} degrees` : `${c.tempC} degrees`);
    if (c.mhz) bits.push(`${(c.mhz / 1000).toFixed(1)} gigahertz`);
    return `${bits.join(", ")}.`;
}

export interface GpuInfo {
    name: string;
    totalMb: number;
    usedMb: number;
    utilisation: number | null;
    driver: string;
}

/** The NVIDIA card, read from the driver's own query. No internet involved. */
export function gpuInfo(): GpuInfo | null {
    const out = sh("nvidia-smi", [
        "--query-gpu=name,memory.total,memory.used,utilization.gpu,driver_version",
        "--format=csv,noheader,nounits",
    ]);
    const line = out.split("\n").map((l) => l.trim()).find(Boolean);
    if (!line) return null;
    const [name, total, used, util, driver] = line.split(",").map((s) => s.trim());
    if (!name) return null;
    const utilisation = Number(util);
    return {
        name,
        totalMb: Math.round(Number(total) || 0),
        usedMb: Math.round(Number(used) || 0),
        utilisation: Number.isFinite(utilisation) ? utilisation : null,
        driver: driver ?? "",
    };
}

export function humanGpu(): string | null {
    const g = gpuInfo();
    if (!g) return null;
    const gigs = (mb: number) => `${(mb / 1024).toFixed(1)} gigabytes`;
    const busy = g.utilisation === null ? "" : g.utilisation < 5 ? ", and it's idle" : `, and it's ${g.utilisation} percent busy`;
    return `You've got the ${g.name} with ${gigs(g.totalMb)} of memory — ${gigs(g.usedMb)} in use${busy}.`;
}

export function humanBrightness(): string | null {
    const b = brightnessPercent();
    return b === null ? null : `The screen's at ${b} percent brightness.`;
}

export function humanVolume(): string | null {
    const v = volumePercent();
    return v === null ? null : `The volume's at ${v} percent.`;
}

export function humanMachine(): string {
    const m = machineInfo();
    return `This is ${m.hostname}, running ${m.distro} with kernel ${m.kernel}, on ${m.desktop}, signed in as ${m.user}.`;
}

export interface BluetoothInfo {
    powered: boolean | null;
    devices: string[];
}

/** Which Bluetooth devices are actually connected, not which Wi-Fi network is up. */
export function bluetoothInfo(): BluetoothInfo {
    const show = sh("bluetoothctl", ["show"], 2000);
    const powered = /Powered:\s*yes/i.test(show) ? true : /Powered:\s*no/i.test(show) ? false : null;
    const listed = sh("bluetoothctl", ["devices", "Connected"], 2000);
    const devices = listed.split("\n").flatMap((line) => {
        const match = line.match(/^Device\s+\S+\s+(.+)$/);
        return match ? [match[1].trim()] : [];
    });
    return { powered, devices };
}

export function humanBluetooth(): string {
    const info = bluetoothInfo();
    if (info.powered === false) return "Bluetooth is off.";
    if (info.powered === null) return "I can't read the Bluetooth adapter on this machine.";
    if (!info.devices.length) return "No Bluetooth devices are connected.";
    return info.devices.length === 1
        ? `${info.devices[0]} is connected over Bluetooth.`
        : `Connected over Bluetooth: ${info.devices.join(", ")}.`;
}

export type InfoTopic =
    | "all" | "battery" | "wifi" | "network" | "bluetooth" | "time" | "disk" | "memory" | "cpu" | "gpu"
    | "brightness" | "volume" | "machine";

/** A spoken answer per topic; "all" is the rundown, in the order people ask. */
export function systemReport(topic: InfoTopic = "all"): { ok: boolean; text: string; topic: InfoTopic } {
    const answer = (text: string | null, fallback: string): { ok: boolean; text: string; topic: InfoTopic } =>
        text ? { ok: true, text, topic } : { ok: false, text: fallback, topic };

    switch (topic) {
        case "battery":
            return answer(humanBattery(), "I can't find a battery on this machine.");
        case "wifi":
        case "network":
            return { ok: true, text: humanWifi(), topic };
        case "bluetooth":
            return { ok: true, text: humanBluetooth(), topic };
        case "time":
            return { ok: true, text: humanTime(), topic };
        case "disk":
            return answer(humanDisk(), "I can't read the disk usage here.");
        case "memory":
            return answer(humanMemory(), "I can't read the memory usage here.");
        case "cpu":
            return { ok: true, text: humanCpu(), topic };
        case "gpu":
            return answer(humanGpu(), "There's no GPU I can read on this machine.");
        case "brightness":
            return answer(humanBrightness(), "This screen doesn't report a brightness level.");
        case "volume":
            return answer(humanVolume(), "I can't read the volume here.");
        case "machine":
            return { ok: true, text: humanMachine(), topic };
        default: {
            const parts = [
                humanTime(), humanBattery(), humanWifi(), humanMemory(), humanDisk(),
                humanCpu(), humanBrightness(), humanVolume(),
            ].filter((p): p is string => Boolean(p));
            return { ok: true, text: parts.join(" "), topic };
        }
    }
}
