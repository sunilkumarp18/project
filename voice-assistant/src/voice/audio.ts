import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
    closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { TMP_DIR } from "../paths.ts";
import type { Config } from "../config.ts";

const RATE = 16000;
const CHANNELS = 1;
const BYTES_PER_SAMPLE = 2;
const FRAME_MS = 20;
const FRAME_BYTES = (RATE * FRAME_MS) / 1000 * CHANNELS * BYTES_PER_SAMPLE; // 640
const PREROLL_FRAMES = 15;
const RECORDER_PID_FILE = join(TMP_DIR, "recorder.pid");
const STREAM_FILE = join(TMP_DIR, "stream.pcm");

export interface Utterance {
    pcm: Buffer;
    durationMs: number;
}

export interface SegmentOptions {
    /** Give up if speech has not started within this many ms. */
    waitMs?: number;
    /** Hard stop for one utterance. */
    maxMs?: number;
    hangoverMs?: number;
    /** Speech frames (20 ms each) required before an utterance counts. */
    minSpeechFrames?: number;
    /** Fixed threshold in dBFS (used while the assistant itself is speaking). */
    thresholdDb?: number;
    /** Give up and return null when this fires. */
    signal?: AbortSignal;
    /** Called once, after this many speech frames; used to stop playback. */
    onSpeech?: () => void;
    /** Speech frames required before onSpeech fires (default 3 = 60 ms). */
    announceFrames?: number;
    /** Frames kept before the start of speech. */
    prerollFrames?: number;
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

/**
 * A recorder orphaned by a hard kill keeps the microphone busy forever. Before
 * opening a stream, stop any recorder this project left behind.
 */
function reclaimRecorder(): void {
    try {
        const pid = Number(readFileSync(RECORDER_PID_FILE, "utf8").trim());
        if (!Number.isFinite(pid) || pid <= 1) return;
        const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8");
        if (cmdline.includes("arecord") || cmdline.includes("pw-cat")) process.kill(pid, "SIGTERM");
    } catch { /* nothing to reclaim */ }
    try { unlinkSync(RECORDER_PID_FILE); } catch { /* ignore */ }
}

/**
 * One long-lived microphone capture. Audio is written by arecord to a temp file
 * and read incrementally here: reading a child's stdout through a pipe was
 * unreliable on this machine (it delivered almost nothing), while a file always
 * grows in real time.
 */
export class MicStream {
    private child: ChildProcess | null = null;
    private pcm: Buffer = Buffer.alloc(0);
    private dbs: number[] = [];
    private pending: Buffer = Buffer.alloc(0);
    private readOffset = 0;
    private stderr = "";

    constructor(private cfg: Config) {}

    start(): void {
        if (!existsSync(TMP_DIR)) mkdirSync(TMP_DIR, { recursive: true });
        reclaimRecorder();
        try { unlinkSync(STREAM_FILE); } catch { /* ignore */ }
        const recorder = this.cfg.voice.recorder || "arecord";
        const args = recorder.endsWith("arecord")
            ? ["-q", "-t", "raw", "-f", "S16_LE", "-r", String(RATE), "-c", String(CHANNELS), STREAM_FILE]
            : ["--record", "--format", "s16", "--rate", String(RATE), "--channels", String(CHANNELS), STREAM_FILE];
        const child = spawn(recorder, args, { stdio: ["ignore", "ignore", "pipe"] });
        child.stderr?.on("data", (chunk: Buffer) => {
            this.stderr = (this.stderr + chunk.toString()).slice(-2000);
        });
        if (child.pid) writeFileSync(RECORDER_PID_FILE, String(child.pid));
        this.child = child;
        this.readOffset = 0;
    }

    /** Pull whatever arecord has written since the last call. */
    private pull(): void {
        let size = 0;
        try {
            size = statSync(STREAM_FILE).size;
        } catch {
            return;
        }
        if (size <= this.readOffset) return;
        const fd = openSync(STREAM_FILE, "r");
        try {
            const chunk = Buffer.alloc(size - this.readOffset);
            readSync(fd, chunk, 0, chunk.length, this.readOffset);
            this.readOffset = size;
            this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
        } finally {
            closeSync(fd);
        }
        while (this.pending.length >= FRAME_BYTES) {
            const frame = Buffer.from(this.pending.subarray(0, FRAME_BYTES));
            this.pcm = this.pcm.length ? Buffer.concat([this.pcm, frame]) : frame;
            this.dbs.push(frameDb(frame, 0));
            this.pending = this.pending.subarray(FRAME_BYTES);
        }
    }

    /**
     * Median level over a short window. While an answer plays, this is the echo of
     * our own voice through the microphone, and sets how loud an interruption must be.
     */
    async medianDb(ms = 600): Promise<number> {
        this.pull();
        const start = this.dbs.length;
        await Bun.sleep(ms);
        this.pull();
        const sample = this.dbs.slice(start).filter((db) => db > -110).sort((a, b) => a - b);
        if (!sample.length) return -45;
        return sample[Math.floor(sample.length / 2)];
    }

    /** Drop everything currently buffered (e.g. after speaking, so we do not hear ourselves). */
    flush(): void {
        this.pcm = Buffer.alloc(0);
        this.dbs = [];
        this.pending = Buffer.alloc(0);
    }

    private trimTo(frame: number): void {
        const frames = Math.max(0, Math.min(frame, this.dbs.length));
        this.pcm = this.pcm.subarray(frames * FRAME_BYTES);
        this.dbs = this.dbs.slice(frames);
        if (this.pcm.length > 512 * 1024) this.pcm = Buffer.from(this.pcm);
    }

    private calibrate(): number {
        const sample = this.dbs.slice(-80).filter((db) => db > -110).sort((a, b) => a - b);
        const floor = sample.length ? sample[Math.floor(sample.length / 2)] : -45;
        return Math.max(-55, Math.min(-18, floor + 7));
    }

    /** Wait for one spoken utterance and return its PCM. */
    async next(opts: SegmentOptions = {}): Promise<Utterance | null> {
        const waitMs = opts.waitMs ?? (this.cfg.voice.waitSeconds ?? 8) * 1000;
        // Guard against a caller passing seconds where milliseconds are expected.
        const maxMs = Math.max(1000, opts.maxMs ?? (this.cfg.voice.maxSeconds ?? 20) * 1000);
        const hangover = Math.ceil((opts.hangoverMs ?? this.cfg.voice.hangoverMs ?? 850) / FRAME_MS);
        const minSpeech = opts.minSpeechFrames ?? 12;

        // Collect some room tone so the threshold means something right after a flush.
        const calibDeadline = Date.now() + 1200;
        while (opts.thresholdDb === undefined && this.cfg.voice.silenceDb == null && this.dbs.length < 25 && Date.now() < calibDeadline) {
            await Bun.sleep(30);
            this.pull();
        }

        const threshold = opts.thresholdDb ?? this.cfg.voice.silenceDb ?? this.calibrate();
        const preroll = opts.prerollFrames ?? PREROLL_FRAMES;
        let announced = false;
        const dbg = process.env.NEC_DEBUG_MIC === "1";
        if (dbg) console.error(`[mic] threshold=${threshold.toFixed(1)} frames=${this.dbs.length} bytes=${this.pcm.length}`);
        let scan = this.dbs.length;
        let speechStart = -1;
        let speechFrames = 0;
        let run = 0;
        let silenceRun = 0;
        const started = Date.now();

        while (this.child) {
            await Bun.sleep(25);
            if (opts.signal?.aborted) return null;
            this.pull();
            if (this.child.exitCode !== null && this.readOffset === 0 && this.stderr) {
                throw new Error(`microphone stream stopped: ${this.stderr.split("\n").filter(Boolean).pop()}`);
            }

            for (; scan < this.dbs.length; scan++) {
                const db = this.dbs[scan];
                if (speechStart < 0) {
                    if (db > threshold) {
                        run++;
                        if (run >= 3) {
                            speechStart = scan - 2;
                            speechFrames = run;
                            silenceRun = 0;
                        }
                    } else {
                        run = 0;
                    }
                } else if (db > threshold) {
                    speechFrames++;
                    silenceRun = 0;
                } else {
                    silenceRun++;
                }
            }

            // Stop the assistant's own voice after a short, sustained rise, then keep
            // reading to the end of the sentence.
            if (speechStart >= 0 && !announced && speechFrames >= (opts.announceFrames ?? 3)) {
                announced = true;
                opts.onSpeech?.();
            }

            const elapsed = Date.now() - started;
            const finished = speechStart >= 0 && silenceRun >= hangover;
            if (dbg && speechStart >= 0 && scan % 25 === 0) {
                console.error(`[mic] scan=${scan} speechStart=${speechStart} speechFrames=${speechFrames} silence=${silenceRun}`);
            }
            if (!finished && elapsed < maxMs && (speechStart >= 0 || elapsed < waitMs)) continue;

            if (speechStart < 0) {
                if (dbg) console.error(`[mic] no speech after ${elapsed}ms (frames=${this.dbs.length})`);
                return null;
            }
            const startFrame = Math.max(0, speechStart - preroll);
            const endFrame = Math.max(startFrame + 1, scan - Math.round(hangover / 2));
            const from = startFrame * FRAME_BYTES;
            const to = Math.min(this.pcm.length, endFrame * FRAME_BYTES);
            const pcm = Buffer.from(this.pcm.subarray(from, to));
            this.trimTo(endFrame);
            const durationMs = (pcm.length / (RATE * BYTES_PER_SAMPLE)) * 1000;
            if (dbg) console.error(`[mic] utterance ${Math.round(durationMs)}ms speechFrames=${speechFrames} start=${startFrame} end=${endFrame}`);
            if (speechFrames < minSpeech || durationMs < 300) return null;
            return { pcm, durationMs };
        }
        return null;
    }

    stop(): void {
        reclaimRecorder();
        if (this.child) {
            try { this.child.kill("SIGTERM"); } catch { /* already gone */ }
            this.child = null;
        }
        try { unlinkSync(STREAM_FILE); } catch { /* ignore */ }
    }
}

/** Record a single utterance with a short-lived stream (press-to-talk). */
export async function recordUtterance(cfg: Config, opts: SegmentOptions & { signal?: AbortSignal } = {}): Promise<Utterance | null> {
    const mic = new MicStream(cfg);
    mic.start();
    const aborted = () => opts.signal?.aborted === true;
    const poll = (async () => {
        while (!aborted()) await Bun.sleep(100);
        mic.stop();
        return null;
    })();
    try {
        return await Promise.race([mic.next(opts), poll]);
    } finally {
        mic.stop();
    }
}

export function detectPlayer(): string {
    for (const candidate of ["pw-play", "pw-cat", "aplay", "ffplay"]) {
        if (Bun.which(candidate)) return candidate;
    }
    return "none";
}

/** Play a wav file and wait for playback to finish (or for an interruption). */
export async function playWav(path: string, cfg: Config, signal?: AbortSignal): Promise<void> {
    const chosen = cfg.tts.player && cfg.tts.player !== "auto" ? cfg.tts.player : detectPlayer();
    if (chosen === "none") return;
    let cmd: string[];
    if (chosen === "pw-play" || chosen === "aplay") cmd = [chosen, path];
    else if (chosen === "pw-cat") cmd = [chosen, "--playback", path];
    else cmd = ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path];
    await new Promise<void>((resolve) => {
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
        child.once("exit", () => {
            signal?.removeEventListener("abort", stop);
            resolve();
        });
        child.once("error", () => {
            signal?.removeEventListener("abort", stop);
            resolve();
        });
    });
}

export function micAvailable(): boolean {
    if (!Bun.which("arecord")) return false;
    const res = spawnSync("arecord", ["-l"], { encoding: "utf8" });
    return res.status === 0 && /card \d+/.test(res.stdout ?? "");
}
