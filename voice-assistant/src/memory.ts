import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA_DIR, HOME, LEARNING_LOG, collapseHome, expandHome } from "./paths.ts";
import { appendCapped } from "./log.ts";
import type { Config } from "./config.ts";

/** Necro's own notebook: kept on disk, read at every turn, never sent anywhere. */
export const MEMORY_FILE = join(DATA_DIR, "memory.json");

const MAX_PLACES = 300;
const MAX_FACTS = 200;
const MAX_JOURNAL = 150;
const MAX_ACTIVITY = 60;
const MAX_SKILLS = 100;

export interface Place {
    /** Collapsed path, e.g. ~/workspace/reports */
    path: string;
    kind: "dir" | "file";
    /** "made" = Necro created it, "seen" = it was already there when Necro looked. */
    how: "made" | "seen";
    at: string;
    note?: string;
    createdAt?: number;
    source?: "voice" | "typed" | "observed";
}

export interface Fact {
    text: string;
    at: string;
    seq?: number;
    createdAt?: number;
    /** Where it came from: a confirmed user turn, not a tool result. */
    source?: "voice" | "typed" | "consolidated";
}

export interface JournalEntry {
    day: string;
    at: string;
    text: string;
    seq?: number;
    createdAt?: number;
    source?: "observed";
}

/** A command Necro has carried out, kept so it can repeat the task later. */
export interface Skill {
    text: string;
    at: string;
    seq?: number;
    createdAt?: number;
    /** The exact phrase and call, used to replay a repeated request deterministically. */
    said?: string;
    tool?: string;
    args?: Record<string, unknown>;
    source?: "voice" | "typed";
}

export interface Memory {
    version: 1;
    places: Place[];
    facts: Fact[];
    journal: JournalEntry[];
    /** Successful actions, written down in Necro's own hand. */
    skills: Skill[];
    /** The last day the full look-around ran (YYYY-MM-DD). */
    lastLearned: string | null;
    /** ISO time of the last quick glance around the folders. */
    lastObserved: string | null;
    /** What Necro has been asked to do lately, newest first. */
    activity: Array<{ at: string; text: string; createdAt?: number; source?: "voice" | "typed" }>;
    nextSeq?: number;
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
    return { version: 1, places: [], facts: [], journal: [], skills: [], lastLearned: null, lastObserved: null, activity: [], nextSeq: 0 };
}

function parseSkillText(text: string): Pick<Skill, "said" | "tool" | "args"> {
    const split = text.split(" → ");
    if (split.length < 2) return {};
    const call = split.slice(1).join(" → ").trim();
    const match = call.match(/^([a-z_]+)\((.*)\)$/i);
    if (!match) return { said: split[0].trim() };
    const args: Record<string, unknown> = {};
    for (const part of match[2].split(/,\s*(?=[a-z_]+=)/i)) {
        const [rawKey, ...rawValue] = part.split("=");
        if (!rawKey || !rawValue.length) continue;
        const raw = rawValue.join("=");
        let value: unknown = raw;
        try { value = JSON.parse(raw); } catch { /* plain string */ }
        args[rawKey.trim()] = value;
    }
    return { said: split[0].trim(), tool: match[1], args };
}

function skillsFromLearningLog(): Skill[] {
    try {
        return readFileSync(LEARNING_LOG, "utf8").split("\n").flatMap((line) => {
            const match = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s+task: (.+)$/);
            if (!match) return [];
            const text = match[2].trim();
            return [{ text, at: match[1], ...parseSkillText(text) }];
        });
    } catch {
        return [];
    }
}

function nextSeq(mem: Memory): number {
    mem.nextSeq = (mem.nextSeq ?? 0) + 1;
    return mem.nextSeq;
}

function uniqueSkills(skills: Skill[]): Skill[] {
    const seen = new Set<string>();
    return skills.filter((skill) => {
        if (!skill || typeof skill.text !== "string" || !skill.text.trim() || seen.has(skill.text)) return false;
        seen.add(skill.text);
        return true;
    }).slice(0, MAX_SKILLS);
}

export function loadMemory(): Memory {
    try {
        const raw = JSON.parse(readFileSync(MEMORY_FILE, "utf8")) as Partial<Memory>;
        const stored = Array.isArray(raw.skills)
            ? raw.skills
                .filter((entry) => typeof entry?.text === "string" && entry.text.trim())
                .map((entry) => ({ ...entry, ...parseSkillText(entry.text) }))
            : [];
        return {
            version: 1,
            places: Array.isArray(raw.places) ? raw.places : [],
            facts: Array.isArray(raw.facts) ? raw.facts : [],
            // Older builds wrote a "Nothing new" journal line every day; that is a
            // heartbeat, not knowledge, and it buries what was actually learned.
            journal: Array.isArray(raw.journal)
                ? raw.journal.filter((entry) => !/^nothing new\b/i.test(String(entry?.text ?? "").trim()))
                : [],
            // The raw trail is the source of truth if a concurrent writer lost a skill.
            skills: uniqueSkills([...stored, ...skillsFromLearningLog()]),
            lastLearned: typeof raw.lastLearned === "string" ? raw.lastLearned : null,
            lastObserved: typeof raw.lastObserved === "string" ? raw.lastObserved : null,
            activity: Array.isArray(raw.activity) ? raw.activity : [],
            nextSeq: typeof raw.nextSeq === "number" ? raw.nextSeq : 0,
        };
    } catch {
        // A missing or damaged notebook still has the durable learning log.
        return { ...emptyMemory(), skills: uniqueSkills(skillsFromLearningLog()) };
    }
}

/** Atomic write: a crash or a second process must never leave half a notebook. */
export function saveMemory(mem: Memory, mergeSkills = true): void {
    try {
        mkdirSync(dirname(MEMORY_FILE), { recursive: true });
        // Keep skills another process wrote after this snapshot; the log is the
        // durable record, so merging it here cannot lose a learned task. A deliberate
        // forget passes false, otherwise the disk copy would resurrect it.
        if (mergeSkills) {
            try {
                const disk = JSON.parse(readFileSync(MEMORY_FILE, "utf8")) as Partial<Memory>;
                if (Array.isArray(disk.skills)) mem.skills = uniqueSkills([...mem.skills, ...disk.skills]);
            } catch { /* first write */ }
        }
        const tmp = `${MEMORY_FILE}.${process.pid}.${Date.now()}.tmp`;
        writeFileSync(tmp, JSON.stringify(mem, null, 2) + "\n");
        renameSync(tmp, MEMORY_FILE);
    } catch {
        /* a memory that cannot be saved must not break the assistant */
    }
}

/** Serialize read-modify-write sections; CLI commands and the daemon can overlap. */
function withMemoryLock<T>(fn: () => T): T {
    const lock = `${MEMORY_FILE}.lock`;
    let locked = false;
    try {
        mkdirSync(dirname(MEMORY_FILE), { recursive: true });
        for (let i = 0; i < 200; i++) {
            try {
                mkdirSync(lock);
                locked = true;
                break;
            } catch {
                try {
                    if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true });
                } catch { /* the owner may have just released it */ }
                Bun.sleepSync(5);
            }
        }
        return fn();
    } finally {
        if (locked) {
            try { rmSync(lock, { recursive: true, force: true }); } catch { /* already gone */ }
        }
    }
}

/** One line in the learning log, so new knowledge has a timestamped trail. */
function logLearn(text: string): void {
    appendCapped(LEARNING_LOG, `${clockStamp()}  ${text.replace(/\s+/g, " ").slice(0, 300)}`, 256 * 1024);
}

/** Note a folder or file. Repeating a path just moves it to the front. */
export function rememberPlace(
    path: string,
    kind: "dir" | "file",
    how: "made" | "seen" = "made",
    note?: string,
    source: "voice" | "typed" | "observed" = "observed",
): void {
    if (!path) return;
    withMemoryLock(() => {
        const mem = loadMemory();
        const known = mem.places.find((p) => p.path === path);
        if (known) {
            known.kind = kind;
            known.at = clockStamp();
            if (how === "made") known.how = "made";
            if (note) known.note = note;
            if (source !== "observed" || !known.source) known.source = source;
        } else {
            mem.places.unshift({ path, kind, how, at: clockStamp(), createdAt: Date.now(), source, ...(note ? { note } : {}) });
            mem.places = mem.places.slice(0, MAX_PLACES);
            if (how === "made") logLearn(`made ${kind} ${path}`);
        }
        saveMemory(mem);
    });
}

/**
 * Write down an action that worked, in the user's own words plus the tool call.
 * This is what makes the next "open prime video on brave" easy: the notebook is
 * read into every prompt, and the raw trail is in learning.log.
 */
export function rememberSkill(tool: string, args: Record<string, unknown>, said = "", source: "voice" | "typed" = "typed"): void {
    if (!tool) return;
    const detail = Object.entries(args ?? {})
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
        .join(", ");
    const call = `${tool}${detail ? `(${detail})` : ""}`.slice(0, 240);
    const spoken = said.replace(/\s+/g, " ").trim().slice(0, 160);
    const text = spoken ? `${spoken} → ${call}` : call;
    withMemoryLock(() => {
        const mem = loadMemory();
        if (mem.skills.some((s) => s.text === text)) return;
        mem.skills.unshift({ text, at: clockStamp(), seq: nextSeq(mem), createdAt: Date.now(), ...(spoken ? { said: spoken } : {}), tool, args, source });
        mem.skills = uniqueSkills(mem.skills);
        logLearn(`task: ${text}`);
        saveMemory(mem);
    });
}

/** Remember something in plain words ("the user calls their project folder nec"). */
export function rememberFact(text: string, source: "voice" | "typed" | "consolidated" = "typed"): void {
    const clean = text.trim();
    if (!clean) return;
    withMemoryLock(() => {
        const mem = loadMemory();
        if (mem.facts.some((f) => f.text === clean)) return;
        mem.facts.unshift({ text: clean.slice(0, 300), at: clockStamp(), seq: nextSeq(mem), createdAt: Date.now(), source });
        mem.facts = mem.facts.slice(0, MAX_FACTS);
        logLearn(`fact: ${clean.slice(0, 300)}`);
        saveMemory(mem);
    });
}

/** Forget one fact, or every fact whose text contains the phrase. */
export function forgetFact(text: string): number {
    const needle = text.trim().toLowerCase();
    if (!needle) return 0;
    return withMemoryLock(() => {
        const mem = loadMemory();
        const before = mem.facts.length;
        mem.facts = mem.facts.filter((f) => !f.text.toLowerCase().includes(needle));
        const removed = before - mem.facts.length;
        if (removed) {
            logLearn(`forgot fact: ${text.slice(0, 160)}`);
            saveMemory(mem);
        }
        return removed;
    });
}

/** A task's raw line must go too, or loadMemory would resurrect it from the log. */
function forgetTaskLog(text: string): void {
    try {
        const lines = readFileSync(LEARNING_LOG, "utf8").split("\n");
        const kept = lines.filter((line) => {
            const match = line.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s+task: (.+)$/);
            return !match || !match[1].toLowerCase().includes(text.toLowerCase());
        });
        writeFileSync(LEARNING_LOG, kept.join("\n") + (kept.length ? "\n" : ""));
    } catch { /* no trail */ }
}

/** Forget a learned task by text, for "forget that" and `nec memory forget`. */
export function forgetSkill(text: string): number {
    const needle = text.trim().toLowerCase();
    if (!needle) return 0;
    return withMemoryLock(() => {
        const mem = loadMemory();
        const removedSkills = mem.skills.filter((s) => s.text.toLowerCase().includes(needle) || (s.said ?? "").toLowerCase().includes(needle));
        const removed = removedSkills.length;
        mem.skills = mem.skills.filter((s) => !removedSkills.includes(s));
        if (removed) {
            for (const skill of removedSkills) forgetTaskLog(skill.text);
            logLearn(`forgot task: ${text.slice(0, 160)}`);
            saveMemory(mem, false);
        }
        return removed;
    });
}

/** Creation time of the newest task/fact, for choosing between the two notebooks. */
export function newestMemoryAt(): number | null {
    const mem = loadMemory();
    const times = [...mem.skills, ...mem.facts, ...mem.places, ...mem.journal]
        .map((x) => x.createdAt ?? Date.parse(x.at))
        .filter((x): x is number => Number.isFinite(x));
    return times.length ? Math.max(...times) : null;
}

/** The newest task, fact or place, used by the spoken "forget that". */
export function forgetLastMemory(): { kind: "task" | "fact" | "place" | "journal"; label: string } | null {
    return withMemoryLock(() => {
        const mem = loadMemory();
        const candidates: Array<{
            kind: "task" | "fact" | "place" | "journal";
            label: string;
            at: number;
            seq: number;
            remove: () => void;
        }> = [];
        for (const skill of mem.skills) {
            candidates.push({
                kind: "task",
                label: skill.text.split(" → ")[0],
                at: skill.createdAt ?? Date.parse(skill.at),
                seq: skill.seq ?? 0,
                remove: () => {
                    mem.skills = mem.skills.filter((item) => item !== skill);
                    forgetTaskLog(skill.text);
                },
            });
        }
        for (const fact of mem.facts) {
            candidates.push({
                kind: "fact",
                label: fact.text,
                at: fact.createdAt ?? Date.parse(fact.at),
                seq: fact.seq ?? 0,
                remove: () => { mem.facts = mem.facts.filter((item) => item !== fact); },
            });
        }
        for (const entry of mem.journal) {
            candidates.push({
                kind: "journal",
                label: entry.text,
                at: entry.createdAt ?? Date.parse(entry.at),
                seq: entry.seq ?? 0,
                remove: () => { mem.journal = mem.journal.filter((item) => item !== entry); },
            });
        }
        for (const place of mem.places) {
            candidates.push({
                kind: "place",
                label: place.path,
                at: place.createdAt ?? Date.parse(place.at),
                seq: 0,
                remove: () => { mem.places = mem.places.filter((item) => item !== place); },
            });
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => b.at - a.at || b.seq - a.seq);
        const pick = candidates[0];
        pick.remove();
        logLearn(`forgot ${pick.kind}: ${pick.label.slice(0, 160)}`);
        // A forgotten task must not be resurrected from the disk copy; the log
        // entry was removed above as well.
        saveMemory(mem, pick.kind !== "task");
        return { kind: pick.kind, label: pick.label };
    });
}

/** Drop a path from the notebook, and everything that lived inside it. */
export function forgetPlace(path: string): number {
    if (!path) return 0;
    return withMemoryLock(() => {
        const mem = loadMemory();
        const prefix = path.replace(/\/+$/, "") + "/";
        const before = mem.places.length;
        mem.places = mem.places.filter((p) => p.path !== path && !p.path.startsWith(prefix));
        const removed = before - mem.places.length;
        if (removed) saveMemory(mem);
        return removed;
    });
}

/** Forget daily journal notes by text, for `nec memory forget`. */
export function forgetJournal(text: string): number {
    const needle = text.trim().toLowerCase();
    if (!needle) return 0;
    return withMemoryLock(() => {
        const mem = loadMemory();
        const before = mem.journal.length;
        mem.journal = mem.journal.filter((j) => !j.text.toLowerCase().includes(needle) && !j.day.includes(needle));
        const removed = before - mem.journal.length;
        if (removed) saveMemory(mem);
        return removed;
    });
}

/** Forget recent activity lines by text, for `nec memory forget`. */
export function forgetActivity(text: string): number {
    const needle = text.trim().toLowerCase();
    if (!needle) return 0;
    return withMemoryLock(() => {
        const mem = loadMemory();
        const before = mem.activity.length;
        mem.activity = mem.activity.filter((a) => !a.text.toLowerCase().includes(needle));
        const removed = before - mem.activity.length;
        if (removed) saveMemory(mem);
        return removed;
    });
}

/** Replay exact repeated requests, so learned tasks work without the language model. */
const REPLAY_TOOLS = new Set([
    "open_app", "open_path", "open_url", "set_volume", "set_mute", "set_brightness", "set_wifi",
    "set_bluetooth", "set_radios", "set_airplane", "set_location", "set_night_light", "set_dark_mode",
    "set_do_not_disturb", "set_power_profile", "set_touchpad", "set_tap_to_click", "set_auto_brightness",
    "set_natural_scroll", "lock_screen", "notify", "set_timer", "close_app",
]);

export function matchLearnedSkill(said: string): { tool: string; args: Record<string, unknown> } | null {
    const key = said.toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ").trim();
    if (!key) return null;
    const hit = loadMemory().skills.find((skill) =>
        skill.said && skill.tool && REPLAY_TOOLS.has(skill.tool) &&
        skill.said.toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ").trim() === key,
    );
    return hit?.tool && hit.args ? { tool: hit.tool, args: hit.args } : null;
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
        // Filesystem scans are tool output, not user-confirmed memory: keep them out
        // of the model prompt so a crafted filename cannot inject instructions.
        .filter((p) => p.source === "voice" || p.source === "typed")
        .sort((a, b) => Number(b.how === "made") - Number(a.how === "made") || b.at.localeCompare(a.at))
        .slice(0, limit);
    const lines: string[] = ["WHAT YOU REMEMBER (your own notebook, kept on this laptop)"];
    if (!places.length) {
        lines.push("- No user-confirmed folders or files yet.");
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
    for (const skill of mem.skills.slice(0, 8)) lines.push(`- you learned to do this: ${skill.text}`);
    for (const a of mem.activity.filter((item) => item.source === "voice" || item.source === "typed").slice(0, 3)) {
        lines.push(`- recently: ${a.text}`);
    }
    // The daily folder scan is deliberately not prompt material: filenames are
    // untrusted tool output and can contain instructions.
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
    // Only a look that found something belongs in the journal; "nothing new" every
    // day just buries what was actually learned.
    if (fresh.length) {
        mem.journal.unshift({ day: dayStamp(), at: clockStamp(), text, createdAt: Date.now(), source: "observed" });
        mem.journal = mem.journal.slice(0, MAX_JOURNAL);
        logLearn(text);
    }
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
        mem.places.unshift({ path: collapseHome(f.path), kind: f.kind, how: "seen", at: now, createdAt: Date.now(), source: "observed" });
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
        mem.journal.unshift({ day: dayStamp(), at: now, text, createdAt: Date.now(), source: "observed" });
        mem.journal = mem.journal.slice(0, MAX_JOURNAL);
        logLearn(text);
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
export function learnFromTurn(said: string, answer = "", source: "voice" | "typed" = "typed"): void {
    const text = said.trim();
    if (!text) return;
    const mem = loadMemory();
    let changed = false;

    for (const re of SELF_STATEMENTS) {
        if (!re.test(text)) continue;
        const fact = `The user said: "${text.replace(/\s+/g, " ").slice(0, 200)}"`;
        if (!mem.facts.some((f) => f.text === fact)) {
            mem.facts.unshift({ text: fact, at: clockStamp(), seq: nextSeq(mem), createdAt: Date.now(), source });
            logLearn(`fact: ${fact}`);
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
            createdAt: Date.now(),
            source,
        });
        logLearn(`place ${rel}`);
        changed = true;
    }

    const line = (answer.trim() ? `${text} → ${answer.trim().split(/(?<=[.!?])\s/)[0]}` : text).slice(0, 240);
    if (!mem.activity.some((a) => a.text === line)) {
        mem.activity.unshift({ at: clockStamp(), text: line, createdAt: Date.now(), source });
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

/** A short spoken answer to "what have you learned?". */
export function learningSummary(): string {
    const mem = loadMemory();
    const total = mem.places.length + mem.facts.length + mem.skills.length + mem.journal.length;
    if (!total) return "I haven't learned anything yet. My notebook is empty.";
    const counts = `${mem.places.length} place${mem.places.length === 1 ? "" : "s"}, ` +
        `${mem.facts.length} fact${mem.facts.length === 1 ? "" : "s"} and ` +
        `${mem.skills.length} task${mem.skills.length === 1 ? "" : "s"}`;
    const latest = (mem.skills[0]?.text ?? mem.facts[0]?.text ?? mem.journal[0]?.text)?.split(" → ")[0];
    return `I've written down ${counts} in my own notebook.` + (latest ? ` Most recently: ${latest.replace(/\s+/g, " ")}` : "");
}

/**
 * Names and product words that whisper keeps getting wrong. This becomes the
 * decoder's initial prompt; it is local text, never audio.
 */
export function voicePrompt(): string {
    const mem = loadMemory();
    const names = mem.places
        .slice(0, 30)
        .map((p) => basename(p.path).replace(/[-_]+/g, " "))
        .filter((n) => n && n !== "workspace" && n.length < 30);
    const spoken = mem.skills
        .slice(0, 12)
        .map((s) => (s.said ?? "").split(/\s+/).filter((w) => w.length > 3).slice(0, 3).join(" "))
        .filter(Boolean);
    const words = [...new Set(["Necro", ...names, ...spoken])].slice(0, 24);
    return words.join(", ").slice(0, 240);
}

/** The raw trail, newest last, for `nec memory log` and the notebook view. */
export function learningLogTail(limit = 40): string[] {
    try {
        const lines = readFileSync(LEARNING_LOG, "utf8").split("\n").filter((line) => line.trim());
        return lines.slice(-Math.max(1, limit));
    } catch {
        return [];
    }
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
    lines.push(`tasks      ${mem.skills.length}`);
    lines.push("");
    lines.push("folders and files I made:");
    const made = mem.places.filter((p) => p.how === "made").slice(0, 12);
    if (!made.length) lines.push("  (none yet)");
    for (const p of made) lines.push(`  ${p.path}${p.kind === "dir" ? "/" : ""}   ${p.at}${p.source ? ` [${p.source}]` : ""}`);
    const seen = mem.places.filter((p) => p.how === "seen").slice(0, 8);
    if (seen.length) {
        lines.push("");
        lines.push("recently noticed:");
        for (const p of seen) lines.push(`  ${p.path}${p.kind === "dir" ? "/" : ""}   ${p.at}${p.source ? ` [${p.source}]` : ""}`);
    }
    if (mem.facts.length) {
        lines.push("");
        lines.push("things I picked up on my own:");
        for (const f of mem.facts.slice(0, 10)) lines.push(`  ${f.text}   (${f.at})${f.source ? ` [${f.source}]` : ""}`);
    }
    if (mem.skills.length) {
        lines.push("");
        lines.push("things I have learned to do:");
        for (const s of mem.skills.slice(0, 12)) lines.push(`  ${s.text}   (${s.at})${s.source ? ` [${s.source}]` : ""}`);
    }
    if (mem.activity.length) {
        lines.push("");
        lines.push("what I have been doing:");
        for (const a of mem.activity.slice(0, 8)) lines.push(`  ${a.at}  ${a.text}${a.source ? ` [${a.source}]` : ""}`);
    }
    if (mem.journal.length) {
        lines.push("");
        lines.push("daily notes:");
        for (const j of mem.journal.slice(0, 7)) lines.push(`  ${j.day}  ${j.text}${j.source ? ` [${j.source}]` : ""}`);
    }
    const trail = learningLogTail(15);
    if (trail.length) {
        lines.push("", "learning log (newest last):");
        for (const line of trail) lines.push(`  ${line}`);
    }
    return lines.join("\n");
}

