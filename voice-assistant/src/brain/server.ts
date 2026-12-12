import { spawn } from "node:child_process";
import {
    appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR, LLAMA_DIR, MODELS_DIR, RUNTIME_DIR } from "../paths.ts";
import type { Config } from "../config.ts";

const PID_FILE = join(DATA_DIR, "llama.pid");
const LOG_FILE = join(DATA_DIR, "llama.log");
export const SERVER_PORT = 8080;
export const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}/v1`;
/** The name the server advertises, so the client does not care which file is loaded. */
export const MODEL_ALIAS = "necro";

/** A GPU-enabled (Vulkan) llama.cpp build, installed by: nec setup --gpu */
export function gpuBinary(): string {
    return join(RUNTIME_DIR, "llama-vulkan", "llama-server");
}

/** Prefer the GPU build when it is installed, else the CPU build. */
export function serverBinary(): string {
    return existsSync(gpuBinary()) ? gpuBinary() : join(LLAMA_DIR, "llama-server");
}

export function usingGpu(): boolean {
    return existsSync(gpuBinary());
}

/** Models this build supports, best first. A larger file wins once it is complete. */
const MODEL_PREFERENCE = [
    // A 7B coder at Q3 fits the 4 GB GTX 1650 and writes far better TypeScript than
    // the 3B; the 3B stays as the fallback when the big file is missing or partial.
    "qwen2.5-coder-7b-instruct-q3_k_m.gguf",
    "qwen2.5-3b-instruct-q4_k_m.gguf",
    "qwen2.5-1.5b-instruct-q4_k_m.gguf",
    "llama-3.2-3b-instruct-q4_k_m.gguf",
    "model.gguf",
];

/** The model to serve: NEC_MODEL, else the best complete known file in the models folder. */
export function modelFile(cfg: Config): string {
    const override = process.env.NEC_MODEL?.trim();
    if (override) return override.startsWith("/") ? override : join(MODELS_DIR, override);
    for (const name of MODEL_PREFERENCE) {
        const candidate = join(MODELS_DIR, name);
        if (modelLooksComplete(candidate)) return candidate;
    }
    return join(MODELS_DIR, MODEL_PREFERENCE[0]);
}

/**
 * Smallest size a finished file of each known model can have. A download in
 * progress already carries a valid GGUF header, so the header alone does not
 * prove the file is complete - serving a truncated model crashes llama-server.
 */
const MIN_BYTES: Record<string, number> = {
    // Exact published sizes (from the download's content-length), so a download
    // that stalls at 90% is never mistaken for a finished model.
    "qwen2.5-coder-7b-instruct-q3_k_m.gguf": 3_808_391_104,
    "qwen2.5-3b-instruct-q4_k_m.gguf": 2_104_932_768,
    "qwen2.5-1.5b-instruct-q4_k_m.gguf": 1_117_320_736,
    "llama-3.2-3b-instruct-q4_k_m.gguf": 2_000_000_000,
    "ggml-base.en.bin": 140_000_000,
    "ggml-small.en.bin": 487_614_201,
};

function modelLooksComplete(path: string): boolean {
    try {
        const minimum = MIN_BYTES[path.split("/").pop() ?? ""] ?? 1024 * 1024;
        if (statSync(path).size < minimum) return false;
        const fd = openSync(path, "r");
        const magic = Buffer.alloc(4);
        readSync(fd, magic, 0, 4, 0);
        closeSync(fd);
        return magic.toString("utf8") === "GGUF";
    } catch {
        return false;
    }
}

export async function serverUp(ms = 700): Promise<boolean> {
    try {
        const res = await fetch(`${SERVER_URL}/models`, { signal: AbortSignal.timeout(ms) });
        return res.ok;
    } catch {
        return false;
    }
}

/**
 * Make sure a brain is available: reuse a running server, start the bundled one,
 * or report that only the offline rule parser is usable.
 */
export async function ensureLocalBrain(cfg: Config, verbose = false): Promise<"running" | "started" | "missing" | "failed" | "off"> {
    if (cfg.llm.provider === "off") return "off";
    if (await serverUp()) return "running";
    if (!existsSync(serverBinary()) || !existsSync(modelFile(cfg))) return "missing";
    if (verbose) process.stdout.write("  starting local model…");
    const res = await startServer(cfg, { quiet: true });
    if (verbose) {
        console.log(res.ok ? " ready" : ` not available (${res.detail})`);
    }
    return res.ok ? "started" : "failed";
}

/** One start attempt with a given binary; waits until the server answers. */
async function spawnServer(
    cfg: Config,
    binary: string,
    gpuLayers: string,
    quiet: boolean,
): Promise<{ ok: boolean; detail: string }> {
    appendFileSync(LOG_FILE, `\n--- ${new Date().toISOString()} starting ${binary} (gpu layers ${gpuLayers}) ---\n`);
    const logFd = openSync(LOG_FILE, "a");
    const child = spawn(binary, [
        "-m", modelFile(cfg),
        "--host", "127.0.0.1",
        "--port", String(SERVER_PORT),
        "-c", "4096",
        "-t", String(Math.max(4, cfg.stt.threads)),
        "-ngl", gpuLayers,
        "--alias", MODEL_ALIAS,
    ], {
        detached: true,
        stdio: ["ignore", logFd, logFd],
        // The bundled llama.cpp links its own libggml/libllama; keep them findable even
        // when the build's runpath points at a build tree that no longer exists.
        env: { ...process.env, LD_LIBRARY_PATH: [dirname(binary), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") },
    });
    child.unref();
    closeSync(logFd);

    let exited = false;
    child.once("exit", () => { exited = true; });

    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
        if (await serverUp(500)) {
            writeFileSync(PID_FILE, String(child.pid ?? ""));
            if (!quiet) {
                const where = gpuLayers === "0" ? "on the CPU" : "on the GPU";
                console.log(`Local model ready at ${SERVER_URL} (pid ${child.pid}, ${where}).`);
            }
            return { ok: true, detail: `started pid ${child.pid}, gpu layers ${gpuLayers}` };
        }
        if (exited) break;
        await Bun.sleep(500);
    }
    return {
        ok: false,
        detail: exited
            ? `${binary} exited during startup; see ${LOG_FILE}`
            : `${binary} did not become ready within 120s; see ${LOG_FILE}`,
    };
}

/** Start the model server, on the GPU when the GPU build is installed, with a CPU fallback. */
export async function startServer(cfg: Config, { quiet = false } = {}): Promise<{ ok: boolean; detail: string }> {
    if (await serverUp()) return { ok: true, detail: `already running at ${SERVER_URL}` };
    if (!modelLooksComplete(modelFile(cfg))) {
        return { ok: false, detail: `model missing or incomplete at ${modelFile(cfg)} — run: nec setup` };
    }

    const attempts: Array<{ binary: string; gpuLayers: string }> = [];
    if (usingGpu()) {
        attempts.push({ binary: gpuBinary(), gpuLayers: "99" });
        // A 7B does not always fit a 4 GB card with a full context: keep most of it on
        // the GPU and let the rest live in RAM rather than dropping to the CPU entirely.
        attempts.push({ binary: gpuBinary(), gpuLayers: "24" });
        attempts.push({ binary: join(LLAMA_DIR, "llama-server"), gpuLayers: "0" });
    } else {
        attempts.push({ binary: join(LLAMA_DIR, "llama-server"), gpuLayers: "0" });
    }

    let detail = "no llama-server binary found — run: nec setup";
    for (const attempt of attempts) {
        if (!existsSync(attempt.binary)) continue;
        const res = await spawnServer(cfg, attempt.binary, attempt.gpuLayers, quiet);
        if (res.ok) return res;
        detail = res.detail;
        if (!quiet) console.log(`! ${res.detail} — trying the next option`);
    }
    return { ok: false, detail };
}

export function stopServer(): { ok: boolean; detail: string } {
    if (!existsSync(PID_FILE)) return { ok: false, detail: "no pid file; server is not running from this project" };
    const pid = Number(readFileSync(PID_FILE, "utf8").trim());
    try {
        if (pid > 0) process.kill(pid, "SIGTERM");
        unlinkSync(PID_FILE);
        return { ok: true, detail: `stopped pid ${pid}` };
    } catch (err) {
        try { unlinkSync(PID_FILE); } catch { /* ignore */ }
        return { ok: false, detail: (err as Error).message };
    }
}
