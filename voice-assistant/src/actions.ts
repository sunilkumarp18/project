import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, collapseHome } from "./paths.ts";
import { audit } from "./policy.ts";
import { findApp, launchApp, searchApps } from "./apps.ts";
import { systemReport, type InfoTopic } from "./systeminfo.ts";

const TIMERS_FILE = join(DATA_DIR, "timers.json");

function run(cmd: string, args: string[]): { ok: boolean; out: string } {
    const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 8000 });
    return { ok: res.status === 0, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

function launch(cmd: string, args: string[]): void {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
}

/**
 * Launch an installed application by the name a person would say. Resolution goes
 * through the desktop entries, so any installed app works, not just a hardcoded list.
 */
export function openApp(rawName: string): { ok: boolean; text: string } {
    const name = rawName.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, text: "Refused: no application name given" };

    const app = findApp(name);
    if (app && launchApp(app)) {
        audit({ tool: "open_app", ok: true, detail: `${app.name} (${app.id})` });
        return { ok: true, text: `Opened ${app.name}.` };
    }

    // A bare command on PATH (e.g. "htop") is still worth trying.
    const binary = name.toLowerCase().replace(/\s+/g, "-");
    if (Bun.which(binary)) {
        launch(binary, []);
        audit({ tool: "open_app", ok: true, detail: binary });
        return { ok: true, text: `Opened ${binary}.` };
    }

    const near = searchApps(name, 3).map((entry) => entry.name);
    audit({ tool: "open_app", ok: false, detail: `not found: ${name}` });
    return {
        ok: false,
        text: near.length
            ? `I could not open "${name}". Did you mean ${near.join(" or ")}?`
            : `I could not find an application called "${rawName}".`,
    };
}

/** Process names an app can appear under, for closing it again. */
function processNames(app: { exec: string; id: string; name: string }): string[] {
    const base = app.exec.split("/").pop() ?? "";
    const names = new Set<string>([
        base,
        app.id.split("_")[0],
        app.name.toLowerCase().replace(/\s+/g, "-"),
    ]);
    if (/chrome/i.test(base)) for (const n of ["chrome", "google-chrome", "google-chrome-stable"]) names.add(n);
    if (/brave/i.test(base)) names.add("brave");
    if (/firefox/i.test(base)) names.add("firefox");
    for (const n of [...names]) if (n.endsWith("-stable")) names.add(n.replace(/-stable$/, ""));
    return [...names].filter((n) => n.length > 1);
}

/** Close an application by the name a person would say. Exact process names only. */
export function closeApp(rawName: string): { ok: boolean; text: string } {
    const name = rawName.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, text: "Refused: no application name given" };
    if (!Bun.which("pkill") || !Bun.which("pgrep")) return { ok: false, text: "Closing apps needs pkill and pgrep." };
    const app = findApp(name);
    const candidates = app ? processNames(app) : [name.toLowerCase().replace(/\s+/g, "-")];
    for (const candidate of candidates) {
        const running = spawnSync("pgrep", ["-x", candidate], { encoding: "utf8" });
        if (running.status !== 0) continue;
        const killed = spawnSync("pkill", ["-TERM", "-x", candidate], { encoding: "utf8" });
        if (killed.status === 0) {
            audit({ tool: "close_app", ok: true, detail: `${app?.name ?? candidate} (${candidate})` });
            return { ok: true, text: `Closed ${app?.name ?? candidate}.` };
        }
    }
    audit({ tool: "close_app", ok: false, detail: `not running: ${name}` });
    return {
        ok: false,
        text: app
            ? `${app.name} doesn't seem to be running.`
            : `I couldn't find an app called "${name}" that is running.`,
    };
}

/** Open a file or folder in its default desktop application. */
export function openPath(path: string): { ok: boolean; text: string } {
    const target = path.trim();
    if (!target) return { ok: false, text: "Refused: no path given" };
    if (!Bun.which("xdg-open")) return { ok: false, text: "Opening files needs xdg-open, which is not installed." };
    launch("xdg-open", [target]);
    audit({ tool: "open_path", ok: true, detail: collapseHome(target) });
    return { ok: true, text: `Opened ${collapseHome(target)}.` };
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

/** Screen brightness, through the first mechanism this machine actually allows. */
export function setBrightness(percent: number): { ok: boolean; text: string } {
    const target = Math.max(1, Math.min(100, Math.round(percent)));
    if (Bun.which("brightnessctl")) {
        const res = run("brightnessctl", ["set", `${target}%`]);
        if (res.ok) {
            audit({ tool: "set_brightness", ok: true, detail: `${target}% via brightnessctl` });
            return { ok: true, text: `Brightness set to ${target} percent.` };
        }
    }
    // GNOME exposes a writable Screen.Brightness property when the hardware allows it.
    if (Bun.which("gdbus")) {
        const res = run("gdbus", [
            "call", "--session", "--dest", "org.gnome.SettingsDaemon.Power",
            "--object-path", "/org/gnome/SettingsDaemon/Power", "--method",
            "org.freedesktop.DBus.Properties.Set", "org.gnome.SettingsDaemon.Power.Screen",
            "Brightness", `<uint32 ${target}>`,
        ]);
        if (res.ok) {
            audit({ tool: "set_brightness", ok: true, detail: `${target}% via gnome power` });
            return { ok: true, text: `Brightness set to ${target} percent.` };
        }
    }
    // Last resort: the kernel backlight, writable only with a udev rule.
    try {
        const dirs = readdirSync("/sys/class/backlight");
        for (const dev of dirs) {
            const max = Number(readFileSync(`/sys/class/backlight/${dev}/max_brightness`, "utf8").trim());
            if (!Number.isFinite(max) || max <= 0) continue;
            writeFileSync(`/sys/class/backlight/${dev}/brightness`, String(Math.round((max * target) / 100)));
            audit({ tool: "set_brightness", ok: true, detail: `${target}% via ${dev}` });
            return { ok: true, text: `Brightness set to ${target} percent.` };
        }
    } catch { /* the backlight is not writable by this user */ }
    audit({ tool: "set_brightness", ok: false, detail: `${target}%: no writable backlight` });
    return {
        ok: false,
        text: "I can't change the screen brightness on this laptop: the backlight isn't writable by my user.",
    };
}

/** Wi-Fi radio on or off, through NetworkManager. */
export function setWifi(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("nmcli")) return { ok: false, text: "Wi-Fi control needs nmcli (NetworkManager)." };
    const res = run("nmcli", ["radio", "wifi", enabled ? "on" : "off"]);
    audit({ tool: "set_wifi", ok: res.ok, detail: `wifi ${enabled ? "on" : "off"}: ${res.out.slice(0, 120)}` });
    if (!res.ok) return { ok: false, text: `I couldn't turn Wi-Fi ${enabled ? "on" : "off"}: ${res.out.split("\n")[0] || "the system refused"}.` };
    return { ok: true, text: enabled ? "Wi-Fi is on." : "Wi-Fi is off." };
}

/** Bluetooth radio on or off. */
export function setBluetooth(enabled: boolean): { ok: boolean; text: string } {
    if (Bun.which("bluetoothctl")) {
        const res = run("bluetoothctl", ["power", enabled ? "on" : "off"]);
        if (res.ok) {
            audit({ tool: "set_bluetooth", ok: true, detail: `bluetooth ${enabled ? "on" : "off"}` });
            return { ok: true, text: enabled ? "Bluetooth is on." : "Bluetooth is off." };
        }
    }
    if (Bun.which("rfkill")) {
        const res = run("rfkill", [enabled ? "unblock" : "block", "bluetooth"]);
        if (res.ok) {
            audit({ tool: "set_bluetooth", ok: true, detail: `bluetooth ${enabled ? "on" : "off"} via rfkill` });
            return { ok: true, text: enabled ? "Bluetooth is on." : "Bluetooth is off." };
        }
    }
    audit({ tool: "set_bluetooth", ok: false, detail: `could not switch ${enabled ? "on" : "off"}` });
    return { ok: false, text: `I couldn't turn Bluetooth ${enabled ? "on" : "off"} on this machine.` };
}

/** Battery, wifi, time, disk, memory, cpu, brightness, volume - all read locally. */
export function systemStatus(topic: InfoTopic = "all"): { ok: boolean; text: string } {
    const report = systemReport(topic);
    audit({ tool: "system_status", ok: report.ok, detail: `${topic}: ${report.text}`.slice(0, 180) });
    return { ok: report.ok, text: report.text };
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
    const title = args.title ?? "Necro";
    const body = args.text ?? "";
    const res = run("notify-send", ["-a", "nec", title, body]);
    audit({ tool: "notify", ok: res.ok, detail: `${title}: ${body}`.slice(0, 120) });
    return res.ok ? { ok: true, text: "Notification sent." } : { ok: false, text: "Could not send the notification." };
}

export function systemAvailable(): boolean {
    return existsSync("/proc/loadavg");
}
