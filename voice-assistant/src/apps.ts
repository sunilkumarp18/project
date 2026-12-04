import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DATA_DIR, HOME } from "./paths.ts";

/**
 * Installed applications are read from the desktop's own .desktop entries, which
 * is what the launcher uses. That makes "open <anything installed>" work without
 * a model guessing binary names, and it never leaves the machine.
 */

export interface AppEntry {
    id: string;          // file name without .desktop
    name: string;        // human name, e.g. "Google Chrome"
    exec: string;        // executable
    args: string[];
    keywords: string[];
    categories: string[];
    terminal: boolean;
}

const DESKTOP_DIRS = [
    "/usr/share/applications",
    "/usr/local/share/applications",
    join(HOME, ".local/share/applications"),
    "/var/lib/flatpak/exports/share/applications",
    join(HOME, ".local/share/flatpak/exports/share/applications"),
    "/var/lib/snapd/desktop/applications",
];

const CACHE = join(DATA_DIR, "apps.json");
const CACHE_MS = 6 * 3600 * 1000;

function tokenizeExec(command: string): string[] {
    const out: string[] = [];
    let current = "";
    let quoted: string | null = null;
    for (const ch of command) {
        if (quoted) {
            if (ch === quoted) quoted = null;
            else current += ch;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quoted = ch;
            continue;
        }
        if (/\s/.test(ch)) {
            if (current) out.push(current);
            current = "";
            continue;
        }
        current += ch;
    }
    if (current) out.push(current);
    return out;
}

function parseEntry(path: string): AppEntry | null {
    let text: string;
    try {
        text = readFileSync(path, "utf8");
    } catch {
        return null;
    }
    // Only the [Desktop Entry] group describes launching the app.
    const group = text.split(/^\[/m).find((chunk) => chunk.startsWith("Desktop Entry]"));
    if (!group) return null;
    const field = (key: string): string | null => {
        const match = group.match(new RegExp(`^${key}=(.*)$`, "m"));
        return match ? match[1].trim() : null;
    };
    if ((field("Type") ?? "Application") !== "Application") return null;
    if (field("NoDisplay") === "true" || field("Hidden") === "true") return null;
    const execRaw = field("Exec");
    const name = field("Name");
    if (!execRaw || !name) return null;
    const tokens = tokenizeExec(execRaw).filter((token) => !/^%[fFuUdDnNickvm]$/.test(token));
    const [binary, ...args] = tokens;
    if (!binary) return null;
    return {
        id: basename(path, ".desktop"),
        name,
        exec: binary,
        args,
        keywords: (field("Keywords") ?? "").split(";").map((k) => k.trim().toLowerCase()).filter(Boolean),
        categories: (field("Categories") ?? "").split(";").map((c) => c.trim()).filter(Boolean),
        terminal: field("Terminal") === "true",
    };
}

function scan(): AppEntry[] {
    const seen = new Map<string, AppEntry>();
    for (const dir of DESKTOP_DIRS) {
        let files: string[];
        try {
            files = readdirSync(dir).filter((f) => f.endsWith(".desktop"));
        } catch {
            continue;
        }
        for (const file of files) {
            const entry = parseEntry(join(dir, file));
            if (!entry) continue;
            const key = entry.name.toLowerCase();
            if (!seen.has(key)) seen.set(key, entry);
        }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** All launchable apps, cached for a few hours so listings stay instant. */
export function loadApps(force = false): AppEntry[] {
    if (!force) {
        try {
            const stat = statSync(CACHE);
            if (Date.now() - stat.mtimeMs < CACHE_MS) {
                const cached = JSON.parse(readFileSync(CACHE, "utf8")) as AppEntry[];
                if (Array.isArray(cached) && cached.length) return cached;
            }
        } catch { /* rebuild */ }
    }
    const apps = scan();
    try {
        mkdirSync(DATA_DIR, { recursive: true });
        writeFileSync(CACHE, JSON.stringify(apps, null, 1));
    } catch { /* cache is optional */ }
    return apps;
}

function normalize(s: string): string {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Consonant skeleton: what a name sounds like once vowel guesses are dropped. */
function soundKey(s: string): string {
    return s
        .replace(/[aeiouy]/g, "")
        .replace(/[kgq]/g, "c")
        .replace(/(.)\1+/g, "$1");
}

function editDistance(a: string, b: string): number {
    if (Math.abs(a.length - b.length) > 3) return 99;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let last = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = prev[j];
            prev[j] = Math.min(
                prev[j] + 1,
                prev[j - 1] + 1,
                last + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
            last = tmp;
        }
    }
    return prev[b.length];
}

/** Spoken names people actually use, mapped to desktop-entry names. */
const ALIASES: Record<string, string[]> = {
    browser: ["firefox", "google chrome", "chromium", "brave"],
    chrome: ["google chrome", "chromium"],
    internet: ["firefox", "google chrome"],
    files: ["files", "nautilus", "dolphin", "thunar"],
    filemanager: ["files", "nautilus", "dolphin", "thunar"],
    folder: ["files", "nautilus"],
    terminal: ["terminal", "konsole", "alacritty", "kitty", "gnome terminal", "xterm"],
    console: ["terminal", "konsole"],
    editor: ["code", "visual studio code", "gedit", "text editor", "kate"],
    code: ["visual studio code", "code"],
    vscode: ["visual studio code", "code"],
    music: ["spotify", "rhythmbox", "lollypop"],
    video: ["vlc", "mpv", "totem"],
    player: ["vlc", "mpv"],
    calculator: ["gnome calculator", "kcalc", "galculator"],
    settings: ["settings", "system settings", "gnome control center"],
    photos: ["shotwell", "eog", "image viewer"],
    mail: ["thunderbird", "evolution", "geary"],
};

function score(app: AppEntry, query: string): number {
    const q = query.toLowerCase().trim();
    const qn = normalize(q);
    if (!qn) return 0;
    const name = app.name.toLowerCase();
    const nameN = normalize(app.name);
    const idN = normalize(app.id);
    if (name === q) return 100;
    if (nameN === qn) return 96;
    if (idN === qn) return 94;
    if (name.startsWith(q)) return 88;
    if (nameN.startsWith(qn)) return 84;
    if (app.keywords.some((k) => k === q || normalize(k) === qn)) return 80;
    if (app.id.toLowerCase() === q || app.exec.toLowerCase() === q) return 78;
    if (name.includes(q)) return 70;
    if (nameN.includes(qn)) return 66;
    if (app.keywords.some((k) => qn.length > 2 && normalize(k).includes(qn))) return 60;
    const distance = editDistance(nameN, qn);
    if (qn.length >= 4 && distance <= 2) return 54 - distance * 4;
    // Speech recognition hears "Brave" as "Braille": same consonants once the vowel
    // guess is dropped. Only a near-identical skeleton counts, and only as a last resort.
    const qk = soundKey(qn);
    const nk = soundKey(nameN);
    if (qk.length >= 3 && nk.length >= 3 && qk[0] === nk[0] && Math.abs(qk.length - nk.length) <= 1 && editDistance(qk, nk) <= 1) return 50;
    // Compare against each word as well: "Brave Web Browser" is three names, and the
    // spoken word only has to sound like one of them. The guards matter: without them
    // "documents" matches Document Viewer and "notes" matches Fonts.
    const words = app.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (qk.length >= 3 && words.some((w) => {
        const wk = soundKey(w);
        if (wk.length < 3 || wk[0] !== qk[0]) return false;
        if (Math.abs(wk.length - qk.length) > 1) return false;
        // "documents" is just the plural of "document", not a different name.
        if (wk.length !== qk.length && (wk.startsWith(qk) || qk.startsWith(wk) || wk.endsWith(qk) || qk.endsWith(wk))) return false;
        return editDistance(wk, qk) <= 1;
    })) return 50;
    return 0;
}

/** Best installed app for a spoken name, or null. */
export function findApp(query: string, apps = loadApps()): AppEntry | null {
    const raw = query.trim();
    if (!raw) return null;
    const aliasKey = normalize(raw);
    const aliasNames = ALIASES[aliasKey];
    if (aliasNames) {
        for (const alias of aliasNames) {
            const hit = apps.find((app) => normalize(app.name) === normalize(alias) || normalize(app.id) === normalize(alias));
            if (hit) return hit;
        }
    }
    let best: { app: AppEntry; score: number } | null = null;
    for (const app of apps) {
        const s = score(app, raw);
        if (!s) continue;
        if (!best || s > best.score) best = { app, score: s };
    }
    if (best && best.score >= 50) return best.app;

    // "Braille browser" is one misheard word plus a generic noun.
    const trimmed = raw.replace(/\s+(?:web\s+)?(?:browser|app|application|program|window)s?$/i, "").trim();
    if (trimmed && trimmed !== raw) {
        const hit = findApp(trimmed, apps);
        if (hit) return hit;
    }
    // "braille braiser": one of the words is enough. Alias words ("video") are too
    // broad to guess from, so they are skipped. Single words never re-enter this.
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length > 1) {
        for (const word of words) {
            if (word.length < 5 || ALIASES[normalize(word)]) continue;
            const hit = findApp(word, apps);
            if (hit) return hit;
        }
    }
    return null;
}

export function searchApps(query: string, limit = 20, apps = loadApps()): AppEntry[] {
    const q = query.trim();
    if (!q) return apps.slice(0, limit);
    return apps
        .map((app) => ({ app, s: score(app, q) }))
        .filter((entry) => entry.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((entry) => entry.app);
}

function launchDetached(command: string, args: string[]): boolean {
    try {
        const child = spawn(command, args, { detached: true, stdio: "ignore" });
        if (!child.pid) return false;
        child.unref();
        return true;
    } catch {
        return false;
    }
}

/** Launch an installed app, preferring its desktop entry over a guessed binary. */
export function launchApp(app: AppEntry): boolean {
    if (app.exec.startsWith("/") ? existsSync(app.exec) : Bun.which(app.exec)) {
        if (launchDetached(app.exec, app.args)) return true;
    }
    // gtk-launch resolves the entry itself, including flatpak and snap wrappers.
    if (Bun.which("gtk-launch") && launchDetached("gtk-launch", [app.id])) return true;
    if (Bun.which("kioclient5") && launchDetached("kioclient5", ["exec", `${app.id}.desktop`])) return true;
    if (Bun.which("xdg-open") && launchDetached("xdg-open", [`${app.id}.desktop`])) return true;
    return false;
}

export function appNames(limit = 200): string[] {
    return loadApps().map((app) => app.name).slice(0, limit);
}
