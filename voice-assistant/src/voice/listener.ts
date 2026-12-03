import { MicStream, micAvailable } from "./audio.ts";
import { transcribePcm, sttReady } from "./stt.ts";
import { speak, ttsReady } from "./tts.ts";
import { runTurn, describeCalls } from "../brain/agent.ts";
import { parseCommand } from "../brain/rules.ts";
import { logConversation } from "../log.ts";
import type { Config } from "../config.ts";

export interface WakeMatch {
    hit: boolean;
    command: string;
}

function tokens(input: string): string[] {
    return input
        .toLowerCase()
        .replace(/[^a-z0-9' ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .split(" ")
        .filter(Boolean);
}

function editDistance(a: string, b: string): number {
    if (a === b) return 0;
    const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let last = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
            last = tmp;
        }
    }
    return prev[b.length];
}

/**
 * The consonants of a word with k/g/q folded into c, so the spellings speech
 * recognition invents for a name collapse together: "necro", "negra", "neckro" and
 * "inacro" all become "ncr". Vowel guesses are what whisper gets wrong most.
 */
function soundKey(word: string): string {
    const letters = word.toLowerCase().replace(/[^a-z]/g, "");
    if (letters.length < 3) return letters;
    return letters
        .replace(/ph/g, "f")
        .replace(/[aeiouy]/g, "")
        .replace(/[kgq]/g, "c")
        .replace(/(.)\1+/g, "$1");
}

/**
 * Did the transcription say this word? Name words are compared by sound as well as
 * spelling, because "negra" is two edits away from "necro" and still obviously right.
 */
function sameWord(heard: string, wanted: string): boolean {
    if (heard === wanted) return true;
    if (wanted.length < 3) return false;
    const a = soundKey(heard);
    const b = soundKey(wanted);
    if (a && a === b && a.length >= 2) return true;
    // Only an exact skeleton match: allowing a typo here turns "nuclear" into "necro".
    return wanted.length >= 4 && editDistance(heard, wanted) <= 1;
}

/** Split "hey nova, what time is it" into a wake-word hit and the command. */
export function extractWake(text: string, words: string[]): WakeMatch {
    const heard = tokens(text);
    const sorted = [...words].map((w) => tokens(w)).filter((w) => w.length).sort((a, b) => b.length - a.length);
    for (const wanted of sorted) {
        if (heard.length < wanted.length) continue;
        let allMatch = true;
        for (let i = 0; i < wanted.length; i++) {
            if (!sameWord(heard[i], wanted[i])) {
                allMatch = false;
                break;
            }
        }
        if (!allMatch) continue;
        return { hit: true, command: heard.slice(wanted.length).join(" ").trim() };
    }
    return { hit: false, command: text };
}

export interface VoiceLoopOptions {
    verbose?: boolean;
    /** Handle a single command then return (used by occasional/one-shot modes). */
    once?: boolean;
    onStatus?: (status: string) => void;
}

/**
 * The Siri-style loop: the microphone stays open, ambient conversation is ignored
 * unless it starts with a wake word, and after an answer it keeps listening for a
 * follow-up for a few seconds without needing the wake word again.
 */
export async function runVoiceLoop(cfg: Config, opts: VoiceLoopOptions = {}): Promise<void> {
    if (!micAvailable()) {
        throw new Error("no microphone found (arecord sees no capture device)");
    }
    const stt = sttReady(cfg);
    if (!stt.ok) throw new Error(stt.reason ?? "speech recognition is not installed");
    const tts = ttsReady(cfg);

    const mic = new MicStream(cfg);
    mic.start();

    let stopping = false;
    let conversationUntil = 0;
    const words = cfg.wake.enabled ? cfg.wake.words : [""];

    const onSigint = () => {
        stopping = true;
        mic.stop();
    };
    process.once("SIGINT", onSigint);
    process.once("SIGTERM", onSigint);

    try {
        while (!stopping) {
            opts.onStatus?.("listening");
            let utterance;
            try {
                utterance = await mic.next({ waitMs: 2500 });
            } catch (err) {
                if (stopping) break;
                throw err;
            }
            if (!utterance) continue;

            const heard = transcribePcm(cfg, utterance.pcm);
            if (!heard.text) {
                if (opts.verbose) console.log("  (speech without words)");
                continue;
            }

            const now = Date.now();
            const inConversation = now < conversationUntil;
            const wake = extractWake(heard.text, words);
            const log = cfg.logs?.conversationMaxBytes;
            if (!wake.hit && !inConversation) {
                // Ordinary room conversation is not a command, but it is logged so the
                // wake word can be tuned from real evidence.
                logConversation({ heard: heard.text, accepted: false }, log);
                continue;
            }

            let command = wake.hit ? wake.command : heard.text;
            if (wake.hit && !command) {
                // Just the wake word: acknowledge and take the next sentence as the request.
                opts.onStatus?.("awake");
                if (cfg.wake.ack) {
                    const acks = ["Yes?", "Mm-hm?", "I'm listening.", "Go ahead.", "What can I do?"];
                    await speak(cfg, acks[Math.floor(Math.random() * acks.length)]);
                }
                mic.flush();
                const follow = await mic.next({ waitMs: 6000 });
                if (!follow) continue;
                command = transcribePcm(cfg, follow.pcm).text;
                if (!command) continue;
            }

            if (opts.verbose) console.log(`\n  you  › ${command}`);

            if (parseCommand(command)?.kind === "exit") {
                logConversation({ heard: heard.text, accepted: true, command, answer: "Goodbye." }, cfg.logs?.conversationMaxBytes);
                await speak(cfg, "Goodbye.");
                break;
            }

            opts.onStatus?.("thinking");
            const brainStarted = Date.now();
            const turn = await runTurn(cfg, command, { usesVoice: true });
            const brainMs = Date.now() - brainStarted;
            if (opts.verbose && turn.calls.length) {
                console.log(`  ↳ ${describeCalls(turn.calls).replace(/\n/g, "\n  ↳ ")}`);
            }
            console.log(`${cfg.name} › ${turn.answer}`);

            opts.onStatus?.(tts.ok ? "speaking" : "idle");
            const voiceStarted = Date.now();
            await speak(cfg, turn.answer);
            const voiceMs = Date.now() - voiceStarted;
            // Logged after speaking so the line records where the time actually went.
            logConversation({
                heard: heard.text,
                accepted: true,
                command,
                tools: turn.calls.map((c) => c.tool),
                answer: turn.answer,
                timing: { sttMs: heard.ms, brainMs, voiceMs },
            }, log);
            mic.flush();
            conversationUntil = Date.now() + cfg.wake.conversationMs;

            if (opts.once) break;
        }
    } finally {
        process.removeListener("SIGINT", onSigint);
        process.removeListener("SIGTERM", onSigint);
        mic.stop();
    }
}
