import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DATA_DIR } from "./paths.ts";
import type { Config } from "./config.ts";

const PID_FILE = join(DATA_DIR, "daemon.pid");
export const DAEMON_LOG = join(DATA_DIR, "daemon.log");
const UNIT_DIR = join(homedir(), ".config/systemd/user");
const UNIT_FILE = join(UNIT_DIR, "nec.service");
const CLI = join(import.meta.dir, "cli.ts");

export function daemonPid(): number | null {
    try {
        const pid = Number(readFileSync(PID_FILE, "utf8").trim());
        return Number.isFinite(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
}

export function isRunning(pid: number | null): boolean {
    if (!pid) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

function systemdMainPid(): number | null {
    if (!Bun.which("systemctl")) return null;
    const active = Bun.spawnSync(["systemctl", "--user", "is-active", "nec.service"], { stdout: "pipe", stderr: "pipe" });
    if (active.exitCode !== 0) return null;
    const res = Bun.spawnSync(["systemctl", "--user", "show", "nec.service", "-p", "MainPID", "--value"], { stdout: "pipe", stderr: "pipe" });
    const pid = Number(res.stdout.toString().trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
}

export function daemonStatus(): { running: boolean; pid: number | null; detail: string } {
    const pid = daemonPid();
    if (isRunning(pid)) return { running: true, pid, detail: `running (pid ${pid}), log: ${DAEMON_LOG}` };
    const managed = systemdMainPid();
    if (isRunning(managed)) {
        return { running: true, pid: managed, detail: `running as a systemd user service (pid ${managed}), log: ${DAEMON_LOG}` };
    }
    if (pid) return { running: false, pid, detail: `not running (stale pid ${pid})` };
    return { running: false, pid: null, detail: "not running" };
}

export async function startDaemon(cfg: Config): Promise<{ ok: boolean; detail: string }> {
    const status = daemonStatus();
    if (status.running) return { ok: true, detail: `already running (pid ${status.pid})` };
    mkdirSync(DATA_DIR, { recursive: true });
    const logFd = openSync(DAEMON_LOG, "a");
    const child = spawn(process.execPath, [CLI, "__daemon"], {
        detached: true,
        stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    closeSync(logFd);
    if (child.pid) writeFileSync(PID_FILE, String(child.pid));
    await Bun.sleep(1200);
    const after = daemonStatus();
    return after.running
        ? { ok: true, detail: `started (pid ${after.pid}), log: ${DAEMON_LOG}` }
        : { ok: false, detail: `failed to start; see ${DAEMON_LOG}` };
}

export function stopDaemon(): { ok: boolean; detail: string } {
    const managed = systemdMainPid();
    if (managed) {
        Bun.spawnSync(["systemctl", "--user", "stop", "nec.service"], { stdout: "pipe", stderr: "pipe" });
        return {
            ok: true,
            detail: `stopped the systemd service (pid ${managed}); it is still enabled, so it starts again at login (nec daemon disable removes that)`,
        };
    }
    const pid = daemonPid();
    if (!pid || !isRunning(pid)) {
        try { unlinkSync(PID_FILE); } catch { /* ignore */ }
        return { ok: false, detail: "not running" };
    }
    try {
        process.kill(pid, "SIGTERM");
        try { unlinkSync(PID_FILE); } catch { /* ignore */ }
        return { ok: true, detail: `stopped pid ${pid}` };
    } catch (err) {
        return { ok: false, detail: (err as Error).message };
    }
}

function unitContent(): string {
    return `[Unit]
Description=nec local voice assistant
After=graphical-session.target pipewire.service
PartOf=graphical-session.target

[Service]
Type=simple
ExecStart=${process.execPath} ${CLI} __daemon
Restart=on-failure
RestartSec=5
WorkingDirectory=${join(import.meta.dir, "..")}
StandardOutput=append:${DAEMON_LOG}
StandardError=append:${DAEMON_LOG}
# The assistant does not need privilege changes, kernel control or a writable
# system tree. Keep the user service useful without giving a voice command a way
# to widen its own reach.
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=full
ProtectControlGroups=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictSUIDSGID=yes
LockPersonality=yes

[Install]
WantedBy=default.target
`;
}

function systemctl(args: string[]): { ok: boolean; out: string } {
    const res = Bun.spawnSync(["systemctl", "--user", ...args], { stdout: "pipe", stderr: "pipe" });
    return { ok: res.exitCode === 0, out: (res.stdout.toString() + res.stderr.toString()).trim() };
}

export function enableService(): { ok: boolean; detail: string } {
    if (!Bun.which("systemctl")) return { ok: false, detail: "systemctl is not available" };
    mkdirSync(UNIT_DIR, { recursive: true });
    writeFileSync(UNIT_FILE, unitContent());
    systemctl(["daemon-reload"]);
    const res = systemctl(["enable", "--now", "nec.service"]);
    return {
        ok: res.ok,
        detail: res.ok
            ? `installed ${UNIT_FILE} and started it; it will also start at login`
            : `installed ${UNIT_FILE} but could not start: ${res.out}`,
    };
}

export function disableService(): { ok: boolean; detail: string } {
    if (!existsSync(UNIT_FILE)) return { ok: false, detail: "service is not installed" };
    systemctl(["disable", "--now", "nec.service"]);
    try { unlinkSync(UNIT_FILE); } catch { /* ignore */ }
    systemctl(["daemon-reload"]);
    return { ok: true, detail: `removed ${UNIT_FILE}` };
}

export function serviceInstalled(): boolean {
    return existsSync(UNIT_FILE);
}
