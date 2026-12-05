import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, collapseHome } from "./paths.ts";
import { audit } from "./policy.ts";
import { findApp, launchApp, searchApps } from "./apps.ts";
import { systemReport, type InfoTopic } from "./systeminfo.ts";

const TIMERS_FILE = join(DATA_DIR, "timers.json");

/** Seconds between the spoken confirmation and the machine going down. */
const POWER_DELAY_SECONDS = 10;

/** The last app this process launched, so "close it" has an unambiguous target. */
let lastOpened: { id: string; name: string; exec: string; args: string[] } | null = null;

function run(cmd: string, args: string[]): { ok: boolean; out: string } {
    const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 8000 });
    return { ok: res.status === 0, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

function launch(cmd: string, args: string[]): boolean {
    try {
        const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
        if (!child.pid) return false;
        child.unref();
        return true;
    } catch {
        return false;
    }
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
        lastOpened = { id: app.id, name: app.name, exec: app.exec, args: app.args };
        audit({ tool: "open_app", ok: true, detail: `${app.name} (${app.id})` });
        return { ok: true, text: `Opened ${app.name}.` };
    }

    // Resolve only a real desktop entry. Falling back to an arbitrary PATH binary
    // lets a misheard name launch something the user did not name.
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

/** A zombie has already exited; its /proc entry is just waiting to be reaped. */
function processAlive(pid: number, comm: string): boolean {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const close = stat.lastIndexOf(")");
        const state = close >= 0 ? stat.slice(close + 2, close + 3) : "";
        if (state === "Z" || state === "X") return false;
        return readFileSync(`/proc/${pid}/comm`, "utf8").trim() === comm;
    } catch {
        return false;
    }
}

/** Linux truncates comm to 15 bytes, so match on that exact value, not the full path. */
function pidsForProcess(candidate: string): number[] {
    const comm = candidate.slice(0, 15);
    const found: number[] = [];
    try {
        for (const entry of readdirSync("/proc")) {
            if (!/^\d+$/.test(entry)) continue;
            if (processAlive(Number(entry), comm)) found.push(Number(entry));
        }
    } catch { /* no /proc is not a Linux desktop */ }
    return found;
}

/** Close an application by the name a person would say. Exact process names only. */
export function closeApp(rawName: string): { ok: boolean; text: string } {
    const name = rawName.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, text: "Refused: no application name given" };
    const pronoun = /^(?:it|that|this|that one|the app|the application|the browser)$/i.test(name);
    const app = pronoun ? lastOpened : findApp(name);
    if (!app && pronoun) return { ok: false, text: "I'm not sure which app you mean. Which one should I close?" };
    // Never scan /proc for an arbitrary spoken name: "close bash" must not kill
    // whatever happens to own that process. Only applications we resolved close.
    if (!app) {
        audit({ tool: "close_app", ok: false, detail: `not an installed app: ${name}` });
        return { ok: false, text: `I couldn't find an installed app called "${name}".` };
    }
    const candidates = processNames(app);
    for (const candidate of candidates) {
        const pids = pidsForProcess(candidate);
        if (!pids.length) continue;
        for (const pid of pids) {
            try {
                process.kill(pid, "SIGTERM");
            } catch { /* it may have exited already */ }
        }
        let remaining = pids.filter((pid) => processAlive(pid, candidate.slice(0, 15)));
        for (let i = 0; i < 30 && remaining.length; i++) {
            Bun.sleepSync(100);
            remaining = remaining.filter((pid) => processAlive(pid, candidate.slice(0, 15)));
        }
        if (lastOpened?.id === app.id) lastOpened = null;
        const label = app.name;
        if (remaining.length) {
            audit({ tool: "close_app", ok: true, detail: `${label} (${candidate}) still closing, pid ${remaining.join(",")}` });
            return { ok: true, text: `${label} is still closing.` };
        }
        audit({ tool: "close_app", ok: true, detail: `${label} (${candidate}, pid ${pids.join(",")})` });
        return { ok: true, text: `Closed ${label}.` };
    }
    audit({ tool: "close_app", ok: false, detail: `not running: ${name}` });
    return { ok: false, text: `${app.name} doesn't seem to be running.` };
}

/** Open a file or folder in its default desktop application. */
export function openPath(path: string): { ok: boolean; text: string } {
    const target = path.trim();
    if (!target) return { ok: false, text: "Refused: no path given" };
    if (!Bun.which("xdg-open")) return { ok: false, text: "Opening files needs xdg-open, which is not installed." };
    if (!launch("xdg-open", [target])) return { ok: false, text: `I couldn't open ${collapseHome(target)}.` };
    audit({ tool: "open_path", ok: true, detail: collapseHome(target) });
    return { ok: true, text: `Opened ${collapseHome(target)}.` };
}

export function openUrl(url: string, browser?: string): { ok: boolean; text: string } {
    const clean = url.trim();
    const target = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(target)) return { ok: false, text: "Refused: that does not look like a web address" };
    if (browser?.trim()) {
        const app = findApp(browser.trim());
        if (!app) return { ok: false, text: `I couldn't find a browser called "${browser}" to open it in.` };
        // The URL as a normal argument opens a tab in Chrome, Brave, Chromium and Firefox.
        if (!launch(app.exec, [...app.args, target])) {
            return { ok: false, text: `I couldn't start ${app.name} to open ${target}.` };
        }
        lastOpened = { id: app.id, name: app.name, exec: app.exec, args: app.args };
        audit({ tool: "open_url", ok: true, detail: `${target} in ${app.name}` });
        return { ok: true, text: `Opened ${target} in ${app.name}.` };
    }
    if (!launch("xdg-open", [target])) return { ok: false, text: `I couldn't start the default browser for ${target}.` };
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

function backlights(): Array<{ dev: string; max: number }> {
    try {
        return readdirSync("/sys/class/backlight").flatMap((dev) => {
            try {
                const max = Number(readFileSync(`/sys/class/backlight/${dev}/max_brightness`, "utf8").trim());
                return Number.isFinite(max) && max > 0 ? [{ dev, max }] : [];
            } catch {
                return [];
            }
        });
    } catch {
        return [];
    }
}

function brightnessMatches(dev: string, target: number, max: number): boolean {
    try {
        const actual = Number(readFileSync(`/sys/class/backlight/${dev}/brightness`, "utf8").trim());
        return Math.abs(actual - target) <= Math.max(2, Math.round(max * 0.01));
    } catch {
        return false;
    }
}

/**
 * Screen brightness. systemd-logind exposes SetBrightness to the active session and
 * handles the kernel permission, which makes this work on Wayland without root or a
 * udev rule. Every path verifies the real backlight value before claiming success.
 */
export function setBrightness(percent: number): { ok: boolean; text: string } {
    const target = Math.max(1, Math.min(100, Math.round(percent)));
    const devices = backlights();

    if (Bun.which("busctl")) {
        for (const device of devices) {
            const raw = Math.max(1, Math.round((device.max * target) / 100));
            const res = run("busctl", [
                "call", "org.freedesktop.login1", "/org/freedesktop/login1/session/auto",
                "org.freedesktop.login1.Session", "SetBrightness", "ssu",
                "backlight", device.dev, String(raw),
            ]);
            if (res.ok && brightnessMatches(device.dev, raw, device.max)) {
                audit({ tool: "set_brightness", ok: true, detail: `${target}% via logind (${device.dev})` });
                return { ok: true, text: `Brightness set to ${target} percent.` };
            }
        }
    }

    if (Bun.which("brightnessctl")) {
        const res = run("brightnessctl", ["set", `${target}%`]);
        if (res.ok && devices.some((d) => brightnessMatches(d.dev, Math.round((d.max * target) / 100), d.max))) {
            audit({ tool: "set_brightness", ok: true, detail: `${target}% via brightnessctl` });
            return { ok: true, text: `Brightness set to ${target} percent.` };
        }
    }

    // GNOME exposes a writable Screen.Brightness property when the hardware allows it.
    if (Bun.which("gdbus")) {
        run("gdbus", [
            "call", "--session", "--dest", "org.gnome.SettingsDaemon.Power",
            "--object-path", "/org/gnome/SettingsDaemon/Power", "--method",
            "org.freedesktop.DBus.Properties.Set", "org.gnome.SettingsDaemon.Power.Screen",
            "Brightness", `<uint32 ${target}>`,
        ]);
        if (devices.some((d) => brightnessMatches(d.dev, Math.round((d.max * target) / 100), d.max))) {
            audit({ tool: "set_brightness", ok: true, detail: `${target}% via gnome power` });
            return { ok: true, text: `Brightness set to ${target} percent.` };
        }
    }

    // Last resort: the kernel backlight, writable only with a udev rule.
    for (const device of devices) {
        try {
            const raw = Math.max(1, Math.round((device.max * target) / 100));
            writeFileSync(`/sys/class/backlight/${device.dev}/brightness`, String(raw));
            if (brightnessMatches(device.dev, raw, device.max)) {
                audit({ tool: "set_brightness", ok: true, detail: `${target}% via ${device.dev}` });
                return { ok: true, text: `Brightness set to ${target} percent.` };
            }
        } catch { /* try the next mechanism */ }
    }

    audit({ tool: "set_brightness", ok: false, detail: `${target}%: all brightness paths refused` });
    return {
        ok: false,
        text: "I couldn't change the screen brightness: the system refused every brightness control I have.",
    };
}

function wifiRadioOn(): boolean | null {
    const res = run("nmcli", ["radio", "wifi"]);
    if (!res.ok) return null;
    if (/\benabled\b/i.test(res.out)) return true;
    if (/\bdisabled\b/i.test(res.out)) return false;
    return null;
}

function bluetoothRadioOn(): boolean | null {
    const res = run("bluetoothctl", ["show"]);
    if (!res.ok) return null;
    const match = res.out.match(/Powered:\s*(yes|no)/i);
    return match ? /^yes$/i.test(match[1]) : null;
}

/** Wi-Fi radio on or off, through NetworkManager, verified against the radio. */
export function setWifi(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("nmcli")) return { ok: false, text: "Wi-Fi control needs nmcli (NetworkManager)." };
    const res = run("nmcli", ["radio", "wifi", enabled ? "on" : "off"]);
    const actual = wifiRadioOn();
    const ok = res.ok && actual === enabled;
    audit({ tool: "set_wifi", ok, detail: `wifi ${enabled ? "on" : "off"}; state=${actual}; ${res.out.slice(0, 100)}` });
    if (!ok) {
        const state = actual === null ? "the radio state is unknown" : `the radio is ${actual ? "on" : "off"}`;
        return { ok: false, text: `I couldn't turn Wi-Fi ${enabled ? "on" : "off"}: ${state}.` };
    }
    return { ok: true, text: enabled ? "Wi-Fi is on." : "Wi-Fi is off." };
}

/** Bluetooth radio on or off, checked against the adapter rather than the exit code. */
export function setBluetooth(enabled: boolean): { ok: boolean; text: string } {
    if (Bun.which("bluetoothctl")) {
        const res = run("bluetoothctl", ["power", enabled ? "on" : "off"]);
        const actual = bluetoothRadioOn();
        if (res.ok && actual === enabled) {
            audit({ tool: "set_bluetooth", ok: true, detail: `bluetooth ${enabled ? "on" : "off"}` });
            return { ok: true, text: enabled ? "Bluetooth is on." : "Bluetooth is off." };
        }
    }
    if (Bun.which("rfkill")) {
        const res = run("rfkill", [enabled ? "unblock" : "block", "bluetooth"]);
        const actual = bluetoothRadioOn();
        if (res.ok && actual === enabled) {
            audit({ tool: "set_bluetooth", ok: true, detail: `bluetooth ${enabled ? "on" : "off"} via rfkill` });
            return { ok: true, text: enabled ? "Bluetooth is on." : "Bluetooth is off." };
        }
    }
    const actual = bluetoothRadioOn();
    audit({ tool: "set_bluetooth", ok: false, detail: `could not switch ${enabled ? "on" : "off"}; state=${actual}` });
    return {
        ok: false,
        text: actual === null
            ? "I couldn't confirm the Bluetooth adapter state on this machine."
            : `I couldn't turn Bluetooth ${enabled ? "on" : "off"}; it is still ${actual ? "on" : "off"}.`,
    };
}

function gsettingsGet(schema: string, key: string): string | null {
    const res = run("gsettings", ["get", schema, key]);
    return res.ok ? res.out.trim() : null;
}

function gsettingsSet(schema: string, key: string, value: string): { ok: boolean; out: string } {
    const res = run("gsettings", ["set", schema, key, value]);
    return { ok: res.ok, out: res.out };
}

/** GNOME night light, optionally with its colour temperature in kelvin. */
export function setNightLight(enabled?: boolean, temperature?: number): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Night light needs gsettings, which is not installed." };
    if (enabled === undefined && temperature === undefined) {
        return { ok: false, text: "Tell me whether to turn the night light on or off, or give me a temperature." };
    }
    let temp: number | undefined;
    if (temperature !== undefined) {
        if (!Number.isFinite(temperature)) return { ok: false, text: "That is not a valid night light temperature." };
        temp = Math.max(1000, Math.min(10000, Math.round(temperature)));
        const set = gsettingsSet("org.gnome.settings-daemon.plugins.color", "night-light-temperature", String(temp));
        if (!set.ok) return { ok: false, text: `I couldn't set the night light temperature: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    if (enabled !== undefined) {
        const set = gsettingsSet("org.gnome.settings-daemon.plugins.color", "night-light-enabled", enabled ? "true" : "false");
        const actual = gsettingsGet("org.gnome.settings-daemon.plugins.color", "night-light-enabled");
        if (!set.ok || actual !== String(enabled)) {
            return { ok: false, text: `I couldn't turn the night light ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
        }
    }
    audit({ tool: "set_night_light", ok: true, detail: `enabled=${enabled ?? "unchanged"} temp=${temp ?? "unchanged"}` });
    if (enabled === undefined) return { ok: true, text: `Night light temperature set to ${temp} kelvin.` };
    return { ok: true, text: `Night light is ${enabled ? "on" : "off"}${enabled && temp ? ` at ${temp} kelvin` : ""}.` };
}

/** GNOME location services (the setting apps use for GPS/geolocation). */
export function setLocation(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Location control needs gsettings, which is not installed." };
    const set = gsettingsSet("org.gnome.system.location", "enabled", enabled ? "true" : "false");
    const actual = gsettingsGet("org.gnome.system.location", "enabled");
    if (!set.ok || actual !== String(enabled)) {
        return { ok: false, text: `I couldn't turn location services ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_location", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Location services are ${enabled ? "on" : "off"}.` };
}

/** GNOME dark/light appearance. */
export function setDarkMode(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Dark mode needs gsettings, which is not installed." };
    const value = enabled ? "'prefer-dark'" : "'default'";
    const set = gsettingsSet("org.gnome.desktop.interface", "color-scheme", value);
    const actual = gsettingsGet("org.gnome.desktop.interface", "color-scheme") ?? "";
    if (!set.ok || (enabled ? !actual.includes("prefer-dark") : actual.includes("prefer-dark"))) {
        return { ok: false, text: `I couldn't turn dark mode ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_dark_mode", ok: true, detail: enabled ? "dark" : "light" });
    return { ok: true, text: `Dark mode is ${enabled ? "on" : "off"}.` };
}

/** Do Not Disturb: GNOME implements it by hiding notification banners. */
export function setDoNotDisturb(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Do Not Disturb needs gsettings, which is not installed." };
    const set = gsettingsSet("org.gnome.desktop.notifications", "show-banners", enabled ? "false" : "true");
    const actual = gsettingsGet("org.gnome.desktop.notifications", "show-banners");
    if (!set.ok || actual !== String(!enabled)) {
        return { ok: false, text: `I couldn't turn Do Not Disturb ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_do_not_disturb", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Do Not Disturb is ${enabled ? "on" : "off"}.` };
}

/** Power profile: balanced, power-saver or performance, through power-profiles-daemon. */
export function setPowerProfile(rawProfile: string): { ok: boolean; text: string } {
    if (!Bun.which("powerprofilesctl")) return { ok: false, text: "Power profiles need powerprofilesctl, which is not installed." };
    const wanted = rawProfile.trim().toLowerCase().replace(/[\s_]+/g, "-");
    const profile = wanted === "power-saver" || wanted === "saver" ? "power-saver"
        : wanted === "performance" || wanted === "high" ? "performance"
        : wanted === "balanced" || wanted === "normal" ? "balanced" : null;
    if (!profile) return { ok: false, text: "Choose a power profile: balanced, power saver or performance." };
    const res = run("powerprofilesctl", ["set", profile]);
    const actual = run("powerprofilesctl", ["get"]).out.trim();
    if (!res.ok || actual !== profile) {
        return { ok: false, text: `I couldn't switch to ${profile}: ${res.out.split("\n")[0] || actual || "the system refused"}.` };
    }
    audit({ tool: "set_power_profile", ok: true, detail: profile });
    const spoken = profile === "power-saver" ? "power saver" : profile;
    return { ok: true, text: `Power profile set to ${spoken}.` };
}

/** Touchpad on/off (GNOME's send-events setting). */
export function setTouchpad(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Touchpad control needs gsettings, which is not installed." };
    const value = enabled ? "'enabled'" : "'disabled'";
    const set = gsettingsSet("org.gnome.desktop.peripherals.touchpad", "send-events", value);
    const actual = gsettingsGet("org.gnome.desktop.peripherals.touchpad", "send-events") ?? "";
    if (!set.ok || (enabled ? !actual.includes("enabled") : !actual.includes("disabled"))) {
        return { ok: false, text: `I couldn't turn the touchpad ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_touchpad", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Touchpad is ${enabled ? "on" : "off"}.` };
}

export function setAutoBrightness(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Auto-brightness needs gsettings, which is not installed." };
    const set = gsettingsSet("org.gnome.settings-daemon.plugins.power", "ambient-enabled", enabled ? "true" : "false");
    const actual = gsettingsGet("org.gnome.settings-daemon.plugins.power", "ambient-enabled");
    if (!set.ok || actual !== String(enabled)) {
        return { ok: false, text: `I couldn't turn auto-brightness ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_auto_brightness", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Auto-brightness is ${enabled ? "on" : "off"}.` };
}

export function setNaturalScroll(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Touchpad settings need gsettings, which is not installed." };
    const set = gsettingsSet("org.gnome.desktop.peripherals.touchpad", "natural-scroll", enabled ? "true" : "false");
    const actual = gsettingsGet("org.gnome.desktop.peripherals.touchpad", "natural-scroll");
    if (!set.ok || actual !== String(enabled)) {
        return { ok: false, text: `I couldn't turn natural scrolling ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_natural_scroll", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Natural scrolling is ${enabled ? "on" : "off"}.` };
}

export function setTapToClick(enabled: boolean): { ok: boolean; text: string } {
    if (!Bun.which("gsettings")) return { ok: false, text: "Touchpad settings need gsettings, which is not installed." };
    const set = gsettingsSet("org.gnome.desktop.peripherals.touchpad", "tap-to-click", enabled ? "true" : "false");
    const actual = gsettingsGet("org.gnome.desktop.peripherals.touchpad", "tap-to-click");
    if (!set.ok || actual !== String(enabled)) {
        return { ok: false, text: `I couldn't turn tap-to-click ${enabled ? "on" : "off"}: ${set.out.split("\n")[0] || "the setting refused"}.` };
    }
    audit({ tool: "set_tap_to_click", ok: true, detail: enabled ? "on" : "off" });
    return { ok: true, text: `Tap to click is ${enabled ? "on" : "off"}.` };
}

/** Airplane mode is the two radios together on this laptop (no WWAN hardware). */
export function setAirplaneMode(enabled: boolean): { ok: boolean; text: string } {
    // Airplane mode ON means both radios OFF.
    const wifi = setWifi(!enabled);
    const bluetooth = setBluetooth(!enabled);
    const ok = wifi.ok && bluetooth.ok;
    audit({ tool: "set_airplane_mode", ok, detail: `airplane ${enabled ? "on" : "off"}` });
    if (ok) return { ok: true, text: `Airplane mode is ${enabled ? "on" : "off"}. Wi-Fi and Bluetooth are ${enabled ? "off" : "on"}.` };
    return { ok: false, text: [wifi.text, bluetooth.text].filter((t) => /couldn't|refused|needs/i.test(t)).join(" ") || "I couldn't change airplane mode." };
}

/** Set both radios in one command: \"turn on Wi-Fi and Bluetooth\". */
export function setRadios(args: { wifi?: boolean; bluetooth?: boolean }): { ok: boolean; text: string } {
    const results: Array<{ ok: boolean; text: string }> = [];
    if (args.wifi !== undefined) results.push(setWifi(args.wifi));
    if (args.bluetooth !== undefined) results.push(setBluetooth(args.bluetooth));
    if (!results.length) return { ok: false, text: "Tell me whether to turn Wi-Fi or Bluetooth on or off." };
    const ok = results.every((r) => r.ok);
    audit({ tool: "set_radios", ok, detail: `${args.wifi !== undefined ? `wifi=${args.wifi} ` : ""}${args.bluetooth !== undefined ? `bluetooth=${args.bluetooth}` : ""}`.trim() });
    return { ok, text: results.map((r) => r.text).join(" ") };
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

/**
 * Power the machine off (or restart it). The answer has to be spoken first, so the
 * command runs two seconds out instead of taking the laptop down mid-sentence.
 * -i ignores a block inhibitor (a browser or the desktop session holding shutdown),
 * and the session fallback covers a machine where logind refuses the user.
 */
function schedulePower(action: "poweroff" | "reboot"): { ok: boolean; text: string } {
    const sessionFlag = action === "poweroff" ? "--power-off" : "--reboot";
    // Ask logind first: it powers off straight away. gnome-session-quit opens the
    // desktop's "Power Off - the system will power off automatically in 60 seconds"
    // dialog, which reads as a 60-second delay, so it is only the fallback for a
    // machine where logind refuses the user. -i overrides block inhibitors (a browser
    // or the shell otherwise holds shutdown back).
    const script = `sleep ${POWER_DELAY_SECONDS}; systemctl ${action} -i --no-block || gnome-session-quit ${sessionFlag} --no-prompt`;
    try {
        const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
        child.unref();
    } catch (err) {
        return { ok: false, text: `I couldn't ${action === "poweroff" ? "shut the laptop down" : "restart the laptop"}: ${(err as Error).message}` };
    }
    audit({ tool: action === "poweroff" ? "shutdown_laptop" : "restart_laptop", ok: true, detail: `scheduled in ${POWER_DELAY_SECONDS}s` });
    return {
        ok: true,
        text: action === "poweroff"
            ? `Shutting the laptop down in ${POWER_DELAY_SECONDS} seconds. Goodbye.`
            : `Restarting the laptop in ${POWER_DELAY_SECONDS} seconds.`,
    };
}

/** Power off the laptop itself - not the assistant. */
export function shutDownLaptop(): { ok: boolean; text: string } {
    return schedulePower("poweroff");
}

/** Restart the laptop. */
export function restartLaptop(): { ok: boolean; text: string } {
    return schedulePower("reboot");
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
