import { appendFileSync, existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import { AUDIT_FILE, HOME, expandHome, collapseHome, resolveUserPath } from "./paths.ts";
import type { Config, PolicyConfig } from "./config.ts";

/**
 * Paths that are never readable or writable, whatever the allowlists say.
 * These are credential and browser/profile stores: an assistant should not be
 * able to exfiltrate them through a summarise-and-speak loop.
 */
const DENY: RegExp[] = [
    /(^|\/)\.ssh(\/|$)/,
    /(^|\/)\.gnupg(\/|$)/,
    /(^|\/)\.password-store(\/|$)/,
    /(^|\/)\.aws(\/|$)/,
    /(^|\/)\.azure(\/|$)/,
    /(^|\/)\.kube(\/|$)/,
    /(^|\/)\.docker(\/|$)/,
    /(^|\/)\.pki(\/|$)/,
    /(^|\/)\.netrc$/,
    /(^|\/)\.git-credentials$/,
    /(^|\/)\.npmrc$/,
    /(^|\/)\.pypirc$/,
    /(^|\/)\.config\/gh(\/|$)/,
    /(^|\/)\.local\/share\/keyrings(\/|$)/,
    /(^|\/)\.local\/share\/voice-assistant(\/|$)/,
    /(^|\/)\.config\/voice-assistant(\/|$)/,
    /(^|\/)\.mozilla(\/|$)/,
    /(^|\/)\.config\/(google-chrome|chromium|BraveSoftware|microsoft-edge)(\/|$)/,
    /(^|\/)\.env(\.[^/]*)?$/,
    /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
    /\.(pem|key|p12|pfx|keystore|jks|kdbx)$/i,
    /(^|\/)\.(bash_history|zsh_history|python_history)$/,
];

export interface PolicyView {
    readRoots: string[];
    writeAllow: string[];
    denied: string;
}

let cached: PolicyConfig | null = null;

export function setPolicy(policy: PolicyConfig): void {
    cached = policy;
}

export function getPolicy(): PolicyConfig {
    return cached ?? { readRoots: ["~"], writeAllow: [], deny: [] };
}

function globToRegExp(pattern: string): RegExp {
    let re = "";
    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === "*") {
            if (pattern[i + 1] === "*") {
                re += ".*";
                i++;
            } else {
                re += "[^/]*";
            }
        } else if (ch === "?") {
            re += "[^/]";
        } else {
            re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        }
    }
    return new RegExp(`^${re}$`);
}

/** Absolute, normalised path with symlinks resolved where the file already exists. */
export function realPath(p: string): string {
    const abs = normalize(resolveUserPath(p));
    try {
        return realpathSync(abs);
    } catch {
        // For a file that does not exist yet, resolve its parent so symlinked
        // directories cannot be used to escape the policy.
        try {
            return join(realpathSync(dirname(abs)), basename(abs));
        } catch {
            return abs;
        }
    }
}

export function isDenied(absPath: string, policy = getPolicy()): boolean {
    const rel = collapseHome(absPath).replace(/\/+$/, "");
    const homeRelative = absPath.startsWith(HOME + "/") ? absPath.slice(HOME.length) : absPath;
    for (const re of DENY) {
        if (re.test(rel) || re.test(homeRelative)) return true;
    }
    for (const extra of policy.deny ?? []) {
        if (!extra) continue;
        if (absPath === expandHome(extra)) return true;
        if (globToRegExp(expandHome(extra)).test(absPath)) return true;
    }
    return false;
}

function withinRoot(absPath: string, root: string): boolean {
    const absRoot = normalize(expandHome(root)).replace(/\/+$/, "") || "/";
    if (absRoot === "/") return true;
    if (absPath === absRoot) return true;
    if (globToRegExp(absRoot + "/**").test(absPath)) return true;
    return absPath.startsWith(absRoot + "/");
}

export function canRead(p: string, policy = getPolicy()): { ok: boolean; reason?: string } {
    const abs = realPath(p);
    if (!existsSync(abs)) return { ok: false, reason: `no such file or directory: ${collapseHome(abs)}` };
    if (isDenied(abs, policy)) return { ok: false, reason: `${collapseHome(abs)} is on the protected list (credentials/private data)` };
    // A file the user authorised for writing is also readable: authorising a file
    // means handing that file to the assistant.
    if ((policy.writeAllow ?? []).some((entry) => matchesWriteEntry(abs, entry))) return { ok: true };
    const roots = policy.readRoots?.length ? policy.readRoots : ["~"];
    if (!roots.some((r) => withinRoot(abs, r))) {
        return { ok: false, reason: `${collapseHome(abs)} is outside the authorised read roots` };
    }
    return { ok: true };
}

function matchesWriteEntry(absPath: string, entry: string): boolean {
    const target = normalize(expandHome(entry)).replace(/\/+$/, "");
    if (!target) return false;
    if (absPath === target) return true;
    // "dir/**" or a trailing slash authorises everything under that directory.
    if (entry.endsWith("/**") || entry.endsWith("/")) {
        const root = target.replace(/\/\*\*$/, "");
        return absPath === root || absPath.startsWith(root + "/");
    }
    if (entry.includes("*") || entry.includes("?")) return globToRegExp(expandHome(entry)).test(absPath);
    return false;
}

export function canWrite(p: string, policy = getPolicy()): { ok: boolean; reason?: string } {
    const abs = realPath(p);
    if (isDenied(abs, policy)) return { ok: false, reason: `${collapseHome(abs)} is on the protected list and can never be written` };
    const allow = policy.writeAllow ?? [];
    if (!allow.some((entry) => matchesWriteEntry(abs, entry))) {
        // Authorising the folder is what the user actually wants; naming the file
        // would only ever allow that one file.
        const folder = collapseHome(dirname(abs));
        return {
            ok: false,
            reason:
                `I'm not allowed to write ${collapseHome(abs)} yet. ` +
                `Say "nec policy allow-write ${folder}" and I can.`,
        };
    }
    if (existsSync(abs)) {
        const st = statSync(abs);
        if (st.isDirectory()) return { ok: false, reason: `${collapseHome(abs)} is a directory, not a file` };
    }
    return { ok: true };
}

/**
 * Can this be deleted? Deletion follows the same allowlist as writing, with guards:
 * the filesystem root, the home folder and the authorised roots themselves are never
 * removed, so "rm -rf ~/workspace" cannot take everything with one sentence.
 */
export function canRemove(p: string, policy = getPolicy()): { ok: boolean; reason?: string } {
    const abs = realPath(p);
    if (!existsSync(abs)) return { ok: false, reason: `no such file or directory: ${collapseHome(abs)}` };
    if (isDenied(abs, policy)) {
        return { ok: false, reason: `${collapseHome(abs)} is on the protected list and can never be deleted` };
    }
    if (abs === "/" || abs === HOME || abs === dirname(HOME)) {
        return { ok: false, reason: `I won't delete ${collapseHome(abs)} — that is too much in one go.` };
    }
    for (const entry of policy.writeAllow ?? []) {
        const root = normalize(expandHome(entry)).replace(/\/\*\*$/, "").replace(/\/+$/, "");
        if (root && abs === root) {
            return { ok: false, reason: `I won't delete ${collapseHome(abs)} itself. Ask me to delete what is inside it instead.` };
        }
    }
    if (!(policy.writeAllow ?? []).some((entry) => matchesWriteEntry(abs, entry))) {
        return {
            ok: false,
            reason:
                `I'm not allowed to delete ${collapseHome(abs)} yet. ` +
                `Say "nec policy allow-write ${collapseHome(abs)}" and I can.`,
        };
    }
    return { ok: true };
}

export type AuditEntry = {
    tool: string;
    ok: boolean;
    detail: string;
    path?: string;
    voice?: boolean;
};

export function audit(entry: AuditEntry): void {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
    try {
        appendFileSync(AUDIT_FILE, line);
    } catch {
        /* auditing must never break the assistant */
    }
}

export function allowWrite(path: string, cfg: Config): string[] {
    const trimmed = path.trim();
    const abs = realPath(trimmed);
    if (isDenied(abs)) throw new Error(`${collapseHome(abs)} is on the protected list and can never be written`);
    // A folder (written as "dir/" or an existing directory) authorises the whole tree:
    // storing the bare path would only ever allow writing to the folder itself.
    const isFolder = /[\/]$/.test(trimmed) || trimmed.endsWith("/**") ||
        (existsSync(abs) && statSync(abs).isDirectory());
    const entry = collapseHome(abs) + (isFolder ? "/**" : "");
    if (!cfg.policy.writeAllow.includes(entry)) cfg.policy.writeAllow.push(entry);
    return cfg.policy.writeAllow;
}

export function revokeWrite(path: string, cfg: Config): string[] {
    const abs = realPath(path);
    const matches = (entry: string) => {
        const base = entry.replace(/\/\*\*$/, "");
        try {
            return realPath(base) === abs;
        } catch {
            return false;
        }
    };
    cfg.policy.writeAllow = cfg.policy.writeAllow.filter((entry) => !matches(entry));
    return cfg.policy.writeAllow;
}

export function allowRead(path: string, cfg: Config): string[] {
    const abs = realPath(path);
    if (isDenied(abs)) throw new Error(`${collapseHome(abs)} is on the protected list and can never be read`);
    const entry = collapseHome(abs);
    if (!cfg.policy.readRoots.includes(entry)) cfg.policy.readRoots.push(entry);
    return cfg.policy.readRoots;
}

export function revokeRead(path: string, cfg: Config): string[] {
    const abs = realPath(path);
    cfg.policy.readRoots = cfg.policy.readRoots.filter((e) => realPath(e) !== abs);
    return cfg.policy.readRoots;
}

export function describePolicy(cfg: Config): PolicyView {
    return {
        readRoots: cfg.policy.readRoots,
        writeAllow: cfg.policy.writeAllow,
        denied: `${DENY.length} built-in credential patterns`,
    };
}
