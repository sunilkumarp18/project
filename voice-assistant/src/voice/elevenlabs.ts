import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TMP_DIR } from "../paths.ts";
import type { Config } from "../config.ts";

/**
 * The one cloud voice in Necro. Everything else (speech recognition, the language
 * model, Piper) stays on the machine; this file is opt-in and only sends the answer
 * text to ElevenLabs. The key never goes into config.json: it lives in a 0600 file
 * under ~/.config/voice-assistant, which the assistant's own file tools cannot read
 * (that folder is on the credential deny list).
 */
const API = "https://api.elevenlabs.io";

export interface CloudVoice {
    id: string;
    name: string;
    labels: string[];
    description: string;
}

/** The key from the environment first, then from the key file. Never printed. */
export function elevenKey(cfg: Config): string | null {
    const fromEnv = process.env[cfg.tts.elevenlabs.apiKeyEnv]?.trim();
    if (fromEnv) return fromEnv;
    try {
        const fromFile = readFileSync(cfg.tts.elevenlabs.keyFile, "utf8").trim();
        return fromFile || null;
    } catch {
        return null;
    }
}

/** Store a key for the background service. systemd does not pass the shell's env. */
export function saveElevenKey(cfg: Config, key: string): string {
    const clean = key.trim().replace(/^["']|["']$/g, "");
    if (!/^[A-Za-z0-9_-]{16,}$/.test(clean)) throw new Error("that does not look like an ElevenLabs key");
    const file = cfg.tts.elevenlabs.keyFile;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${clean}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    return file;
}

/** What is missing before the cloud voice can speak, if anything. */
export function elevenStatus(cfg: Config): { ok: boolean; reason?: string; voiceId: string } {
    const voiceId = cfg.tts.elevenlabs.voiceId;
    if (!elevenKey(cfg)) {
        return {
            ok: false,
            voiceId,
            reason: `no ElevenLabs API key (run: nec voice elevenlabs --key-stdin, or set ${cfg.tts.elevenlabs.apiKeyEnv})`,
        };
    }
    if (!voiceId) return { ok: false, voiceId, reason: "no ElevenLabs voice chosen (run: nec voice elevenlabs --list)" };
    return { ok: true, voiceId };
}

async function apiError(res: Response): Promise<string> {
    let detail = "";
    try {
        const body = (await res.json()) as { detail?: { message?: string } | string };
        detail = typeof body.detail === "string" ? body.detail : body.detail?.message ?? "";
    } catch {
        /* not JSON */
    }
    if (!detail) {
        try {
            detail = (await res.text()).slice(0, 200);
        } catch {
            /* no body */
        }
    }
    return `ElevenLabs HTTP ${res.status}${detail ? `: ${detail}` : ""}`;
}

async function call(cfg: Config, path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
    const key = elevenKey(cfg);
    if (!key) throw new Error(`no ElevenLabs API key (run: nec voice elevenlabs --key-stdin)`);
    // One signal for both the timeout and the user interrupting the answer.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.tts.elevenlabs.timeoutMs);
    const forward = () => controller.abort();
    signal?.addEventListener("abort", forward, { once: true });
    try {
        return await fetch(`${API}${path}`, {
            ...init,
            headers: { "xi-api-key": key, ...(init.headers as Record<string, string> | undefined) },
            signal: controller.signal,
        });
    } catch (err) {
        throw new Error(`cannot reach ElevenLabs: ${(err as Error).message}`);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", forward);
    }
}

/** The voices on this account, for `nec voice elevenlabs --list`. */
export async function elevenVoices(cfg: Config): Promise<CloudVoice[]> {
    const res = await call(cfg, "/v2/voices?page_size=100");
    if (!res.ok) throw new Error(await apiError(res));
    const body = (await res.json()) as {
        voices?: Array<{ voice_id?: string; name?: string; labels?: Record<string, string>; description?: string }>;
    };
    return (body.voices ?? [])
        .filter((voice) => voice.voice_id)
        .map((voice) => ({
            id: voice.voice_id as string,
            name: voice.name ?? voice.voice_id as string,
            labels: Object.values(voice.labels ?? {}).filter(Boolean),
            description: voice.description ?? "",
        }));
}

/**
 * Check the key and the chosen voice without using any credits: reading a voice is
 * free, so `nec doctor` can be honest without spending characters.
 */
export async function elevenProbe(cfg: Config): Promise<{ ok: boolean; voice: string; reason?: string }> {
    const status = elevenStatus(cfg);
    if (!status.ok) return { ok: false, voice: status.voiceId || "(none)", reason: status.reason };
    try {
        const res = await call(cfg, `/v1/voices/${encodeURIComponent(status.voiceId)}`);
        if (!res.ok) return { ok: false, voice: status.voiceId, reason: await apiError(res) };
        const body = (await res.json()) as { name?: string };
        const name = body.name ?? cfg.tts.elevenlabs.voiceName ?? status.voiceId;
        return { ok: true, voice: `${name} (ElevenLabs, cloud)` };
    } catch (err) {
        return { ok: false, voice: status.voiceId, reason: (err as Error).message };
    }
}

/** A player that understands the MP3 that comes back. */
function playerFor(file: string): string[] | null {
    if (Bun.which("ffplay")) return ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", file];
    if (Bun.which("mpv")) return ["mpv", "--no-video", "--really-quiet", file];
    if (Bun.which("pw-play")) return ["pw-play", file];
    return null;
}

async function playAudioFile(file: string, signal?: AbortSignal): Promise<void> {
    const cmd = playerFor(file);
    if (!cmd) throw new Error("no audio player found (install ffplay, mpv or PipeWire's pw-play)");
    await new Promise<void>((resolve, reject) => {
        const child = spawn(cmd[0], cmd.slice(1), { stdio: "ignore" });
        const stop = () => {
            try { child.kill("SIGTERM"); } catch { /* already gone */ }
        };
        if (signal?.aborted) {
            stop();
            resolve();
            return;
        }
        signal?.addEventListener("abort", stop, { once: true });
        child.once("error", (err) => {
            signal?.removeEventListener("abort", stop);
            reject(err);
        });
        child.once("exit", (code) => {
            signal?.removeEventListener("abort", stop);
            if (code === 0 || signal?.aborted) resolve();
            else reject(new Error(`the audio player exited with ${code}`));
        });
    });
}

/**
 * Speak one line through ElevenLabs and wait for it to finish. Returns a reason
 * instead of throwing, so `speak` can fall back to the local voice and still answer.
 */
export async function elevenSpeak(
    cfg: Config,
    text: string,
    signal?: AbortSignal,
): Promise<{ ok: boolean; reason?: string; played?: boolean }> {
    const status = elevenStatus(cfg);
    if (!status.ok) return { ok: false, reason: status.reason };
    const settings = cfg.tts.elevenlabs;
    const url = `/v1/text-to-speech/${encodeURIComponent(status.voiceId)}?output_format=${encodeURIComponent(settings.outputFormat)}`;
    // Whether any of the line was already heard: a player that dies mid-file must
    // not make Necro repeat the whole answer with the local voice.
    let played = false;
    try {
        const res = await call(cfg, url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
            body: JSON.stringify({
                text,
                model_id: settings.modelId,
                // Numbers, times and dates are read as a person reads them.
                apply_text_normalization: "on",
                voice_settings: {
                    stability: settings.stability,
                    similarity_boost: settings.similarityBoost,
                    style: settings.style,
                    use_speaker_boost: settings.speakerBoost,
                },
            }),
        }, signal);
        if (signal?.aborted) return { ok: false, reason: "interrupted", played: false };
        if (!res.ok) return { ok: false, reason: await apiError(res), played: false };
        const audio = new Uint8Array(await res.arrayBuffer());
        if (audio.byteLength < 200) return { ok: false, reason: "ElevenLabs returned empty audio" };
        const file = join(TMP_DIR, `say-eleven-${Date.now()}.mp3`);
        writeFileSync(file, audio);
        try {
            played = true;
            await playAudioFile(file, signal);
        } finally {
            try { unlinkSync(file); } catch { /* already gone */ }
        }
        return { ok: true };
    } catch (err) {
        return { ok: false, reason: (err as Error).message, played };
    }
}
