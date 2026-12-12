#!/usr/bin/env bun
import { createInterface } from "node:readline/promises";
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { join } from "node:path";
import { loadConfig, saveConfig, configPath, type Config } from "./config.ts";
import { HOME, RUNTIME_DIR, INDEX_FILE, AUDIT_FILE, CONVERSATION_LOG, CHANGES_LOG, MODELS_DIR, sweepTmp } from "./paths.ts";
import { systemReport, type InfoTopic } from "./systeminfo.ts";
import { loadApps, searchApps } from "./apps.ts";
import { describePolicy, allowRead, allowWrite, revokeRead, revokeWrite, setPolicy } from "./policy.ts";
import { buildIndex, ensureIndex, loadIndex, indexAgeHours } from "./indexer.ts";
import { runTurn, describeCalls } from "./brain/agent.ts";
import { parseCommand } from "./brain/rules.ts";
import { resolveBackend } from "./brain/llm.ts";
import {
    serverUp, startServer, stopServer, SERVER_URL, serverBinary, modelFile, gpuBinary, usingGpu, ensureLocalBrain,
} from "./brain/server.ts";
import { MicStream, recordUtterance, detectPlayer, micAvailable } from "./voice/audio.ts";
import { transcribePcm, sttReady, whisperModel } from "./voice/stt.ts";
import { speak, ttsReady, ttsProbe, ttsVoice, installedVoices } from "./voice/tts.ts";
import { elevenProbe, elevenStatus, elevenVoices, saveElevenKey } from "./voice/elevenlabs.ts";
import { runVoiceLoop, extractWake } from "./voice/listener.ts";
import { learnDaily, learnIfDue, learningLogTail, memoryReport, rememberFact, forgetFact, forgetSkill, forgetPlace, forgetJournal, forgetActivity } from "./memory.ts";
import {
    allWakeWords, autoHabitDue, consolidateIfDue, curiosityQuestion, forgetLearning, habitSuggestion, learningReport,
} from "./learning.ts";
import { runTool } from "./tools.ts";
import {
    daemonStatus, startDaemon, stopDaemon, enableService, disableService, serviceInstalled, DAEMON_LOG, wakeAssistant,
} from "./daemon.ts";

const cfgPath = configPath;

function usage(): void {
    console.log(`nec — local voice assistant

  nec                    always-listening mode: say "hey necro, ..." (Ctrl+C to stop)
  nec listen             same as above
  nec push               press-to-talk: one command without the wake word
  nec ask "question"     one request, no microphone  [--speak]
  nec chat               text conversation loop
  nec say "text"         speak out loud
  nec voice [name] [--quiet]   list the voices, or switch and hear a sample (alba, jenny, cori)
  nec voice elevenlabs [--list] [--voice ID] [--model ID] [--key-stdin | --key-file PATH]
                         use the ElevenLabs cloud voice; it falls back to the local one
  nec voice piper        switch back to the local voice
  nec memory [show|learn|note|log|forget|consolidate]  what Necro learned; log shows its own trail
  nec habits [--force]   habits noticed in the audit log (suggestions only)
  nec curious            ask about one installed app Necro has not seen mentioned
  nec daemon start|stop|status|enable|disable   background service
  nec wake               start the assistant and have it greet you (Super+Space)
  nec test-mic           record a few seconds and show what was heard (microphone check)
  nec logs               paths of the conversation and change logs
  nec system [topic]     machine facts: battery, wifi, time, disk, memory, cpu, brightness, volume
  nec apps [query]       installed applications Necro can open
  nec model              which local language model is installed
  nec index [--rebuild]  rebuild the directory index
  nec policy             show what may be read, written and deleted
  nec policy allow-write <path>      authorise one file or folder (writes and deletes)
  nec policy allow-read <path>
  nec brain [start|stop|status]      local language model
  nec doctor             check the installation
  nec setup              install/refresh whisper.cpp, Piper and the local model

Wake words: ${loadConfig().wake.words.join(", ")}
Config: ${cfgPath}
Runtime: ${RUNTIME_DIR}`);
}

/**
 * systemd redirects stdout to daemon.log, but Bun buffers a non-tty stdout, so the
 * banner and errors can sit in memory. Mirror console output straight into the log.
 */
function teeDaemonLog(logPath: string): void {
    const write = (line: string) => {
        try { appendFileSync(logPath, `${line}\n`); } catch { /* ignore */ }
    };
    for (const method of ["log", "error", "warn"] as const) {
        const original = console[method].bind(console);
        console[method] = (...args: unknown[]) => {
            write(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
            original(...args);
        };
    }
}

function load(): Config {
    const cfg = loadConfig();
    setPolicy(cfg.policy);
    // Clear audio a crash left behind; normal renders delete themselves.
    sweepTmp();
    return cfg;
}

function banner(cfg: Config): void {
    console.log(`\n  ${cfg.name} — local voice assistant`);
    console.log(`  wake words: ${allWakeWords(cfg.wake.words).join(", ")}`);
    console.log(`  reads ${cfg.policy.readRoots.join(", ")}   writes ${cfg.policy.writeAllow.length ? cfg.policy.writeAllow.join(", ") : "none authorised"}`);
    console.log(`  Ctrl+C to stop, or say "stop"\n`);
}

/** What Necro says when it is woken up (the Super+Space shortcut). */
function welcomeMessage(): string {
    const hour = new Date().getHours();
    const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    return `${part}. Necro is awake and listening.`;
}

function printTurn(cfg: Config, turn: { answer: string; calls: Array<{ tool: string; ok: boolean; detail: string }> }): void {
    if (turn.calls.length) console.log(`  ↳ ${describeCalls(turn.calls).replace(/\n/g, "\n  ↳ ")}`);
    console.log(`${cfg.name} › ${turn.answer}\n`);
}

async function voiceMode(cfg: Config, opts: { verbose: boolean; daemon: boolean }): Promise<void> {
    await ensureIndex(cfg, 12);
    if (opts.verbose) banner(cfg);
    const learned = learnIfDue(cfg);
    if (learned) console.log(`  memory: ${learned.text}`);
    const brain = await ensureLocalBrain(cfg, opts.verbose);
    if (opts.verbose && brain === "missing") {
        console.log("  no local model installed — using the offline command parser (run `nec setup`)\n");
    }
    // Woken by the shortcut rather than by login: say hello once it can answer.
    if (process.env.NEC_WAKE_GREETING === "1") {
        const hello = welcomeMessage();
        console.log(`${cfg.name} › ${hello}`);
        await speak(cfg, hello);
    }
    if (opts.verbose) {
        const consolidated = await consolidateIfDue(cfg);
        if (consolidated.ran) console.log(`  memory consolidated: ${consolidated.facts.length} fact(s)`);
    }
    // A habit only becomes automatic after three explicit yeses; open_url habits never auto.
    const due = autoHabitDue();
    if (due) {
        const result = runTool(cfg, due.tool, due.args);
        if (opts.verbose) console.log(`  habit: ${result.text}`);
    }
    await runVoiceLoop(cfg, { verbose: opts.verbose });
}

async function testMic(cfg: Config): Promise<void> {
    if (!micAvailable()) {
        console.error("! no microphone found by arecord");
        process.exit(1);
    }
    const mic = new MicStream(cfg);
    mic.start();
    console.log("  listening for up to 8s — say something…");
    const utterance = await mic.next({ waitMs: 8000 });
    mic.stop();
    if (!utterance) {
        console.log("  nothing crossed the speech threshold (check the input device and voice.silenceDb)");
        return;
    }
    const heard = transcribePcm(cfg, utterance.pcm);
    const wake = extractWake(heard.text, allWakeWords(cfg.wake.words));
    console.log(`  captured ${Math.round(utterance.durationMs)} ms`);
    console.log(`  heard:   ${JSON.stringify(heard.text)}`);
    console.log(`  wake:    ${wake.hit ? "yes" : "no"}   command: ${JSON.stringify(wake.command)}`);
}

async function pushToTalk(cfg: Config): Promise<void> {
    const ready = sttReady(cfg);
    if (!ready.ok) {
        console.error(`! ${ready.reason}`);
        process.exit(1);
    }
    await ensureIndex(cfg, 12);
    await ensureLocalBrain(cfg);
    process.stdout.write("  listening…  ");
    const utterance = await recordUtterance(cfg, { waitMs: 8000 });
    process.stdout.write("\r\x1b[K");
    if (!utterance) {
        console.log("  heard nothing.");
        return;
    }
    const spoken = transcribePcm(cfg, utterance.pcm);
    if (!spoken.text) {
        console.log("  heard nothing intelligible.");
        return;
    }
    console.log(`you  › ${spoken.text}`);
    const turn = await runTurn(cfg, spoken.text, { usesVoice: true });
    printTurn(cfg, turn);
    await speak(cfg, turn.answer);
}

async function askCommand(cfg: Config, args: string[]): Promise<void> {
    const doSpeak = args.includes("--speak");
    const text = args.filter((a) => !a.startsWith("--")).join(" ").trim();
    if (!text) {
        console.error('usage: nec ask "where are my notes"');
        process.exit(1);
    }
    await ensureIndex(cfg, 12);
    await ensureLocalBrain(cfg);
    const turn = await runTurn(cfg, text);
    printTurn(cfg, turn);
    if (doSpeak) await speak(cfg, turn.answer);
}

async function chatCommand(cfg: Config): Promise<void> {
    await ensureIndex(cfg, 12);
    await ensureLocalBrain(cfg, true);
    const rl = createInterface({ input: stdin, output: stdout });
    console.log(`\n  ${cfg.name} — text mode. Ctrl+D or "exit" to leave.\n`);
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
        printTurn(cfg, turn);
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
            console.error("usage: nec policy [show|allow-write <path>|revoke-write <path>|allow-read <path>|revoke-read <path>]");
            process.exit(1);
        }
        const view = describePolicy(cfg);
        console.log("read roots     :", view.readRoots.join(", "));
        console.log("write allowlist:", view.writeAllow.length ? view.writeAllow.join("\n                 ") : "(empty — the assistant cannot modify files)");
        console.log("deletes        : same as the write allowlist (rm -rf inside it is allowed)");
        console.log("protected      :", view.denied);
        console.log("config         :", cfgPath);
    } catch (err) {
        console.error(`! ${(err as Error).message}`);
        process.exit(1);
    }
}

async function voiceCommand(cfg: Config, args: string[]): Promise<void> {
    const sub = (args[0] ?? "").toLowerCase();
    if (sub === "elevenlabs" || sub === "eleven" || sub === "cloud") {
        await elevenVoiceCommand(cfg, args.slice(1));
        return;
    }
    if (sub === "piper" || sub === "local") {
        cfg.tts.provider = "piper";
        saveConfig(cfg);
        console.log(`voice: local Piper (${ttsVoice(cfg).split("/").pop()})`);
        const note = await restartServiceIfRunning(cfg);
        if (note) console.log(`  (${note})`);
        return;
    }
    const voices = installedVoices(cfg);
    // --quiet keeps the command scriptable: save the choice, play nothing.
    const quiet = args.some((arg) => arg === "--quiet" || arg === "--no-preview");
    const want = args.filter((arg) => !arg.startsWith("--")).join(" ").trim().toLowerCase();
    if (!want) {
        if (cfg.tts.provider === "elevenlabs") {
            const name = cfg.tts.elevenlabs.voiceName || cfg.tts.elevenlabs.voiceId || "(no voice chosen)";
            console.log(`  * ElevenLabs ${name} — ${cfg.tts.elevenlabs.modelId} (cloud; local voice as fallback)`);
        }
        if (!voices.length) {
            console.log("no local voices installed — run: nec setup");
            return;
        }
        for (const voice of voices) {
            const note = voice.ready ? "" : "   (incomplete download — not usable)";
            console.log(`  ${voice.active ? "*" : " "} ${voice.file.padEnd(26)} ${voice.label}${note}`);
        }
        console.log("\nswitch with: nec voice cori, or nec voice elevenlabs --list for the cloud voices");
        return;
    }
    const hit = voices.find((v) => v.file.toLowerCase().includes(want) || v.label.toLowerCase().includes(want));
    if (!hit) {
        console.error(`! no installed voice matches "${want}"`);
        for (const voice of voices) console.error(`  ${voice.file} — ${voice.label}`);
        process.exit(1);
    }
    if (!hit.ready) {
        console.error(`! ${hit.file} is not usable (a partial download or a missing .json).`);
        console.error("  nec voice jenny   # the clear British voice");
        process.exit(1);
    }
    cfg.tts.voice = hit.path;
    // A multi-speaker model starts on its first speaker.
    cfg.tts.speaker = 0;
    saveConfig(cfg);
    console.log(`voice: ${hit.label}  (${hit.file})`);
    // The always-listening service holds its own config object, so a saved choice only
    // reaches it on a restart.
    const note = await restartServiceIfRunning(cfg);
    if (note) console.log(`  (${note})`);
    // Hear it immediately, on a sentence with a name and punctuation rather than a
    // flat "hello". This is the only honest way to judge a voice.
    if (!quiet && process.stdout.isTTY) {
        const name = hit.label.split(" — ")[0];
        await speak(cfg, `Hello. This is ${cfg.name}. I'm speaking with the ${name} voice now. Is this clearer?`);
    }
}

/**
 * `nec voice elevenlabs ...`: the key goes to a 0600 file, never to config.json and
 * never into the conversation log. The service restarts so the new voice is the one
 * that answers, not only the one that prints.
 */
async function elevenVoiceCommand(cfg: Config, args: string[]): Promise<void> {
    const value = (flag: string): string | undefined => {
        const at = args.indexOf(flag);
        const next = at >= 0 ? args[at + 1] : undefined;
        // `--voice --list` is a missing value, not a voice called "--list".
        return next && !next.startsWith("--") ? next : undefined;
    };
    const quiet = args.includes("--quiet");
    const keyFile = value("--key-file");
    let keySaved = false;

    if (args.includes("--key-stdin") || keyFile) {
        try {
            // stdin keeps the key out of the process list and the shell history.
            const raw = keyFile ? readFileSync(keyFile, "utf8") : readFileSync(0, "utf8");
            const saved = saveElevenKey(cfg, raw);
            keySaved = true;
            console.log(`ElevenLabs key saved to ${saved} (mode 600; not in config.json)`);
        } catch (err) {
            console.error(`! ${(err as Error).message}`);
            process.exit(1);
        }
    }

    const model = value("--model");
    if (model) {
        cfg.tts.elevenlabs.modelId = model;
        saveConfig(cfg);
        console.log(`model: ${model}`);
    }

    const voice = value("--voice");
    if (voice) {
        cfg.tts.elevenlabs.voiceId = voice;
        cfg.tts.elevenlabs.voiceName = "";
        try {
            const hit = (await elevenVoices(cfg)).find(
                (v) => v.id === voice || v.name.toLowerCase() === voice.toLowerCase(),
            );
            if (hit) {
                cfg.tts.elevenlabs.voiceId = hit.id;
                cfg.tts.elevenlabs.voiceName = hit.name;
            }
        } catch {
            // A key may not be set yet; the id alone is still a valid choice.
        }
        saveConfig(cfg);
        const name = cfg.tts.elevenlabs.voiceName;
        console.log(`voice id: ${cfg.tts.elevenlabs.voiceId}${name ? ` (${name})` : ""}`);
    }

    if (args.includes("--list")) {
        try {
            const list = await elevenVoices(cfg);
            if (!list.length) {
                console.log("no voices on this account — add one at elevenlabs.io");
            } else {
                for (const v of list) {
                    const mark = v.id === cfg.tts.elevenlabs.voiceId ? "*" : " ";
                    const labels = v.labels.length ? ` — ${v.labels.join(", ")}` : "";
                    console.log(`  ${mark} ${v.id.padEnd(24)} ${v.name}${labels}`);
                }
                if (!cfg.tts.elevenlabs.voiceId) console.log("\npick one with: nec voice elevenlabs --voice <id>");
            }
        } catch (err) {
            console.error(`! ${(err as Error).message}`);
            process.exit(1);
        }
        return;
    }

    const status = elevenStatus(cfg);
    if (!status.ok) {
        // A key that was just saved should not be followed by "add the key".
        if (keySaved && !cfg.tts.elevenlabs.voiceId) {
            console.log("key saved. Now pick a voice: nec voice elevenlabs --list");
            return;
        }
        console.error(`! ${status.reason}`);
        console.error("  add the key:  printf '%s' \"$KEY\" | nec voice elevenlabs --key-stdin");
        console.error("  list voices:  nec voice elevenlabs --list");
        process.exit(1);
    }

    cfg.tts.provider = "elevenlabs";
    saveConfig(cfg);
    console.log(`voice: ElevenLabs ${cfg.tts.elevenlabs.voiceName || status.voiceId} (${cfg.tts.elevenlabs.modelId})`);
    const note = await restartServiceIfRunning(cfg);
    if (note) console.log(`  (${note})`);
    if (!quiet && process.stdout.isTTY) {
        await speak(cfg, `Hello. This is ${cfg.name}, speaking with the new ElevenLabs voice. Is this clearer?`);
    }
}

/** Make the saved voice reach the always-listening loop, which loads its own config. */
async function restartServiceIfRunning(cfg: Config): Promise<string | null> {
    if (!daemonStatus().running) return null;
    if (serviceInstalled() && Bun.which("systemctl")) {
        const restarted = Bun.spawnSync(["systemctl", "--user", "restart", "nec.service"], { stdout: "ignore", stderr: "ignore" });
        return restarted.exitCode === 0 ? "background service restarted; any open conversation ended" : "could not restart the background service";
    }
    stopDaemon();
    const started = await startDaemon(cfg);
    return started.ok ? "background service restarted; any open conversation ended" : started.detail;
}

async function memoryCommand(cfg: Config, args: string[]): Promise<void> {
    const sub = (args[0] ?? "show").toLowerCase();
    if (sub === "learn") {
        const res = learnDaily(cfg);
        console.log(res.text);
        return;
    }
    if (sub === "note") {
        const text = args.slice(1).join(" ").trim();
        if (!text) {
            console.error('usage: nec memory note "the user keeps their notes in ~/notes"');
            process.exit(1);
        }
        rememberFact(text);
        console.log(`remembered: ${text}`);
        return;
    }
    if (sub === "log") {
        const at = args.indexOf("--tail");
        const limit = at >= 0 ? Number(args[at + 1]) || 40 : 40;
        const lines = learningLogTail(limit);
        console.log(lines.length ? lines.join("\n") : "No learning log yet. Necro writes to it as it learns.");
        return;
    }
    if (sub === "forget") {
        const text = args.slice(1).join(" ").trim();
        if (!text) {
            console.error('usage: nec memory forget "work mode"');
            process.exit(1);
        }
        const removed = forgetLearning(text) + forgetFact(text) + forgetSkill(text) + forgetPlace(text) + forgetJournal(text) + forgetActivity(text);
        console.log(`forgotten: ${removed} item${removed === 1 ? "" : "s"} matching "${text}"`);
        return;
    }
    if (sub === "consolidate") {
        const result = await consolidateIfDue(cfg, true);
        console.log(result.ran ? `consolidated: ${result.facts.join("; ") || "no new facts"}` : `not consolidated: ${result.reason}`);
        return;
    }
    console.log(memoryReport());
    console.log("");
    console.log(learningReport());
}

async function doctor(cfg: Config): Promise<void> {
    const line = (ok: boolean | string, label: string, detail = "") =>
        console.log(`  ${ok === true ? "✓" : ok === "warn" ? "!" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);

    console.log("\nnec doctor\n");
    line(existsSync(RUNTIME_DIR), "runtime folder", RUNTIME_DIR);
    const stt = sttReady(cfg);
    line(stt.ok, "speech to text", stt.ok ? cfg.stt.binary : stt.reason);
    if (cfg.tts.provider === "elevenlabs") {
        // Read the voice metadata instead of a sample: the check costs no credits.
        const cloud = await elevenProbe(cfg);
        line(
            cloud.ok ? true : "warn",
            "text to speech",
            cloud.ok ? `${cloud.voice}; Piper is the fallback` : `${cloud.reason} — using the local voice`,
        );
        // Render a test sentence, not just look for the file: the fallback is only a
        // fallback if it can actually speak.
        const local = ttsReady(cfg);
        const fallback = local.ok ? ttsProbe(cfg) : null;
        line(
            fallback?.ok ? true : "warn",
            "local voice (fallback)",
            fallback?.ok
                ? `${ttsVoice(cfg)} (${fallback.engine === "piper1" ? "current engine" : "2023 fallback"})`
                : fallback?.reason ?? local.reason,
        );
    } else {
        const tts = ttsReady(cfg);
        if (!tts.ok) {
            line(false, "text to speech", tts.reason);
        } else {
            const probe = ttsProbe(cfg);
            line(
                probe.ok,
                "text to speech",
                probe.ok
                    ? `${probe.voice} (${probe.engine === "piper1" ? "current engine" : "2023 fallback"})`
                    : probe.reason ?? "could not render a test sentence",
            );
        }
    }
    line(detectPlayer() !== "none", "audio player", detectPlayer());
    line(micAvailable(), "microphone", "arecord + capture device");
    line(cfg.wake.enabled, "wake word", cfg.wake.words.join(", "));
    const modelOk = existsSync(modelFile(cfg)) && existsSync(serverBinary());
    line(modelOk, "local language model", modelOk ? modelFile(cfg) : "not installed — run: nec setup");
    line(usingGpu() ? true : "warn", "gpu (Vulkan)", usingGpu() ? `${gpuBinary()} — started on the next brain start` : "not installed (CPU only) — run: NEC_GPU=1 nec setup");
    const up = await serverUp();
    line(up ? true : "warn", "model server", up ? SERVER_URL : "not running (started on demand, or: nec brain start)");
    const index = loadIndex();
    line(index ? true : "warn", "directory index", index ? `${index.count} directories, ${indexAgeHours(index).toFixed(1)}h old` : "missing — run: nec index");
    const backend = await resolveBackend(cfg);
    line(backend ? true : "warn", "brain", backend ? backend.label : "offline rule parser only");
    const daemon = daemonStatus();
    line(daemon.running ? true : "warn", "background service", daemon.running ? daemon.detail : (serviceInstalled() ? "installed, not running" : "not installed (nec daemon enable)"));
    console.log(`  ✓ policy: reads ${cfg.policy.readRoots.join(", ")}; writes ${cfg.policy.writeAllow.length} authorised path(s)`);
    console.log(`  ✓ audit log: ${AUDIT_FILE}\n`);
}

function daemonCommand(cfg: Config, args: string[]): void {
    const sub = args[0] ?? "status";
    switch (sub) {
        case "start": {
            startDaemon(cfg).then((res) => {
                console.log(res.ok ? `ok — ${res.detail}` : `! ${res.detail}`);
                if (!res.ok) console.log(`  see ${DAEMON_LOG}`);
            });
            return;
        }
        case "stop": {
            const res = stopDaemon();
            console.log(res.ok ? res.detail : `! ${res.detail}`);
            return;
        }
        case "enable": {
            const res = enableService();
            console.log(res.ok ? `ok — ${res.detail}` : `! ${res.detail}`);
            return;
        }
        case "disable": {
            const res = disableService();
            console.log(res.ok ? `ok — ${res.detail}` : `! ${res.detail}`);
            return;
        }
        case "logs":
            console.log(DAEMON_LOG);
            return;
        default: {
            const status = daemonStatus();
            console.log(status.detail);
            if (serviceInstalled()) console.log("systemd unit installed: ~/.config/systemd/user/nec.service");
        }
    }
}

async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    const cmd = argv[0] ?? "listen";
    const args = argv.slice(1);
    const cfg = load();

    switch (cmd) {
        case "listen":
            await voiceMode(cfg, { verbose: true, daemon: false });
            return;
        case "__daemon":
            teeDaemonLog(join(RUNTIME_DIR, "daemon.log"));
            await voiceMode(cfg, { verbose: true, daemon: true });
            // The voice loop only returns when the user said goodbye. Exit cleanly so
            // systemd (Restart=on-failure) leaves the assistant off until it is woken.
            process.exit(0);
        case "push":
            await pushToTalk(cfg);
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
        case "voice":
            await voiceCommand(cfg, args);
            return;
        case "memory":
            await memoryCommand(cfg, args);
            return;
        case "habits": {
            const force = args.includes("--force");
            const suggestion = habitSuggestion(new Date(), force);
            console.log(learningReport());
            if (suggestion) console.log(`\n${suggestion.question}`);
            return;
        }
        case "curious": {
            const question = curiosityQuestion(true);
            console.log(question ?? "I haven't found anything new worth asking about.");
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
        case "daemon":
            daemonCommand(cfg, args);
            return;
        case "wake": {
            const res = await wakeAssistant(cfg);
            if (!res.ok) console.error(`! ${res.detail}`);
            else console.log(res.detail);
            return;
        }
        case "test-mic":
        case "mic":
            await testMic(cfg);
            return;
        case "system": {
            const topic = (args[0] ?? "all") as InfoTopic;
            const report = systemReport(topic);
            console.log(report.text);
            process.exitCode = report.ok ? 0 : 1;
            return;
        }
        case "apps": {
            const query = args.join(" ").trim();
            const apps = query ? searchApps(query, 40) : loadApps();
            if (!apps.length) console.log(`no installed application matches "${query}"`);
            for (const app of apps) console.log(`${app.name}  (${app.id})`);
            return;
        }
        case "model": {
            const active = modelFile(cfg);
            console.log(`using   ${active}`);
            for (const name of ["qwen2.5-3b-instruct-q4_k_m.gguf", "qwen2.5-1.5b-instruct-q4_k_m.gguf", "ggml-small.en.bin", "ggml-base.en.bin"]) {
                const p = join(MODELS_DIR, name);
                let size = "missing";
                try { size = `${(statSync(p).size / 1024 / 1024).toFixed(0)} MB`; } catch { /* missing */ }
                console.log(`  ${name.padEnd(38)} ${size}`);
            }
            console.log(`speech  ${whisperModel(cfg)}`);
            return;
        }
        case "logs": {
            console.log(`conversation  ${CONVERSATION_LOG}`);
            console.log(`changes       ${CHANGES_LOG}`);
            console.log(`\nwatch them with:  tail -f ${CONVERSATION_LOG}`);
            console.log(`                  tail -f ${CHANGES_LOG}`);
            console.log(
                `limits:    ${Math.round(cfg.logs.conversationMaxBytes / 1024)} KB conversation, ` +
                `${Math.round(cfg.logs.changesMaxBytes / 1024)} KB changes (rewritten when full)`,
            );
            return;
        }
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
            // Unknown first argument: treat the whole line as a question.
            await askCommand(cfg, argv);
    }
}

main().catch((err) => {
    console.error(`nec: ${(err as Error).message}`);
    process.exit(1);
});
