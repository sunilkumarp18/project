import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME, INDEX_FILE, expandHome, collapseHome } from "./paths.ts";
import { isDenied } from "./policy.ts";
import type { Config } from "./config.ts";

export interface DirEntry {
    /** Home-collapsed path. */
    p: string;
    /** Directory name. */
    n: string;
    /** Depth below its scan root. */
    d: number;
}

export interface DirIndex {
    builtAt: string;
    home: string;
    roots: string[];
    count: number;
    dirs: DirEntry[];
}

/** Noise that would swamp the index without telling the user anything. */
const SKIP_NAMES = new Set([
    "node_modules", ".git", ".cache", ".npm", ".bun", ".cargo", ".rustup", ".gradle", ".m2",
    "__pycache__", ".venv", "venv", "env", ".tox", ".next", ".nuxt", "dist", "build", ".wrangler",
    "snap", ".var", ".steam", "steamapps", ".thumbnails", ".Trash", "target", "vendor",
    ".local", ".mozilla", ".thunderbird", ".wine", "Code", "Cache", "CachedData",
]);

function shouldSkip(absPath: string, name: string, cfg: Config): boolean {
    if (SKIP_NAMES.has(name)) return true;
    if (isDenied(absPath)) return true;
    return false;
}

/** Walk the configured roots and collect directories breadth-first up to the limits. */
export function buildIndex(cfg: Config, opts: { quiet?: boolean } = {}): DirIndex {
    const roots = [HOME, ...(cfg.index.extraRoots ?? []).map(expandHome)];
    const dirs: DirEntry[] = [];
    const seen = new Set<string>();
    const queue: Array<{ abs: string; depth: number }> = roots.map((r) => ({ abs: r, depth: 0 }));

    while (queue.length && dirs.length < cfg.index.maxEntries) {
        const { abs, depth } = queue.shift()!;
        if (seen.has(abs)) continue;
        seen.add(abs);
        if (depth > 0) dirs.push({ p: collapseHome(abs), n: abs.split("/").pop() || abs, d: depth });
        if (depth >= cfg.index.maxDepth) continue;
        let entries: import("node:fs").Dirent[];
        try {
            entries = readdirSync(abs, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
            // Hidden dirs are mostly caches and credentials; keep ~/.config discoverable.
            if (entry.name.startsWith(".") && entry.name !== ".config") continue;
            const child = join(abs, entry.name);
            if (shouldSkip(child, entry.name, cfg)) continue;
            queue.push({ abs: child, depth: depth + 1 });
        }
    }

    const index: DirIndex = {
        builtAt: new Date().toISOString(),
        home: HOME,
        roots: roots.map(collapseHome),
        count: dirs.length,
        dirs,
    };
    writeFileSync(INDEX_FILE, JSON.stringify(index));
    if (!opts.quiet) {
        console.log(`Indexed ${dirs.length} directories under ${index.roots.join(", ")}.`);
    }
    return index;
}

export function loadIndex(): DirIndex | null {
    if (!existsSync(INDEX_FILE)) return null;
    try {
        const parsed = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as DirIndex;
        return Array.isArray(parsed.dirs) ? parsed : null;
    } catch {
        return null;
    }
}

export function indexAgeHours(index: DirIndex): number {
    return (Date.now() - statSync(INDEX_FILE).mtimeMs) / 3_600_000;
}

/** Search indexed directories by name or path fragment. */
export function searchIndex(index: DirIndex, query: string, limit = 25): DirEntry[] {
    const q = query.trim().toLowerCase();
    if (!q) return index.dirs.slice(0, limit);
    const scored: Array<{ e: DirEntry; score: number }> = [];
    for (const e of index.dirs) {
        const name = e.n.toLowerCase();
        const path = e.p.toLowerCase();
        let score = 0;
        if (name === q) score = 100;
        else if (name.startsWith(q)) score = 80;
        else if (name.includes(q)) score = 60;
        else if (path.includes(q)) score = 40;
        if (score > 0) scored.push({ e, score: score - e.d * 2 });
    }
    scored.sort((a, b) => b.score - a.score || a.e.p.length - b.e.p.length);
    return scored.slice(0, limit).map((s) => s.e);
}

/** Ensure an index exists and is not stale; rebuild when missing or older than `maxHours`. */
export function ensureIndex(cfg: Config, maxHours = 12): DirIndex {
    const existing = loadIndex();
    if (existing && indexAgeHours(existing) < maxHours) return existing;
    return buildIndex(cfg, { quiet: true });
}
