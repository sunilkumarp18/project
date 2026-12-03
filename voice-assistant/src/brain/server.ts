import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, LLAMA_DIR, MODELS_DIR } from "../paths.ts";
import type { Config } from "../config.ts";

const PID_FILE = join(DATA_DIR, "llama.pid");
const LOG_FILE = join(DATA_DIR, "llama.log");
export const SERVER_PORT = 8080;
export const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}/v1`;
/** The name the server advertises, so the client does not care which file is loaded. */
export const MODEL_ALIAS = "necro";

export function serverBinary(): string {
    return join(LLAMA_DIR, "llama-server");
}

/** Models this build supports, best first. A larger file wins once it is complete. */
const MODEL_PREFERENCE = [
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
    "qwen2.5-3b-instruct-q4_k_m.gguf": 1_700_000_000,
    "qwen2.5-1.5b-instruct-q4_k_m.gguf": 900_000_000,
    "llama-3.2-3b-instruct-q4_k_m.gguf": 1_700_000_000,
    "ggml-base.en.bin": 100_000_000,
    "ggml-small.en.bin": 400_000_000,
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

export async function startServer(cfg: Config, { quiet = false } = {}): Promise<{ ok: boolean; detail: string }> {
    if (await serverUp()) return { ok: true, detail: `already running at ${SERVER_URL}` };
    if (!existsSync(serverBinary())) {
        return { ok: false, detail: `llama-server missing at ${serverBinary()} — run: nec setup` };
    }
    if (!modelLooksComplete(modelFile(cfg))) {
        return { ok: false, detail: `model missing or incomplete at ${modelFile(cfg)} — run: nec setup` };
    }
    const logFd = openSync(LOG_FILE, "a");
    const child = spawn(serverBinary(), [
        "-m", modelFile(cfg),
        "--host", "127.0.0.1",
        "--port", String(SERVER_PORT),
        "-c", "4096",
        "-t", String(Math.max(4, cfg.stt.threads)),
        "-ngl", "0",
        "--alias", MODEL_ALIAS,
        "--log-disable",
    ], { detached: true, stdio: ["ignore", logFd, logFd] });
    child.unref();
    closeSync(logFd);
    writeFileSync(PID_FILE, String(child.pid ?? ""));

    let exited = false;
    child.once("exit", () => { exited = true; });

    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
        if (await serverUp(500)) {
            if (!quiet) console.log(`Local model ready at ${SERVER_URL} (pid ${child.pid}).`);
            return { ok: true, detail: `started pid ${child.pid}` };
        }
        if (exited) break;
        await Bun.sleep(500);
    }
    try { unlinkSync(PID_FILE); } catch { /* ignore */ }
    return {
        ok: false,
        detail: exited
            ? `llama-server exited during startup; see ${LOG_FILE}`
            : `model did not become ready within 90s; see ${LOG_FILE}`,
    };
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
