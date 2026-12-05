import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { HOME, collapseHome, expandHome } from "../paths.ts";
import { humanBrightness, humanTime, humanVolume, humanWifiName } from "../systeminfo.ts";
import { learningSummary, matchLearnedSkill } from "../memory.ts";
import { learningStatusLine } from "../learning.ts";
import { findApp } from "../apps.ts";
import type { ToolResult } from "../tools.ts";

export type Parsed =
    | { kind: "tool"; tool: string; args: Record<string, unknown> }
    | { kind: "answer"; answer: string }
    | { kind: "exit" };

/**
 * The file Necro last read or wrote: "rewrite it" and "what does it say" mean this
 * one, the way whoever said it means it.
 */
let lastFile: string | null = null;

/** Which level "reduce it to 50%" means: whatever was last asked about. */
let lastSetting: "brightness" | "volume" | null = null;
let lastSettingAt = 0;

function noteSetting(kind: "brightness" | "volume"): void {
    lastSetting = kind;
    lastSettingAt = Date.now();
}

/** "Turn it on" after Wi-Fi or Bluetooth means that radio. */
let lastRadio: "wifi" | "bluetooth" | null = null;
let lastRadioAt = 0;

function noteRadio(kind: "wifi" | "bluetooth"): void {
    lastRadio = kind;
    lastRadioAt = Date.now();
}

/**
 * The folder Necro last made or listed. "create a file in it" means this one, which
 * is what makes a chain like "make a folder" -> "put a file in it" work.
 */
let lastDir: string | null = null;

export function noteFile(path: string | null): void {
    if (path) lastFile = path;
}

export function lastFilePath(): string | null {
    return lastFile;
}

export function noteDir(path: string | null): void {
    if (path) lastDir = path;
}

export function lastDirPath(): string | null {
    return lastDir;
}

/** A deleted path can no longer be the thing "it" points at. */
export function forgetPaths(path: string): void {
    if (!path) return;
    const under = (p: string | null) => p === path || (p ? p.startsWith(path.replace(/\/+$/, "") + "/") : false);
    if (under(lastFile)) lastFile = null;
    if (under(lastDir)) lastDir = null;
}

/** "it", "there", "that folder" - the folder just used, not a new name. */
const PRONOUN = /^(?:it|that|that one|there|in there|that folder|the folder|that directory|the directory|that dir|this folder|the same folder)$/i;

const FILLERS = [
    /^(hey|ok|okay|hi|hello)\s+(necro|neckro|nekro|inacro|necroh|assistant|computer)\b[,]?\s*/i,
    // The wake word on its own: "necro shutdown", typed instead of spoken.
    /^(necro|neckro|nekro|inacro|necroh)\b[,]?\s*/i,
    // "now create some files in it", "then open it": the next link in a chain.
    /^(?:and|then|now|next|also|so|alright|ok|okay)[,]?\s+/i,
    /^(can|could|would)\s+you\s+(please\s+)?/i,
    /^please\s+/i,
    // "I said set a timer" is a repeated command, not a correction.
    /^i\s+said\s+/i,
    /\s+please$/i,
];

function clean(input: string): string {
    let text = input.trim().replace(/\s+/g, " ");
    for (const re of FILLERS) text = text.replace(re, "");
    return text.trim();
}

function unquote(s: string): string {
    return s.trim().replace(/^["'`]|["'`]$/g, "").replace(/[.!?]+$/, "").trim();
}

function looksLikePath(s: string): boolean {
    return /^[~/.$]/.test(s) || s.includes("/") || /\.[a-z0-9]{1,6}$/i.test(s);
}

/** Turn a spoken folder name ("my workspace folder", "nec") into a real path. */
function spokenPath(phrase: string): string | null {
    const bare = phrase
        .trim()
        .replace(/^(?:the|my|our|a|an)\s+/i, "")
        .replace(/\s+(?:folder|directory|dir|project)$/i, "")
        .trim();
    if (!bare) return null;
    const candidates = [bare, bare.replace(/\s+/g, "-"), bare.replace(/\s+/g, "_")];
    for (const candidate of candidates) {
        const abs = join(HOME, candidate);
        if (existsSync(abs)) return collapseHome(abs);
    }
    // Case-insensitive, per-segment resolution so "downloads" finds ~/Downloads
    // and "nec/voice assistant" finds ~/necro/voice-assistant.
    const resolved = resolveDirPath(bare);
    if (resolved && existsSync(resolved)) return collapseHome(resolved);
    // "nec" should find "necro" when that is the only folder starting with it.
    const prefix = bare.toLowerCase();
    try {
        const hits = readdirSync(HOME).filter((name) => name.toLowerCase().startsWith(prefix));
        if (hits.length === 1) return collapseHome(join(HOME, hits[0]));
    } catch { /* ignore */ }

    // "voice assistant" should find ~/necro/voice-assistant one level down.
    const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
    const wanted = norm(bare);
    if (wanted.length >= 3) {
        const found: string[] = [];
        try {
            for (const top of readdirSync(HOME)) {
                if (top.startsWith(".")) continue;
                const topAbs = join(HOME, top);
                if (!existsSync(topAbs)) continue;
                for (const child of readdirSync(topAbs, { withFileTypes: true })) {
                    if (!child.isDirectory() || child.name.startsWith(".")) continue;
                    if (norm(child.name) === wanted) found.push(join(topAbs, child.name));
                }
                if (found.length > 1) break;
            }
        } catch { /* ignore */ }
        if (found.length === 1) return collapseHome(found[0]);
    }
    return null;
}

function pathOrSpoken(phrase: string): string | null {
    const clean = unquote(phrase);
    if (PRONOUN.test(clean) && lastDir) return lastDir;
    if (looksLikePath(clean)) return clean;
    return spokenPath(clean);
}

/** "notes and readme", "a.md, b.md" -> a list of file names. */
function parseNames(raw: string): string[] {
    return raw
        .split(/\s*(?:,|;|\band\b|&|\+)\s*/i)
        .map((name) => unquote(name))
        .map((name) => name.replace(/\s+(?:files?|documents?)$/i, "").trim())
        .filter(Boolean);
}

/** Resolve a spoken file reference, including "readme in nec/voice-assistant". */
function resolveFilePhrase(phrase: string): string {
    const clean = unquote(phrase);
    const split = clean.match(/^(.*?)\s+(?:in|inside|under)\s+(.+)$/i);
    if (split) {
        const folder = pathOrSpoken(split[2]) ?? split[2];
        const name = split[1].trim();
        let base = folder.startsWith("~") ? join(HOME, folder.slice(2)) : folder.startsWith("/") ? folder : join(HOME, folder);
        if (!existsSync(base)) base = resolveDirPath(folder) ?? base;
        return join(base, name);
    }
    return clean;
}

/** Walk a relative path resolving "nec" -> "necro" per segment. */
function resolveDirPath(p: string): string | null {
    const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
    const segments = p.replace(/^~\//, "").split("/").filter(Boolean);
    let cur = HOME;
    for (const seg of segments) {
        let entries: string[];
        try {
            entries = readdirSync(cur);
        } catch {
            return null;
        }
        let hit = entries.find((e) => norm(e) === norm(seg));
        if (!hit) {
            const prefixed = entries.filter((e) => norm(e).startsWith(norm(seg)));
            if (prefixed.length === 1) hit = prefixed[0];
        }
        if (!hit) return null;
        cur = join(cur, hit);
    }
    return cur;
}

const SITE_ALIASES: Record<string, string> = {
    "prime video": "primevideo.com",
    "primevideo": "primevideo.com",
    "prime video.com": "primevideo.com",
    "openprimevideo.com": "primevideo.com",
    "amazon prime": "primevideo.com",
    "amazon prime video": "primevideo.com",
    "youtube": "youtube.com",
    "you tube": "youtube.com",
    "whatsapp": "web.whatsapp.com",
    "whatsapp web": "web.whatsapp.com",
    "netflix": "netflix.com",
    "gmail": "mail.google.com",
    "google mail": "mail.google.com",
    "google maps": "maps.google.com",
    "maps": "maps.google.com",
    "google drive": "drive.google.com",
    "drive": "drive.google.com",
    "google calendar": "calendar.google.com",
    "calendar": "calendar.google.com",
    "instagram": "instagram.com",
    "facebook": "facebook.com",
    "twitter": "x.com",
    "x": "x.com",
    "reddit": "reddit.com",
    "linkedin": "linkedin.com",
    "github": "github.com",
    "spotify": "open.spotify.com",
    "chatgpt": "chatgpt.com",
    "amazon": "amazon.in",
    "flipkart": "flipkart.com",
    "hotstar": "hotstar.com",
};

const WEB_TLDS = "com|org|net|io|dev|ai|co|in|me|app|edu|gov|uk|de|fr|xyz|sh|so|tv|info|site";

/** "youtube.com" is a web address; "notes.md" is a file. */
function isWebAddress(s: string): boolean {
    if (/^(?:https?:\/\/|www\.)/i.test(s)) return true;
    return new RegExp(`^[\\w-]+(?:\\.[\\w-]+)*\\.(?:${WEB_TLDS})(?:\\/\\S*)?$`, "i").test(s);
}

const NUMBER_WORDS: Record<string, number> = {
    a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, fifty: 50, sixty: 60, ninety: 90,
};

/** Parse "5 minutes", "two minutes", "half an hour" into seconds. */
function parseDuration(text: string): number | null {
    if (/half an hour/i.test(text)) return 1800;
    let total = 0;
    let found = false;
    const cleaned = text.toLowerCase().replace(/-/g, " ");
    const re = /(\d+(?:\.\d+)?|[a-z]+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned))) {
        const raw = m[1];
        const value = /^\d/.test(raw) ? Number(raw) : NUMBER_WORDS[raw.replace(/\s+/g, "")];
        if (!value) continue;
        const unit = m[2];
        total += unit.startsWith("h") ? value * 3600 : unit.startsWith("m") ? value * 60 : value;
        found = true;
    }
    return found && total > 0 ? Math.round(total) : null;
}

const GUESS_EXTENSIONS = ["", ".md", ".txt", ".json", ".yaml", ".yml", ".py", ".ts", ".js", ".sh", ".csv"];

/** Find the real file for a spoken name: case-insensitive, extension and prefix tolerant. */
function existingFile(candidate: string): string {
    const abs = candidate.startsWith("~") ? join(HOME, candidate.slice(2)) : candidate.startsWith("/") ? candidate : join(HOME, candidate);
    if (existsSync(abs)) return candidate;
    const dir = abs.slice(0, abs.lastIndexOf("/")) || HOME;
    const wanted = abs.slice(abs.lastIndexOf("/") + 1).toLowerCase();
    let entries: string[] = [];
    try {
        entries = readdirSync(dir);
    } catch {
        return candidate;
    }
    const lower = entries.map((e) => e.toLowerCase());
    const exact = lower.indexOf(wanted);
    if (exact >= 0) return join(dir, entries[exact]);
    for (const ext of GUESS_EXTENSIONS) {
        if (!ext) continue;
        const i = lower.indexOf(wanted + ext);
        if (i >= 0) return join(dir, entries[i]);
    }
    const prefixed = entries.find((e) => e.toLowerCase().startsWith(wanted) && !e.startsWith("."));
    if (prefixed) return join(dir, prefixed);
    return candidate;
}

const TOPIC_WORDS: Array<[RegExp, string]> = [
    [/\b(?:wifi|wi-fi|wireless|ssid)\b/i, "wifi"],
    [/\b(?:network|ip address|am i online|internet connection)\b/i, "network"],
    [/\bbattery\b/i, "battery"],
    [/\b(?:time|clock|date|day of the week)\b/i, "time"],
    [/\b(?:disk|storage|space|hard drive|ssd)\b/i, "disk"],
    [/\b(?:memory|ram)\b/i, "memory"],
    [/\b(?:cpu|processor|load|temperature)\b/i, "cpu"],
    [/\b(?:gpu|graphics card|video card|nvidia|graphics)\b/i, "gpu"],
    [/\b(?:brightness|screen bright)\b/i, "brightness"],
    [/\bbluetooth\b/i, "bluetooth"],
    [/\b(?:volume|sound level|loud)\b/i, "volume"],
];

/** Which machine fact a question is about, if it is about the machine at all. */
function infoTopic(t: string): string | null {
    if (/^(?:system status|status report|status|how is my (?:laptop|system|pc|computer|machine)|laptop status|system info|system information)$/i.test(t)) {
        return "all";
    }
    if (/^(?:what(?:'s| is) my |how(?:'s| is) my |what(?:'s| is)(?: the)? |how much |show |check |tell me |which )/i.test(t) &&
        /\b(?:wifi|wi-fi|wireless|ssid|network|battery|time|date|clock|disk|storage|space|memory|ram|cpu|processor|gpu|graphics|nvidia|brightness|volume|bluetooth)\b/i.test(t)) {
        for (const [re, topic] of TOPIC_WORDS) {
            if (re.test(t)) return topic;
        }
    }
    if (/^(?:am i (?:online|connected)(?: to (?:the )?(?:wifi|network|internet))?)$/i.test(t)) return "wifi";
    if (/^(?:battery|battery level|battery status)$/i.test(t)) return "battery";
    if (/^(?:wifi|network status|network)$/i.test(t)) return "wifi";
    if (/\bbluetooth\b/i.test(t) && /\b(?:what|which|connected|devices?|status|pair(?:ed)?)\b/i.test(t)) return "bluetooth";
    return null;
}

/** Parse a spoken/typed command without any model. Covers the common file workflows. */
export function parseCommand(input: string): Parsed | null {
    const text = clean(input);
    if (!text) return null;
    const t = text.replace(/[.!?]+$/, "");
    // "it" in "set it to 60" only means the level just discussed. Any unrelated
    // command clears that context, so a stale brightness cannot answer a later turn.
    const settingRelated =
        /\b(?:brightness|screen bright|volume|sound level)\b/i.test(t) ||
        /^(?:no[, ]+)?(?:it'?s|it is|its)\s+(?:at|on)\s+\d{1,3}\s*(?:percent|%)?$/i.test(t) ||
        /^(?:set|change|make|turn|reduce|lower|dim|increase|raise)\s+(?:it|that)\b/i.test(t) ||
        /^(?:turn\s+)?volume\s+(?:up|down)\b/i.test(t) ||
        /^(?:mute|unmute|sound on|sound off)$/i.test(t);
    if (!settingRelated) {
        lastSetting = null;
        lastSettingAt = 0;
    }
    const radioRelated = /\b(?:wifi|wi-fi|wireless|bluetooth|airplane)\b/i.test(t) ||
        /^(?:turn|switch)\s+(?:it|that)\s+(?:on|off)$/i.test(t);
    if (!radioRelated) {
        lastRadio = null;
        lastRadioAt = 0;
    }
    let m: RegExpMatchArray | null = null;

    // "shut down" is the machine, not the assistant: "goodbye" is the assistant.
    // These run before the exit rule and before the close_app phrase below, which
    // would otherwise read "shut down" as "close an app called down".
    if (/^(?:shut\s*down|shutdown|power\s*(?:off|down)|(?:turn|switch)\s+off)\s*(?:(?:the|my)\s+)?(?:laptop|computer|pc|machine|system)?$/i.test(t)) {
        return { kind: "tool", tool: "shutdown_laptop", args: {} };
    }
    if (/^(?:restart|reboot)\s*(?:(?:the|my)\s+)?(?:laptop|computer|pc|machine|system)?$/i.test(t)) {
        return { kind: "tool", tool: "restart_laptop", args: {} };
    }
    if (/^(exit|quit|stop|goodbye|bye|that's all|nothing else|go to sleep)\b/i.test(t)) {
        return { kind: "exit" };
    }
    if (/^(?:done|done it|done it done|that'?s done|finished|all done)$/i.test(t)) {
        return { kind: "answer", answer: "Okay." };
    }
    if (/^(?:what\s+(?:have|did)\s+you\s+learn(?:ed)?|what\s+do\s+you\s+know|what(?:'s| is)\s+in\s+your\s+notebook|show\s+me\s+what\s+you\s+learned)\b/i.test(t)) {
        return { kind: "answer", answer: `${learningSummary()} ${learningStatusLine()}` };
    }
    if (/^(help|what can you do|how do you work)\b/i.test(t)) {
        return {
            kind: "answer",
            answer:
                "I can open any installed app, file or folder, control the volume, set timers, lock the screen, shut down or restart the laptop, and tell you the wifi, battery, time, disk space, memory and temperature. " +
                "I can also search, read, create, write and delete the files you authorise. " +
                "Say goodbye to switch me off, or press Super+Space to wake me again. " +
                "Just say something like: hey necro, which wifi am I on.",
        };
    }
    // The clock and the date, in words: "It's 8:55 in the evening, on Thursday the 3rd
    // of December." Never "2026-12-03".
    if (
        /^(?:what(?:'s| is)?\s+(?:the\s+)?(?:time|date|day)(?:\s+(?:today|now|is it|right now|please|it))?|what\s+(?:time|date|day)\s+is\s+it(?:\s+today)?|what\s+day\s+is\s+(?:it|today)|(?:tell|give)\s+me\s+the\s+(?:time|date)(?:\s+today)?|(?:current\s+)?(?:time|date)\s+(?:now|today)|today'?s\s+date)$/i.test(t)
    ) {
        return { kind: "answer", answer: humanTime() };
    }

    // ---- system actions ----
    m = t.match(/^(?:set\s+)?(?:the\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*(?:percent|%)?$/i);
    if (m) {
        noteSetting("volume");
        return { kind: "tool", tool: "set_volume", args: { percent: Number(m[1]) } };
    }
    m = t.match(/^(?:turn\s+)?volume\s+(up|down)(?:\s+(?:by\s+)?(\d+))?$/i);
    if (m) {
        noteSetting("volume");
        const step = m[2] ? Number(m[2]) : 10;
        return { kind: "tool", tool: "set_volume", args: { delta: m[1].toLowerCase() === "up" ? step : -step } };
    }
    if (/^(?:what'?s|what is|check)\s+(?:the\s+)?volume|^how loud is it$/i.test(t)) {
        noteSetting("volume");
        return { kind: "tool", tool: "set_volume", args: {} };
    }
    if (/^(?:mute|silence|be quiet|sound off)$/i.test(t)) return { kind: "tool", tool: "set_mute", args: { muted: true } };
    if (/^(?:unmute|sound on)$/i.test(t)) return { kind: "tool", tool: "set_mute", args: { muted: false } };

    // A bare "brightness" is a question; it must never set 50 by accident.
    if (/^(?:(?:what(?:'s| is)(?: my| the)?|check|tell me|show me)\s+)?(?:the\s+|my\s+)?(?:screen\s+)?brightness(?:\s+(?:level|percentage))?$/i.test(t)) {
        const reading = humanBrightness();
        return { kind: "answer", answer: reading ?? "This screen doesn't report a brightness level." };
    }
    // "increase the brightness" by 10, or "dim the screen" by 10.
    m = t.match(/^(?:increase|raise|turn\s+up|brighten|boost)\s+(?:the\s+)?(?:screen\s+)?brightness(?:\s+by\s+(\d{1,3})\s*(?:percent|%)?)?$/i)
        ?? t.match(/^(?:brighten|boost)\s+(?:the\s+)?screen(?:\s+by\s+(\d{1,3})\s*(?:percent|%)?)?$/i);
    if (m) {
        noteSetting("brightness");
        return { kind: "tool", tool: "set_brightness", args: { delta: m[1] ? Number(m[1]) : 10 } };
    }
    m = t.match(/^(?:decrease|lower|reduce|turn\s+down|dim)\s+(?:the\s+)?(?:screen\s+)?brightness(?:\s+by\s+(\d{1,3})\s*(?:percent|%)?)?$/i)
        ?? t.match(/^(?:dim|darken)\s+(?:the\s+)?screen(?:\s+by\s+(\d{1,3})\s*(?:percent|%)?)?$/i);
    if (m) {
        noteSetting("brightness");
        return { kind: "tool", tool: "set_brightness", args: { delta: -(m[1] ? Number(m[1]) : 10) } };
    }

    // Numeric brightness wins over a delta phrase: "increase the brightness to 100".
    m = t.match(/^(?:set\s+|change\s+|make\s+|dim\s+|lower\s+|reduce\s+|turn\s+|increase\s+|raise\s+|brighten\s+|boost\s+)?(?:the\s+)?(?:screen\s+)?brightness\s+(?:to\s+)?(\d{1,3})\s*(?:percent|%)?$/i)
        ?? t.match(/^(?:dim|lower|reduce|increase|raise)\s+(?:the\s+)?screen\s+(?:to\s+)?(\d{1,3})\s*(?:percent|%)?$/i);
    if (m) {
        noteSetting("brightness");
        return { kind: "tool", tool: "set_brightness", args: { percent: Number(m[1]) } };
    }
    // "reduce it to 50%" after brightness/volume: the pronoun points at that setting.
    m = t.match(/^(?:set|change|make|turn|reduce|lower|dim|increase|raise)\s+(?:it|that)\s+(?:to\s+|by\s+)?(\d{1,3})\s*(?:percent|%)?$/i);
    if (m && lastSetting && Date.now() - lastSettingAt < 120_000) {
        noteSetting(lastSetting);
        return lastSetting === "brightness"
            ? { kind: "tool", tool: "set_brightness", args: { percent: Number(m[1]) } }
            : { kind: "tool", tool: "set_volume", args: { percent: Number(m[1]) } };
    }
    // "No, it's at 100%" is a correction about the setting just discussed.
    if (lastSetting && Date.now() - lastSettingAt < 120_000) {
        m = t.match(/^(?:no[, ]+)?(?:it'?s|it is|its)\s+(?:at|on)\s+(\d{1,3})\s*(?:percent|%)?$/i);
        if (m) {
            const reading = lastSetting === "brightness" ? humanBrightness() : humanVolume();
            if (reading) return { kind: "answer", answer: reading };
        }
    }
    // Night light, location, airplane mode and the other GNOME toggles.
    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?night\s*light$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?night\s*light$/i)
        ?? t.match(/^night\s*light\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_night_light", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };
    m = t.match(/^(?:set\s+)?(?:the\s+)?night\s*light(?:\s+temperature)?\s+(?:to\s+)?(\d{3,5})\s*(?:k|kelvin)?$/i);
    if (m) return { kind: "tool", tool: "set_night_light", args: { enabled: true, temperature: Number(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:location|location\s+services|gps)$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?(?:location|location\s+services|gps)$/i)
        ?? t.match(/^(?:location|location\s+services|gps)\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_location", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?airplane\s+mode$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?airplane\s+mode$/i)
        ?? t.match(/^airplane\s+mode\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_airplane", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?dark\s+mode$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?dark\s+mode$/i)
        ?? t.match(/^dark\s+mode\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_dark_mode", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:do\s+not\s+disturb|dnd)$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?(?:do\s+not\s+disturb|dnd)$/i)
        ?? t.match(/^(?:do\s+not\s+disturb|dnd)\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_do_not_disturb", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:set|change|switch|put)\s+(?:the\s+)?(?:power\s+)?(?:mode|profile)\s+(?:to\s+)?(.+)$/i)
        ?? t.match(/^(?:use|switch\s+to)\s+(?:the\s+)?(balanced|power\s+saver|saver|performance)(?:\s+(?:mode|profile))?$/i);
    if (m && /^(?:balanced|power\s*saver|saver|performance|normal|high)$/i.test(m[1].trim())) {
        return { kind: "tool", tool: "set_power_profile", args: { profile: m[1].trim() } };
    }

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?touchpad$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?touchpad$/i)
        ?? t.match(/^touchpad\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_touchpad", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?tap\s*to\s*click$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?tap\s*to\s*click$/i)
        ?? t.match(/^tap\s*to\s*click\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_tap_to_click", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:automatic|auto)\s+brightness$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?(?:automatic|auto)\s+brightness$/i)
        ?? t.match(/^(?:automatic|auto)\s+brightness\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_auto_brightness", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    m = t.match(/^(?:turn|switch)\s+(on|off)\s+(?:the\s+)?natural\s+scroll(?:ing)?$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+)?natural\s+scroll(?:ing)?$/i)
        ?? t.match(/^natural\s+scroll(?:ing)?\s+(on|off)$/i);
    if (m) return { kind: "tool", tool: "set_natural_scroll", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };

    // Both radios in one sentence: "turn on Wi-Fi and Bluetooth".
    m = t.match(/^(?:turn|switch|shut)\s+(on|off)\s+(?:the\s+|my\s+)?(.+)$/i);
    if (m) {
        const devices = m[2].toLowerCase();
        const wantsWifi = /\b(?:wifi|wi-fi|wireless)\b/.test(devices);
        const wantsBluetooth = /\bbluetooth\b/.test(devices);
        if (wantsWifi && wantsBluetooth) {
            lastRadio = null;
            lastRadioAt = 0;
            return { kind: "tool", tool: "set_radios", args: { wifi: /^(?:on)$/i.test(m[1]), bluetooth: /^(?:on)$/i.test(m[1]) } };
        }
    }

    m = t.match(/^(?:turn|switch|shut)\s+(on|off)\s+(?:the\s+|my\s+)?(?:wifi|wi-fi|wireless)(?:\s+(?:connection|network|radio))?$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+|my\s+)?(?:wifi|wi-fi|wireless)(?:\s+(?:connection|network|radio))?$/i);
    if (m) {
        noteRadio("wifi");
        return { kind: "tool", tool: "set_wifi", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };
    }
    m = t.match(/^(?:turn|switch|shut)\s+(on|off)\s+(?:the\s+|my\s+)?bluetooth$/i)
        ?? t.match(/^(enable|disable)\s+(?:the\s+|my\s+)?bluetooth$/i);
    if (m) {
        noteRadio("bluetooth");
        return { kind: "tool", tool: "set_bluetooth", args: { enabled: /^(?:on|enable)$/i.test(m[1]) } };
    }
    // Common wake-word/ASR corruption: "ton of bluetooth" meant "turn on bluetooth".
    if (/^ton\s+of\s+(?:the\s+|my\s+)?bluetooth$/i.test(t)) {
        noteRadio("bluetooth");
        return { kind: "tool", tool: "set_bluetooth", args: { enabled: true } };
    }
    // "Turn it on" after Wi-Fi/Bluetooth: no guessing at the model.
    m = t.match(/^(?:turn|switch)\s+(?:it|that)\s+(on|off)$/i);
    if (m) {
        if (lastRadio && Date.now() - lastRadioAt < 120_000) {
            const enabled = /^(?:on)$/i.test(m[1]);
            noteRadio(lastRadio);
            return { kind: "tool", tool: lastRadio === "wifi" ? "set_wifi" : "set_bluetooth", args: { enabled } };
        }
        return { kind: "answer", answer: "Which one should I turn on or off, Wi-Fi or Bluetooth?" };
    }

    // Just the network name, not the whole connection report.
    if (/\b(?:wifi|wi-fi|wireless)\b/i.test(t) && /\b(?:name|ssid)\b/i.test(t)) {
        return { kind: "answer", answer: humanWifiName() };
    }
    if (/^(?:which|what)\s+(?:wifi|network)\b/i.test(t)) {
        return { kind: "answer", answer: humanWifiName() };
    }

    // A bare web address is a URL, not an app name: "openprimevideo.com".
    if (isWebAddress(t)) return { kind: "tool", tool: "open_url", args: { url: SITE_ALIASES[t.toLowerCase()] ?? t } };

    // "where's my gpu", "do I have a graphics card": a machine fact, not a file search.
    if (/\b(?:gpu|graphics card|video card|nvidia)\b/i.test(t) && !/\b(?:file|folder|driver|project)\b/i.test(t)) {
        return { kind: "tool", tool: "system_status", args: { topic: "gpu" } };
    }

    // Everything about the machine itself: battery, wifi, clock, disk, memory...
    const topic = infoTopic(t);
    if (topic) return { kind: "tool", tool: "system_status", args: { topic } };

    m = t.match(/^(?:set\s+)?(?:a\s+)?timer\s+(?:for\s+)?(.+)$/i);
    if (m) {
        const seconds = parseDuration(m[1]);
        if (seconds) {
            const label = m[1].match(/\b(?:called|named)\s+(.+)$/i)?.[1];
            return { kind: "tool", tool: "set_timer", args: label ? { seconds, label: unquote(label) } : { seconds } };
        }
    }
    m = t.match(/^(?:remind me|reminder)\s+(?:in|after)\s+(.+)$/i);
    if (m) {
        const seconds = parseDuration(m[1]);
        if (seconds) return { kind: "tool", tool: "set_timer", args: { seconds, label: "Reminder" } };
    }
    if (/^(?:what|which)\s+timers?(?:\s+(?:are\s+)?running)?$|^timers$/i.test(t)) {
        return { kind: "tool", tool: "list_timers", args: {} };
    }

    if (/^lock(?:\s+(?:the\s+)?(?:screen|computer|laptop|session|pc))?$/i.test(t)) {
        return { kind: "tool", tool: "lock_screen", args: {} };
    }

    // open / launch: files, web addresses or applications
    // Close what is running; never route this to open_app.
    m = t.match(/^(?:close|quit|shut)\s+(?:the\s+|my\s+|all\s+)?(.+)$/i);
    if (m) {
        const target = unquote(m[1])
            .replace(/\s+(?:web\s+)?(?:browser|app|application|program|window)s?$/i, "")
            .trim();
        if (target) return { kind: "tool", tool: "close_app", args: { name: target } };
    }

    m = t.match(/^(?:open|launch|start|run)\s+(?:the\s+)?(.+)$/i);
    if (m) {
        let target = unquote(m[1])
            .replace(/^(?:my|the|our|a|an)\s+/i, "")
            .replace(/\s+(?:on|now|please)$/i, "")
            .trim();
        // "B-R-A-V-E" is how people recover from a misheard name.
        const spelled = target.match(/\b(?:spelled|spelt)\s+(?:as\s+)?([a-z](?:[\s,.-]*[a-z]){2,})/i);
        if (spelled) target = spelled[1].replace(/[^a-z]/gi, "");
        else target = target.replace(/\s+(?:web\s+)?browser$/i, "").trim();
        const onBrowser = target.match(/^(.+?)\s+(?:on|in|with)\s+(brave|chrome|google\s+chrome|firefox|chromium|edge|opera|vivaldi)$/i);
        if (onBrowser) {
            const siteName = unquote(onBrowser[1]).replace(/\s+(?:website|web site|site)$/i, "").trim();
            const site = SITE_ALIASES[siteName.toLowerCase()] ?? (isWebAddress(siteName) ? siteName : null);
            if (site) {
                return { kind: "tool", tool: "open_url", args: { url: site, browser: onBrowser[2] } };
            }
        }
        if (isWebAddress(target)) return { kind: "tool", tool: "open_url", args: { url: target } };
        const site = SITE_ALIASES[target.toLowerCase()];
        if (site) return { kind: "tool", tool: "open_url", args: { url: site } };
        // An installed app beats a folder with the same name: "open brave" must not
        // land in ~/snap/brave just because that directory exists.
        const appName = target.replace(/\s+(?:app|application|program)$/i, "").trim();
        const app = looksLikePath(appName) ? null : findApp(appName);
        if (app) return { kind: "tool", tool: "open_app", args: { name: app.name } };
        // "open <thing>" opens it in its default app: files and folders included.
        if (looksLikePath(target)) {
            return { kind: "tool", tool: "open_path", args: { path: existingFile(resolveFilePhrase(target)) } };
        }
        const dir = spokenPath(target);
        if (dir) return { kind: "tool", tool: "open_path", args: { path: dir } };
        return { kind: "tool", tool: "open_app", args: { name: appName } };
    }

    // "create a folder" with no name: ask, rather than guess.
    if (/^(?:create|make|add|touch)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)?(?:folder|directory|dir|file|document)$/i.test(t)) {
        return { kind: "answer", answer: "What would you like me to call it?" };
    }

    // create a folder / make a directory
    // "create a folder inside workspace called reports", same shapes as files below.
    m = t.match(
        /^(?:create|make|add)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:folder|directory|dir)\s+(?:in|inside|under|into|at)\s+(.+?)\s+(?:called|named)\s+(.+)$/i,
    );
    if (m) {
        const parent = pathOrSpoken(m[1]) ?? (m[1].trim().startsWith("/") ? unquote(m[1]) : join(HOME, unquote(m[1])));
        return { kind: "tool", tool: "create_directory", args: { path: join(parent, unquote(m[2])) } };
    }
    m = t.match(
        /^(?:create|make|add)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:folder|directory|dir)\s+(?:called\s+|named\s+)?(.+?)\s+(?:in|inside|under|into|at)\s+(.+)$/i,
    );
    if (m) {
        const parent = pathOrSpoken(m[2]) ?? (m[2].trim().startsWith("/") ? unquote(m[2]) : join(HOME, unquote(m[2])));
        return { kind: "tool", tool: "create_directory", args: { path: join(parent, unquote(m[1])) } };
    }

    m = t.match(/^(?:create|make|add)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:folder|directory|dir)\s+(?:called\s+|named\s+)?(.+)$/i);
    if (m) return { kind: "tool", tool: "create_directory", args: { path: unquote(m[1]) } };
    m = t.match(/^(?:create|make)\s+(?:the\s+)?(?:folder|directory)\s+(.+)$/i);
    if (m) return { kind: "tool", tool: "create_directory", args: { path: unquote(m[1]) } };

    // create a file: "create a file inside workspace directory named sunil", the
    // folder spoken either before or after the name.
    m = t.match(
        /^(?:create|make|add|touch|write)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)*(?:file|document)\s+(?:in|inside|under|into|at)\s+(.+?)\s+(?:called|named)\s+(.+)$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[1]) ?? (m[1].trim().startsWith("/") ? unquote(m[1]) : join(HOME, unquote(m[1])));
        return { kind: "tool", tool: "write_file", args: { path: join(folder, unquote(m[2])), content: "" } };
    }
    m = t.match(
        /^(?:create|make|add|touch|write)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)*(?:file|document)\s+(?:called\s+|named\s+)?(.+?)\s+(?:in|inside|under|into|at)\s+(.+)$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[2]) ?? (m[2].trim().startsWith("/") ? unquote(m[2]) : join(HOME, unquote(m[2])));
        return { kind: "tool", tool: "write_file", args: { path: join(folder, unquote(m[1])), content: "" } };
    }
    m = t.match(/^(?:create|make|add|touch)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)*(?:file|document)\s+(?:called\s+|named\s+)(.+)$/i);
    if (m) return { kind: "tool", tool: "write_file", args: { path: join(HOME, unquote(m[1])), content: "" } };

    // The follow-up half of a chain: "put a file in it called notes".
    m = t.match(
        /^(?:create|make|add|touch|write)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)*(?:file|document)\s+(?:in|inside|under|into)\s+(.+?)\s+(?:called|named)\s+(.+)$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[1]) ?? (m[1].trim().startsWith("/") ? unquote(m[1]) : join(HOME, unquote(m[1])));
        const [name, ...rest] = parseNames(m[2]);
        if (rest.length && name) {
            return { kind: "tool", tool: "create_files", args: { dir: folder, names: [name, ...rest] } };
        }
        if (name) return { kind: "tool", tool: "write_file", args: { path: join(folder, name), content: "" } };
    }
    m = t.match(
        /^(?:create|make|add|touch|write)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|empty\s+)*(?:file|document)\s+(?:in|inside|under|into)\s+(.+)$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[1]) ?? (m[1].trim().startsWith("/") ? unquote(m[1]) : join(HOME, unquote(m[1])));
        return { kind: "tool", tool: "write_file", args: { path: join(folder, "notes.md"), content: "" } };
    }

    // "create some files in it", "make files called notes and readme in reports".
    m = t.match(
        /^(?:create|make|add)\s+(?:some\s+|a\s+few\s+|the\s+)?(?:new\s+)?(?:files|documents)\s+(?:called|named)\s+(.+?)\s+(?:in|inside|under|into)\s+(.+)$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[2]) ?? (m[2].trim().startsWith("/") ? unquote(m[2]) : join(HOME, unquote(m[2])));
        const names = parseNames(m[1]);
        return names.length === 1
            ? { kind: "tool", tool: "write_file", args: { path: join(folder, names[0]), content: "" } }
            : { kind: "tool", tool: "create_files", args: { dir: folder, names } };
    }
    m = t.match(
        /^(?:create|make|add)\s+(?:some\s+|a\s+few\s+|the\s+)?(?:new\s+)?(?:files|documents)\s+(?:in|inside|under|into)\s+(.+?)(?:\s+(?:called|named)\s+(.+))?$/i,
    );
    if (m) {
        const folder = pathOrSpoken(m[1]) ?? (m[1].trim().startsWith("/") ? unquote(m[1]) : join(HOME, unquote(m[1])));
        const names = m[2] ? parseNames(m[2]) : [];
        return names.length === 1
            ? { kind: "tool", tool: "write_file", args: { path: join(folder, names[0]), content: "" } }
            : { kind: "tool", tool: "create_files", args: { dir: folder, names } };
    }

    // Delete: "delete the folder reports", "rm -rf reports", "remove notes.md",
    // or "delete it" for whatever was just made.
    m = t.match(
        /^(?:rm|delete|remove|erase|trash|get\s+rid\s+of)\s+(?:-{1,2}[a-z]+\s+)*(?:the\s+|a\s+|an\s+|my\s+|our\s+)?(?:file|folder|directory|dir)?\s*(?:called\s+|named\s+)?(.+)$/i,
    );
    if (m) {
        const raw = unquote(m[1]).replace(/\s+(?:folder|directory|file)$/i, "").trim();
        // "delete the folder called reports in workspace": the folder comes last.
        const inMatch = raw.match(/^(.*?)\s+(?:in|inside|under|from)\s+(.+)$/i);
        if (inMatch && inMatch[1].trim() && !PRONOUN.test(inMatch[1].trim())) {
            const parent = pathOrSpoken(inMatch[2]);
            if (parent) {
                return { kind: "tool", tool: "remove_path", args: { path: join(expandHome(parent), inMatch[1].trim()) } };
            }
        }
        if (PRONOUN.test(raw)) {
            const previous = lastDir ?? lastFile;
            if (previous) return { kind: "tool", tool: "remove_path", args: { path: previous } };
        }
        const target = pathOrSpoken(raw);
        if (target) return { kind: "tool", tool: "remove_path", args: { path: target } };
        if (looksLikePath(raw)) {
            return { kind: "tool", tool: "remove_path", args: { path: existingFile(resolveFilePhrase(raw)) } };
        }
        // A bare name: inside the folder just used, otherwise in the home folder.
        const base = lastDir ? expandHome(lastDir) : HOME;
        return { kind: "tool", tool: "remove_path", args: { path: existingFile(join(base, raw)) } };
    }

    // installed applications
    if (/^(?:what|which|list|show)(?:\s+\w+){0,3}\s+(?:apps|applications|programs)(?:\s+(?:are\s+)?(?:installed|available))?/i.test(t)) {
        const q = t.match(/(?:matching|named|called|containing|for)\s+(.+)$/i);
        return { kind: "tool", tool: "list_apps", args: q ? { query: unquote(q[1]) } : {} };
    }
    m = t.match(/^(?:go to|visit|browse)\s+(.+)$/i);
    if (m) return { kind: "tool", tool: "open_url", args: { url: unquote(m[1]) } };

    // write <content> to <path> / save <content> in <path> / create <path> with <content>
    m = text.match(/^(?:write|save|put|append)\s+(.+?)\s+(?:to|into|in)\s+(.+)$/i);
    if (m) {
        return { kind: "tool", tool: "write_file", args: { content: unquote(m[1]), path: unquote(m[2]) } };
    }
    m = text.match(/^create\s+(?:a\s+file\s+)?(.+?)\s+(?:with|containing)\s+(.+)$/i);
    if (m) {
        return { kind: "tool", tool: "write_file", args: { path: unquote(m[1]), content: unquote(m[2]) } };
    }

    // "what is written inside it" / "what does it say": the file just used.
    if (/^(?:what(?:'s| is)?\s+(?:written\s+)?(?:in\s+|inside\s+|on\s+)?(?:it|that|the file)|what\s+does\s+it\s+say|read\s+it(?:\s+out)?)$/i.test(t) && lastFile) {
        return { kind: "tool", tool: "read_file", args: { path: lastFile } };
    }
    // "rewrite it with hello", "replace it with hello this is sunil"
    m = t.match(/^(?:rewrite|overwrite|replace|update|change)\s+(?:it|that|the file|that file)(?:\s+(?:too|now|please))?[?,]?\s*(?:with|to|as|saying|so it says)?\s*(.+)$/i);
    if (m && lastFile) {
        return { kind: "tool", tool: "write_file", args: { path: lastFile, content: unquote(m[1]) } };
    }

    // read <path> / open <path> / show me <path>
    m = text.match(/^(?:read|open|cat|show|display)\s+(?:me\s+)?(?:the\s+file\s+|the\s+)?(?:contents?\s+of\s+)?(.+)$/i);
    if (m) {
        const ref = resolveFilePhrase(m[1]);
        const direct = unquote(ref);
        if (looksLikePath(direct) || / in | inside | under /i.test(m[1])) {
            return { kind: "tool", tool: "read_file", args: { path: existingFile(direct) } };
        }
    }

    // "what is in <path>" / "list the folders inside <path>" / "what projects are in nec"
    m = t.match(/(?:directories|folders|files|projects|things)\s+(?:are\s+)?(?:in|inside|under)\s+(.+)$/i);
    if (m) {
        const target = pathOrSpoken(m[1]);
        if (target) return { kind: "tool", tool: "list_directory", args: { path: target } };
    }
    m = t.match(/^(?:what|which|list|show)(?:\s+\w+){0,4}\s+(?:in|inside|under)\s+(.+)$/i);
    if (m) {
        const target = pathOrSpoken(m[1]);
        if (target) return { kind: "tool", tool: "list_directory", args: { path: target } };
    }

    // directory index
    if (/(?:how many|which|what|list|show|tell me).*(?:directories|folders)/i.test(t)) {
        const q = t.match(/(?:named|containing|matching|called)\s+(.+)$/i);
        return { kind: "tool", tool: "list_all_directories", args: q ? { query: unquote(q[1]) } : {} };
    }

    // text search: grep <q> in <path> / search for <q>
    m = text.match(/^(?:grep|search)\s+(?:for\s+)?(.+?)(?:\s+(?:in|inside|under)\s+(.+))?$/i);
    if (m && (looksLikePath(m[2] ?? "") || /^(search|grep)/i.test(t))) {
        const query = unquote(m[1]);
        if (query) {
            const args: Record<string, unknown> = { query };
            const under = m[2] ? pathOrSpoken(m[2]) : null;
            if (under) args.under = under;
            return { kind: "tool", tool: "search_text", args };
        }
    }

    // find / locate / where is
    m = text.match(/^(?:find|locate|search for|look for|where is|where's|where are)\s+(.+)$/i);
    if (m) {
        let query = unquote(m[1]).replace(/^(?:my|the|our|a|an)\s+/i, "");
        const under = query.match(/^(.*?)\s+(?:in|under|inside)\s+(.+)$/i);
        const kindWord = query.match(/^(?:all\s+)?(files?|folders?|directories)\s*(?:named|called)?\s*(.*)$/i);
        const args: Record<string, unknown> = {};
        if (kindWord) {
            args.kind = /folder|director/i.test(kindWord[1]) ? "dir" : "file";
            query = kindWord[2] || "";
        }
        if (under) {
            query = under[1];
            const target = pathOrSpoken(under[2]);
            if (target) args.under = target;
        }
        if (query) args.query = unquote(query);
        return { kind: "tool", tool: "find_files", args };
    }

    // list a single directory
    m = text.match(/^(?:list|show)\s+(?:the\s+)?(?:contents?\s+of\s+)?(.+)$/i);
    if (m) {
        const target = pathOrSpoken(m[1]);
        if (target) return { kind: "tool", tool: "list_directory", args: { path: target } };
    }
    if (/^what('s| is) in\s+(.+)$/i.test(t)) {
        const target = pathOrSpoken(t.match(/^what('s| is) in\s+(.+)$/i)![2]);
        if (target) return { kind: "tool", tool: "list_directory", args: { path: target } };
    }

    // A repeated request Necro has done before can be replayed from its notebook,
    // even when the language model is offline.
    const learned = matchLearnedSkill(text);
    if (learned) return { kind: "tool", tool: learned.tool, args: learned.args };

    return null;
}

/** Compress a tool result into one or two spoken sentences. */
export function summarize(tool: string, result: ToolResult, maxChars = 420): string {
    const text = result.text.replace(/```/g, "").trim();
    if (!result.ok) return text.replace(/\s+/g, " ");

    if (tool === "read_file") {
        const body = text.replace(/^Contents of [^\n]*\n/, "").replace(/\s+/g, " ").trim();
        if (!body) return "That file is empty.";
        const short = body.length <= maxChars ? body : body.slice(0, maxChars);
        return body.length <= maxChars ? short : `${short} That is the beginning of the file.`;
    }

    if (tool === "list_all_directories" || tool === "find_files" || tool === "list_directory") {
        const lines = text.split("\n").filter(Boolean);
        const header = lines[0] ?? "";
        const totals = header.match(/(\d+) of (\d+) indexed directories/i);
        if (totals) {
            const shown = lines.slice(1, 5).map((l) => l.trim()).join(", ");
            return `I know ${totals[2]} directories, for example ${shown}.`;
        }
        const items = lines
            .slice(1)
            .map((l) => l.replace(/^\s*(dir|file|link)\s+/, "").split(" (")[0].trim())
            .filter((l) => l && !l.startsWith("..."));
        const shown = items.slice(0, 6);
        if (!shown.length) return header.replace(/\s+/g, " ").slice(0, maxChars);
        const more = items.length > shown.length ? `, and ${items.length - shown.length} more` : "";
        const prefix = tool === "find_files" ? "I found" : tool === "list_directory" ? "It contains" : "I know";
        return `${prefix} ${shown.join(", ")}${more}.`;
    }

    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length <= maxChars ? flat : flat.slice(0, maxChars);
}
