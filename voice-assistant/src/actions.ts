import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./paths.ts";
import { audit } from "./policy.ts";

const TIMERS_FILE = join(DATA_DIR, "timers.json");

function run(cmd: string, args: string[]): { ok: boolean; out: string } {
    const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 8000 });
    return { ok: res.status === 0, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

function launch(cmd: string, args: string[]): void {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
}

const APP_ALIASES: Record<string, string[]> = {
    browser: ["google-chrome", "firefox", "chromium"],
    chrome: ["google-chrome", "chromium"],
    firefox: ["firefox"],
    code: ["code"],
    vscode: ["code"],
    editor: ["code", "gedit"],
    files: ["nautilus", "xdg-open"],
    folder: ["nautilus"],
    terminal: ["x-terminal-emulator", "gnome-terminal", "konsole"],
    music: ["spotify", "rhythmbox"],
    video: ["vlc"],
    calculator: ["gnome-calculator"],
    settings: ["gnome-control-center"],
};

export function openApp(rawName: string): { ok: boolean; text: string } {
    const name = rawName.trim().toLowerCase().replace(/\s+/g, " ");
    if (!name) return { ok: false, text: "Refused: no application name given" };
    const candidates = APP_ALIASES[name] ?? [name.replace(/\s+/g, "-")];
    for (const candidate of candidates) {
        if (!Bun.which(candidate)) continue;
        launch(candidate, []);
        audit({ tool: "open_app", ok: true, detail: candidate });
        return { ok: true, text: `Opened ${candidate}.` };
    }
    // Fall back to the desktop's application launcher, and trust only its exit status.
    if (Bun.which("gtk-launch")) {
        const res = run("gtk-launch", [name]);
        if (res.ok) {
            audit({ tool: "open_app", ok: true, detail: `gtk-launch ${name}` });
            return { ok: true, text: `Opened ${name}.` };
        }
    }
    audit({ tool: "open_app", ok: false, detail: `not found: ${name}` });
    return { ok: false, text: `I could not find an application called "${rawName}".` };
}

export function openUrl(url: string): { ok: boolean; text: string } {
    const clean = url.trim();
    const target = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(target)) return { ok: false, text: "Refused: that does not look like a web address" };
    launch("xdg-open", [target]);
    audit({ tool: "open_url", ok: true, detail: target });
    return { ok: true, text: `Opened ${target}.` };
}

function currentVolume(): number | null {
    const res = run("wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]);
    const match = res.out.match(/Volume:\s+([\d.]+)/);
    return match ? Math.round(Number(match[1]) * 100) : null;
}

export function setVolume(input: { percent?: number; delta?: number }): { ok: boolean; text: string } {
    if (!Bun.which("wpctl")) return { ok: false, text: "Volume control needs wpctl (PipeWire)." };
    const before = currentVolume();
    let target = input.percent;
    if (target === undefined && input.delta !== undefined) {
        target = (before ?? 50) + input.delta;
    }
    if (target === undefined) {
        return { ok: true, text: before === null ? "I cannot read the current volume." : `The volume is ${before} percent.` };
    }
    const clamped = Math.max(0, Math.min(100, Math.round(target)));
    run("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", String(clamped / 100)]);
    audit({ tool: "set_volume", ok: true, detail: `${before}% -> ${clamped}%` });
    return { ok: true, text: `Volume set to ${clamped} percent.` };
}

export function setMute(muted: boolean): { ok: boolean; text: string } {
    if (!Bun.which("wpctl")) return { ok: false, text: "Mute control needs wpctl (PipeWire)." };
    run("wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", muted ? "1" : "0"]);
    audit({ tool: "set_mute", ok: true, detail: muted ? "muted" : "unmuted" });
    return { ok: true, text: muted ? "Sound muted." : "Sound unmuted." };
}

function readFileSafe(path: string): string | null {
    try {
        return readFileSync(path, "utf8").trim();
    } catch {
        return null;
    }
}

export function systemStatus(): { ok: boolean; text: string } {
    const parts: string[] = [];
    const cap = readFileSafe("/sys/class/power_supply/BAT1/capacity");
    const state = readFileSafe("/sys/class/power_supply/BAT1/status");
    if (cap) parts.push(`battery ${cap} percent${state ? ` (${state.toLowerCase()})` : ""}`);

    const load = readFileSafe("/proc/loadavg")?.split(" ")[0];
    if (load) parts.push(`load ${Number(load).toFixed(2)}`);

    const mem = readFileSafe("/proc/meminfo");
    if (mem) {
        const total = Number(mem.match(/MemTotal:\s+(\d+)/)?.[1] ?? 0);
        const available = Number(mem.match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0);
        if (total) parts.push(`memory ${Math.round(((total - available) / total) * 100)} percent used`);
    }

    const up = readFileSafe("/proc/uptime")?.split(" ")[0];
    if (up) parts.push(`up ${Math.floor(Number(up) / 3600)} hours`);

    const cpuTemp = readFileSafe("/sys/class/thermal/thermal_zone0/temp");
    if (cpuTemp && Number(cpuTemp) > 1000) parts.push(`${Math.round(Number(cpuTemp) / 1000)} degrees`);

    audit({ tool: "system_status", ok: true, detail: parts.join("; ") });
    if (!parts.length) return { ok: false, text: "I could not read the system status here." };
    return { ok: true, text: `System: ${parts.join(", ")}.` };
}

export function startTimer(args: { seconds?: number; minutes?: number; label?: string }): { ok: boolean; text: string } {
    const seconds = Math.round(args.seconds ?? (args.minutes ?? 0) * 60);
    if (!seconds || seconds < 1 || seconds > 24 * 3600) return { ok: false, text: "Refused: give a timer between 1 second and 24 hours" };
    const label = (args.label ?? "Timer").slice(0, 80);
    const cli = join(import.meta.dir, "cli.ts");
    const script = `sleep ${seconds}; exec "${process.execPath}" "${cli}" say ${JSON.stringify(`${label} finished.`)}`;
    const child = spawn("bash", ["-c", script], { detached: true, stdio: "ignore" });
    child.unref();

    mkdirSync(DATA_DIR, { recursive: true });
    const timers = (() => {
        try {
            return JSON.parse(readFileSync(TIMERS_FILE, "utf8")) as Array<{ pid: number; label: string; endsAt: number }>;
        } catch {
            return [];
        }
    })();
    timers.push({ pid: child.pid ?? 0, label, endsAt: Date.now() + seconds * 1000 });
    writeFileSync(TIMERS_FILE, JSON.stringify(timers.filter((t) => t.endsAt > Date.now()), null, 2));

    audit({ tool: "set_timer", ok: true, detail: `${label} in ${seconds}s` });
    const human = seconds >= 60 ? `${Math.round(seconds / 60)} minute${seconds >= 120 ? "s" : ""}` : `${seconds} seconds`;
    return { ok: true, text: `Timer set for ${human}.` };
}

export function listTimers(): { ok: boolean; text: string } {
    let timers: Array<{ pid: number; label: string; endsAt: number }> = [];
    try {
        timers = JSON.parse(readFileSync(TIMERS_FILE, "utf8"));
    } catch { /* none */ }
    const active = timers.filter((t) => t.endsAt > Date.now());
    if (!active.length) return { ok: true, text: "No timers are running." };
    const list = active.map((t) => `${t.label} in ${Math.max(1, Math.round((t.endsAt - Date.now()) / 60000))} minutes`);
    return { ok: true, text: `Running timers: ${list.join(", ")}.` };
}

export function lockScreen(): { ok: boolean; text: string } {
    const res = run("loginctl", ["lock-session"]);
    audit({ tool: "lock_screen", ok: res.ok, detail: res.out.slice(0, 120) || "locked" });
    return res.ok ? { ok: true, text: "Screen locked." } : { ok: false, text: `Could not lock the screen: ${res.out}` };
}

export function notify(args: { title?: string; text?: string }): { ok: boolean; text: string } {
    if (!Bun.which("notify-send")) return { ok: false, text: "Desktop notifications are not available." };
    const title = args.title ?? "Nova";
    const body = args.text ?? "";
    const res = run("notify-send", ["-a", "nec", title, body]);
    audit({ tool: "notify", ok: res.ok, detail: `${title}: ${body}`.slice(0, 120) });
    return res.ok ? { ok: true, text: "Notification sent." } : { ok: false, text: "Could not send the notification." };
}

export function systemAvailable(): boolean {
    return existsSync("/proc/loadavg");
}
