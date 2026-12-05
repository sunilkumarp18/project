import { spawnSync } from "node:child_process";
import {
    copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { HOME, TMP_DIR, collapseHome, resolveUserPath } from "./paths.ts";
import { audit, canRead, canRemove, canWrite, isDenied, realPath } from "./policy.ts";
import { ensureIndex, searchIndex, type DirIndex } from "./indexer.ts";
import {
    closeApp, openApp, openPath, openUrl, setBrightness, setBluetooth, setMute, setVolume, setWifi,
    setNightLight, setLocation, setDarkMode, setDoNotDisturb, setPowerProfile, setTouchpad,
    setTapToClick, setAirplaneMode, setRadios,     setAutoBrightness, setNaturalScroll,
    systemStatus, startTimer, listTimers, lockScreen, notify, shutDownLaptop, restartLaptop,
} from "./actions.ts";
import { loadApps, searchApps } from "./apps.ts";
import { forgetPlace, rememberPlace } from "./memory.ts";
import { brightnessPercent, type InfoTopic } from "./systeminfo.ts";
import type { Config } from "./config.ts";

export type ToolName =
    | "list_all_directories"
    | "list_directory"
    | "find_files"
    | "read_file"
    | "write_file"
    | "search_text"
    | "open_app"
    | "close_app"
    | "open_path"
    | "create_directory"
    | "create_files"
    | "remove_path"
    | "list_apps"
    | "open_url"
    | "set_volume"
    | "set_mute"
    | "set_brightness"
    | "set_wifi"
    | "set_bluetooth"
    | "set_radios"
    | "set_airplane"
    | "set_location"
    | "set_night_light"
    | "set_dark_mode"
    | "set_do_not_disturb"
    | "set_power_profile"
    | "set_touchpad"
    | "set_tap_to_click"
    | "set_auto_brightness"
    | "set_natural_scroll"
    | "system_status"
    | "set_timer"
    | "list_timers"
    | "lock_screen"
    | "notify"
    | "shutdown_laptop"
    | "restart_laptop";

export interface ToolResult {
    ok: boolean;
    text: string;
    path?: string;
}

const SKIP = new Set([
    "node_modules", ".git", ".cache", ".npm", ".bun", ".cargo", ".rustup", ".gradle", ".m2",
    "__pycache__", ".venv", "venv", ".next", ".wrangler", "snap", ".var", ".thumbnails",
    ".Trash", ".mozilla", ".thunderbird", ".wine", ".local", ".config",
]);

function fmtSize(bytes: number): string {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function fmtTime(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

function relToHome(abs: string): string {
    return collapseHome(abs);
}

/**
 * A folder name that reads well aloud: "your workspace", "your downloads", "your
 * home folder". The answer is spoken, so "~/" must never reach the voice.
 */
function speakableFolder(dir: string): string {
    const rel = relToHome(dir);
    if (rel === "~") return "your home folder";
    if (rel === "~/workspace") return "your workspace";
    // A folder inside the workspace reads as "your nec folder", not "your workspace/nec".
    if (rel.startsWith("~/workspace/")) {
        const name = rel.slice("~/workspace/".length).split("/").filter(Boolean).pop() ?? "workspace";
        return `your ${name.replace(/-/g, " ").replace(/_/g, " ").toLowerCase()} folder`;
    }
    if (rel.startsWith("~/")) return `your ${rel.slice(2).replace(/-/g, " ").toLowerCase()}`;
    return rel;
}

/** List the directory index (optionally filtered) - answers "which directories exist?". */
export function toolListAllDirectories(cfg: Config, args: { query?: string; limit?: number }): ToolResult {
    const index: DirIndex = ensureIndex(cfg);
    const limit = Math.min(Math.max(args.limit ?? 15, 1), 200);
    const query = (args.query ?? "").trim();
    const hits = query ? searchIndex(index, query, limit) : index.dirs.slice(0, limit);
    if (!hits.length) {
        return {
            ok: true,
            text: `No directory matches "${query}". The index holds ${index.count} directories built ${index.builtAt}.`,
        };
    }
    const lines = hits.map((h) => `${h.p}/`);
    return {
        ok: true,
        text: `${hits.length} of ${index.count} indexed directories${query ? ` matching "${query}"` : ""}:\n${lines.join("\n")}`,
    };
}

/** Read one directory listing with sizes. */
export function toolListDirectory(cfg: Config, args: { path?: string }): ToolResult {
    const target = realPath(args.path && args.path.trim() ? args.path : "~");
    const check = canRead(target);
    if (!check.ok) {
        audit({ tool: "list_directory", ok: false, detail: check.reason ?? "denied", path: relToHome(target) });
        return { ok: false, text: `Cannot list ${relToHome(target)}: ${check.reason}` };
    }
    const st = statSync(target);
    if (!st.isDirectory()) return { ok: false, text: `${relToHome(target)} is a file, not a directory` };
    const entries = readdirSync(target, { withFileTypes: true })
        .filter((e) => !isDenied(join(target, e.name)))
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    const shown = entries.slice(0, 100);
    const lines = shown.map((e) => {
        if (e.isDirectory()) return `dir   ${e.name}/`;
        if (e.isSymbolicLink()) return `link  ${e.name} -> ${readlinkSafe(join(target, e.name))}`;
        let size = 0;
        let mtime = 0;
        try {
            const s = statSync(join(target, e.name));
            size = s.size;
            mtime = s.mtimeMs;
        } catch { /* ignore */ }
        return `file  ${e.name} (${fmtSize(size)}, ${fmtTime(mtime)})`;
    });
    audit({ tool: "list_directory", ok: true, detail: `${entries.length} entries`, path: relToHome(target) });
    const more = entries.length > shown.length ? `\n... and ${entries.length - shown.length} more` : "";
    return {
        ok: true,
        path: relToHome(target),
        text: `${relToHome(target)} contains ${entries.length} entries:\n${lines.join("\n")}${more}`,
    };
}

function readlinkSafe(p: string): string {
    try {
        return collapseHome(readlinkSync(p));
    } catch {
        return "?";
    }
}

interface Found {
    path: string;
    isDir: boolean;
    size: number;
    mtime: number;
}

/** Walk a subtree looking for names containing (or globbing) a query. */
export function toolFindFiles(cfg: Config, args: {
    query?: string;
    under?: string;
    kind?: "file" | "dir" | "any";
    limit?: number;
    maxDepth?: number;
}): ToolResult {
    const root = realPath(args.under && args.under.trim() ? args.under : "~");
    const rootCheck = canRead(root);
    if (!rootCheck.ok) return { ok: false, text: `Cannot search ${relToHome(root)}: ${rootCheck.reason}` };
    const query = (args.query ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
    const maxDepth = Math.min(Math.max(args.maxDepth ?? 6, 1), 12);
    const kind = args.kind ?? "any";
    let scanned = 0;

    const runSearch = (needle: string): Found[] => {
        const isGlob = /[*?]/.test(needle);
        let re: RegExp | null = null;
        if (isGlob) {
            const escaped = needle.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
            re = new RegExp(`^${escaped}$`);
        }
        const found: Found[] = [];
        const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
        while (queue.length && found.length < limit && scanned < 40000) {
            const { dir, depth } = queue.shift()!;
            let entries: import("node:fs").Dirent[];
            try {
                entries = readdirSync(dir, { withFileTypes: true });
            } catch {
                continue;
            }
            for (const e of entries) {
                scanned++;
                const abs = join(dir, e.name);
                if (isDenied(abs)) continue;
                const isDir = e.isDirectory() && !e.isSymbolicLink();
                const lower = e.name.toLowerCase();
                const hitName = needle ? (re ? re.test(lower) : lower.includes(needle)) : true;
                if (hitName && (kind === "any" || (kind === "dir" ? isDir : !isDir))) {
                    let size = 0;
                    let mtime = 0;
                    try {
                        const s = statSync(abs);
                        size = s.size;
                        mtime = s.mtimeMs;
                    } catch { /* ignore */ }
                    found.push({ path: abs, isDir, size, mtime });
                    if (found.length >= limit) break;
                }
                if (isDir && depth < maxDepth && !SKIP.has(e.name) && !e.name.startsWith(".")) {
                    queue.push({ dir: abs, depth: depth + 1 });
                }
            }
        }
        return found;
    };

    let matches = runSearch(query);
    let usedQuery = query;
    // "my voice assistant project" finds nothing as a phrase; retry with its
    // most distinctive word before reporting a miss.
    if (!matches.length && /\s/.test(query)) {
        const words = query.split(/\s+/).map((w) => w.replace(/[^a-z0-9._-]/gi, "")).filter((w) => w.length > 2);
        const word = words.sort((a, b) => b.length - a.length)[0];
        if (word) {
            scanned = 0;
            matches = runSearch(word);
            usedQuery = word;
        }
    }

    audit({ tool: "find_files", ok: true, detail: `query="${usedQuery}" hits=${matches.length}`, path: relToHome(root) });
    if (!matches.length) {
        return { ok: true, text: `No ${kind === "any" ? "files or folders" : kind + "s"} matching "${query}" under ${relToHome(root)} (scanned ${scanned} entries). Try a shorter name or list_all_directories first.` };
    }
    const lines = matches.map((m) => {
        const short = collapseHome(m.path);
        return m.isDir ? `${short}/` : `${short} (${fmtSize(m.size)}, ${fmtTime(m.mtime)})`;
    });
    return { ok: true, text: `Found ${matches.length} match(es) under ${relToHome(root)}:\n${lines.join("\n")}` };
}

/** Read a text file, subject to the read policy. */
export function toolReadFile(cfg: Config, args: { path: string; maxBytes?: number }): ToolResult {
    const target = realPath(args.path ?? "");
    const check = canRead(target);
    if (!check.ok) {
        audit({ tool: "read_file", ok: false, detail: check.reason ?? "denied", path: relToHome(target) });
        return { ok: false, text: `Refused: ${check.reason}` };
    }
    const st = statSync(target);
    if (st.isDirectory()) return { ok: false, text: `${relToHome(target)} is a directory; use list_directory` };
    const cap = Math.min(Math.max(args.maxBytes ?? 60000, 200), 400000);
    const buf = readFileSync(target);
    const slice = buf.subarray(0, cap);
    if (slice.includes(0)) return { ok: false, text: `${relToHome(target)} looks like a binary file (${fmtSize(st.size)}), not text` };
    const text = slice.toString("utf8");
    const truncated = buf.length > slice.length;
    audit({ tool: "read_file", ok: true, detail: `${slice.length} bytes`, path: relToHome(target) });
    return {
        ok: true,
        path: relToHome(target),
        text:
            `Contents of ${relToHome(target)} (${st.size} bytes${truncated ? ", truncated" : ""}):\n` +
            "```\n" + text + "\n```",
    };
}

/** Write a file - only when the exact path (or its glob) is on the write allowlist. */
export function toolWriteFile(cfg: Config, args: { path: string; content: string }): ToolResult {
    const target = realPath(args.path ?? "");
    const check = canWrite(target);
    if (!check.ok) {
        audit({ tool: "write_file", ok: false, detail: check.reason ?? "denied", path: relToHome(target) });
        // The reason is already a spoken sentence; "Refused:" in front of it is noise.
        return { ok: false, text: check.reason ?? "I'm not allowed to write there." };
    }
    const content = String(args.content ?? "");
    if (Buffer.byteLength(content) > 1_000_000) return { ok: false, text: "Refused: content larger than 1 MB" };
    const existed = existsSync(target);
    let backup: string | null = null;
    if (existed) {
        backup = `${target}.bak`;
        copyFileSync(target, backup);
    } else {
        mkdirSync(dirname(target), { recursive: true });
    }
    // Write a sibling temp file so the final rename stays on one filesystem (atomic).
    const tmp = join(dirname(target), `.${basename(target)}.nec-${process.pid}.tmp`);
    writeFileSync(tmp, content, "utf8");
    renameSync(tmp, target);
    const now = statSync(target);
    const lines = content.split("\n").length;
    audit({
        tool: "write_file",
        ok: true,
        detail: `${existed ? "updated" : "created"} ${now.size} bytes${backup ? ` (backup ${basename(backup)})` : ""}`,
        path: relToHome(target),
    });
    // Written down in Necro's notebook, so it can talk about it tomorrow.
    rememberPlace(relToHome(target), "file", existed ? "seen" : "made", undefined, "typed");
    const folder = speakableFolder(dirname(target));
    const name = basename(target);
    const what = content.trim()
        ? existed ? `Updated ${name} in ${folder}.` : `I've written ${name} in ${folder}.`
        : existed ? `${name} in ${folder} is empty now.` : `I've created ${name} in ${folder}.`;
    return {
        ok: true,
        path: relToHome(target),
        text: what + (backup ? ` The old version is saved as ${basename(backup)}.` : ""),
    };
}

/** Case-insensitive text search. Uses ripgrep when present, otherwise a bounded JS walk. */
export function toolSearchText(cfg: Config, args: { query: string; under?: string; limit?: number }): ToolResult {
    const root = realPath(args.under && args.under.trim() ? args.under : "~");
    const check = canRead(root);
    if (!check.ok) return { ok: false, text: `Cannot search ${relToHome(root)}: ${check.reason}` };
    const query = (args.query ?? "").trim();
    if (!query) return { ok: false, text: "Refused: empty search query" };
    const limit = Math.min(Math.max(args.limit ?? 40, 1), 200);
    const rg = Bun.which("rg");

    if (rg) {
        const res = spawnSync(rg, [
            "--line-number", "--no-heading", "--color", "never", "--smart-case",
            "--max-columns", "240", "--max-count", "6",
            "-g", "!node_modules", "-g", "!.git", "-g", "!.cache", "-g", "!.local",
            "-g", "!*.pem", "-g", "!*.key", "-g", "!.env", "-g", "!.env.*",
            "--", query, root,
        ], { encoding: "utf8", timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
        const out = (res.stdout ?? "").split("\n").filter(Boolean).slice(0, limit);
        audit({ tool: "search_text", ok: true, detail: `rg "${query}" hits=${out.length}`, path: relToHome(root) });
        if (!out.length) return { ok: true, text: `No matches for "${query}" under ${relToHome(root)}.` };
        const pretty = out.map((line) => line.replace(HOME + "/", "~/")).join("\n");
        return { ok: true, text: `${out.length} match line(s) for "${query}":\n${pretty}` };
    }

    const hits: string[] = [];
    const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
    while (queue.length && hits.length < limit) {
        const { dir, depth } = queue.shift()!;
        let entries: import("node:fs").Dirent[];
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const e of entries) {
            const abs = join(dir, e.name);
            if (isDenied(abs)) continue;
            if (e.isDirectory() && !e.isSymbolicLink()) {
                if (depth < 6 && !SKIP.has(e.name) && !e.name.startsWith(".")) queue.push({ dir: abs, depth: depth + 1 });
                continue;
            }
            let st: import("node:fs").Stats;
            try {
                st = statSync(abs);
            } catch {
                continue;
            }
            if (!st.isFile() || st.size > 1_000_000) continue;
            let text: string;
            try {
                text = readFileSync(abs, "utf8");
            } catch {
                continue;
            }
            if (text.includes("\0")) continue;
            const lines = text.split("\n");
            for (let i = 0; i < lines.length && hits.length < limit; i++) {
                if (lines[i].toLowerCase().includes(query.toLowerCase())) {
                    hits.push(`${collapseHome(abs)}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
                }
            }
            if (hits.length >= limit) break;
        }
    }
    audit({ tool: "search_text", ok: true, detail: `js "${query}" hits=${hits.length}`, path: relToHome(root) });
    if (!hits.length) return { ok: true, text: `No matches for "${query}" under ${relToHome(root)}.` };
    return { ok: true, text: `${hits.length} match line(s) for "${query}":\n${hits.join("\n")}` };
}

/** Open a file or folder in the desktop's default application. */
export function toolOpenPath(cfg: Config, args: { path: string }): ToolResult {
    const target = realPath(args.path ?? "");
    const check = canRead(target);
    if (!check.ok) return { ok: false, text: `Cannot open ${relToHome(target)}: ${check.reason}` };
    if (!existsSync(target)) return { ok: false, text: `${relToHome(target)} does not exist` };
    return openPath(target);
}

/** Create a folder - only inside a path the user has authorised for writing. */
export function toolCreateDirectory(cfg: Config, args: { path: string }): ToolResult {
    const target = realPath(args.path ?? "");
    if (!args.path?.trim()) return { ok: false, text: "Refused: no folder name given" };
    if (existsSync(target)) {
        if (!statSync(target).isDirectory()) return { ok: false, text: `${basename(target)} is a file, not a folder.` };
        rememberPlace(relToHome(target), "dir", "seen", undefined, "typed");
        return { ok: true, path: relToHome(target), text: `You already have ${basename(target)} in ${speakableFolder(dirname(target))}.` };
    }
    // The folder does not exist yet, so check a file that would live inside it:
    // that is what an allowlist glob like "~/notes/**" is meant to permit.
    const check = canWrite(target).ok ? { ok: true as const } : canWrite(join(target, "placeholder"));
    if (!check.ok) {
        audit({ tool: "create_directory", ok: false, detail: check.reason ?? "denied", path: relToHome(target) });
        return { ok: false, text: `Refused: ${check.reason}` };
    }
    try {
        mkdirSync(target, { recursive: true });
    } catch (err) {
        return { ok: false, text: `Could not create ${relToHome(target)}: ${(err as Error).message}` };
    }
    audit({ tool: "create_directory", ok: true, detail: "created", path: relToHome(target) });
    rememberPlace(relToHome(target), "dir", "made", undefined, "typed");
    return {
        ok: true,
        path: relToHome(target),
        text: `I've created a folder called ${basename(target)} in ${speakableFolder(dirname(target))}.`,
    };
}

/**
 * Create several files at once, for "put some files in it" and "make notes and
 * readme in reports". Only inside an authorised write path, like write_file.
 */
export function toolCreateFiles(cfg: Config, args: { dir: string; names?: string[]; content?: string }): ToolResult {
    const dir = realPath(args.dir ?? "");
    if (!args.dir?.trim()) return { ok: false, text: "I need to know which folder to put them in." };
    const check = canWrite(join(dir, "placeholder"));
    if (!check.ok) {
        audit({ tool: "create_files", ok: false, detail: check.reason ?? "denied", path: relToHome(dir) });
        return { ok: false, text: check.reason ?? "I'm not allowed to write there." };
    }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        return { ok: false, text: `${relToHome(dir)} does not exist yet, so I have nowhere to put them.` };
    }
    const names = (args.names ?? [])
        .map((name) => basename(String(name).trim()))
        .filter((name) => name && name !== "." && name !== ".." && !name.startsWith("."));
    const list = [...new Set(names.length ? names : ["notes.md"])].slice(0, 20);
    const content = String(args.content ?? "");
    const made: string[] = [];
    for (const name of list) {
        const target = join(dir, name);
        try {
            writeFileSync(target, content, "utf8");
            made.push(name);
            rememberPlace(relToHome(target), "file", "made", undefined, "typed");
        } catch { /* report the ones that worked */ }
    }
    audit({ tool: "create_files", ok: made.length > 0, detail: `${made.length} of ${list.length} files`, path: relToHome(dir) });
    if (!made.length) return { ok: false, text: `I could not write any files in ${relToHome(dir)}.` };
    const spoken = made.length === 1 ? made[0] : `${made.slice(0, -1).join(", ")} and ${made[made.length - 1]}`;
    return {
        ok: true,
        path: relToHome(dir),
        text: made.length === 1
            ? `I've created ${spoken} in ${speakableFolder(dir)}.`
            : `I've created ${made.length} files in ${speakableFolder(dir)}: ${spoken}.`,
    };
}

/**
 * Delete a file, or a folder and everything inside it — the spoken "rm -rf". The
 * write allowlist is the permission: anything Necro may write, it may remove.
 */
export function toolRemovePath(cfg: Config, args: { path: string; recursive?: boolean }): ToolResult {
    if (!args.path?.trim()) return { ok: false, text: "I need to know what to delete." };
    const target = realPath(args.path);
    if (!existsSync(target)) return { ok: false, text: `There is no ${relToHome(target)} to delete.` };
    const check = canRemove(target);
    if (!check.ok) {
        audit({ tool: "remove_path", ok: false, detail: check.reason ?? "denied", path: relToHome(target) });
        return { ok: false, text: check.reason ?? "I'm not allowed to delete that." };
    }
    const wasDir = statSync(target).isDirectory();
    let entries = 0;
    if (wasDir) {
        try {
            entries = readdirSync(target).length;
        } catch { /* an unreadable folder still has something in it */ }
    }
    if (wasDir && entries > 0 && args.recursive === false) {
        return {
            ok: false,
            text: `${basename(target)} still has ${entries} thing${entries === 1 ? "" : "s"} in it. Say "delete it and everything in it" if you mean that.`,
        };
    }
    try {
        rmSync(target, { recursive: true, force: false });
    } catch (err) {
        audit({ tool: "remove_path", ok: false, detail: (err as Error).message, path: relToHome(target) });
        return { ok: false, text: `I couldn't delete ${relToHome(target)}: ${(err as Error).message}` };
    }
    // A deleted folder is gone from the notebook, and so is everything that was in it.
    forgetPlace(relToHome(target));
    audit({
        tool: "remove_path",
        ok: true,
        detail: wasDir ? `deleted folder with ${entries} entries` : "deleted file",
        path: relToHome(target),
    });
    const name = basename(target);
    return {
        ok: true,
        path: relToHome(target),
        text: wasDir
            ? `I've deleted ${name}${entries ? " and everything in it" : ""}.`
            : `I've deleted ${name} from ${speakableFolder(dirname(target))}.`,
    };
}

/** Which applications are installed, optionally filtered. */
export function toolListApps(cfg: Config, args: { query?: string; limit?: number }): ToolResult {
    const limit = Math.min(Math.max(args.limit ?? 30, 1), 200);
    const query = (args.query ?? "").trim();
    const apps = query ? searchApps(query, limit) : loadApps().slice(0, limit);
    const total = loadApps().length;
    if (!apps.length) return { ok: true, text: `No installed application matches "${query}".` };
    audit({ tool: "list_apps", ok: true, detail: `query="${query}" hits=${apps.length}` });
    const shown = apps.slice(0, 10);
    const more = apps.length > shown.length ? ` and ${apps.length - shown.length} more` : "";
    return {
        ok: true,
        text: `${apps.length} of ${total} installed applications${query ? ` matching "${query}"` : ""}: ${shown.map((a) => a.name).join(", ")}${more}.`,
    };
}

export function runTool(cfg: Config, name: string, args: Record<string, unknown>): ToolResult {
    const a = args ?? {};
    switch (name) {
        case "list_all_directories":
            return toolListAllDirectories(cfg, { query: a.query as string | undefined, limit: a.limit as number | undefined });
        case "list_directory":
            return toolListDirectory(cfg, { path: a.path as string | undefined });
        case "find_files":
            return toolFindFiles(cfg, {
                query: a.query as string | undefined,
                under: a.under as string | undefined,
                kind: a.kind as "file" | "dir" | "any" | undefined,
                limit: a.limit as number | undefined,
                maxDepth: a.maxDepth as number | undefined,
            });
        case "read_file":
            return toolReadFile(cfg, { path: String(a.path ?? ""), maxBytes: a.maxBytes as number | undefined });
        case "write_file":
            return toolWriteFile(cfg, { path: String(a.path ?? ""), content: String(a.content ?? "") });
        case "search_text":
            return toolSearchText(cfg, { query: String(a.query ?? ""), under: a.under as string | undefined, limit: a.limit as number | undefined });
        case "open_app": {
            const res = openApp(String(a.name ?? ""));
            return { ...res, path: String(a.name ?? "") };
        }
        case "close_app":
            return closeApp(String(a.name ?? ""));
        case "open_path":
            return toolOpenPath(cfg, { path: String(a.path ?? "") });
        case "create_directory":
            return toolCreateDirectory(cfg, { path: String(a.path ?? "") });
        case "create_files":
            return toolCreateFiles(cfg, {
                dir: String(a.dir ?? a.path ?? ""),
                names: Array.isArray(a.names) ? (a.names as string[]) : typeof a.names === "string" ? (a.names as string).split(/,\s*/) : [],
                content: a.content as string | undefined,
            });
        case "remove_path":
            return toolRemovePath(cfg, { path: String(a.path ?? ""), recursive: a.recursive as boolean | undefined });
        case "list_apps":
            return toolListApps(cfg, { query: a.query as string | undefined, limit: a.limit as number | undefined });
        case "open_url":
            return openUrl(String(a.url ?? ""), a.browser ? String(a.browser) : undefined);
        case "set_volume":
            return setVolume({ percent: a.percent as number | undefined, delta: a.delta as number | undefined });
        case "set_mute":
            return setMute(Boolean(a.muted ?? true));
        case "set_brightness": {
            if (a.percent === undefined && a.delta === undefined) return systemStatus("brightness");
            if (a.delta !== undefined) {
                const current = brightnessPercent();
                if (current === null) return { ok: false, text: "I can't read the current brightness on this screen." };
                return setBrightness(current + Number(a.delta));
            }
            return setBrightness(Number(a.percent));
        }
        case "set_wifi":
            return setWifi(Boolean(a.enabled ?? true));
        case "set_bluetooth":
            return setBluetooth(Boolean(a.enabled ?? true));
        case "set_radios":
            return setRadios({
                wifi: a.wifi === undefined ? undefined : Boolean(a.wifi),
                bluetooth: a.bluetooth === undefined ? undefined : Boolean(a.bluetooth),
            });
        case "set_airplane":
            return setAirplaneMode(Boolean(a.enabled ?? true));
        case "set_location":
            return setLocation(Boolean(a.enabled ?? true));
        case "set_night_light":
            return setNightLight(
                a.enabled === undefined ? undefined : Boolean(a.enabled),
                a.temperature === undefined ? undefined : Number(a.temperature),
            );
        case "set_dark_mode":
            return setDarkMode(Boolean(a.enabled ?? true));
        case "set_do_not_disturb":
            return setDoNotDisturb(Boolean(a.enabled ?? true));
        case "set_power_profile":
            return setPowerProfile(String(a.profile ?? "balanced"));
        case "set_touchpad":
            return setTouchpad(Boolean(a.enabled ?? true));
        case "set_tap_to_click":
            return setTapToClick(Boolean(a.enabled ?? true));
        case "set_auto_brightness":
            return setAutoBrightness(Boolean(a.enabled ?? true));
        case "set_natural_scroll":
            return setNaturalScroll(Boolean(a.enabled ?? true));
        case "system_status":
            return systemStatus((a.topic as InfoTopic | undefined) ?? "all");
        case "set_timer":
            return startTimer({ minutes: a.minutes as number | undefined, seconds: a.seconds as number | undefined, label: a.label as string | undefined });
        case "list_timers":
            return listTimers();
        case "lock_screen":
            return lockScreen();
        case "notify":
            return notify({ title: a.title as string | undefined, text: a.text as string | undefined });
        case "shutdown_laptop":
            return shutDownLaptop();
        case "restart_laptop":
            return restartLaptop();
        default:
            return { ok: false, text: `Unknown tool "${name}".` };
    }
}

export const TOOL_SPEC = `Tools (JSON args):
- list_all_directories {"query"?: string, "limit"?: number} — search the directory index of the whole home folder.
- list_directory {"path": string} — list one directory (default "~").
- find_files {"query": string, "under"?: string, "kind"?: "file"|"dir"|"any", "limit"?: number} — search by name.
- read_file {"path": string, "maxBytes"?: number} — read a text file (authorisation enforced).
- write_file {"path": string, "content": string} — only works for paths the user authorised.
- search_text {"query": string, "under"?: string, "limit"?: number} — grep file contents.
- open_app {"name": string} — launch any installed application by its spoken name.
- close_app {"name": string} — close a running application.
- open_path {"path": string} — open a file or folder in its default application.
- create_directory {"path": string} — make a folder (only under an authorised write path).
- create_files {"dir": string, "names"?: string[], "content"?: string} — make one or more files inside a folder (same write rules).
- remove_path {"path": string, "recursive"?: boolean} — delete a file, or a folder and everything in it (rm -rf). Same write rules.
- list_apps {"query"?: string, "limit"?: number} — which applications are installed.
- open_url {"url": string, "browser"?: string} — open a web address in the default browser, or in a named browser (brave, chrome, firefox).
- set_volume {"percent"?: number, "delta"?: number} — set or change volume; no args reads it.
- set_mute {"muted": boolean} — mute or unmute sound.
- set_brightness {"percent"?: number, "delta"?: number} — set, raise or lower the actual screen backlight; no args reads it.
- set_wifi {"enabled": boolean} — turn the Wi-Fi radio on or off.
- set_bluetooth {"enabled": boolean} — turn Bluetooth on or off.
- set_radios {"wifi"?: boolean, "bluetooth"?: boolean} — change both radios in one request.
- set_airplane {"enabled": boolean} — airplane mode: Wi-Fi and Bluetooth together.
- set_location {"enabled": boolean} — GNOME location services.
- set_night_light {"enabled"?: boolean, "temperature"?: number} — night light on/off, optionally in kelvin.
- set_dark_mode {"enabled": boolean} — dark or light appearance.
- set_do_not_disturb {"enabled": boolean} — hide notification banners.
- set_power_profile {"profile": "balanced"|"power-saver"|"performance"} — laptop power profile.
- set_touchpad {"enabled": boolean} — touchpad on/off.
- set_tap_to_click {"enabled": boolean} — tap-to-click on the touchpad.
- set_auto_brightness {"enabled": boolean} — automatic screen brightness.
- set_natural_scroll {"enabled": boolean} — two-finger scrolling direction.
- system_status {"topic"?: "all"|"battery"|"wifi"|"bluetooth"|"time"|"disk"|"memory"|"cpu"|"brightness"|"volume"|"machine"} — battery, wifi network and IP, Bluetooth devices, clock, disk space, memory, load and temperature, brightness, volume.
- set_timer {"minutes"?: number, "seconds"?: number, "label"?: string} — announce when time is up.
- list_timers {} — which timers are running.
- lock_screen {} — lock the session.
- notify {"title"?: string, "text"?: string} — desktop notification.
- shutdown_laptop {} — power the laptop off. Use this for "shut down", never for saying goodbye.
- restart_laptop {} — restart or reboot the laptop.

Paths use ~ for the home folder and relative paths resolve against ~.`;
