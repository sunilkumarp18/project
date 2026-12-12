import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TMP_DIR, VOICES_DIR } from "../paths.ts";
import { playWav } from "./audio.ts";
import { elevenSpeak } from "./elevenlabs.ts";
import type { Config } from "../config.ts";

/**
 * The voices Necro leads with when the configured one is not on disk: the clear
 * British female lead, then the expressive British one, the Scottish one, and the
 * American voice as a last resort.
 */
export const LEAD_VOICES: Array<{ file: string; label: string }> = [
    { file: "en_GB-alba-medium.onnx", label: "Alba — Scottish female" },
    { file: "en_GB-jenny_dioco-medium.onnx", label: "Jenny — British female, clear" },
    { file: "en_GB-cori-high.onnx", label: "Cori — British female, warm" },
    { file: "en_US-lessac-high.onnx", label: "Lessac — American female" },
    { file: "en_US-lessac-medium.onnx", label: "Lessac — American female (medium)" },
];

/**
 * A voice counts when the model and its config are on disk. Newer British voices use
 * multi-codepoint phonemes ("aɪ"); `voiceConfig` below makes those speakable.
 */
function usable(path: string): boolean {
    try {
        if (!existsSync(path) || !existsSync(`${path}.json`)) return false;
        return statSync(path).size > 20 * 1024 * 1024;
    } catch {
        return false;
    }
}

/**
 * Which Piper engine is in use. The piper1 wrapper is the current Piper, which
 * understands multi-codepoint phonemes. Without it, Necro falls back to the 2023
 * binary and must strip those keys, which costs clarity on British voices.
 */
function engineChoice(cfg: Config): { engine: "piper1" | "piper"; binary: string } {
    if (cfg.tts.engine === "piper") return { engine: "piper", binary: cfg.tts.binary };
    const wrapper = join(dirname(cfg.tts.binary), "piper1");
    // The wrapper is only useful with its Python package and a python3 to run it.
    const pkg = join(dirname(cfg.tts.binary), "..", "piper-pkg", "piper_tts", "__init__.py");
    if (existsSync(wrapper) && existsSync(pkg) && Bun.which("python3")) {
        return { engine: "piper1", binary: wrapper };
    }
    return { engine: "piper", binary: cfg.tts.binary };
}

export function ttsEngine(cfg: Config): "piper1" | "piper" {
    return engineChoice(cfg).engine;
}

/** The executable to run: the wrapper for the new engine, else the 2023 binary. */
export function ttsBinary(cfg: Config): string {
    return engineChoice(cfg).binary;
}

/**
 * The config file Piper should load. The 2023 binary rejects a phoneme map with
 * multi-codepoint symbols, which every newer British voice (Jenny, Alba, VCTK)
 * ships, so it gets a copy without those keys. The current engine reads the original
 * and pronounces the diphthongs properly, which is why it is the default.
 */
export function voiceConfig(voice: string, engine: "piper1" | "piper" = "piper1"): string {
    if (engine === "piper1") return `${voice}.json`;
    const source = `${voice}.json`;
    try {
        const model = JSON.parse(readFileSync(source, "utf8")) as { phoneme_id_map?: Record<string, unknown> };
        const map = model.phoneme_id_map ?? {};
        const multi = Object.keys(map).filter((symbol) => [...symbol].length > 1);
        if (!multi.length) return source;
        const out = `${voice}.nec.json`;
        try {
            if (statSync(out).mtimeMs >= statSync(source).mtimeMs) return out;
        } catch { /* not written yet */ }
        const single: Record<string, unknown> = {};
        for (const [symbol, id] of Object.entries(map)) {
            if ([...symbol].length === 1) single[symbol] = id;
        }
        writeFileSync(out, JSON.stringify({ ...model, phoneme_id_map: single }));
        return out;
    } catch {
        return source;
    }
}

export function ttsVoice(cfg: Config): string {
    // NEC_VOICE overrides for one run: "nec say 'hi'" with another voice, no config edit.
    // Accepts a path, a file name, or a friendly stem such as "jenny" or "hfc_female".
    const override = process.env.NEC_VOICE;
    if (override) {
        const p = override.includes("/") ? override : join(VOICES_DIR, override.endsWith(".onnx") ? override : `${override}.onnx`);
        if (usable(p)) return p;
        try {
            const hit = readdirSync(VOICES_DIR)
                .filter((f) => f.endsWith(".onnx"))
                .find((f) => f.toLowerCase().includes(override.toLowerCase()));
            if (hit && usable(join(VOICES_DIR, hit))) return join(VOICES_DIR, hit);
        } catch { /* fall through to the configured voice */ }
    }
    if (usable(cfg.tts.voice)) return cfg.tts.voice;
    for (const voice of LEAD_VOICES) {
        const p = join(VOICES_DIR, voice.file);
        if (usable(p)) return p;
    }
    return cfg.tts.voice;
}

/**
 * Every voice on disk, for `nec voice`. `ready` says whether this Piper can speak it,
 * so a voice that needs a newer engine is reported instead of failing silently.
 */
export function installedVoices(
    cfg: Config,
): Array<{ file: string; label: string; path: string; active: boolean; ready: boolean }> {
    // The cloud voice leaves none of the local voices marked as the active one.
    const active = cfg.tts.provider === "elevenlabs" ? "" : ttsVoice(cfg);
    let files: string[] = [];
    try {
        files = readdirSync(VOICES_DIR).filter((f) => f.endsWith(".onnx")).sort();
    } catch {
        return [];
    }
    return files
        .map((file) => join(VOICES_DIR, file))
        .filter((path) => {
            try {
                return statSync(path).size > 20 * 1024 * 1024;
            } catch {
                return false;
            }
        })
        .map((path) => ({
            file: path.slice(path.lastIndexOf("/") + 1),
            label: LEAD_VOICES.find((v) => path.endsWith(`/${v.file}`))?.label ?? "custom voice",
            path,
            active: path === active,
            ready: usable(path),
        }));
}

/**
 * Render text, trying the current engine and then the 2023 binary beside it. Speech
 * and the doctor probe both use this, so a rotten wrapper fails the same way twice.
 */
export function synthesizeWithFallback(cfg: Config, text: string): { wav: string; engine: "piper1" | "piper" } {
    const first = ttsEngine(cfg);
    try {
        return { wav: synthesize(cfg, text, first), engine: first };
    } catch (err) {
        if (first === "piper1") return { wav: synthesize(cfg, text, "piper"), engine: "piper" };
        throw err;
    }
}

/**
 * Prove the voice actually renders, not just that a file exists: a wrapper whose
 * Python package rotted would otherwise look healthy.
 */
export function ttsProbe(
    cfg: Config,
): { ok: boolean; engine: "piper1" | "piper"; voice: string; reason?: string } {
    const voice = ttsVoice(cfg);
    try {
        const rendered = synthesizeWithFallback(cfg, "System check.");
        // A probe must not leave 100 KB behind on every doctor run.
        try { unlinkSync(rendered.wav); } catch { /* already gone */ }
        return { ok: true, engine: rendered.engine, voice };
    } catch (err) {
        return { ok: false, engine: ttsEngine(cfg), voice, reason: (err as Error).message };
    }
}

export function ttsReady(cfg: Config): { ok: boolean; reason?: string } {
    if (!existsSync(ttsBinary(cfg))) return { ok: false, reason: `piper not found at ${ttsBinary(cfg)} (run: nec setup)` };
    if (!existsSync(ttsVoice(cfg))) return { ok: false, reason: `voice not found at ${ttsVoice(cfg)} (run: nec setup)` };
    return { ok: true };
}

/** How each common extension is said aloud, so "readme.md" is not "readme m d". */
const SPOKEN_EXT: Record<string, string> = {
    md: "markdown", txt: "text", json: "J S O N", yaml: "YAML", yml: "YAML", toml: "TOML",
    ts: "T S", js: "J S", py: "P Y", sh: "shell script", csv: "C S V", html: "H T M L",
    css: "CSS", pdf: "P D F", png: "image", jpg: "image", jpeg: "image", gif: "image",
    mp3: "audio", wav: "audio", log: "log", ini: "ini", cfg: "config",
};

/**
 * Names are the hardest thing for a voice to say. "nec-chain-test.md" comes out as
 * one swallowed word, so joined names are split and extensions are spelled out:
 * "neck chain test dot markdown". The written answer keeps the exact name; only the
 * spoken copy is changed here.
 */
export function pronounce(text: string): string {
    return text
        // A path read as one word: "workspace reports" rather than "tilde slash workspace".
        .replace(/~\/([^\s,;:!?]+)/g, (_, p: string) => p.replace(/\//g, " "))
        // A file name with an extension.
        .replace(/\b([A-Za-z0-9][\w.-]*?)\.([A-Za-z0-9]{1,6})\b/g, (whole, name: string, ext: string) => {
            const lower = ext.toLowerCase();
            if (/^\d+$/.test(ext)) return whole; // a version or a decimal, not an extension
            if (lower in SPOKEN_EXT) return `${name.replace(/[._-]+/g, " ")} dot ${SPOKEN_EXT[lower]}`;
            if (ext.length < 2) return whole;
            return `${name.replace(/[._-]+/g, " ")} dot ${[...ext.toUpperCase()].join(" ")}`;
        })
        // Joined names without an extension: "nec-chain-test", "voice_assistant".
        .replace(/\b[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+\b/g, (token) => token.replace(/[-_]+/g, " "))
        // camelCase: "wirelessInfo" -> "wireless info".
        .replace(/\b([a-z]+)([A-Z][a-z]+)\b/g, "$1 $2")
        // Initialisms are clearer spelled letter by letter.
        .replace(/\b[A-Z]{2,5}\b/g, (token) => [...token].join(" "))
        // Model numbers and network names: "EB6F" -> "E B 6 F".
        .replace(/\b(?=[A-Z0-9]{2,5}\b)(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]+\b/g, (token) => [...token].join(" "));
}

/** Text with markdown noise removed, before any pronunciation rewrites. */
export function plainText(text: string): string {
    return text
        .replace(/```[\s\S]*?```/g, " code block ")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/[*_#>]+/g, " ")
        .replace(/\[(.*?)\]\(.*?\)/g, "$1")
        .replace(/https?:\/\/\S+/g, " link ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 900);
}

/** Remove markdown/emoji noise so Piper reads the line naturally. */
export function speakable(text: string): string {
    return pronounce(plainText(text)).replace(/\s+/g, " ").trim();
}

/**
 * Slightly slower and with a beat between sentences: closer to a person taking their
 * time than to a synthesiser reading a line.
 */
function voiceArgs(cfg: Config, engine = ttsEngine(cfg)): string[] {
    const voice = ttsVoice(cfg);
    const args = [
        "--model", voice,
        "--config", voiceConfig(voice, engine),
        // A touch slower than natural reads clearly on laptop speakers.
        "--length_scale", String(cfg.tts.lengthScale ?? 1.05),
        "--sentence_silence", String(cfg.tts.sentenceSilence ?? 0.4),
        // A steadier voice is easier to follow than a lively, wobbly one.
        "--noise_scale", String(cfg.tts.noiseScale ?? 0.35),
        "--noise_w", String(cfg.tts.noiseW ?? 0.8),
    ];
    if (cfg.tts.speaker > 0) args.push("--speaker", String(cfg.tts.speaker));
    return args;
}

/** The sample rate the current voice renders at (22 kHz for the high-quality voices). */
function voiceRate(cfg: Config): number {
    try {
        const model = JSON.parse(readFileSync(`${ttsVoice(cfg)}.json`, "utf8")) as { audio?: { sample_rate?: number } };
        if (model.audio?.sample_rate) return model.audio.sample_rate;
    } catch { /* fall back below */ }
    return 22050;
}

/** A player that takes raw 16-bit mono PCM on stdin. */
function rawPlayer(rate: number): { cmd: string; args: string[] } | null {
    if (Bun.which("aplay")) return { cmd: "aplay", args: ["-q", "-f", "S16_LE", "-r", String(rate), "-c", "1"] };
    if (Bun.which("ffplay")) {
        return { cmd: "ffplay", args: ["-f", "s16le", "-ar", String(rate), "-ac", "1", "-nodisp", "-autoexit", "-loglevel", "quiet", "-"] };
    }
    return null;
}

/**
 * Speak while Piper is still synthesising: the first syllable is audible in a few
 * hundred milliseconds instead of after the whole sentence has been rendered.
 * Returns false when no streaming player is available, so the caller uses the wav.
 */
async function speakStream(cfg: Config, text: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return true;
    const player = rawPlayer(voiceRate(cfg));
    if (!player) return false;

    const piper = Bun.spawn([ttsBinary(cfg), ...voiceArgs(cfg), "--output_raw"], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
        cwd: join(ttsBinary(cfg), ".."),
    });
    const play = Bun.spawn([player.cmd, ...player.args], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    // Interrupted by the user: silence both children at once.
    const stop = () => {
        try { play.kill("SIGTERM"); } catch { /* already gone */ }
        try { piper.kill("SIGTERM"); } catch { /* already gone */ }
    };
    signal?.addEventListener("abort", stop, { once: true });

    piper.stdin.write(text);
    await piper.stdin.end();

    const reader = piper.stdout.getReader();
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            play.stdin.write(value);
            // Flushing per chunk keeps memory flat and lets playback start at once.
            await play.stdin.flush();
        }
    } catch {
        /* the player died: fall through and judge it by its exit code */
    }
    try {
        await play.stdin.end();
    } catch { /* already closed */ }

    const [playCode, piperCode] = await Promise.all([play.exited, piper.exited]);
    signal?.removeEventListener("abort", stop);
    // An interruption is not a failure: do not re-read the whole line afterwards.
    return (playCode === 0 && piperCode === 0) || signal?.aborted === true;
}

/** Render text to a wav file with Piper. Returns the wav path. */
export function synthesize(cfg: Config, text: string, engine = ttsEngine(cfg)): string {
    const ready = ttsReady(cfg);
    if (!ready.ok) throw new Error(ready.reason);
    const clean = speakable(text);
    if (!clean) throw new Error("nothing to say");
    const out = join(TMP_DIR, `say-${Date.now()}.wav`);
    const binary = engine === "piper1" ? ttsBinary(cfg) : cfg.tts.binary;
    const args = [...voiceArgs(cfg, engine), "--output_file", out];
    const res = spawnSync(binary, args, {
        input: clean,
        encoding: "utf8",
        timeout: 120000,
        cwd: join(binary, ".."),
    });
    if (!existsSync(out)) {
        throw new Error(`piper failed: ${(res.stderr ?? res.error?.message ?? "no output").toString().split("\n").slice(-2).join(" ")}`);
    }
    return out;
}

/** Speak text aloud (and wait for playback to finish). */
export async function speak(cfg: Config, text: string, opts: { signal?: AbortSignal } = {}): Promise<void> {
    const plain = plainText(text);
    if (!plain) return;
    if (!cfg.tts.enabled) {
        console.log(`\n${cfg.name}: ${plain}\n`);
        return;
    }
    // The cloud voice does its own pronunciation, so it gets the text without the
    // Piper-specific rewrites ("dot markdown", spelled-out initialisms).
    if (cfg.tts.provider === "elevenlabs") {
        const cloud = await elevenSpeak(cfg, plain, opts.signal);
        if (cloud.ok) return;
        if (opts.signal?.aborted) return;
        // Audio already started: repeat the line locally or let the player error win?
        // Let it win. Hearing half an answer twice is worse than hearing it once.
        if (cloud.played) {
            console.error(`! ElevenLabs voice stopped mid-answer: ${cloud.reason}`);
            return;
        }
        console.error(`! ElevenLabs voice: ${cloud.reason} — using the local voice`);
    }
    const clean = speakable(text);
    if (!clean) return;
    try {
        // Stream straight to the speakers; fall back to a rendered wav if that fails.
        if (await speakStream(cfg, clean, opts.signal)) return;
        if (opts.signal?.aborted) return;
        const { wav } = synthesizeWithFallback(cfg, clean);
        try {
            await playWav(wav, cfg, opts.signal);
        } finally {
            // The answer has been heard; do not keep every rendered line in tmp.
            try { unlinkSync(wav); } catch { /* already removed */ }
        }
    } catch (err) {
        console.error(`! voice output unavailable: ${(err as Error).message}`);
        console.log(`${cfg.name}: ${clean}`);
    }
}
