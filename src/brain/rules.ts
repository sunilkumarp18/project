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
    if (m && looksLikePath(unquote(m[1]))) {
        return { kind: "tool", tool: "read_file", args: { path: unquote(m[1]) } };
    }

    // directories
    if (/(?:which|what|list|show|tell me).*(?:directories|folders)/i.test(t)) {
        const q = t.match(/(?:named|containing|matching|called)\s+(.+)$/i);
        return { kind: "tool", tool: "list_all_directories", args: q ? { query: unquote(q[1]) } : {} };
    }

    // text search: grep <q> in <path> / search for <q>
    m = text.match(/^(?:grep|search)\s+(?:for\s+)?(.+?)(?:\s+(?:in|inside|under)\s+(.+))?$/i);
    if (m && (looksLikePath(m[2] ?? "") || /^(search|grep)/i.test(t))) {
        const query = unquote(m[1]);
        if (query) {
            const args: Record<string, unknown> = { query };
            if (m[2] && looksLikePath(unquote(m[2]))) args.under = unquote(m[2]);
            return { kind: "tool", tool: "search_text", args };
        }
    }

    // find / locate / where is
    m = text.match(/^(?:find|locate|search for|look for|where is|where's|where are)\s+(.+)$/i);
    if (m) {
        let query = unquote(m[1]);
        const under = query.match(/^(.*?)\s+(?:in|under|inside)\s+(.+)$/i);
        const kindWord = query.match(/^(?:all\s+)?(files?|folders?|directories)\s*(?:named|called)?\s*(.*)$/i);
        const args: Record<string, unknown> = {};
        if (kindWord) {
            args.kind = /folder|director/i.test(kindWord[1]) ? "dir" : "file";
            query = kindWord[2] || "";
        }
        if (under) {
            query = under[1];
            args.under = unquote(under[2]);
        }
        if (query) args.query = unquote(query);
        return { kind: "tool", tool: "find_files", args };
    }

    // list a single directory
    m = text.match(/^(?:list|show)\s+(?:the\s+)?(?:contents?\s+of\s+)?(.+)$/i);
    if (m && looksLikePath(unquote(m[1]))) {
        return { kind: "tool", tool: "list_directory", args: { path: unquote(m[1]) } };
    }
    if (/^what('s| is) in\s+(.+)$/i.test(t)) {
        const p = t.match(/^what('s| is) in\s+(.+)$/i)![2];
        if (looksLikePath(unquote(p))) return { kind: "tool", tool: "list_directory", args: { path: unquote(p) } };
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
