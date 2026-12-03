import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { HOME, collapseHome } from "../paths.ts";
import type { ToolResult } from "../tools.ts";

export type Parsed =
    | { kind: "tool"; tool: string; args: Record<string, unknown> }
    | { kind: "answer"; answer: string }
    | { kind: "exit" };

const FILLERS = [
    /^(hey|ok|okay|hi|hello)\s+(nova|assistant|computer)\b[,]?\s*/i,
    /^(can|could|would)\s+you\s+(please\s+)?/i,
    /^please\s+/i,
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
    if (looksLikePath(clean)) return clean;
    return spokenPath(clean);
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

/** Parse a spoken/typed command without any model. Covers the common file workflows. */
export function parseCommand(input: string): Parsed | null {
    const text = clean(input);
    if (!text) return null;
    const t = text.replace(/[.!?]+$/, "");

    if (/^(exit|quit|stop|goodbye|bye|that's all|nothing else|shut down|go to sleep)\b/i.test(t)) {
        return { kind: "exit" };
    }
    if (/^(help|what can you do|how do you work)\b/i.test(t)) {
        return {
            kind: "answer",
            answer:
                "I can list and search your directories, find files by name, read files, and write to the files you authorise. Try: what directories do you know, find files named invoice, read notes todo dot markdown, or write buy milk to notes groceries dot txt.",
        };
    }
    if (/^(what('s| is)? the )?(time|date)\b/i.test(t)) {
        const now = new Date();
        return {
            kind: "answer",
            answer: `It is ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} on ${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}.`,
        };
    }

    // write <content> to <path> / save <content> in <path> / create <path> with <content>
    let m = text.match(/^(?:write|save|put|append)\s+(.+?)\s+(?:to|into|in)\s+(.+)$/i);
    if (m) {
        return { kind: "tool", tool: "write_file", args: { content: unquote(m[1]), path: unquote(m[2]) } };
    }
    m = text.match(/^create\s+(?:a\s+file\s+)?(.+?)\s+(?:with|containing)\s+(.+)$/i);
    if (m) {
        return { kind: "tool", tool: "write_file", args: { path: unquote(m[1]), content: unquote(m[2]) } };
    }

    // read <path> / open <path> / show me <path>
    m = text.match(/^(?:read|open|cat|show|display)\s+(?:me\s+)?(?:the\s+)?(?:contents?\s+of\s+)?(?:the\s+file\s+)?(.+)$/i);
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

    return null;
}

/** Compress a tool result into one or two spoken sentences. */
export function summarize(tool: string, result: ToolResult, maxChars = 420): string {
    const text = result.text.replace(/```/g, "").trim();
    if (!result.ok) return text.replace(/\s+/g, " ");

    if (tool === "read_file") {
        const body = text.replace(/^Contents of [^\n]*\n/, "").replace(/\s+/g, " ").trim();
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
