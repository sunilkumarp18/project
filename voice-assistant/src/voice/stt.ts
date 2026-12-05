import { spawnSync } from "node:child_process";
import { existsSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { pcmToWav } from "./audio.ts";
import { TMP_DIR } from "../paths.ts";
import type { Config } from "../config.ts";
import { voicePrompt } from "../memory.ts";

/**
 * Whisper model to use: a downloaded ggml-small.en is markedly more accurate
 * than base.en at a speed this laptop still handles, so prefer it when present.
 */
export function whisperModel(cfg: Config): string {
    const small = join(dirname(cfg.stt.model), "ggml-small.en.bin");
    try {
        // A partially downloaded file is useless to whisper, so require the full size.
        if (statSync(small).size >= 487_614_201) return small;
    } catch { /* not downloaded */ }
    return cfg.stt.model;
}

export interface Transcription {
    text: string;
    ms: number;
}

export function sttReady(cfg: Config): { ok: boolean; reason?: string } {
    if (!existsSync(cfg.stt.binary)) return { ok: false, reason: `whisper-cli not found at ${cfg.stt.binary} (run: nec setup)` };
    const model = whisperModel(cfg);
    if (!existsSync(model)) return { ok: false, reason: `model not found at ${model} (run: nec setup)` };
    return { ok: true };
}

/** Transcribe raw 16 kHz mono PCM using whisper.cpp. */
export function transcribePcm(cfg: Config, pcm: Buffer): Transcription {
    const ready = sttReady(cfg);
    if (!ready.ok) throw new Error(ready.reason);
    const wavPath = `${TMP_DIR}/utt-${Date.now()}.wav`;
    Bun.write(wavPath, pcmToWav(pcm));
    try {
        return transcribeWav(cfg, wavPath);
    } finally {
        // One wav per utterance would otherwise pile up by the hundred.
        try { unlinkSync(wavPath); } catch { /* already gone */ }
    }
}

/** The bundled binary's own folder first, then whatever the caller already had. */
export function libraryPathFor(binary: string): string {
    return [dirname(binary), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":");
}

export function transcribeWav(cfg: Config, wavPath: string): Transcription {
    const started = Date.now();
    const prompt = voicePrompt();
    const args = [
        "-m", whisperModel(cfg),
        "-f", wavPath,
        "-l", cfg.stt.language || "en",
        "-t", String(cfg.stt.threads || 4),
        // Greedy decoding instead of the default 5-wide beam search: on this laptop it
        // answers the same for short commands and takes about half the time.
        "-bs", "1",
        "-bo", "1",
        "-nt",   // no timestamps
        "-np",   // no progress/prints
    ];
    // Product names, folders and the wake word are the words whisper most often
    // invents; an initial prompt is local text and makes the same audio cheaper to read.
    if (prompt) args.push("--prompt", prompt);
    // A whisper.cpp build links its own libwhisper/libggml, which nec keeps beside the
    // binary. Those were built with a runpath into the build tree, so the folder has to
    // be on the loader path explicitly or transcription dies with exit 127.
    const env = { ...process.env, LD_LIBRARY_PATH: libraryPathFor(cfg.stt.binary) };
    const res = spawnSync(cfg.stt.binary, args, { encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024, env });

    if (res.error) throw new Error(`whisper-cli failed: ${res.error.message}`);
    if (res.status !== 0 && !res.stdout) {
        throw new Error(`whisper-cli exited ${res.status}: ${(res.stderr ?? "").split("\n").slice(-2).join(" ")}`);
    }
    // whisper.cpp emits bracketed/parenthesised markers for non-speech audio; those
    // are not commands, so drop them instead of acting on them.
    const NON_SPEECH = /^(?:\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫\s]+)$/;
    const text = (res.stdout ?? "")
        .split("\n")
        .map((line) => line.replace(/^\[\d{2}:\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}:\d{2}\.\d{3}\]\s*/, "").trim())
        .filter((line) => line && !NON_SPEECH.test(line))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    return { text, ms: Date.now() - started };
}
