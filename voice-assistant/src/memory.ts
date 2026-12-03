import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA_DIR, HOME, LEARNING_LOG, REPORTS_DIR, collapseHome, expandHome } from "./paths.ts";
import { appendCapped } from "./log.ts";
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
            // Older builds wrote a "Nothing new" journal line every day; that is a
            // heartbeat, not knowledge, and it buries what was actually learned.
            journal: Array.isArray(raw.journal)
                ? raw.journal.filter((entry) => !/^nothing new\b/i.test(String(entry?.text ?? "").trim()))
                : [],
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

/** One line in the learning log, so new knowledge has a timestamped trail. */
function logLearn(text: string): void {
    appendCapped(LEARNING_LOG, `${clockStamp()}  ${text.replace(/\s+/g, " ").slice(0, 300)}`, 256 * 1024);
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
        if (how === "made") logLearn(`made ${kind} ${path}`);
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
    logLearn(`fact: ${clean}`);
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
    // Only a look that found something belongs in the journal; "nothing new" every
    // day just buries what was actually learned.
    if (fresh.length) {
        mem.journal.unshift({ day: dayStamp(), at: clockStamp(), text });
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
        });
        logLearn(`place ${rel}`);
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

/**
 * A Markdown report of what has been learned: the new things in the last `days`,
 * everything in the notebook, and the raw learning log. Written next to the memory
 * so it can be opened, kept or read later without asking the assistant again.
 */
export function writeLearningReport(days = 7): { path: string; summary: string } {
    const mem = loadMemory();
    const span = Math.max(1, Math.round(days));
    const cutoff = dayStamp(new Date(Date.now() - (span - 1) * 86_400_000));
    const newPlaces = mem.places.filter((p) => p.at.slice(0, 10) >= cutoff);
    const newFacts = mem.facts.filter((f) => f.at.slice(0, 10) >= cutoff);
    // loadMemory already drops the old "Nothing new" heartbeat lines.
    const notes = mem.journal;
    const newNotes = notes.filter((j) => j.day >= cutoff);
    const made = mem.places.filter((p) => p.how === "made");
    const dirs = mem.places.filter((p) => p.kind === "dir");
    const files = mem.places.filter((p) => p.kind === "file");

    const placeLine = (p: Place) =>
        `- \`${p.path}${p.kind === "dir" ? "/" : ""}\` — ${p.how === "made" ? "made by me" : "noticed"}, ${p.at}`;
    const factLine = (f: Fact) => `- ${f.text} — ${f.at}`;
    const noteLine = (j: JournalEntry) => `- ${j.day}: ${j.text}`;
    const list = (lines: string[], empty: string) => (lines.length ? lines : [`- ${empty}`]);

    // Merge anything memory knows but the log does not (an older notebook, or a fact
    // learned before the log existed). New appends keep their place; this is a union.
    try {
        const existing = existsSync(LEARNING_LOG)
            ? readFileSync(LEARNING_LOG, "utf8").split("\n").filter((line) => line.trim() && !line.startsWith("#"))
            : [];
        // A path or fact logged before, even with an older timestamp, is already
        // learned; only genuinely unseen knowledge is merged in.
        const keyOf = (line: string): string => {
            const place = line.match(/\splace (\S+)$/);
            if (place) return `place:${place[1]}`;
            const fact = line.match(/\sfact: (.*)$/);
            if (fact) return `fact:${fact[1]}`;
            return line.trim();
        };
        const known = new Set(existing.map(keyOf));
        const rebuilt = [
            ...mem.places.map((p) => `${p.at}  place ${p.path}${p.kind === "dir" ? "/" : ""}`),
            ...mem.facts.map((f) => `${f.at}  fact: ${f.text}`),
            ...notes.map((j) => `${j.at}  ${j.text}`),
        ];
        const missing = rebuilt.filter((line) => !known.has(keyOf(line)));
        if (missing.length) {
            writeFileSync(LEARNING_LOG, [...existing, ...missing].sort((a, b) => a.localeCompare(b)).join("\n") + "\n");
        }
    } catch { /* the report is still written below */ }

    const lines: string[] = [
        "# What Necro has learned",
        "",
        `Generated ${clockStamp()} · source \`${MEMORY_FILE}\``,
        "",
        "## At a glance",
        "",
        "| | |",
        "|---|---|",
        `| Places known | ${mem.places.length} (${dirs.length} folders, ${files.length} files) |`,
        `| Made by Necro | ${made.length} |`,
        `| Facts remembered | ${mem.facts.length} |`,
        `| Daily notes | ${notes.length} |`,
        `| Last full look | ${mem.lastLearned ?? "never"} |`,
        `| Last quick glance | ${mem.lastObserved ? clockStamp(new Date(mem.lastObserved)) : "never"} |`,
        "",
        "## In short",
        "",
    ];

    const roots = new Map<string, number>();
    for (const p of mem.places) {
        const rel = p.path.replace(/^~\//, "");
        const root = rel.includes("/") ? rel.split("/")[0] : rel;
        roots.set(root, (roots.get(root) ?? 0) + 1);
    }
    const biggest = [...roots.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    lines.push(
        `Necro knows ${mem.places.length} places (${dirs.length} folders and ${files.length} files). ` +
            (biggest.length ? `Most of them sit under ${biggest.map(([name, n]) => `\`${name}/\` (${n})`).join(", ")}.` : ""),
        mem.facts.length
            ? `It also keeps ${mem.facts.length} fact${mem.facts.length === 1 ? "" : "s"} you stated in your own words.`
            : "It has not recorded any personal facts or preferences yet; say \"I prefer…\" or \"remember that…\" and it will keep them here.",
        `In the last ${span} day${span === 1 ? "" : "s"} it learned ${newPlaces.length} place${newPlaces.length === 1 ? "" : "s"}, ${newFacts.length} fact${newFacts.length === 1 ? "" : "s"} and ${newNotes.length} daily note${newNotes.length === 1 ? "" : "s"}.`,
        "",
        `## New in the last ${span} day${span === 1 ? "" : "s"}`,
        "",
        `### Folders and files (${newPlaces.length})`,
        "",
        ...list(newPlaces.slice(0, 60).map(placeLine), "Nothing new was found."),
        ...(newPlaces.length > 60 ? ["", `…and ${newPlaces.length - 60} more.`] : []),
        "",
        `### Facts (${newFacts.length})`,
        "",
        ...list(newFacts.map(factLine), "No new facts. I only keep facts you state (\"I prefer…\", \"remember that…\")."),
        "",
        `### Daily notes (${newNotes.length})`,
        "",
        ...list(newNotes.map(noteLine), "No notes in this period."),
        "",
        "## Everything in the notebook",
        "",
        "### Facts",
        "",
        ...list(mem.facts.slice(0, 40).map(factLine), "No personal facts yet."),
        "",
        `### Places (${mem.places.length})`,
        "",
        ...list(mem.places.slice(0, 50).map(placeLine), "No places yet."),
        ...(mem.places.length > 50 ? ["", `…and ${mem.places.length - 50} older places in memory.json.`] : []),
        "",
        "### Daily notes",
        "",
        ...list(notes.slice(0, 20).map(noteLine), "No daily notes yet."),
        "",
        "## Recent requests (context, not memory)",
        "",
        ...list(mem.activity.slice(0, 15).map((a) => `- ${a.at} — ${a.text}`), "Nothing yet."),
        "",
        "## Learning log",
        "",
        "```",
    );
    try {
        const log = readFileSync(LEARNING_LOG, "utf8").trim().split("\n");
        lines.push(...(log.length ? log.slice(-60) : ["(no entries yet)"]));
    } catch {
        lines.push("(no learning.log yet — new knowledge will be appended here)");
    }
    lines.push("```", "");

    mkdirSync(REPORTS_DIR, { recursive: true });
    const path = join(REPORTS_DIR, `learning-${dayStamp()}.md`);
    writeFileSync(path, lines.join("\n"));
    return {
        path,
        summary: `${newPlaces.length} new places, ${newFacts.length} new facts and ${newNotes.length} notes in the last ${span} days; ${mem.places.length} places known in total.`,
    };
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
    lines.push("", "kept report: nec memory report");
    return lines.join("\n");
}

