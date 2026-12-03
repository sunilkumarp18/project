#!/usr/bin/env bun
import { createInterface } from "node:readline/promises";
import { existsSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { loadConfig, saveConfig, configPath, type Config } from "./config.ts";
import { HOME, RUNTIME_DIR, INDEX_FILE, AUDIT_FILE, collapseHome } from "./paths.ts";
import { describePolicy, allowRead, allowWrite, revokeRead, revokeWrite, setPolicy } from "./policy.ts";
import { buildIndex, ensureIndex, loadIndex, indexAgeHours, searchIndex } from "./indexer.ts";
import { runTurn, describeCalls, resetHistory } from "./brain/agent.ts";
import { parseCommand } from "./brain/rules.ts";
import { resolveBackend } from "./brain/llm.ts";
import { serverUp, startServer, stopServer, SERVER_URL, serverBinary, modelFile } from "./brain/server.ts";
import { recordUtterance, detectPlayer, micAvailable } from "./voice/audio.ts";
import { transcribePcm, sttReady } from "./voice/stt.ts";
import { speak, ttsReady } from "./voice/tts.ts";

const cfgPath = configPath;

function usage(): void {
    console.log(`nec — local voice assistant

  nec                    start the voice conversation loop
  nec listen             same as above
  nec ask "question"     one request, no microphone  [--speak]
  nec chat               text conversation loop
  nec say "text"         speak out loud
  nec index [--rebuild]  rebuild the directory index
  nec policy             show what may be read and written
  nec policy allow-write <path>      authorise one file (or a folder with a trailing /)
  nec policy revoke-write <path>
  nec policy allow-read <path>
  nec policy revoke-read <path>
  nec brain [start|stop|status]      local language model
  nec doctor             check the installation
  nec setup              install/refresh whisper.cpp, Piper and the local model

Config: ${cfgPath}
Runtime: ${RUNTIME_DIR}`);
}

function load(): Config {
    const cfg = loadConfig();
    setPolicy(cfg.policy);
    return cfg;
}

function banner(cfg: Config): void {
    console.log(`\n  ${cfg.name} — local voice assistant`);
    console.log(`  home  ${HOME}`);
    console.log(`  reads ${cfg.policy.readRoots.join(", ")}   writes ${cfg.policy.writeAllow.length ? cfg.policy.writeAllow.join(", ") : "none authorised"}`);
    console.log(`  stop with Ctrl+C, or say "stop"\n`);
}

async function ensureBrain(cfg: Config, verbose = false): Promise<void> {
    if (cfg.llm.provider === "off") return;
    if (await serverUp()) return;
    if (!existsSync(serverBinary()) || !existsSync(modelFile(cfg))) {
        if (verbose) console.log("  no local model installed — using the offline command parser (run `nec setup`)");
        return;
    }
    if (verbose) process.stdout.write("  starting local language model...");
    const res = await startServer(cfg, { quiet: true });
    if (verbose) console.log(res.ok ? " ready" : ` not available (${res.detail}) — using the offline command parser`);
    else if (!res.ok) console.error(`! local model: ${res.detail}`);
}

function printTurn(cfg: Config, userText: string, turn: { answer: string; backend: string; calls: Array<{ tool: string; ok: boolean; detail: string }> }): void {
    if (turn.calls.length) console.log(`  ↳ ${describeCalls(turn.calls).replace(/\n/g, "\n  ↳ ")}`);
    console.log(`${cfg.name} › ${turn.answer}\n`);
}

async function listenLoop(cfg: Config): Promise<void> {
    const mic = micAvailable();
    if (!mic) {
        console.error("! no microphone detected by arecord. Use `nec ask \"...\"` or `nec chat` instead.");
        process.exit(1);
    }
    const ready = sttReady(cfg);
    if (!ready.ok) {
        console.error(`! ${ready.reason}`);
        process.exit(1);
    }
    await ensureIndex(cfg, 12);
    banner(cfg);
    await ensureBrain(cfg, true);

    let stopping = false;
    const controller = new AbortController();
    process.on("SIGINT", () => {
        stopping = true;
        controller.abort();
        console.log("\n  bye.\n");
        setTimeout(() => process.exit(0), 300);
    });

    while (!stopping) {
        process.stdout.write("  ● listening…  ");
        let utterance;
        try {
            utterance = await recordUtterance(cfg, { signal: controller.signal });
        } catch (err) {
            console.error(`\n! recording failed: ${(err as Error).message}`);
            break;
        }
        process.stdout.write("\r\x1b[K");
        if (!utterance) continue;

        const spoken = transcribePcm(cfg, utterance.pcm);
        if (!spoken.text) {
            console.log("  … (heard nothing intelligible)");
            continue;
        }
        console.log(`you  › ${spoken.text}   (${(spoken.ms / 1000).toFixed(1)}s)`);
        if (parseCommand(spoken.text)?.kind === "exit") {
            console.log("\n  bye.\n");
            return;
        }
        const turn = await runTurn(cfg, spoken.text, { usesVoice: true });
        console.log(`  ↳ ${describeCalls(turn.calls).replace(/\n/g, "\n  ↳ ")}`);
        console.log(`${cfg.name} › ${turn.answer}\n`);
        await speak(cfg, turn.answer);
    }
    process.exit(0);
}

async function askCommand(cfg: Config, args: string[]): Promise<void> {
    const doSpeak = args.includes("--speak");
    const text = args.filter((a) => !a.startsWith("--")).join(" ").trim();
    if (!text) {
        console.error('usage: nec ask "where are my notes"');
        process.exit(1);
    }
    await ensureIndex(cfg, 12);
    await ensureBrain(cfg);
    const turn = await runTurn(cfg, text);
    printTurn(cfg, text, turn);
    if (doSpeak) await speak(cfg, turn.answer);
}

async function chatCommand(cfg: Config): Promise<void> {
    await ensureIndex(cfg, 12);
    await ensureBrain(cfg, true);
    banner(cfg);
    const rl = createInterface({ input: stdin, output: stdout });
    while (true) {
        let line: string;
        try {
            line = (await rl.question("you  › ")).trim();
        } catch {
            break;
        }
        if (!line) continue;
        if (/^(exit|quit|stop|bye)$/i.test(line)) break;
        const turn = await runTurn(cfg, line);
        printTurn(cfg, line, turn);
    }
    rl.close();
}

function policyCommand(cfg: Config, args: string[]): void {
    const [sub, ...rest] = args;
    const target = rest.join(" ").trim();
    try {
        if (sub === "allow-write" && target) {
            if (!existsSync(target.startsWith("~") ? target.replace("~", HOME) : target) && !/\*/.test(target)) {
                console.error(`! ${target} does not exist. Create it first, then authorise it.`);
                process.exit(1);
            }
            console.log("authorised writes:", allowWrite(target, cfg).join(", "));
            saveConfig(cfg);
            console.log(`saved to ${cfgPath}`);
            return;
        }
        if (sub === "revoke-write" && target) {
            console.log("authorised writes:", revokeWrite(target, cfg).join(", ") || "none");
            saveConfig(cfg);
            return;
        }
        if (sub === "allow-read" && target) {
            console.log("read roots:", allowRead(target, cfg).join(", "));
            saveConfig(cfg);
            return;
        }
        if (sub === "revoke-read" && target) {
            console.log("read roots:", revokeRead(target, cfg).join(", ") || "none");
            saveConfig(cfg);
            return;
        }
        if (sub && sub !== "show") {
            console.error(`usage: nec policy [show|allow-write <path>|revoke-write <path>|allow-read <path>|revoke-read <path>]`);
            process.exit(1);
        }
        const view = describePolicy(cfg);
        console.log("read roots     :", view.readRoots.join(", "));
        console.log("write allowlist:", view.writeAllow.length ? view.writeAllow.join("\n                 ") : "(empty — the assistant cannot modify anything)");
        console.log("protected      :", view.denied);
        console.log("config         :", cfgPath);
    } catch (err) {
        console.error(`! ${(err as Error).message}`);
        process.exit(1);
    }
}

async function doctor(cfg: Config): Promise<void> {
    const line = (ok: boolean | string, label: string, detail = "") =>
        console.log(`  ${ok === true ? "✓" : ok === "warn" ? "!" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);

    console.log("\nnec doctor\n");
    line(existsSync(RUNTIME_DIR), "runtime folder", RUNTIME_DIR);
    const stt = sttReady(cfg);
    line(stt.ok, "speech to text", stt.ok ? cfg.stt.binary : stt.reason);
    const tts = ttsReady(cfg);
    line(tts.ok, "text to speech", tts.ok ? cfg.tts.voice : tts.reason);
    const player = detectPlayer();
    line(player !== "none", "audio player", player);
    line(micAvailable(), "microphone", "arecord + capture device");
    const modelOk = existsSync(modelFile(cfg)) && existsSync(serverBinary());
    line(modelOk, "local language model", modelOk ? `${modelFile(cfg)}` : "not installed — run: nec setup");
    const up = await serverUp();
    line(up ? true : "warn", "model server", up ? SERVER_URL : "not running (started on demand, or: nec brain start)");
    const index = loadIndex();
    line(index ? true : "warn", "directory index", index ? `${index.count} directories, ${indexAgeHours(index).toFixed(1)}h old` : "missing — run: nec index");
    const backend = await resolveBackend(cfg);
    line(backend ? true : "warn", "brain", backend ? backend.label : "offline rule parser only");
    console.log(`  ✓ policy: reads ${cfg.policy.readRoots.join(", ")}; writes ${cfg.policy.writeAllow.length} authorised path(s)`);
    console.log(`  ✓ audit log: ${AUDIT_FILE}`);
    console.log("");
}

async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    const cmd = argv[0] ?? "listen";
    const args = argv.slice(1);
    const cfg = load();

    switch (cmd) {
        case "listen":
        case "voice":
            await listenLoop(cfg);
            return;
        case "ask":
            await askCommand(cfg, args);
            return;
        case "chat":
        case "repl":
            await chatCommand(cfg);
            return;
        case "say": {
            const text = args.join(" ").trim();
            if (!text) {
                console.error('usage: nec say "hello"');
                process.exit(1);
            }
            await speak(cfg, text);
            return;
        }
        case "index": {
            const built = buildIndex(cfg);
            console.log(`Saved ${INDEX_FILE} (${built.count} directories, roots: ${built.roots.join(", ")})`);
            return;
        }
        case "policy":
            policyCommand(cfg, args);
            return;
        case "brain": {
            const sub = args[0] ?? "status";
            if (sub === "start") {
                const res = await startServer(cfg);
                console.log(res.ok ? `ok — ${SERVER_URL}` : `! ${res.detail}`);
                process.exit(res.ok ? 0 : 1);
            }
            if (sub === "stop") {
                const res = stopServer();
                console.log(res.ok ? res.detail : `! ${res.detail}`);
                return;
            }
            console.log((await serverUp()) ? `running at ${SERVER_URL}` : "not running");
            return;
        }
        case "doctor":
            await doctor(cfg);
            return;
        case "setup": {
            const proc = Bun.spawn(["bash", new URL("../scripts/setup.sh", import.meta.url).pathname], {
                stdout: "inherit",
                stderr: "inherit",
            });
            process.exit(await proc.exited);
        }
        case "help":
        case "--help":
        case "-h":
            usage();
            return;
        default:
            // Treat unknown first argument as a question: nec "find my notes"
            await askCommand(cfg, argv);
    }
}

main().catch((err) => {
    console.error(`nec: ${(err as Error).message}`);
    process.exit(1);
});

export { searchIndex, resetHistory, ensureIndex, collapseHome };
