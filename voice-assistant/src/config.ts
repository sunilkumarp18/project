import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_FILE, HOME, MODELS_DIR, TMP_DIR, VOICES_DIR, DATA_DIR } from "./paths.ts";

export interface SttConfig {
    binary: string;
    model: string;
    language: string;
    threads: number;
}

export interface ElevenLabsConfig {
    /** The key file, mode 600. systemd does not inherit the shell's environment. */
    keyFile: string;
    /** Read the key from here first, so `nec say` in a shell with the key works too. */
    apiKeyEnv: string;
    voiceId: string;
    /** The name the API reports, kept so the CLI and doctor can show it offline. */
    voiceName: string;
    modelId: string;
    outputFormat: string;
    /** 0 is steady, 1 is lively. A calmer voice is easier to follow. */
    stability: number;
    similarityBoost: number;
    style: number;
    speakerBoost: boolean;
    timeoutMs: number;
}

export interface TtsConfig {
    /**
     * "piper" keeps every word on this machine. "elevenlabs" sends the answer text
     * to the ElevenLabs API and falls back to Piper when it cannot answer.
     */
    provider: "piper" | "elevenlabs";
    /** The 2023 Piper binary. The current engine is the piper1 wrapper beside it. */
    binary: string;
    voice: string;
    /**
     * "piper1" uses the current Piper (via the piper1 wrapper) which understands the
     * multi-codepoint phonemes British voices ship. "piper" forces the 2023 binary,
     * which needs those phonemes stripped and sounds worse for it.
     */
    engine: "piper1" | "piper";
    speaker: number;
    /** Piper pacing: 1.0 is natural, a little higher reads names more clearly. */
    lengthScale: number;
    /** Silence between sentences, in seconds. */
    sentenceSilence: number;
    /** Generator noise; lower is steadier and clearer. */
    noiseScale: number;
    /** Phoneme-width variation. */
    noiseW: number;
    /** "pw-play", "aplay", "ffplay" or "none" (prints instead of speaking). */
    player: string;
    enabled: boolean;
    elevenlabs: ElevenLabsConfig;
}

export interface LlmConfig {
    /** "auto" probes a local llama.cpp/ollama server, then API keys. "off" forces the offline parser. */
    provider: "auto" | "local" | "openai" | "anthropic" | "off";
    baseUrl: string;
    model: string;
    apiKeyEnv: string;
    maxTokens: number;
    temperature: number;
    /** Use the built-in rule parser as fallback when no model answers. */
    allowFallback: boolean;
}

export interface VoiceConfig {
    /** Recording command; uses ALSA arecord by default. */
    recorder: string;
    /** Silence threshold in dBFS (overrides auto-calibration when set). */
    silenceDb: number | null;
    maxSeconds: number;
    /** Stop listening if no speech starts within this many seconds. */
    waitSeconds: number;
    /** Trailing silence that ends an utterance. */
    hangoverMs: number;
}

export interface PolicyConfig {
    /** Directories the assistant may read from (globs allowed). */
    readRoots: string[];
    /** Exact files or globs the assistant may write to. Empty by default. */
    writeAllow: string[];
    /** Extra names/paths to block, on top of the built-in deny list. */
    deny: string[];
}

export interface WakeConfig {
    /** Listen for a wake word instead of acting on every utterance. */
    enabled: boolean;
    /** Accepted wake words, longest first is computed automatically. */
    words: string[];
    /** After an answer, keep listening for follow-ups for this long. */
    conversationMs: number;
    /** Say "Yes?" when only the wake word was heard. */
    ack: boolean;
    /** Stay in the conversation after an answer, so no wake word is needed again. */
    chain: boolean;
    /** Silence in the chain before Necro asks whether there is anything else. */
    chainIdleMs: number;
    /** How long Necro waits for that answer before it ends the chain politely. */
    chainPromptWaitMs: number;
    /** Let the user talk over an answer; speech stops at once and becomes the next request. */
    bargeIn: boolean;
    /** How much louder than its own echo the user must be, in dB. */
    bargeRiseDb: number;
}

export interface Config {
    name: string;
    stt: SttConfig;
    tts: TtsConfig;
    llm: LlmConfig;
    voice: VoiceConfig;
    wake: WakeConfig;
    policy: PolicyConfig;
    index: { maxDepth: number; maxEntries: number; extraRoots: string[] };
    logs: { conversationMaxBytes: number; changesMaxBytes: number };
}

export function defaultConfig(): Config {
    return {
        name: "Necro",
        stt: {
            binary: join(DATA_DIR, "bin", "whisper-cli"),
            model: join(MODELS_DIR, "ggml-base.en.bin"),
            language: "en",
            // whisper.cpp is fastest at one thread per physical core; more just adds
            // contention. 6 on this laptop: 1.8 s for a short command.
            threads: Math.max(4, Math.min(6, Math.floor((Number(process.env.NPROC) || 12) / 2))),
        },
        tts: {
            provider: "piper",
            binary: join(DATA_DIR, "piper", "piper"),
            // A Scottish female voice: Necro's lead, and a change from the English Jenny.
            // `nec voice jenny` (the clearest in tests), `cori` or `lessac` switch it.
            voice: join(VOICES_DIR, "en_GB-alba-medium.onnx"),
            // The current engine, so aɪ/aʊ/ɔɪ/eɪ/oʊ are spoken as diphthongs instead
            // of being split into two vowels by the 2023 binary.
            engine: "piper1",
            speaker: 0,
            // A touch slower than natural, with a beat between sentences.
            lengthScale: 1.05,
            sentenceSilence: 0.4,
            // Less random variation: a steadier, clearer voice.
            noiseScale: 0.35,
            noiseW: 0.8,
            player: "auto",
            enabled: true,
            elevenlabs: {
                // The key is separate from the settings: config.json is readable and
                // easy to copy around; this file stays 0600.
                keyFile: join(dirname(CONFIG_FILE), "elevenlabs.key"),
                apiKeyEnv: "ELEVENLABS_API_KEY",
                voiceId: "",
                voiceName: "",
                // Fast and clear; `nec voice elevenlabs --model eleven_v4` for the
                // most expressive one, `eleven_multilingual_v2` for steady long reads.
                modelId: "eleven_flash_v2_5",
                // 44.1 kHz MP3 is available without a Pro subscription.
                outputFormat: "mp3_44100_128",
                stability: 0.4,
                similarityBoost: 0.75,
                style: 0,
                speakerBoost: true,
                timeoutMs: 15000,
            },
        },
        llm: {
            // "local" keeps Necro fully offline: no cloud key is ever used.
            provider: "local",
            baseUrl: "",
            model: "necro",
            apiKeyEnv: "OPENAI_API_KEY",
            maxTokens: 240,
            temperature: 0.2,
            allowFallback: true,
        },
        voice: {
            recorder: "arecord",
            silenceDb: null,
            maxSeconds: 20,
            waitSeconds: 8,
            hangoverMs: 650,
        },
        wake: {
            enabled: true,
            // Speech recognition hears the name as "negra", "neckra" and so on; the
            // listener also compares a phonetic skeleton, so these are belt and braces.
            words: [
                "hey necro", "hi necro", "okay necro", "necro", "negra", "neckra", "nechro",
                "nekro", "neekro", "nikro", "nicro", "necroh", "inacro", "jarvis",
            ],
            conversationMs: 8000,
            ack: true,
            // "make a folder, now put files in it": one wake word, then a chain of
            // requests. Ten seconds of silence is the cue to ask if there is more.
            chain: true,
            chainIdleMs: 10000,
            chainPromptWaitMs: 7000,
            // "necro, stop" or a new request in the middle of an answer: stop talking
            // and listen. The threshold follows the loudness of Necro's own voice.
            bargeIn: true,
            bargeRiseDb: 10,
        },
        policy: {
            readRoots: ["~"],
            // The folder the user keeps their work in, so "create a file in workspace"
            // just works. Everything else still needs `nec policy allow-write`.
            writeAllow: ["~/workspace/**"],
            deny: [],
        },
        index: {
            maxDepth: 4,
            maxEntries: 20000,
            extraRoots: [],
        },
        logs: {
            conversationMaxBytes: 256 * 1024,
            changesMaxBytes: 512 * 1024,
        },
    };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep-merge stored settings over the defaults so new keys appear after upgrades. */
function merge<T>(base: T, override: unknown): T {
    if (!isPlainObject(override)) return base;
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [key, value] of Object.entries(override)) {
        const current = out[key];
        out[key] = isPlainObject(value) && isPlainObject(current) ? merge(current, value) : value;
    }
    return out as T;
}

export function ensureDirs(): void {
    for (const dir of [DATA_DIR, dirname(CONFIG_FILE), TMP_DIR, MODELS_DIR, VOICES_DIR]) {
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }
}

export function loadConfig(): Config {
    ensureDirs();
    if (!existsSync(CONFIG_FILE)) {
        const cfg = defaultConfig();
        saveConfig(cfg);
        return cfg;
    }
    try {
        const stored = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
        return merge(defaultConfig(), stored);
    } catch (err) {
        console.error(`! Could not parse ${CONFIG_FILE}: ${(err as Error).message}. Using defaults.`);
        return defaultConfig();
    }
}

export function saveConfig(cfg: Config): void {
    ensureDirs();
    writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + "\n");
}

export const configPath = CONFIG_FILE;
export const homeDir = HOME;
