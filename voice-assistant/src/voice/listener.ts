import { MicStream, micAvailable } from "./audio.ts";
import { transcribePcm, sttReady } from "./stt.ts";
import { speak, ttsReady } from "./tts.ts";
import { runTurn, describeCalls } from "../brain/agent.ts";
import { parseCommand } from "../brain/rules.ts";
import type { Config } from "../config.ts";

export interface WakeMatch {
    hit: boolean;
    command: string;
}

/** Split "hey nova, what time is it" into a wake-word hit and the command. */
export function extractWake(text: string, words: string[]): WakeMatch {
    const normalized = text
        .toLowerCase()
        .replace(/[“”"']/g, "")
        .replace(/^\s*(ok|okay|hey|hi|hello|yo)[,!.\s]+/i, (m) => (/(hey|ok|okay)/i.test(m) ? m.trim() + " " : ""))
        .replace(/\s+/g, " ")
        .trim();

    const sorted = [...words].sort((a, b) => b.length - a.length);
    for (const word of sorted) {
        const w = word.toLowerCase().trim();
        if (!w) continue;
        if (normalized === w) return { hit: true, command: "" };
        if (normalized.startsWith(w + " ") || normalized.startsWith(w + ",") || normalized.startsWith(w + ".")) {
            return { hit: true, command: text.slice(text.toLowerCase().indexOf(w) + w.length).replace(/^[\s,.:;!?-]+/, "").trim() };
        }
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
                utterance = await mic.next({ waitMs: 2500, maxMs: 20 });
            } catch (err) {
                if (stopping) break;
                throw err;
            }
            if (!utterance) continue;

            const heard = transcribePcm(cfg, utterance.pcm);
            if (!heard.text) continue;

            const now = Date.now();
            const inConversation = now < conversationUntil;
            const wake = extractWake(heard.text, words);
            if (!wake.hit && !inConversation) {
                // Ordinary room conversation is not a command.
                continue;
            }

            let command = wake.hit ? wake.command : heard.text;
            if (wake.hit && !command) {
                // Just the wake word: acknowledge and take the next sentence as the request.
                opts.onStatus?.("awake");
                if (cfg.wake.ack) await speak(cfg, "Yes?");
                mic.flush();
                const follow = await mic.next({ waitMs: 6000 });
                if (!follow) continue;
                command = transcribePcm(cfg, follow.pcm).text;
                if (!command) continue;
            }

            if (opts.verbose) console.log(`\n  you  › ${command}`);

            if (parseCommand(command)?.kind === "exit") {
                await speak(cfg, "Goodbye.");
                break;
            }

            opts.onStatus?.("thinking");
            const turn = await runTurn(cfg, command, { usesVoice: true });
            if (opts.verbose && turn.calls.length) {
                console.log(`  ↳ ${describeCalls(turn.calls).replace(/\n/g, "\n  ↳ ")}`);
            }
            console.log(`${cfg.name} › ${turn.answer}`);

            opts.onStatus?.(tts.ok ? "speaking" : "idle");
            await speak(cfg, turn.answer);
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
