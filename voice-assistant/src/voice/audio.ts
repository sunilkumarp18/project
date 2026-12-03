import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { join } from "node:path";
import { TMP_DIR } from "../paths.ts";
import type { Config } from "../config.ts";

const RATE = 16000;
const CHANNELS = 1;
const BYTES_PER_SAMPLE = 2;
const FRAME_MS = 20;
const FRAME_BYTES = (RATE * FRAME_MS) / 1000 * CHANNELS * BYTES_PER_SAMPLE; // 640

export interface Utterance {
    pcm: Buffer;
    durationMs: number;
}

/** RMS level of one frame in dBFS, with any DC offset removed. */
function frameDb(buf: Buffer, offset: number): number {
    const n = FRAME_BYTES / 2;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += buf.readInt16LE(offset + i * 2);
    mean /= n;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const s = (buf.readInt16LE(offset + i * 2) - mean) / 32768;
        sum += s * s;
    }
    const rms = Math.sqrt(sum / n);
    if (rms < 1e-6) return -120;
    return 20 * Math.log10(rms);
}

/** Wrap raw 16-bit mono PCM in a minimal WAV container so whisper-cli can read it. */
export function pcmToWav(pcm: Buffer, rate = RATE): Buffer {
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(CHANNELS, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * CHANNELS * BYTES_PER_SAMPLE, 28);
    header.writeUInt16LE(CHANNELS * BYTES_PER_SAMPLE, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}

interface RecordOptions {
    onLevel?: (db: number, state: "waiting" | "speech" | "done") => void;
    signal?: AbortSignal;
}

/**
 * Record a single utterance: wait for speech, then stop after `hangoverMs` of silence.
 * Returns null when nothing was said within `waitSeconds`.
 */
export async function recordUtterance(cfg: Config, opts: RecordOptions = {}): Promise<Utterance | null> {
    if (!existsSync(TMP_DIR)) mkdirSync(TMP_DIR, { recursive: true });
    const rawPath = join(TMP_DIR, `rec-${Date.now()}.pcm`);
    const recorder = cfg.voice.recorder || "arecord";
    const args = recorder.endsWith("arecord")
        ? ["-q", "-t", "raw", "-f", "S16_LE", "-r", String(RATE), "-c", String(CHANNELS), rawPath]
        : ["--record", "--format", "s16", "--rate", String(RATE), "--channels", String(CHANNELS), rawPath];

    const child = spawn(recorder, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (d) => { stderr += d.toString().slice(0, 2000); });

    const started = Date.now();
    const waitMs = (cfg.voice.waitSeconds ?? 8) * 1000;
    const maxMs = (cfg.voice.maxSeconds ?? 20) * 1000;
    const hangoverFrames = Math.ceil((cfg.voice.hangoverMs ?? 850) / FRAME_MS);
    const prerollFrames = 12;

    const frames: number[] = []; // dB per frame
    let pending = Buffer.alloc(0);
    let consumed = 0;

    const stop = () => {
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
    };

    let speechStart = -1;
    let speechFrames = 0;
    let silenceRun = 0;
    let stopped = false;

    while (!stopped) {
        await Bun.sleep(40);
        if (opts.signal?.aborted) { stop(); break; }
        const elapsed = Date.now() - started;
        let size = 0;
        try { size = statSync(rawPath).size; } catch { /* not created yet */ }
        if (size > consumed) {
            const fd = openSync(rawPath, "r");
            const chunk = Buffer.alloc(size - consumed);
            readSync(fd, chunk, 0, chunk.length, consumed);
            closeSync(fd);
            consumed = size;
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= FRAME_BYTES) {
                const db = frameDb(pending, 0);
                frames.push(db);
                pending = pending.subarray(FRAME_BYTES);
            }
        }

        const recent = frames.length ? frames[frames.length - 1] : -120;
        if (frames.length > 0) opts.onLevel?.(recent, speechStart >= 0 ? "speech" : "waiting");

        // Calibrate on the first 500ms of ambient noise.
        const calibrated = frames.length >= 25;
        let threshold = cfg.voice.silenceDb;
        if (threshold === null || threshold === undefined) {
            if (!calibrated) {
                if (elapsed > maxMs) stop();
                continue;
            }
            const noiseFrames = frames.slice(0, 25).filter((db) => db > -110).sort((a, b) => a - b);
            const floor = noiseFrames.length ? noiseFrames[Math.floor(noiseFrames.length / 2)] : -45;
            // Speech only has to clear the ambient floor by 6 dB: laptop mics are quiet
            // and a fixed threshold either misses speech or triggers on fan noise.
            threshold = Math.max(-55, Math.min(-18, floor + 8));
        }

        if (speechStart < 0) {
            const tail = frames.slice(-3);
            if (tail.length === 3 && tail.every((db) => db > threshold)) {
                speechStart = frames.length - 3;
            } else if (elapsed > waitMs) {
                stopped = true;
            }
        } else {
            if (recent > threshold) {
                speechFrames++;
                silenceRun = 0;
            } else {
                silenceRun++;
            }
            if (silenceRun >= hangoverFrames) stopped = true;
        }
        if (elapsed > maxMs) stopped = true;
    }

    stop();
    await new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } resolve(); }, 1500);
    });
    opts.onLevel?.(-100, "done");

    if (child.exitCode !== 0 && child.exitCode !== null && !existsSync(rawPath) && stderr) {
        throw new Error(`recorder (${recorder}) failed: ${stderr.trim().split("\n").pop()}`);
    }
    // Ignore clicks, taps and short noise bursts: real speech spans several frames.
    if (speechStart < 0 || speechFrames < 12) return null;

    let data = Buffer.alloc(0);
    try {
        const fd = openSync(rawPath, "r");
        const size = statSync(rawPath).size;
        data = Buffer.alloc(size);
        readSync(fd, data, 0, size, 0);
        closeSync(fd);
    } catch {
        return null;
    }

    const startFrame = Math.max(0, speechStart - prerollFrames);
    const endFrame = frames.length - Math.round((cfg.voice.hangoverMs ?? 850) / FRAME_MS / 2);
    const from = startFrame * FRAME_BYTES;
    const to = Math.max(from, Math.min(data.length, endFrame * FRAME_BYTES));
    const pcm = data.subarray(from, to);
    const durationMs = (pcm.length / (RATE * BYTES_PER_SAMPLE)) * 1000;
    if (durationMs < 300) return null;
    return { pcm, durationMs };
}

export function detectPlayer(): string {
    for (const candidate of ["pw-play", "pw-cat", "aplay", "ffplay"]) {
        if (Bun.which(candidate)) return candidate;
    }
    return "none";
}

/** Play a wav file and wait for playback to finish. */
export async function playWav(path: string, cfg: Config): Promise<void> {
    const chosen = cfg.tts.player && cfg.tts.player !== "auto" ? cfg.tts.player : detectPlayer();
    if (chosen === "none") return;
    let cmd: string[];
    if (chosen === "pw-play" || chosen === "aplay") cmd = [chosen, path];
    else if (chosen === "pw-cat") cmd = [chosen, "--playback", path];
    else cmd = ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path];
    await new Promise<void>((resolve) => {
        const child = spawn(cmd[0], cmd.slice(1), { stdio: "ignore" });
        child.once("exit", () => resolve());
        child.once("error", () => resolve());
    });
}

export function micAvailable(): boolean {
    if (!Bun.which("arecord")) return false;
    const res = spawnSync("arecord", ["-l"], { encoding: "utf8" });
    return res.status === 0 && /card \d+/.test(res.stdout ?? "");
}
