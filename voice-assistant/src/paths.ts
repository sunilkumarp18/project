import { readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** User's home directory. All policy entries are interpreted relative to it. */
export const HOME = homedir();

/** Runtime assets (models, binaries, index, logs). Override with VOICE_ASSISTANT_HOME. */
export const RUNTIME_DIR = process.env.VOICE_ASSISTANT_HOME ?? join(HOME, ".local/share/voice-assistant");

/** User-facing settings. */
export const CONFIG_DIR = join(HOME, ".config/voice-assistant");
export const CONFIG_FILE = join(CONFIG_DIR, "config.json");

export const BIN_DIR = join(RUNTIME_DIR, "bin");
export const MODELS_DIR = join(RUNTIME_DIR, "models");
export const VOICES_DIR = join(RUNTIME_DIR, "voices");
export const LLAMA_DIR = join(RUNTIME_DIR, "llama");

export const DATA_DIR = RUNTIME_DIR;
export const INDEX_FILE = join(DATA_DIR, "index.json");
export const AUDIT_FILE = join(DATA_DIR, "audit.jsonl");
export const LOG_FILE = join(DATA_DIR, "assistant.log");
export const TMP_DIR = join(DATA_DIR, "tmp");
/** What the assistant heard and answered (size-capped, rewritten when full). */
export const CONVERSATION_LOG = join(DATA_DIR, "conversation.log");
/** Changes and commands run against the project (size-capped, tail -f friendly). */
export const CHANGES_LOG = join(DATA_DIR, "changes.log");
/** Every new folder, file and fact, in the order it was learned. */
export const LEARNING_LOG = join(DATA_DIR, "learning.log");
/** Generated learning reports, one Markdown file per day. */
export const REPORTS_DIR = join(DATA_DIR, "reports");

export const WHISPER_BIN = join(BIN_DIR, "whisper-cli");
export const PIPER_BIN = join(VOICES_DIR, "..", "piper", "piper");

/**
 * Remove old audio leftovers. Rendered answers and recordings used to stay in tmp
 * forever; each is deleted after use now, and this clears anything a crash left.
 */
export function sweepTmp(maxAgeMs = 60 * 60 * 1000): void {
    try {
        for (const name of readdirSync(TMP_DIR)) {
            if (!/^(?:say|utt|rec)-/.test(name)) continue;
            const path = join(TMP_DIR, name);
            try {
                if (Date.now() - statSync(path).mtimeMs > maxAgeMs) unlinkSync(path);
            } catch { /* raced with another process */ }
        }
    } catch { /* no tmp folder yet */ }
}

/** Expand a leading ~ (or ~/path) to the home directory. */
export function expandHome(p: string): string {
    if (!p) return p;
    if (p === "~") return HOME;
    if (p.startsWith("~/")) return join(HOME, p.slice(2));
    return p;
}

/** Show an absolute path with the home directory collapsed back to ~. */
export function collapseHome(p: string): string {
    if (p === HOME) return "~";
    if (p.startsWith(HOME + "/")) return "~" + p.slice(HOME.length);
    return p;
}

/** Resolve a user/LLM supplied path: ~ expansion, relative paths resolve against home. */
export function resolveUserPath(p: string): string {
    const expanded = expandHome(p.trim());
    return expanded.startsWith("/") ? expanded : join(HOME, expanded);
}
