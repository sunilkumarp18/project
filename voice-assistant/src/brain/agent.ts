import { chatOnce, resolveBackend, type Backend, type Msg } from "./llm.ts";
import { parseCommand, summarize, noteFile, noteDir, lastDirPath, forgetPaths } from "./rules.ts";
import { memoryPrompt, learnFromTurn, learnIfDue, rememberSkill } from "../memory.ts";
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

/** Tools whose result is the final answer. */
const ACTION_TOOLS = new Set([
    "open_app", "close_app", "open_path", "open_url", "create_directory", "set_volume", "set_mute",
    "set_brightness", "set_wifi", "set_bluetooth", "set_radios", "set_airplane", "set_location",
    "set_night_light", "set_dark_mode", "set_do_not_disturb", "set_power_profile", "set_touchpad",
    "set_tap_to_click", "set_auto_brightness", "set_natural_scroll", "set_timer",
    "list_timers", "lock_screen", "notify", "write_file", "create_files", "remove_path", "system_status", "list_apps",
]);

/** Successful actions are worth writing into the notebook; reads and status are not. */
const LEARNED_TOOLS = new Set([
    "open_app", "close_app", "open_path", "open_url", "create_directory", "set_volume", "set_mute",
    "set_brightness", "set_wifi", "set_bluetooth", "set_radios", "set_airplane", "set_location",
    "set_night_light", "set_dark_mode", "set_do_not_disturb", "set_power_profile", "set_touchpad",
    "set_tap_to_click", "set_auto_brightness", "set_natural_scroll", "set_timer", "lock_screen", "notify", "write_file", "create_files", "remove_path",
]);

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
        `Speak like a person having a conversation: contractions, plain warm words, no jargon, no metric dumps, and never read out raw data you did not need.`,
        `Lead with the answer a friend would give. "You're on Vodafone-EB6F, signal's about half." not "SSID: Vodafone-EB6F, SIGNAL: 49%."`,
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
        'A: {"tool":"system_status","args":{"topic":"all"}}',
        'Q: which wifi am I connected to',
        'A: {"tool":"system_status","args":{"topic":"wifi"}}',
        'Q: how much disk space is left',
        'A: {"tool":"system_status","args":{"topic":"disk"}}',
        'Q: open my downloads folder',
        'A: {"tool":"open_path","args":{"path":"~/Downloads"}}',
        'Q: open prime video on brave',
        'A: {"tool":"open_url","args":{"url":"primevideo.com","browser":"brave"}}',
        'Q: turn on the night light',
        'A: {"tool":"set_night_light","args":{"enabled":true}}',
        'Q: turn on WiFi and Bluetooth',
        'A: {"tool":"set_radios","args":{"wifi":true,"bluetooth":true}}',
        'Q: create a folder called invoices',
        'A: {"tool":"create_directory","args":{"path":"~/invoices"}}',
        'Q: now put a file in it called march.md',
        'A: {"tool":"write_file","args":{"path":"~/invoices/march.md","content":""}}',
        'Q: delete the old invoices folder',
        'A: {"tool":"remove_path","args":{"path":"~/invoices"}}',
        "",
        memoryPrompt(),
        "",
        "TOOLS",
        TOOL_SPEC,
        "",
        "RULES",
        "- Anything about files, folders, counts or file contents REQUIRES a tool call first. Never answer those from memory.",
        "- Anything about this machine (wifi, battery, time, disk, memory, cpu, brightness, volume, installed apps) REQUIRES system_status or list_apps; never guess those values.",
        "- Only paths that exist are valid. If a tool reports that a path does not exist, retry with a path you found with find_files or list_all_directories.",
        "- You may read anywhere in the home folder except protected credential paths.",
        "- Writing and deleting only work for authorised paths, and ~/workspace is one. Anywhere else, say in one sentence that you are not allowed there yet.",
        "- remove_path deletes a file, or a folder and everything in it. Use it when asked to delete; never delete anything the user did not name.",
        `- Today is ${today}.`,
        "- If the request is too vague to act on, answer with one short clarifying question.",
        `- The folder you last made or listed is ${lastDirPath() ?? "none yet"}. "it", "there" and "that folder" mean it.`,
        "- You keep a notebook of folders and files you have made. Use it when the user refers to something you did earlier; never claim to remember anything that is not in it.",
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

/**
 * A small model that sees recent history can turn "done it" into a radio command.
 * Only let an action through when the words support it; the user hears a question
 * instead of losing Wi-Fi.
 */
function actionGuard(tool: string, text: string): string | null {
    const t = text.toLowerCase();
    const has = (re: RegExp) => re.test(t);
    const settingPronoun = has(/^(?:set|change|make|turn|reduce|lower|dim|increase|raise)\s+(?:it|that)\b/);
    if (["set_wifi", "set_bluetooth", "set_radios", "set_airplane"].includes(tool) &&
        !has(/\b(?:wifi|wi-fi|wireless|bluetooth|airplane|radio|network)\b/) && !settingPronoun) {
        return "I didn't hear which radio you meant. Wi-Fi, Bluetooth, or airplane mode?";
    }
    if (tool === "set_brightness" && !has(/\b(?:brightness|screen|bright|dim)\b|%/) && !settingPronoun) {
        return "I didn't hear a brightness level. What percentage should I set?";
    }
    if (tool === "set_volume" && !has(/\b(?:volume|sound|loud|audio)\b|%/) && !settingPronoun) {
        return "I didn't hear a volume level. What percentage should I set?";
    }
    if (tool === "set_mute" && !has(/\b(?:mute|unmute|silence|sound)\b/)) {
        return "Do you want me to mute or unmute the sound?";
    }
    if (tool === "set_night_light" && !has(/night\s*light|nightlight|temperature/)) {
        return "Do you want the night light on, off, or at a different temperature?";
    }
    if (tool === "set_location" && !has(/\blocation\b|\bgps\b/)) {
        return "Do you want location services on or off?";
    }
    if (tool === "set_dark_mode" && !has(/\bdark\b|\blight\b|appearance/)) {
        return "Do you want dark mode on or off?";
    }
    if (tool === "set_do_not_disturb" && !has(/do not disturb|\bdnd\b|notification/)) {
        return "Do you want Do Not Disturb on or off?";
    }
    if (tool === "set_power_profile" && !has(/\bpower\b|profile|saver|performance|balanced/)) {
        return "Which power profile: balanced, power saver, or performance?";
    }
    if (tool === "set_touchpad" && !has(/touchpad|trackpad/)) {
        return "Do you want the touchpad on or off?";
    }
    if (tool === "set_tap_to_click" && !has(/tap\s*to\s*click|\btap\b/)) {
        return "Do you want tap-to-click on or off?";
    }
    if (tool === "set_auto_brightness" && !has(/brightness|automatic|\bauto\b/)) {
        return "Do you want automatic brightness on or off?";
    }
    if (tool === "set_natural_scroll" && !has(/natural\s+scroll|scrolling/)) {
        return "Do you want natural scrolling on or off?";
    }
    return null;
}

/** Run one conversational turn: model plans, tools execute, result is spoken. */
export async function runTurn(
    cfg: Config,
    userText: string,
    opts: { onTool?: (name: string) => void; usesVoice?: boolean } = {},
): Promise<Turn> {
    const calls: ToolCallRecord[] = [];
    const done = new Map<string, import("../tools.ts").ToolResult>();
    const execute = (tool: string, args: Record<string, unknown>) => {
        opts.onTool?.(tool);
        const blocked = actionGuard(tool, userText);
        const result = blocked ? { ok: false, text: blocked } : runTool(cfg, tool, args);
        calls.push({ tool, ok: result.ok, detail: result.text.split("\n")[0].slice(0, 160) });
        // "rewrite it" and "what does it say" point at the file just used.
        if (result.ok && result.path && (tool === "read_file" || tool === "write_file")) noteFile(result.path);
        // "put something in it" points at the folder just made or listed.
        if (result.ok && result.path && (tool === "create_directory" || tool === "create_files" || tool === "list_directory")) {
            noteDir(result.path);
        }
        // What was deleted is no longer the thing "it" refers to.
        if (result.ok && result.path && tool === "remove_path") forgetPaths(result.path);
        if (result.ok) {
            done.set(tool, result);
            if (LEARNED_TOOLS.has(tool)) rememberSkill(tool, args, userText);
        }
        return result;
    };

    const early = parseCommand(userText);
    if (early?.kind === "exit") {
        return { answer: "Goodbye.", backend: "rules", calls };
    }
    // Learning happens on its own: every request is read for a stated preference or a
    // folder it mentions, and new things are picked up by the periodic look-around.
    learnIfDue(cfg);
    learnFromTurn(userText);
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
                    // A small model often re-requests a tool it just used. Answer from that
                    // result instead of repeating the work.
                    const already = done.get(action.tool);
                    if (already) {
                        const answer = summarize(action.tool, already);
                        history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
                        return { answer, backend: backend.label, calls };
                    }
                    const result = execute(action.tool, action.args);
                    // Actions speak for themselves: report the outcome instead of asking the
                    // model for another round trip (which drifts to unrelated tools).
                    if (ACTION_TOOLS.has(action.tool)) {
                        const answer = summarize(action.tool, result);
                        history.push({ role: "user", content: userText }, { role: "assistant", content: answer });
                        return { answer, backend: backend.label, calls };
                    }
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
