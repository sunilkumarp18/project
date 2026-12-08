/** A thin, testable wrapper over Bun.spawn with a hard timeout. */

export interface RunResult {
  ok: boolean;
  code: number;
  out: string;
  err: string;
  timedOut: boolean;
}

export interface RunOptions {
  timeoutMs?: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
}

/** A cancellable timer, so no goroutine of the deck is kept alive by one. */
function timer(ms: number) {
  let id: ReturnType<typeof setTimeout>;
  const promise = new Promise<true>((resolve) => {
    id = setTimeout(() => resolve(true), ms);
  });
  return { promise, cancel: () => clearTimeout(id) };
}

export async function exec(cmd: string[], options: RunOptions = {}): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? 4000;
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn({
      cmd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      // Own process group: a timeout can then kill the command's children too.
      detached: true,
    });
  } catch (error) {
    return { ok: false, code: -1, out: "", err: String(error), timedOut: false };
  }

  let out = "";
  let err = "";
  const decoder = new TextDecoder();
  const pump = async (stream: ReadableStream<Uint8Array>, write: (chunk: string) => void) => {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        write(decoder.decode(value, { stream: true }));
      }
    } catch {
      /* the pipe was cancelled, or the child died mid-write */
    }
  };
  const streams = Promise.all([
    pump(proc.stdout, (chunk) => (out += chunk)),
    pump(proc.stderr, (chunk) => (err += chunk)),
  ]);

  const killTree = () => {
    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch {
      try {
        proc.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
  };

  const deadline = timer(timeoutMs);
  const timedOut = await Promise.race([proc.exited.then(() => false), deadline.promise]);
  deadline.cancel();

  if (timedOut) {
    killTree();
    const reaped = timer(500);
    await Promise.race([proc.exited, reaped.promise]);
    reaped.cancel();
  }

  // A background child can hold the pipes open after the command exits (e.g.
  // `daemon &`). Wait a short grace for the output, then close our end rather
  // than blocking every other key on the deck until the child goes away.
  const grace = timer(timedOut ? 400 : 200);
  const flushed = await Promise.race([streams.then(() => true), grace.promise]);
  grace.cancel();
  if (!flushed) {
    await proc.stdout.cancel().catch(() => undefined);
    await proc.stderr.cancel().catch(() => undefined);
  }

  const code = proc.exitCode ?? -1;
  return {
    ok: code === 0 && !timedOut,
    code,
    out: out.trim(),
    err: err.trim(),
    timedOut,
  };
}

/** First non-empty line, trimmed to a sensible toast length. */
export function firstLine(text: string, limit = 120): string {
  const line = (text || "").split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  return line.length > limit ? line.slice(0, limit - 1) + "…" : line;
}
