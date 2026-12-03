import { chatOnce, resolveBackend, type Backend, type Msg } from "./llm.ts";
import { parseCommand, summarize } from "./rules.ts";
import { TOOL_SPEC, runTool } from "../tools.ts";
import { HOME, collapseHome } from "../paths.ts";
import type { Config } from "../config.ts";

export interface ToolCallRecord {
    tool: string;
    ok: boolean;
    detail: string;
}

export interface Turn {
    answer: string;
    backend: string;
    calls: ToolCallRecord[];
}

let history: Msg[] = [];

export function resetHistory(): void {
    history = [];
}

function systemPrompt(cfg: Config): string {
    const today = new Date().toISOString().slice(0, 10);
    return [
        `You are ${cfg.name}, a voice assistant on the user's Linux laptop, in the spirit of Siri: you act, you do not explain how the user could act.`,
        `The user's home folder is ${HOME}. Use ~ for it. Never invent a different user name.`,
        `Your reply is spoken aloud, so it must be one or two short sentences with no lists, markdown or code.`,
        "",
        "Reply with exactly ONE JSON object and nothing else:",
        '  {"tool":"<tool name>","args":{...}}   to do something or look something up',
        '  {"answer":"<short sentence>"}        only when no tool is needed',
        "",
        "EXAMPLES",
        'Q: where is my voice assistant project',
        'A: {"tool":"find_files","args":{"query":"voice-assistant","kind":"dir"}}',
        'Q: turn the volume down a bit',
        'A: {"tool":"set_volume","args":{"delta":-10}}',
        'Q: open my browser',
        'A: {"tool":"open_app","args":{"name":"browser"}}',
        'Q: remind me in ten minutes',
        'A: {"tool":"set_timer","args":{"minutes":10}}',
        'Q: how is my laptop doing',
        'A: {"tool":"system_status","args":{}}',
        "",
        "TOOLS",
        TOOL_SPEC,
        "",
        "RULES",
        "- Anything about files, folders, counts or file contents REQUIRES a tool call first. Never answer those from memory.",
        "- Only paths that exist are valid. If a tool reports that a path does not exist, retry with a path you found with find_files or list_all_directories.",
        "- You may read anywhere in the home folder except protected credential paths.",
        "- Writing only works for authorised paths; if refused, say so in one sentence and mention `nec policy allow-write <path>`.",
        `- Today is ${today}.`,
        "- If the request is too vague to act on, answer with one short clarifying question.",
    ].join("\n");
}

function extractJson(raw: string): Record<string, unknown> | null {
    if (!raw) return null;
    const stripped = raw.replace(/^```(?:json)?/gm, "").replace(/```$/gm, "").trim();
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
        const parsed = JSON.parse(stripped.slice(start, end + 1));
        return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

function normalizeAction(obj: Record<string, unknown>): { tool: string; args: Record<string, unknown> } | null {
    const nested = (obj.action ?? obj.call) as Record<string, unknown> | undefined;
    const tool = (obj.tool ?? obj.name ?? nested?.tool ?? nested?.name) as string | undefined;
    const args = (obj.args ?? obj.arguments ?? nested?.args ?? nested?.arguments ?? {}) as Record<string, unknown>;
    if (typeof tool === "string" && tool.trim()) return { tool: tool.trim(), args: args ?? {} };
    return null;
}

function answerOf(obj: Record<string, unknown>): string | null {
    const a = obj.answer ?? obj.response ?? obj.final ?? obj.say;
    if (typeof a === "string" && a.trim()) return a.trim();
    return null;
}

/** Run one conversational turn: model plans, tools execute, result is spoken. */
export async function runTurn(
    cfg: Config,
    userText: string,
    opts: { onTool?: (name: string) => void; usesVoice?: boolean } = {},
): Promise<Turn> {
    const calls: ToolCallRecord[] = [];
    let last: { tool: string; result: import("../tools.ts").ToolResult } | null = null;
    const execute = (tool: string, args: Record<string, unknown>) => {
        opts.onTool?.(tool);
        const result = runTool(cfg, tool, args);
        calls.push({ tool, ok: result.ok, detail: result.text.split("\n")[0].slice(0, 160) });
        last = { tool, result };
        return result;
    };

    const early = parseCommand(userText);
    if (early?.kind === "answer") {
        history.push({ role: "user", content: userText }, { role: "assistant", content: early.answer });
        return { answer: early.answer, backend: "rules", calls };
    }
    // Clear file commands are executed deterministically: faster and far more
    // reliable than a small model, which stays for open-ended phrasing.
    if (early?.kind === "tool") {
        const result = execute(early.tool, early.args);
        const answer = summarize(early.tool, result);
        history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
        return { answer, backend: "rules", calls };
    }

    const backend: Backend | null = await resolveBackend(cfg);
    if (backend) {
        try {
            const trace: Msg[] = [];
            for (let step = 0; step < 6; step++) {
                const messages: Msg[] = [
                    { role: "system", content: systemPrompt(cfg) },
                    ...history.slice(-8),
                    { role: "user", content: userText },
                    ...trace,
                ];
                const raw = await chatOnce(cfg, backend, messages);
                const obj = extractJson(raw);
                if (!obj) {
                    const text = raw.trim();
                    if (text) {
                        history.push({ role: "user", content: userText }, { role: "assistant", content: text });
                        return { answer: text, backend: backend.label, calls };
                    }
                    break;
                }
                const answer = answerOf(obj);
                const action = normalizeAction(obj);
                if (action && !answer) {
                    // A small model can loop on the same tool; answer from what we already have.
                    if (calls.some((c) => c.tool === action.tool) && calls.length >= 3) {
                        const answer = last ? summarize(last.tool, last.result) : "I could not settle that with the tools I have.";
                        history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
                        return { answer, backend: backend.label, calls };
                    }
                    const result = execute(action.tool, action.args);
                    trace.push({ role: "assistant", content: JSON.stringify({ tool: action.tool, args: action.args }) });
                    trace.push({
                        role: "user",
                        content: `TOOL RESULT (${action.tool}) ${result.ok ? "ok" : "refused"}: ${result.text.slice(0, 4000)}\nNow reply with one JSON object only.`,
                    });
                    continue;
                }
                if (answer) {
                    history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
                    return { answer, backend: backend.label, calls };
                }
                break;
            }
        } catch (err) {
            if (!cfg.llm.allowFallback) throw err;
            console.error(`! model unavailable (${(err as Error).message}); using the offline parser`);
        }
    }

    // Offline fallback: deterministic parse, execute, describe.
    const parsed = parseCommand(userText);
    if (parsed?.kind === "tool") {
        const result = execute(parsed.tool, parsed.args);
        const answer = summarize(parsed.tool, result);
        history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
        return { answer, backend: "rules", calls };
    }
    const answer =
        parsed?.kind === "exit"
            ? "Goodbye."
            : "I did not catch a file command in that. I can list directories, find files, read a file, or write to a file you have authorised.";
    history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
    return { answer, backend: "rules", calls };
}

export function describeCalls(calls: ToolCallRecord[]): string {
    return calls.map((c) => `${c.ok ? "✓" : "✗"} ${c.tool} — ${c.detail}`).join("\n");
}

export { collapseHome };
