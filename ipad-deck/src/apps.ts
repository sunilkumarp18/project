/**
 * Desktop applications, the way the launcher sees them: parse the .desktop
 * entries, strip the URL/file placeholders, and launch the real command. The
 * app's own icon is served to the iPad, so the Apps page looks like the dock
 * instead of a wall of generic squares.
 */

import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface DesktopEntry {
  id: string;
  name: string;
  exec: string[];
  icon: string;
  terminal: boolean;
  nodisplay: boolean;
  source: string;
}

const APPLICATION_DIRS = [
  join(homedir(), ".local/share/applications"),
  "/usr/local/share/applications",
  "/usr/share/applications",
  "/var/lib/snapd/desktop/applications",
  "/var/lib/flatpak/exports/share/applications",
  join(homedir(), ".local/share/flatpak/exports/share/applications"),
];

const ICON_BASES = [
  join(homedir(), ".local/share/icons"),
  "/usr/local/share/icons",
  "/usr/share/icons",
  "/var/lib/snapd/desktop/icons",
];

const ICON_THEMES = ["hicolor", "Adwaita", "Yaru", "breeze", "breeze-dark", "Papirus", "ubuntu-mono-dark"];
const ICON_SIZES = ["512x512", "256x256", "192x192", "128x128", "96x96", "64x64", "48x48", "32x32", "24x24", "16x16"];

const TERMINALS: { command: string; args: (argv: string[]) => string[] }[] = [
  { command: "kgx", args: (argv) => ["--", ...argv] },
  { command: "gnome-terminal", args: (argv) => ["--", ...argv] },
  { command: "gnome-console", args: (argv) => ["--", ...argv] },
  { command: "konsole", args: (argv) => ["-e", ...argv] },
  { command: "ptyxis", args: (argv) => ["--", ...argv] },
  { command: "xterm", args: (argv) => ["-e", ...argv] },
  { command: "alacritty", args: (argv) => ["-e", ...argv] },
  { command: "kitty", args: (argv) => [...argv] },
  { command: "wezterm", args: (argv) => ["start", "--", ...argv] },
];

/** Split an Exec line into argv, honouring quotes and dropping % placeholders. */
export function parseExecLine(line: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);

  const out: string[] = [];
  for (const token of tokens) {
    if (/^%[a-zA-Z]$/.test(token)) {
      // %i expands to "--icon <name>"; drop the dangling flag too.
      if (token === "%i" && out[out.length - 1] === "--icon") out.pop();
      continue;
    }
    out.push(token);
  }
  return out;
}

export function parseDesktopEntry(text: string, id: string, source: string): DesktopEntry | null {
  const groups = text.split(/^\[/m);
  const group = groups.find((chunk) => chunk.startsWith("Desktop Entry]"));
  if (!group) return null;
  const field = (key: string): string | null => {
    const match = group.match(new RegExp(`^${key}=(.*)$`, "m"));
    return match ? match[1].trim() : null;
  };
  if ((field("Type") ?? "Application") !== "Application") return null;
  const exec = field("Exec");
  const name = field("Name");
  if (!exec || !name) return null;
  return {
    id,
    name,
    exec: parseExecLine(exec),
    icon: field("Icon") ?? "",
    terminal: field("Terminal") === "true",
    nodisplay: field("NoDisplay") === "true" || field("Hidden") === "true",
    source,
  };
}

function iconType(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "svg") return "image/svg+xml";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "application/octet-stream";
}

export class Applications {
  private entries: Map<string, DesktopEntry> | null = null;
  private icons = new Map<string, { path: string; type: string } | null>();

  async all(): Promise<Map<string, DesktopEntry>> {
    if (this.entries) return this.entries;
    const entries = new Map<string, DesktopEntry>();
    for (const dir of APPLICATION_DIRS) {
      let files: string[] = [];
      try {
        files = await readdir(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.endsWith(".desktop")) continue;
        const id = file.slice(0, -".desktop".length);
        if (entries.has(id)) continue;
        const source = join(dir, file);
        try {
          const entry = parseDesktopEntry(await readFile(source, "utf8"), id, source);
          if (entry) entries.set(id, entry);
        } catch {
          /* an unreadable entry is simply not launchable */
        }
      }
    }
    this.entries = entries;
    return entries;
  }

  async get(id: string): Promise<DesktopEntry | undefined> {
    return (await this.all()).get(id);
  }

  async launch(id: string): Promise<{ ok: boolean; message: string }> {
    const entry = await this.get(id);
    if (!entry) return { ok: false, message: `${id} is not installed` };
    if (entry.exec.length === 0) return { ok: false, message: `${entry.name} has no command` };

    let argv = entry.exec;
    if (entry.terminal) {
      const terminal = TERMINALS.find((candidate) => Bun.which(candidate.command));
      if (!terminal) return { ok: false, message: `${entry.name} needs a terminal emulator, and none is installed` };
      argv = [terminal.command, ...terminal.args(argv)];
    }

    const binary = argv[0];
    if (binary.startsWith("/")) {
      if (!existsSync(binary)) return { ok: false, message: `${binary} is missing` };
    } else if (!Bun.which(binary)) {
      return { ok: false, message: `${binary} is not on PATH` };
    }

    try {
      const proc = Bun.spawn({
        cmd: argv,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        env: process.env,
        detached: true,
      });
      try {
        proc.unref();
      } catch {
        /* Bun will leave it running anyway */
      }
    } catch (error) {
      return { ok: false, message: `Could not start ${entry.name}: ${String(error)}` };
    }
    return { ok: true, message: `Opened ${entry.name}` };
  }

  /** Resolve a desktop icon name to a real file on disk. */
  async icon(id: string): Promise<{ path: string; type: string } | null> {
    if (this.icons.has(id)) return this.icons.get(id) ?? null;
    const entry = await this.get(id);
    const resolved = entry ? this.resolveIcon(entry.icon) : null;
    this.icons.set(id, resolved);
    return resolved;
  }

  resolveIcon(name: string): { path: string; type: string } | null {
    if (!name) return null;
    if (name.startsWith("/")) {
      try {
        if (statSync(name).isFile()) return { path: name, type: iconType(name) };
      } catch {
        return null;
      }
      return null;
    }
    for (const base of ICON_BASES) {
      for (const theme of ICON_THEMES) {
        for (const size of ICON_SIZES) {
          for (const ext of ["png", "svg"]) {
            for (const layout of [`${theme}/${size}/apps`, `${theme}/apps/${size}`]) {
              const path = join(base, layout, `${name}.${ext}`);
              if (existsSync(path)) return { path, type: iconType(path) };
            }
          }
        }
        for (const layout of [`${theme}/scalable/apps`, `${theme}/apps/scalable`]) {
          const path = join(base, layout, `${name}.svg`);
          if (existsSync(path)) return { path, type: "image/svg+xml" };
        }
      }
    }
    for (const ext of ["png", "svg"]) {
      const path = `/usr/share/pixmaps/${name}.${ext}`;
      if (existsSync(path)) return { path, type: iconType(path) };
    }
    return null;
  }

  async installed(ids: string[]): Promise<{ id: string; name: string; installed: boolean }[]> {
    const all = await this.all();
    return ids.map((id) => ({ id, name: all.get(id)?.name ?? id, installed: all.has(id) }));
  }
}
