import { chatOnce, resolveBackend, type Backend, type Msg } from "./llm.ts";
import { parseCommand, summarize } from "./rules.ts";
import { TOOL_SPEC, runTool } from "../tools.ts";
import { collapseHome } from "../paths.ts";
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
        `You are ${cfg.name}, a voice assistant running locally on the user's Linux laptop.`,
        `Your reply is spoken aloud, so it must be one or two short sentences with no lists, markdown or code.`,
        "",
        "Reply with exactly ONE JSON object and nothing else:",
        '  {"tool":"<tool name>","args":{...}}   to inspect or change files',
        '  {"answer":"<short sentence>"}        when you can answer',
        "",
        "TOOLS",
        TOOL_SPEC,
        "",
        "RULES",
        "- Never invent file or directory contents. Use a tool first.",
        "- You may browse and read anywhere in the home folder except protected credential paths.",
        "- Writing only works for paths the user has authorised; if a write is refused, say so in one sentence and mention the command `nec policy allow-write <path>`.",
        "- Use '~' for the home folder. Today is " + today + ".",
        "- If a request is ambiguous, ask one short clarifying question with an answer, not a tool call.",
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
    const execute = (tool: string, args: Record<string, unknown>) => {
        opts.onTool?.(tool);
        const result = runTool(cfg, tool, args);
        calls.push({ tool, ok: result.ok, detail: result.text.split("\n")[0].slice(0, 160) });
        return result;
    };

    const early = parseCommand(userText);
    if (early?.kind === "answer") {
        history.push({ role: "user", content: userText }, { role: "assistant", content: early.answer });
        return { answer: early.answer, backend: "rules", calls };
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
                    if (calls.some((c) => c.tool === action.tool) && calls.length >= 3) {
                        history.push({ role: "user", content: userText });
                        return {
                            answer: "I could not settle that with the tools I have. Try naming the file or folder directly.",
                            backend: backend.label,
                            calls,
                        };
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
