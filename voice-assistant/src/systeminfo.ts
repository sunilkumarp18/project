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
    date: string;
    timezone: string;
    uptimeHours: number;
}

export function timeInfo(): TimeInfo {
    const now = new Date();
    return {
        clock: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
        date: now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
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

export type InfoTopic =
    | "all" | "battery" | "wifi" | "network" | "time" | "disk" | "memory" | "cpu" | "brightness" | "volume" | "machine";

function humanMinutes(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h && m) return `${h} hour${h === 1 ? "" : "s"} ${m} minutes`;
    if (h) return `${h} hour${h === 1 ? "" : "s"}`;
    return `${m} minutes`;
}

function batteryLine(): string | null {
    const b = batteryInfo();
    if (!b) return null;
    const state = b.state.toLowerCase();
    const left = b.minutesLeft ? `, about ${humanMinutes(b.minutesLeft)} left` : "";
    const plug = b.onAc === false ? "" : b.onAc ? ", plugged in" : "";
    return `battery ${b.percent} percent (${state}${left}${plug})`;
}

function wifiLine(): string {
    const w = wifiInfo();
    if (!w.ssid && !w.ipv4) return "wifi is off and there is no network address";
    const parts: string[] = [];
    parts.push(w.ssid ? `wifi "${w.ssid}"` : "no wifi network");
    if (w.signal !== null) parts.push(`signal ${w.signal} percent`);
    if (w.security) parts.push(w.security);
    if (w.ipv4) parts.push(`address ${w.ipv4}`);
    if (w.gateway) parts.push(`gateway ${w.gateway}`);
    if (!w.ipv4) parts.push("not connected");
    return parts.join(", ");
}

/** A spoken one-liner per topic; "all" bundles the essentials. */
export function systemReport(topic: InfoTopic = "all"): { ok: boolean; text: string; topic: InfoTopic } {
    const t = timeInfo();
    switch (topic) {
        case "battery": {
            const line = batteryLine();
            return line
                ? { ok: true, text: `Battery ${line.replace(/^battery /, "")}.`, topic }
                : { ok: false, text: "I cannot find a battery on this machine.", topic };
        }
        case "wifi":
        case "network":
            return { ok: true, text: `Network: ${wifiLine()}.`, topic };
        case "time":
            return { ok: true, text: `It is ${t.clock} on ${t.date}, timezone ${t.timezone}.`, topic };
        case "disk": {
            const d = diskInfo();
            return d
                ? { ok: true, text: `Disk: ${d.freeGb} gigabytes free of ${d.totalGb}, ${d.usedPercent} percent used.`, topic }
                : { ok: false, text: "I cannot read the disk usage here.", topic };
        }
        case "memory": {
            const m = memoryInfo();
            return m
                ? { ok: true, text: `Memory: ${m.usedPercent} percent used, ${m.usedGb} of ${m.totalGb} gigabytes.`, topic }
                : { ok: false, text: "I cannot read the memory usage here.", topic };
        }
        case "cpu": {
            const c = cpuInfo();
            const bits = [`load ${c.load1.toFixed(2)} over ${c.cores} threads`];
            if (c.tempC !== null) bits.push(`${c.tempC} degrees`);
            if (c.mhz) bits.push(`${(c.mhz / 1000).toFixed(1)} gigahertz`);
            return { ok: true, text: `Processor: ${bits.join(", ")}.`, topic };
        }
        case "brightness": {
            const b = brightnessPercent();
            return b === null
                ? { ok: false, text: "This screen does not report a brightness level.", topic }
                : { ok: true, text: `Screen brightness is ${b} percent.`, topic };
        }
        case "volume": {
            const v = volumePercent();
            return v === null
                ? { ok: false, text: "I cannot read the volume here.", topic }
                : { ok: true, text: `Volume is ${v} percent.`, topic };
        }
        case "machine": {
            const m = machineInfo();
            return { ok: true, text: `${m.hostname}, ${m.distro}, kernel ${m.kernel}, ${m.desktop} desktop, user ${m.user}.`, topic };
        }
        default: {
            const parts: string[] = [];
            parts.push(`It is ${t.clock} on ${t.date}`);
            const battery = batteryLine();
            if (battery) parts.push(battery);
            parts.push(wifiLine());
            const m = memoryInfo();
            if (m) parts.push(`memory ${m.usedPercent} percent used`);
            const d = diskInfo();
            if (d) parts.push(`${d.freeGb} gigabytes free`);
            const c = cpuInfo();
            parts.push(`load ${c.load1.toFixed(2)}`);
            if (c.tempC !== null) parts.push(`${c.tempC} degrees`);
            const b = brightnessPercent();
            if (b !== null) parts.push(`brightness ${b} percent`);
            const v = volumePercent();
            if (v !== null) parts.push(`volume ${v} percent`);
            parts.push(`up ${t.uptimeHours} hours`);
            return { ok: true, text: `System: ${parts.join(", ")}.`, topic };
        }
    }
}
