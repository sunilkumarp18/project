/**
 * Which browser a Web tile opens in. The desktop default goes through
 * xdg-open. For a named browser the URL is passed with no window flag: a
 * running browser opens its own new tab, and a closed browser opens a window.
 * A forced --new-window would create a second window every time.
 *
 * This laptop has Chrome from apt, Brave from snap and Firefox from snap, so
 * the snap entry comes first and both desktop ids are accepted.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

import type { Browser } from "./types.ts";

export const BROWSERS: Browser[] = ["default", "chrome", "brave", "firefox"];

export interface Launch {
  args: string[];
  label: string;
}

interface Known {
  label: string;
  /** Absolute paths, in the order they are tried. */
  paths: string[];
  /** .desktop ids, for installs that have no plain binary on the PATH. */
  entries: string[];
  args: (url: string) => string[];
}

const KNOWN: Record<Exclude<Browser, "default">, Known> = {
  chrome: {
    label: "Chrome",
    paths: [
      "/snap/bin/chromium",
      "/snap/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/opt/google/chrome/chrome",
    ],
    entries: ["com.google.Chrome", "google-chrome"],
    args: (url) => [url],
  },
  brave: {
    label: "Brave",
    paths: ["/snap/bin/brave", "/usr/bin/brave-browser", "/usr/bin/brave", "/opt/brave.com/brave/brave"],
    entries: ["brave_brave", "brave-browser"],
    args: (url) => [url],
  },
  firefox: {
    label: "Firefox",
    paths: ["/snap/bin/firefox", "/usr/bin/firefox", "/usr/lib/firefox/firefox"],
    entries: ["firefox_firefox", "firefox"],
    args: (url) => [url],
  },
};

const ENTRY_DIRS = [
  "/var/lib/snapd/desktop/applications",
  "/usr/share/applications",
  "/usr/local/share/applications",
  "/var/lib/flatpak/exports/share/applications",
  `${homedir()}/.local/share/applications`,
  `${homedir()}/.local/share/flatpak/exports/share/applications`,
];

/** The command a .desktop entry starts, without the URL placeholder. */
function execFromEntry(id: string): string[] | null {
  for (const dir of ENTRY_DIRS) {
    const file = `${dir}/${id}.desktop`;
    if (!existsSync(file)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const line = text.match(/^Exec=(.+)$/m)?.[1]?.trim();
    if (!line) continue;
    const argv = line
      .match(/"[^"]*"|'[^']*'|\S+/g)
      ?.map((token) => token.replace(/^["']|["']$/g, ""))
      .filter((token) => !token.startsWith("%"));
    if (argv?.length) return argv;
  }
  return null;
}

export function browserLabel(browser: Browser): string {
  return browser === "default" ? "the default browser" : KNOWN[browser].label;
}

/** Resolve a browser to the command that opens a URL in it, or null when missing. */
export function resolveBrowser(browser: Browser, url = "https://example.com"): Launch | null {
  if (browser === "default") return null;
  const known = KNOWN[browser];
  for (const path of known.paths) {
    if (existsSync(path)) return { args: [path, ...known.args(url)], label: known.label };
  }
  for (const entry of known.entries) {
    const exec = execFromEntry(entry);
    if (exec) return { args: [...exec, ...known.args(url)], label: known.label };
  }
  return null;
}
