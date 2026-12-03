import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TMP_DIR } from "../paths.ts";
import { playWav } from "./audio.ts";
import type { Config } from "../config.ts";

export function ttsReady(cfg: Config): { ok: boolean; reason?: string } {
    if (!existsSync(cfg.tts.binary)) return { ok: false, reason: `piper not found at ${cfg.tts.binary} (run: nec setup)` };
    if (!existsSync(cfg.tts.voice)) return { ok: false, reason: `voice not found at ${cfg.tts.voice} (run: nec setup)` };
    return { ok: true };
}

/** Remove markdown/emoji noise so the voice reads naturally. */
export function speakable(text: string): string {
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

/** Render text to a wav file with Piper. Returns the wav path. */
export function synthesize(cfg: Config, text: string): string {
    const ready = ttsReady(cfg);
    if (!ready.ok) throw new Error(ready.reason);
    const clean = speakable(text);
    if (!clean) throw new Error("nothing to say");
    const out = join(TMP_DIR, `say-${Date.now()}.wav`);
    const args = ["--model", cfg.tts.voice, "--output_file", out];
    if (cfg.tts.speaker > 0) args.push("--speaker", String(cfg.tts.speaker));
    const res = spawnSync(cfg.tts.binary, args, {
        input: clean,
        encoding: "utf8",
        timeout: 120000,
        cwd: join(cfg.tts.binary, ".."),
    });
    if (!existsSync(out)) {
        throw new Error(`piper failed: ${(res.stderr ?? res.error?.message ?? "no output").toString().split("\n").slice(-2).join(" ")}`);
    }
    return out;
}

/** Speak text aloud (and wait for playback to finish). */
export async function speak(cfg: Config, text: string): Promise<void> {
    const clean = speakable(text);
    if (!clean) return;
    if (!cfg.tts.enabled) {
        console.log(`\n${cfg.name}: ${clean}\n`);
        return;
    }
    try {
        const wav = synthesize(cfg, clean);
        await playWav(wav, cfg);
    } catch (err) {
        console.error(`! voice output unavailable: ${(err as Error).message}`);
        console.log(`${cfg.name}: ${clean}`);
    }
}
