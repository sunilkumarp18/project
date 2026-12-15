/**
 * Owns the Python display helper: a GNOME virtual monitor, its PipeWire JPEG
 * frames, and the input calls scoped to that monitor. All communication is
 * framed binary on stdout and JSON lines on stdin.
 */

import { join } from "node:path";

import { FrameError, FrameParser } from "./frames.ts";
import type { HelperInput } from "./input.ts";

export interface ScreenInfo {
  width: number;
  height: number;
  fps: number;
  quality: number;
  connector: string;
  x: number;
  y: number;
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
  node: number;
}

export interface BridgeEvents {
  onFrame?: (frame: Uint8Array) => void;
  onReady?: (info: ScreenInfo) => void;
  onWarning?: (message: string) => void;
  onExit?: (code: number, message: string) => void;
}

export interface DisplayBridgeLike {
  readonly info: ScreenInfo | null;
  readonly ready: boolean;
  readonly latestFrame: Uint8Array | null;
  readonly frames: number;
  readonly lastFrameAt: number;
  setEvents(events: BridgeEvents): void;
  sendInput(input: HelperInput): boolean;
  stop(): Promise<void>;
}

export interface DisplayBridgeOptions {
  width: number;
  height: number;
  fps: number;
  quality: number;
  viewOnly?: boolean;
  helperPath?: string;
  python?: string;
  /** Test hook: replace the helper command (the extra args are not added). */
  command?: string[];
  startupTimeoutMs?: number;
  log?: (line: string) => void;
}

function numberField(message: Record<string, unknown>, key: string, fallback?: number): number {
  const value = message[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`display helper ready message is missing ${key}`);
}

export function parseReadyMessage(message: Record<string, unknown>): ScreenInfo {
  return {
    width: numberField(message, "width"),
    height: numberField(message, "height"),
    fps: numberField(message, "fps"),
    quality: numberField(message, "quality"),
    connector: typeof message.connector === "string" ? message.connector : "Meta-0",
    x: numberField(message, "x", 0),
    y: numberField(message, "y", 0),
    logicalWidth: numberField(message, "logicalWidth"),
    logicalHeight: numberField(message, "logicalHeight"),
    scale: numberField(message, "scale", 1),
    node: numberField(message, "node", 0),
  };
}

export class DisplayBridge implements DisplayBridgeLike {
  info: ScreenInfo | null = null;
  ready = false;
  latestFrame: Uint8Array | null = null;
  frames = 0;
  lastFrameAt = 0;

  private events: BridgeEvents = {};
  private proc: Bun.Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private parser = new FrameParser();
  private decoder = new TextDecoder();
  private stderrBuffer = "";
  private stderrTail: string[] = [];
  private failureMessage = "";
  private stopping = false;
  private exited = false;
  private lastExit: { code: number; message: string } | null = null;
  private startSettled = false;
  private resolveStart: ((info: ScreenInfo) => void) | null = null;
  private rejectStart: ((error: Error) => void) | null = null;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private readonly log: (line: string) => void;

  constructor(private readonly options: DisplayBridgeOptions) {
    this.log = options.log ?? (() => undefined);
  }

  setEvents(events: BridgeEvents): void {
    this.events = events;
    if (this.lastExit) {
      const exit = this.lastExit;
      queueMicrotask(() => {
        if (!this.stopping) this.events.onExit?.(exit.code, exit.message);
      });
    }
  }

  start(): Promise<ScreenInfo> {
    if (this.proc) {
      return this.info ? Promise.resolve(this.info) : Promise.reject(new Error("display helper is already starting"));
    }
    const command =
      this.options.command ??
      [
        this.options.python ?? "python3",
        "-u",
        this.options.helperPath ?? join(import.meta.dir, "..", "helper", "display_bridge.py"),
        "--width",
        String(this.options.width),
        "--height",
        String(this.options.height),
        "--fps",
        String(this.options.fps),
        "--quality",
        String(this.options.quality),
        ...(this.options.viewOnly ? ["--view-only"] : []),
      ];

    try {
      this.proc = Bun.spawn({
        cmd: command,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        detached: true,
      });
    } catch (error) {
      return Promise.reject(new Error(`could not start the display helper: ${String(error)}`));
    }

    const proc = this.proc;
    void this.pumpStdout(proc.stdout);
    void this.pumpStderr(proc.stderr);
    void proc.exited.then((code) => this.handleExit(code));

    const timeoutMs = this.options.startupTimeoutMs ?? 20_000;
    return new Promise<ScreenInfo>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
      this.timeout = setTimeout(() => {
        this.rejectStartWith(new Error(`the virtual screen did not start within ${Math.round(timeoutMs / 1000)} s`));
        this.killTree("SIGKILL");
      }, timeoutMs);
    });
  }

  sendInput(input: HelperInput): boolean {
    return this.sendRaw(input);
  }

  private sendRaw(message: Record<string, unknown>): boolean {
    const proc = this.proc;
    if (!proc || this.exited) return false;
    try {
      proc.stdin.write(JSON.stringify(message) + "\n");
      // FileSink buffers; flush without blocking the caller.
      void (proc.stdin as { flush?: () => Promise<number> }).flush?.();
      return true;
    } catch {
      return false;
    }
  }

  private async pumpStdout(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        let frames;
        try {
          frames = this.parser.push(value);
        } catch (error) {
          const message = error instanceof FrameError ? error.message : String(error);
          this.failureMessage = `bad data from the display helper: ${message}`;
          this.log(this.failureMessage);
          this.rejectStartWith(new Error(this.failureMessage));
          this.killTree("SIGKILL");
          return;
        }
        for (const frame of frames) {
          if (frame.kind === "jpeg") {
            this.latestFrame = frame.data;
            this.frames += 1;
            this.lastFrameAt = Date.now();
            this.events.onFrame?.(frame.data);
          } else {
            this.handleMeta(frame.message);
          }
        }
      }
    } catch {
      /* stream cancelled when the helper exits */
    }
  }

  private handleMeta(message: Record<string, unknown>): void {
    const type = String(message.type ?? "");
    if (type === "ready") {
      try {
        const info = parseReadyMessage(message);
        this.info = info;
        this.ready = true;
        this.settleStart(info);
        this.events.onReady?.(info);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        this.failureMessage = text;
        this.log(text);
        this.rejectStartWith(new Error(text));
        this.killTree("SIGKILL");
      }
      return;
    }
    if (type === "warning") {
      const text = String(message.message ?? "display warning");
      this.log(`warning: ${text}`);
      this.events.onWarning?.(text);
      return;
    }
    if (type === "error") {
      const text = String(message.message ?? "display helper failed");
      this.failureMessage = text;
      this.log(`error: ${text}`);
      this.rejectStartWith(new Error(text));
      return;
    }
  }

  private async pumpStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        this.stderrBuffer += this.decoder.decode(value, { stream: true });
        let newline = this.stderrBuffer.indexOf("\n");
        while (newline >= 0) {
          const line = this.stderrBuffer.slice(0, newline).trimEnd();
          this.stderrBuffer = this.stderrBuffer.slice(newline + 1);
          if (line) this.rememberStderr(line);
          newline = this.stderrBuffer.indexOf("\n");
        }
      }
      const rest = this.stderrBuffer.trim();
      if (rest) this.rememberStderr(rest);
    } catch {
      /* stream cancelled when the helper exits */
    }
  }

  private rememberStderr(line: string): void {
    this.stderrTail.push(line);
    if (this.stderrTail.length > 12) this.stderrTail.shift();
    this.log(`helper: ${line}`);
  }

  private settleStart(info: ScreenInfo): void {
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
    if (this.startSettled) return;
    this.startSettled = true;
    const resolve = this.resolveStart;
    this.resolveStart = null;
    this.rejectStart = null;
    resolve?.(info);
  }

  private rejectStartWith(error: Error): void {
    if (this.startSettled) return;
    this.startSettled = true;
    const reject = this.rejectStart;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
    this.resolveStart = null;
    this.rejectStart = null;
    reject?.(error);
  }

  private handleExit(code: number): void {
    this.exited = true;
    this.ready = false;
    if (this.stopping) return;
    const message = (
      this.failureMessage ||
      this.stderrTail.slice(-2).join(" · ") ||
      `the display helper exited with status ${code}`
    ).trim();
    if (!this.startSettled) {
      this.rejectStartWith(new Error(message));
    } else if (this.info) {
      this.lastExit = { code, message };
      this.events.onExit?.(code, message);
    }
  }

  private killTree(signal: "SIGTERM" | "SIGKILL"): void {
    const proc = this.proc;
    if (!proc) return;
    try {
      process.kill(-proc.pid, signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        /* already gone */
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.ready = false;
    const proc = this.proc;
    if (!proc || this.exited) return;
    try {
      this.sendRaw({ type: "stop" });
      proc.stdin.end();
    } catch {
      /* stdin may already be closed */
    }
    const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 2500));
    const outcome = await Promise.race([proc.exited, timeout]);
    if (outcome === "timeout") {
      this.killTree("SIGTERM");
      const grace = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 1200));
      const second = await Promise.race([proc.exited, grace]);
      if (second === "timeout") {
        this.killTree("SIGKILL");
        await Promise.race([
          proc.exited,
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      }
    }
  }
}
