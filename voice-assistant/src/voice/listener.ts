import { MicStream, micAvailable } from "./audio.ts";
import { transcribePcm, sttReady } from "./stt.ts";
import { speak, ttsReady } from "./tts.ts";
import { runTurn, describeCalls } from "../brain/agent.ts";
import { parseCommand } from "../brain/rules.ts";
import { logConversation } from "../log.ts";
import { learnIfDue } from "../memory.ts";
import { runTool } from "../tools.ts";
import { acceptWakeCase, allWakeWords, autoHabitDue, learnWakeMishearing, rejectWakeCandidate } from "../learning.ts";
import { bargeThreshold, looksLikeEcho } from "./barge.ts";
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

/**
 * Ways of saying "I am done". Inside a chain they end the conversation politely
 * instead of stopping the assistant.
 */
/** Words that switch the assistant itself off, as opposed to ending one exchange. */
const DISMISS = /^(?:hey\s+|ok(?:ay)?\s+|hi\s+|hello\s+)?(?:necro\s+)?(?:goodbye|bye|bye[\s-]?bye|exit|quit|stop|go to sleep)[.!?]*$/i;

const CHAIN_END =
    /^(?:no|nope|nah|nothing|nothing else|nothing more|that'?s all|that'?s it|that is all|that is it|all good|i'?m good|we'?re good|i'?m done|stop|stop it|quit|exit|bye|goodbye|no thanks|no thank you|thanks|thank you|thank you necro|okay thanks|ok thanks|okay thank you|never ?mind)[.!?]*$/i;

const CHAIN_PROMPTS = ["Anything else?", "Anything else you need?", "What else can I do?"];
const CHAIN_BYE = [
    "Right, I'll be here if you need me.",
    "Okay. Just say my name when you need me.",
    "Alright. I'll be here.",
];

function pick<T>(items: T[]): T {
    return items[Math.floor(Math.random() * items.length)];
}

/** Warn once per process when the speakers make interruption impossible. */
let warnedAboutEcho = false;

/**
 * Speak an answer and listen at the same time. The first word over the echo stops
 * the player in the same beat, then the sentence is read to its end and returned as
 * the next request. Null means the answer finished without an interruption.
 */
async function speakAnswer(
    cfg: Config,
    text: string,
    mic: MicStream,
    opts: { verbose?: boolean } = {},
): Promise<string | null> {
    if (!cfg.wake.bargeIn) {
        await speak(cfg, text);
        return null;
    }
    const playAbort = new AbortController();
    const watchAbort = new AbortController();
    const speaking = speak(cfg, text, { signal: playAbort.signal });
    // Let the answer start, then measure what our own voice sounds like through the
    // microphone. On open laptop speakers that echo is louder than a person, so an
    // interruption cannot be told apart from the answer itself.
    await Bun.sleep(250);
    const echo = await mic.medianDb(400);
    if (echo > -30) {
        if (!warnedAboutEcho) {
            warnedAboutEcho = true;
            if (opts.verbose) console.log("  (interruptions need headphones: the speakers are too loud at the microphone)");
        }
        await speaking;
        return null;
    }
    const threshold = bargeThreshold(echo, cfg.wake.bargeRiseDb ?? 10);
    let spoke = false;
    const listening = mic.next({
        signal: watchAbort.signal,
        // The answer decides when this starts; twenty seconds caps a monologue.
        waitMs: 120000,
        maxMs: 20000,
        thresholdDb: threshold,
        // 240 ms of speech: long enough to reject a door or a click.
        minSpeechFrames: 12,
        hangoverMs: 450,
        // A short pre-roll keeps the tail of the answer out of the recording.
        prerollFrames: 6,
        // 200 ms of a clearly louder voice: a syllable of our own echo is not enough.
        announceFrames: 10,
        onSpeech: () => {
            spoke = true;
            playAbort.abort();
        },
    });
    try {
        await speaking;
        // Words that start exactly as the answer ends are still a request: only stop
        // the watcher when the answer finished without a voice over it.
        if (!spoke) watchAbort.abort();
        const heard = await listening;
        if (!heard) return null;
        mic.flush();
        const text2 = transcribePcm(cfg, heard.pcm).text.trim();
        if (!text2) return null;
        if (looksLikeEcho(text2, text)) {
            if (opts.verbose) console.log(`  (echo of my own voice: ${text2})`);
            return null;
        }
        return text2;
    } finally {
        watchAbort.abort();
    }
}

export interface VoiceLoopOptions {
    verbose?: boolean;
    /** Handle a single command then return (used by occasional/one-shot modes). */
    once?: boolean;
    onStatus?: (status: string) => void;
}

/**
 * The Siri-style loop: the microphone stays open, ambient conversation is ignored
 * unless it starts with a wake word, and after an answer Necro stays in the
 * conversation. A follow-up needs no wake word; if nothing is said for ten seconds
 * Necro asks whether there is anything else, and a "no" ends the chain.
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
    const chaining = cfg.wake.chain !== false;
    let inChain = false;
    let conversationUntil = 0;
    /** A command produced by the "anything else?" prompt, handled on the next pass. */
    let pending: string | null = null;
    let words = cfg.wake.enabled ? allWakeWords(cfg.wake.words) : [""];

    const onSigint = () => {
        stopping = true;
        mic.stop();
    };
    process.once("SIGINT", onSigint);
    process.once("SIGTERM", onSigint);

    /** End the chain politely and go back to waiting for the wake word. */
    const endChain = async (heard: string, command: string): Promise<void> => {
        const bye = pick(CHAIN_BYE);
        inChain = false;
        conversationUntil = 0;
        await speak(cfg, bye);
        logConversation({ heard, accepted: true, command, answer: bye }, cfg.logs?.conversationMaxBytes);
        mic.flush();
    };

    /** Asked after ten seconds of silence: is there anything else? */
    const askAnythingElse = async (): Promise<string | null> => {
        opts.onStatus?.(tts.ok ? "speaking" : "idle");
        await speak(cfg, pick(CHAIN_PROMPTS));
        mic.flush();
        await Bun.sleep(150);
        opts.onStatus?.("listening (follow-up)");
        const follow = await mic.next({ waitMs: cfg.wake.chainPromptWaitMs });
        const heard = follow ? transcribePcm(cfg, follow.pcm) : null;
        const text = heard?.text?.trim() ?? "";
        if (!text) {
            // Silence is not a request; close the chain without inventing an answer.
            inChain = false;
            conversationUntil = 0;
            mic.flush();
            return null;
        }
        if (CHAIN_END.test(text) || parseCommand(text)?.kind === "exit") {
            await endChain(text, text);
            return null;
        }
        if (opts.verbose) console.log(`  (follow-up) ${text}`);
        inChain = true;
        return text;
    };

    try {
        while (!stopping) {
            // Learn whatever is new in the authorised folders, once a day.
            const learned = learnIfDue(cfg);
            if (learned && opts.verbose) console.log(`  (memory) ${learned.text}`);

            // A habit accepted three times runs itself when its hour comes around,
            // even if the daemon has been up since yesterday. Policy still applies.
            const dueHabit = autoHabitDue();
            if (dueHabit) {
                const result = runTool(cfg, dueHabit.tool, dueHabit.args);
                if (opts.verbose) console.log(`  (habit) ${result.text}`);
            }

            opts.onStatus?.(inChain ? "listening (follow-up)" : "listening");
            const followUpOpen = chaining ? inChain : Date.now() < conversationUntil;

            let command: string | null = null;
            let heardText = "";
            let wakeHit = false;
            let sttMs = 0;

            if (pending !== null) {
                // Already heard: it came from the "anything else?" prompt.
                command = pending;
                heardText = pending;
                pending = null;
            } else {
                let utterance;
                try {
                    utterance = await mic.next({ waitMs: followUpOpen ? cfg.wake.chainIdleMs : 2500 });
                } catch (err) {
                    if (stopping) break;
                    throw err;
                }
                if (!utterance) {
                    // Ten seconds of silence after an answer: offer to keep going.
                    if (inChain) pending = await askAnythingElse();
                    continue;
                }

                const heard = transcribePcm(cfg, utterance.pcm);
                if (!heard.text) {
                    if (opts.verbose) console.log("  (speech without words)");
                    if (inChain) pending = await askAnythingElse();
                    continue;
                }

                const wake = extractWake(heard.text, words);
                wakeHit = wake.hit;
                if (!wakeHit && !followUpOpen) {
                    // A near-miss is only a candidate. It must recur on several days,
                    // and the user confirms it here before it can wake the assistant.
                    // Only source audio reaches this path; tool output never does.
                    const sighting = learnWakeMishearing(heard.text, words);
                    if (sighting?.ready) {
                        opts.onStatus?.("awake");
                        const candidate = sighting.case;
                        await speak(cfg, `I keep hearing "${candidate.heard}" as my wake word. Should I add it?`);
                        mic.flush();
                        const answer = await mic.next({ waitMs: 5000 });
                        const reply = answer ? transcribePcm(cfg, answer.pcm).text.trim() : "";
                        if (/^(?:yes|yeah|yep|sure|okay|ok|please do|do it)\b/i.test(reply)) {
                            acceptWakeCase(candidate.heard, candidate.corrected);
                            words = allWakeWords(cfg.wake.words);
                            await speak(cfg, "Okay. I'll listen for that too.");
                        } else {
                            // A no, or silence, discards it; it must be observed three
                            // times again before we ask again.
                            rejectWakeCandidate(candidate.heard, candidate.corrected);
                            if (reply) await speak(cfg, "Okay, I won't use that.");
                        }
                    }
                    // Ordinary room conversation is not a command, but it is logged so the
                    // wake word can be tuned from real evidence.
                    logConversation({ heard: heard.text, accepted: false }, cfg.logs?.conversationMaxBytes);
                    continue;
                }

                heardText = heard.text;
                sttMs = heard.ms;
                command = wakeHit ? wake.command : heard.text;

                if (wakeHit && !command) {
                    // Just the wake word: acknowledge and take the next sentence as the request.
                    opts.onStatus?.("awake");
                    if (cfg.wake.ack) {
                        await speak(cfg, pick(["Yes?", "Mm-hm?", "I'm listening.", "Go ahead.", "What can I do?"]));
                    }
                    mic.flush();
                    const follow = await mic.next({ waitMs: 6000 });
                    if (!follow) continue;
                    command = transcribePcm(cfg, follow.pcm).text;
                    heardText = command;
                    sttMs = 0;
                    if (!command) continue;
                }
            }

            // A wake word followed by silence used to reach the brain as an empty
            // command and get a spoken "Alright. I'll be here." for nothing.
            if (!command.trim()) {
                opts.onStatus?.("listening");
                continue;
            }

            if (opts.verbose) console.log(`\n  you  › ${command}`);

            const parsed = parseCommand(command);
            // "goodbye", "bye", "exit": the assistant switches itself off, wake word or
            // not. "shut down" is a machine command and arrives as a tool instead.
            // "that's all" inside a conversation only ends the chain, so a polite close
            // does not switch the assistant off.
            if (parsed?.kind === "exit") {
                const dismissive = DISMISS.test(command.trim());
                if (!(inChain && !dismissive)) {
                    logConversation({ heard: heardText, accepted: true, command, answer: "Goodbye." }, cfg.logs?.conversationMaxBytes);
                    await speak(cfg, "Goodbye.");
                    break;
                }
            }
            if (inChain && CHAIN_END.test(command.trim())) {
                // "that's all", "no thanks": the chain is over, the assistant stays.
                await endChain(heardText, command);
                continue;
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
            const interruption = await speakAnswer(cfg, turn.answer, mic, { verbose: opts.verbose });
            const voiceMs = Date.now() - voiceStarted;
            // Logged after speaking so the line records where the time actually went.
            logConversation({
                heard: heardText,
                accepted: true,
                command,
                tools: turn.calls.map((c) => c.tool),
                answer: turn.answer,
                timing: { sttMs, brainMs, voiceMs },
            }, cfg.logs?.conversationMaxBytes);

            if (interruption) {
                // The user talked over the answer: answer that next, without a wake word.
                if (opts.verbose) console.log(`  (interrupted) ${interruption}`);
                pending = interruption;
                inChain = chaining;
                conversationUntil = Date.now() + cfg.wake.conversationMs;
                if (opts.once) break;
                continue;
            }

            mic.flush();
            // Stay in the conversation: the next request needs no wake word.
            inChain = chaining;
            conversationUntil = Date.now() + cfg.wake.conversationMs;

            if (opts.once) break;
        }
    } finally {
        process.removeListener("SIGINT", onSigint);
        process.removeListener("SIGTERM", onSigint);
        mic.stop();
    }
}
