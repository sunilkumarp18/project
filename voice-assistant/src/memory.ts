import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA_DIR, HOME, collapseHome, expandHome } from "./paths.ts";
import type { Config } from "./config.ts";

/** Necro's own notebook: kept on disk, read at every turn, never sent anywhere. */
export const MEMORY_FILE = join(DATA_DIR, "memory.json");

const MAX_PLACES = 300;
const MAX_FACTS = 200;
const MAX_JOURNAL = 150;
const MAX_ACTIVITY = 60;

export interface Place {
    /** Collapsed path, e.g. ~/workspace/reports */
    path: string;
    kind: "dir" | "file";
    /** "made" = Necro created it, "seen" = it was already there when Necro looked. */
    how: "made" | "seen";
    at: string;
    note?: string;
}

export interface Fact {
    text: string;
    at: string;
}

export interface JournalEntry {
    day: string;
    at: string;
    text: string;
}

export interface Memory {
    version: 1;
    places: Place[];
    facts: Fact[];
    journal: JournalEntry[];
    /** The last day the full look-around ran (YYYY-MM-DD). */
    lastLearned: string | null;
    /** ISO time of the last quick glance around the folders. */
    lastObserved: string | null;
    /** What Necro has been asked to do lately, newest first. */
    activity: Array<{ at: string; text: string }>;
}

function pad(n: number): string {
    return String(n).padStart(2, "0");
}

export function dayStamp(d = new Date()): string {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function clockStamp(d = new Date()): string {
    return `${dayStamp(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function emptyMemory(): Memory {
    return { version: 1, places: [], facts: [], journal: [], lastLearned: null, lastObserved: null, activity: [] };
}

export function loadMemory(): Memory {
    try {
        const raw = JSON.parse(readFileSync(MEMORY_FILE, "utf8")) as Partial<Memory>;
        return {
            version: 1,
            places: Array.isArray(raw.places) ? raw.places : [],
            facts: Array.isArray(raw.facts) ? raw.facts : [],
            journal: Array.isArray(raw.journal) ? raw.journal : [],
            lastLearned: typeof raw.lastLearned === "string" ? raw.lastLearned : null,
            lastObserved: typeof raw.lastObserved === "string" ? raw.lastObserved : null,
            activity: Array.isArray(raw.activity) ? raw.activity : [],
        };
    } catch {
        return emptyMemory();
    }
}

export function saveMemory(mem: Memory): void {
    try {
        mkdirSync(dirname(MEMORY_FILE), { recursive: true });
        writeFileSync(MEMORY_FILE, JSON.stringify(mem, null, 2) + "\n");
    } catch {
        /* a memory that cannot be saved must not break the assistant */
    }
}

/** Note a folder or file. Repeating a path just moves it to the front. */
export function rememberPlace(path: string, kind: "dir" | "file", how: "made" | "seen" = "made", note?: string): void {
    if (!path) return;
    const mem = loadMemory();
    const known = mem.places.find((p) => p.path === path);
    if (known) {
        known.kind = kind;
        known.at = clockStamp();
        if (how === "made") known.how = "made";
        if (note) known.note = note;
    } else {
        mem.places.unshift({ path, kind, how, at: clockStamp(), ...(note ? { note } : {}) });
        mem.places = mem.places.slice(0, MAX_PLACES);
    }
    saveMemory(mem);
}

/** Remember something in plain words ("the user calls their project folder nec"). */
export function rememberFact(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const mem = loadMemory();
    if (mem.facts.some((f) => f.text === clean)) return;
    mem.facts.unshift({ text: clean, at: clockStamp() });
    mem.facts = mem.facts.slice(0, MAX_FACTS);
    saveMemory(mem);
}

/** Drop a path from the notebook, and everything that lived inside it. */
export function forgetPlace(path: string): void {
    if (!path) return;
    const mem = loadMemory();
    const prefix = path.replace(/\/+$/, "") + "/";
    mem.places = mem.places.filter((p) => p.path !== path && !p.path.startsWith(prefix));
    saveMemory(mem);
}

/** Most recently touched places, newest first. */
export function recallPlaces(limit = 12, kind?: "dir" | "file"): Place[] {
    const places = loadMemory().places.filter((p) => !kind || p.kind === kind);
    return [...places].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

function spokenDay(day: string): string {
    const [y, m, d] = day.slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return day;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${d} ${months[m - 1] ?? ""}`.trim();
}

/**
 * A short block for the model's system prompt: what Necro has made and noticed,
 * so "put it in the folder I just made" has something to point at.
 */
export function memoryPrompt(limit = 10): string {
    const mem = loadMemory();
    const places = [...recallPlaces(MAX_PLACES)]
        .sort((a, b) => Number(b.how === "made") - Number(a.how === "made") || b.at.localeCompare(a.at))
        .slice(0, limit);
    const lines: string[] = ["WHAT YOU REMEMBER (your own notebook, kept on this laptop)"];
    if (!places.length) {
        lines.push("- Nothing yet. You have not made or noticed any folders or files.");
    } else {
        const dirs = places.filter((p) => p.kind === "dir");
        const files = places.filter((p) => p.kind === "file");
        for (const p of dirs.slice(0, 6)) {
            lines.push(`- folder ${p.path}/ — you ${p.how === "made" ? "made" : "saw"} it on ${spokenDay(p.at)}`);
        }
        for (const p of files.slice(0, 6)) {
            lines.push(`- file ${p.path} — you ${p.how === "made" ? "made" : "saw"} it on ${spokenDay(p.at)}`);
        }
    }
    for (const fact of mem.facts.slice(0, 6)) lines.push(`- ${fact.text}`);
    for (const a of mem.activity.slice(0, 3)) lines.push(`- recently: ${a.text}`);
    const last = mem.journal[0];
    if (last) lines.push(`- Your last daily look-around (${spokenDay(last.day)}): ${last.text}`);
    return lines.join("\n");
}

export interface LearnResult {
    day: string;
    text: string;
    newPlaces: number;
}

const SKIP = new Set([
    "node_modules", ".git", ".cache", "dist", "build", "target", "__pycache__", ".venv", "venv", ".next", ".wrangler",
]);

/** Folders the daily look-around reads: the write allowlist roots, collapsed to folders. */
function learnRoots(cfg: Config): string[] {
    const roots = cfg.policy.writeAllow
        .map((entry) => entry.replace(/\/\*\*$/, "").replace(/\/\*$/, ""))
        .map((entry) => expandHome(entry))
        .filter((entry) => {
            try {
                return entry.startsWith("/") && statSync(entry).isDirectory();
            } catch {
                return false;
            }
        });
    return [...new Set(roots)];
}

function walk(dir: string, depth: number, maxDepth: number, out: Array<{ path: string; kind: "dir" | "file" }>): void {
    if (depth > maxDepth) return;
    let entries: import("node:fs").Dirent[];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push({ path: abs, kind: "dir" });
            if (depth < maxDepth) walk(abs, depth + 1, maxDepth, out);
        } else if (entry.isFile()) {
            let size = 0;
            try {
                size = statSync(abs).size;
            } catch {
                continue;
            }
            if (size < 5 * 1024 * 1024) out.push({ path: abs, kind: "file" });
        }
    }
}

/**
 * The daily look-around: compare the authorised folders with the notebook and write
 * down whatever is new, so Necro learns its surroundings a little more each day.
 */
export function learnDaily(cfg: Config, maxDepth = 2): LearnResult {
    const roots = learnRoots(cfg);
    const known = new Set(loadMemory().places.map((p) => p.path));
    const found: Array<{ path: string; kind: "dir" | "file" }> = [];
    for (const root of roots) walk(root, 0, maxDepth, found);

    const fresh = found.filter((f) => !known.has(collapseHome(f.path)));
    for (const f of fresh) rememberPlace(collapseHome(f.path), f.kind, "seen");

    const where = roots.length ? roots.map((r) => collapseHome(r)).join(" and ") : "an authorised folder";
    const dirs = fresh.filter((f) => f.kind === "dir").length;
    const files = fresh.length - dirs;
    const count = (n: number, one: string, many: string) => `${n} new ${n === 1 ? one : many}`;
    const parts: string[] = [];
    if (dirs) parts.push(count(dirs, "folder", "folders"));
    if (files) parts.push(count(files, "file", "files"));
    const sample = fresh.slice(0, 6).map((f) => basename(f.path) + (f.kind === "dir" ? "/" : ""));
    const text = fresh.length
        ? `I found ${parts.join(" and ")} under ${where}: ${sample.join(", ")}${fresh.length > sample.length ? ", and more" : ""}.`
        : `Nothing new under ${where}.`;

    const mem = loadMemory();
    // Forget what is no longer there: a folder or file the user deleted.
    mem.places = mem.places.filter((p) => existsSync(expandHome(p.path)));
    mem.lastLearned = dayStamp();
    mem.lastObserved = new Date().toISOString();
    mem.journal.unshift({ day: dayStamp(), at: clockStamp(), text });
    mem.journal = mem.journal.slice(0, MAX_JOURNAL);
    saveMemory(mem);
    return { day: dayStamp(), text, newPlaces: fresh.length };
}

export interface ObserveResult {
    text: string;
    newPlaces: number;
    newDirs: number;
    forgotten: number;
}

/** The folders a quick glance reads: the write roots, plus one level of home. */
function quickRoots(cfg: Config): Array<{ dir: string; depth: number }> {
    const roots = learnRoots(cfg).map((dir) => ({ dir, depth: 1 }));
    try {
        for (const entry of readdirSync(HOME, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
            const abs = join(HOME, entry.name);
            if (roots.some((r) => abs === r.dir || abs.startsWith(r.dir + "/") || r.dir.startsWith(abs + "/"))) continue;
            roots.push({ dir: abs, depth: 0 });
        }
    } catch {
        /* an unreadable home folder is not fatal */
    }
    return roots;
}

/**
 * A quick, incremental look around: whatever the user has made since the last glance,
 * anywhere sane, without being asked. The full daily scan still runs for a summary.
 */
export function observe(cfg: Config): ObserveResult {
    const mem = loadMemory();
    const known = new Set(mem.places.map((p) => p.path));
    const found: Array<{ path: string; kind: "dir" | "file" }> = [];
    const visited = new Set<string>();
    for (const root of quickRoots(cfg)) {
        if (visited.has(root.dir)) continue;
        visited.add(root.dir);
        // The folder itself counts: a brand-new folder would otherwise only show up
        // through the files inside it.
        if (root.dir !== HOME) found.push({ path: root.dir, kind: "dir" });
        walk(root.dir, 0, root.depth, found);
    }

    const fresh = found.filter((f) => !known.has(collapseHome(f.path)));
    const now = clockStamp();
    for (const f of fresh) {
        mem.places.unshift({ path: collapseHome(f.path), kind: f.kind, how: "seen", at: now });
    }
    // A big folder tree must not push out the things Necro made itself.
    if (mem.places.length > MAX_PLACES) {
        const kept: Place[] = [];
        for (const p of mem.places) {
            if (kept.length >= MAX_PLACES && p.how === "seen") continue;
            kept.push(p);
        }
        mem.places = kept.slice(0, MAX_PLACES);
    }
    const before = mem.places.length;
    mem.places = mem.places.filter((p) => existsSync(expandHome(p.path)));
    const forgotten = before - mem.places.length;

    const newDirs = fresh.filter((f) => f.kind === "dir");
    let text = "";
    if (newDirs.length) {
        const names = newDirs.slice(0, 4).map((f) => basename(f.path));
        text = `I noticed ${newDirs.length} new folder${newDirs.length === 1 ? "" : "s"}: ${names.join(", ")}${newDirs.length > names.length ? ", and more" : ""}.`;
    } else if (fresh.length) {
        text = `I noticed ${fresh.length} new file${fresh.length === 1 ? "" : "s"}.`;
    }
    if (text) {
        mem.journal.unshift({ day: dayStamp(), at: now, text });
        mem.journal = mem.journal.slice(0, MAX_JOURNAL);
    }
    mem.lastObserved = new Date().toISOString();
    saveMemory(mem);
    return { text, newPlaces: fresh.length, newDirs: newDirs.length, forgotten };
}

/** Things a user says about themselves, which are worth keeping without being asked. */
const SELF_STATEMENTS: RegExp[] = [
    /^i(?:'m| am)?\s+(?:working on|building|making|learning|studying)\b/i,
    /^i\s+(?:prefer|like|love|hate|use|always|usually|never)\b/i,
    /^my\s+(?:name|project|job|work|folder|notes|documents?|files?|laptop|machine|computer|editor|browser|phone)\b/i,
    /^call\s+(?:me|it|my\s+\w+)\b/i,
    /^(?:please\s+)?(?:remember|note)\s+that\b/i,
];

/** Absolute or ~ paths a sentence mentions. */
function mentionedPaths(text: string): string[] {
    const hits = text.match(/~\/[^\s,;:!?"'()]+|\/home\/[^\s,;:!?"'()]+/g) ?? [];
    return [...new Set(hits.map((p) => p.replace(/[.!?]+$/, "")))];
}

/**
 * Learn from one exchange, unprompted: a preference the user states, a folder they
 * mention, and a line of what was asked. Runs for every turn, so nothing has to be
 * marked "remember this".
 */
export function learnFromTurn(said: string, answer = ""): void {
    const text = said.trim();
    if (!text) return;
    const mem = loadMemory();
    let changed = false;

    for (const re of SELF_STATEMENTS) {
        if (!re.test(text)) continue;
        const fact = `The user said: "${text.replace(/\s+/g, " ").slice(0, 200)}"`;
        if (!mem.facts.some((f) => f.text === fact)) {
            mem.facts.unshift({ text: fact, at: clockStamp() });
            changed = true;
        }
        break;
    }

    for (const raw of mentionedPaths(text)) {
        const abs = expandHome(raw);
        if (!existsSync(abs)) continue;
        const rel = collapseHome(abs);
        if (mem.places.some((p) => p.path === rel)) continue;
        mem.places.unshift({
            path: rel,
            kind: statSync(abs).isDirectory() ? "dir" : "file",
            how: "seen",
            at: clockStamp(),
        });
        changed = true;
    }

    const line = (answer.trim() ? `${text} → ${answer.trim().split(/(?<=[.!?])\s/)[0]}` : text).slice(0, 240);
    if (!mem.activity.some((a) => a.text === line)) {
        mem.activity.unshift({ at: clockStamp(), text: line });
        changed = true;
    }

    if (!changed) return;
    mem.facts = mem.facts.slice(0, MAX_FACTS);
    mem.places = mem.places.slice(0, MAX_PLACES);
    mem.activity = mem.activity.slice(0, MAX_ACTIVITY);
    saveMemory(mem);
}

const OBSERVE_MS = 120_000;
let lastCheck = 0;

/**
 * Called constantly and kept cheap: a full look-around once a day, and a quick glance
 * every couple of minutes so new folders and files are picked up on their own.
 */
export function learnIfDue(cfg: Config): LearnResult | null {
    const now = Date.now();
    if (now - lastCheck < 30_000) return null;
    lastCheck = now;
    const mem = loadMemory();
    if (mem.lastLearned !== dayStamp()) return learnDaily(cfg);
    const last = mem.lastObserved ? Date.parse(mem.lastObserved) : 0;
    if (Number.isFinite(last) && now - last < OBSERVE_MS) return null;
    const seen = observe(cfg);
    if (!seen.newPlaces) return null;
    return { day: dayStamp(), text: seen.text, newPlaces: seen.newPlaces };
}

/** Plain-text view of the notebook, for `nec memory`. */
export function memoryReport(): string {
    const mem = loadMemory();
    const lines: string[] = [];
    lines.push(`memory     ${MEMORY_FILE}`);
    lines.push(`last look  ${mem.lastLearned ?? "never"}`);
    const glanced = mem.lastObserved ? Date.parse(mem.lastObserved) : NaN;
    lines.push(`last glance ${Number.isFinite(glanced) ? clockStamp(new Date(glanced)) : "never"}`);
    lines.push(`places     ${mem.places.length}`);
    lines.push(`facts      ${mem.facts.length}`);
    lines.push(`journal    ${mem.journal.length}`);
    lines.push("");
    lines.push("folders and files I made:");
    const made = mem.places.filter((p) => p.how === "made").slice(0, 12);
    if (!made.length) lines.push("  (none yet)");
    for (const p of made) lines.push(`  ${p.path}${p.kind === "dir" ? "/" : ""}   ${p.at}`);
    const seen = mem.places.filter((p) => p.how === "seen").slice(0, 8);
    if (seen.length) {
        lines.push("");
        lines.push("recently noticed:");
        for (const p of seen) lines.push(`  ${p.path}${p.kind === "dir" ? "/" : ""}   ${p.at}`);
    }
    if (mem.facts.length) {
        lines.push("");
        lines.push("things I picked up on my own:");
        for (const f of mem.facts.slice(0, 10)) lines.push(`  ${f.text}   (${f.at})`);
    }
    if (mem.activity.length) {
        lines.push("");
        lines.push("what I have been doing:");
        for (const a of mem.activity.slice(0, 8)) lines.push(`  ${a.at}  ${a.text}`);
    }
    if (mem.journal.length) {
        lines.push("");
        lines.push("daily notes:");
        for (const j of mem.journal.slice(0, 7)) lines.push(`  ${j.day}  ${j.text}`);
    }
    return lines.join("\n");
}

