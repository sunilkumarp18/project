import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA_DIR, collapseHome, expandHome } from "./paths.ts";
import type { Config } from "./config.ts";

/** Necro's own notebook: kept on disk, read at every turn, never sent anywhere. */
export const MEMORY_FILE = join(DATA_DIR, "memory.json");

const MAX_PLACES = 300;
const MAX_FACTS = 200;
const MAX_JOURNAL = 150;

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
    /** The last day the daily look-around ran (YYYY-MM-DD). */
    lastLearned: string | null;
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
    return { version: 1, places: [], facts: [], journal: [], lastLearned: null };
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
    mem.journal.unshift({ day: dayStamp(), at: clockStamp(), text });
    mem.journal = mem.journal.slice(0, MAX_JOURNAL);
    saveMemory(mem);
    return { day: dayStamp(), text, newPlaces: fresh.length };
}

let lastCheck = 0;

/** Run the daily look-around at most once a day (checked at most once a minute). */
export function learnIfDue(cfg: Config): LearnResult | null {
    const now = Date.now();
    if (now - lastCheck < 60_000) return null;
    lastCheck = now;
    if (loadMemory().lastLearned === dayStamp()) return null;
    return learnDaily(cfg);
}

/** Plain-text view of the notebook, for `nec memory`. */
export function memoryReport(): string {
    const mem = loadMemory();
    const lines: string[] = [];
    lines.push(`memory     ${MEMORY_FILE}`);
    lines.push(`last look  ${mem.lastLearned ?? "never"}`);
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
        lines.push("things I was told to remember:");
        for (const f of mem.facts.slice(0, 10)) lines.push(`  ${f.text}   (${f.at})`);
    }
    if (mem.journal.length) {
        lines.push("");
        lines.push("daily notes:");
        for (const j of mem.journal.slice(0, 7)) lines.push(`  ${j.day}  ${j.text}`);
    }
    return lines.join("\n");
}

