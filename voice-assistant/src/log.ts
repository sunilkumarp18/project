import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CHANGES_LOG, CONVERSATION_LOG } from "./paths.ts";

export const CONVERSATION_MAX_BYTES = 256 * 1024;
export const CHANGES_MAX_BYTES = 512 * 1024;

/** Local time, so the log lines match what the clock in the panel shows. */
function stamp(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Append a block to a log file. When the file would grow past `maxBytes` the same
 * file is rewritten from scratch (it does not grow without bound, and no second
 * file is created).
 */
export function appendCapped(path: string, text: string, maxBytes: number): void {
    const block = text.endsWith("\n") ? text : `${text}\n`;
    let size = 0;
    try {
        size = statSync(path).size;
    } catch {
        size = 0;
    }
    try {
        mkdirSync(dirname(path), { recursive: true });
        if (size + Buffer.byteLength(block) > maxBytes) {
            writeFileSync(path, `--- log rewritten at ${stamp()} (size limit ${maxBytes} bytes) ---\n${block}`);
        } else {
            appendFileSync(path, block);
        }
    } catch {
        /* logging must never break the assistant */
    }
}

export interface ConversationEntry {
    /** Raw transcription. */
    heard: string;
    /** Did it start with a wake word, or was it a follow-up? */
    accepted: boolean;
    /** Command handed to the brain, when accepted. */
    command?: string;
    /** Tool(s) that ran. */
    tools?: string[];
    /** What was spoken back. */
    answer?: string;
    /** Why it was ignored, when it was. */
    note?: string;
    /** Where the seconds went: transcription, thinking, speech synthesis. */
    timing?: { sttMs: number; brainMs: number; voiceMs: number };
}

/** One line per utterance: what was heard and what Necro did about it. */
export function logConversation(entry: ConversationEntry, maxBytes = CONVERSATION_MAX_BYTES): void {
    if (entry.accepted) {
        const tools = entry.tools?.length ? ` tools=${entry.tools.join(",")}` : "";
        const t = entry.timing;
        const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
        const timings = t ? `  (heard ${seconds(t.sttMs)}, thought ${seconds(t.brainMs)}, spoke ${seconds(t.voiceMs)})` : "";
        const lines = [
            `${stamp()} HEARD  "${entry.heard}"`,
            `${stamp()} COMMAND "${entry.command ?? ""}"${tools}`,
            `${stamp()} ANSWER "${entry.answer ?? ""}"${timings}`,
        ];
        appendCapped(CONVERSATION_LOG, lines.join("\n"), maxBytes);
        return;
    }
    appendCapped(
        CONVERSATION_LOG,
        `${stamp()} HEARD  "${entry.heard}"  (ignored${entry.note ? `: ${entry.note}` : ", no wake word"})`,
        maxBytes,
    );
}

export interface ChangeEntry {
    /** What was done, in a few words. */
    summary: string;
    /** Commands that ran. */
    commands?: string[];
    /** Their combined output (trimmed). */
    output?: string;
}

/** Record a change with the commands and output behind it. */
export function logChange(entry: ChangeEntry, maxBytes = CHANGES_MAX_BYTES): void {
    const parts = [`${stamp()} ===== ${entry.summary}`];
    for (const command of entry.commands ?? []) parts.push(`$ ${command.replace(/\n/g, "\n  ")}`);
    if (entry.output?.trim()) {
        parts.push(`--- output ---`, entry.output.trim().slice(0, 8000), `--- end ---`);
    }
    appendCapped(CHANGES_LOG, parts.join("\n"), maxBytes);
}
