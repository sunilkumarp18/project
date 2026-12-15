/**
 * An honest report of what this laptop can and cannot do for the screen.
 * It never creates a virtual monitor, injects input, or changes a setting.
 */

import { hostname } from "node:os";

import { loadConfig, type AppConfig } from "./config.ts";
import { exec } from "./exec.ts";
import { lanAddresses } from "./net.ts";
import { readSessionFile, sessionAlive, sessionPath } from "./session.ts";
import { VERSION } from "./version.ts";

export type FactLevel = "ok" | "note" | "block";

export interface DoctorFact {
  label: string;
  value: string;
  level: FactLevel;
}

const GST_ELEMENTS = [
  "pipewiresrc",
  "videoconvert",
  "videoscale",
  "videorate",
  "jpegenc",
  "multipartmux",
  "fdsink",
];

const PYTHON_CHECK = [
  "python3",
  "-c",
  "import gi; gi.require_version('Gio','2.0'); gi.require_version('GLib','2.0'); from gi.repository import Gio, GLib; print('ok')",
];

export function blockingFacts(facts: DoctorFact[]): DoctorFact[] {
  return facts.filter((fact) => fact.level === "block");
}

export function renderDoctor(facts: DoctorFact[]): string {
  const marks: Record<FactLevel, string> = { ok: "✓", note: "•", block: "✗" };
  const width = Math.max(...facts.map((fact) => fact.label.length), 10);
  const lines = [`ipad-screen doctor ${VERSION} · ${hostname()}`, ""];
  for (const fact of facts) {
    lines.push(`  ${marks[fact.level]} ${fact.label.padEnd(width)}  ${fact.value}`);
  }
  const blockers = blockingFacts(facts);
  const running = facts.some((fact) => fact.label === "screen" && fact.value.startsWith("already running"));
  lines.push("");
  if (blockers.length > 0) {
    lines.push(`  ${blockers.length} blocking issue${blockers.length === 1 ? "" : "s"}: fix ${blockers.length === 1 ? "it" : "them"} before running the screen.`);
  } else if (running) {
    lines.push("  screen is already running: ./bin/ipad-screen pair");
  } else {
    lines.push("  ready: ./bin/ipad-screen run");
  }
  return lines.join("\n");
}

function parseVersion(output: string): number | null {
  const angle = output.match(/<(\d+)>/);
  if (angle) return Number(angle[1]);
  const typed = output.match(/(?:u?int32|uint32)\s+(\d+)/i);
  if (typed) return Number(typed[1]);
  return null;
}

async function mutterVersion(dest: string, path: string, iface: string): Promise<number | null> {
  const result = await exec(
    [
      "gdbus",
      "call",
      "--session",
      "--dest",
      dest,
      "--object-path",
      path,
      "--method",
      "org.freedesktop.DBus.Properties.Get",
      iface,
      "Version",
    ],
    { timeoutMs: 3000 },
  );
  if (!result.ok) return null;
  return parseVersion(result.out);
}

async function portFree(port: number): Promise<boolean> {
  let probe: Bun.Server | null = null;
  try {
    probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("probe") });
    return true;
  } catch {
    return false;
  } finally {
    try {
      probe?.stop(true);
    } catch {
      /* nothing to stop */
    }
  }
}

export async function collectDoctor(portOverride?: number, configFile?: string): Promise<DoctorFact[]> {
  const facts: DoctorFact[] = [];

  let config: AppConfig | null = null;
  try {
    config = await loadConfig(configFile);
    const port = portOverride ?? config.port;
    facts.push({
      label: "config",
      value: `${config.width}×${config.height} @ ${config.fps} fps · JPEG ${config.quality} · ${config.viewOnly ? "view only" : "view + touch + keyboard"}${configFile ? ` · ${configFile}` : ""}`,
      level: "ok",
    });
    facts.push({ label: "port", value: String(port), level: "ok" });
  } catch (error) {
    facts.push({ label: "config", value: error instanceof Error ? error.message : String(error), level: "block" });
  }
  const port = portOverride ?? config?.port ?? 8779;

  // Session
  let sessionType = (process.env.XDG_SESSION_TYPE ?? "").toLowerCase();
  if (!sessionType) {
    const query = await exec(["loginctl", "show-session", "self", "-p", "Type", "--value"], { timeoutMs: 2500 });
    sessionType = query.ok ? query.out.trim().toLowerCase() : "unknown";
  }
  let shellLabel = "";
  if (sessionType === "wayland") {
    const shell = await exec(["gnome-shell", "--version"], { timeoutMs: 2500 });
    shellLabel = shell.ok ? shell.out.replace(/^GNOME Shell\s*/i, "GNOME ") : "";
  }
  facts.push(
    sessionType === "wayland"
      ? { label: "session", value: `Wayland${shellLabel ? ` · ${shellLabel}` : ""}${process.env.XDG_CURRENT_DESKTOP ? ` · ${process.env.XDG_CURRENT_DESKTOP}` : ""}`, level: "ok" }
      : {
          label: "session",
          value: `${sessionType || "unknown"} — this project needs a GNOME Wayland session (Mutter virtual monitors)`,
          level: "block",
        },
  );

  // Mutter D-Bus APIs
  try {
    const [rd, sc] = await Promise.all([
      mutterVersion("org.gnome.Mutter.RemoteDesktop", "/org/gnome/Mutter/RemoteDesktop", "org.gnome.Mutter.RemoteDesktop"),
      mutterVersion("org.gnome.Mutter.ScreenCast", "/org/gnome/Mutter/ScreenCast", "org.gnome.Mutter.ScreenCast"),
    ]);
    if (rd === null || sc === null) {
      facts.push({
        label: "mutter",
        value: "org.gnome.Mutter.RemoteDesktop / ScreenCast are not on the session bus",
        level: "block",
      });
    } else if (sc < 2) {
      facts.push({ label: "mutter", value: `RemoteDesktop v${rd} · ScreenCast v${sc} — v2 or newer is needed for RecordVirtual`, level: "block" });
    } else {
      facts.push({ label: "mutter", value: `RemoteDesktop v${rd} · ScreenCast v${sc} (RecordVirtual + input)`, level: "ok" });
    }
  } catch (error) {
    facts.push({ label: "mutter", value: String(error), level: "block" });
  }

  // Python helper
  const pythonTool = Bun.which("python3");
  if (!pythonTool) {
    facts.push({ label: "python helper", value: "python3 not found", level: "block" });
  } else {
    const py = await exec(PYTHON_CHECK, { timeoutMs: 4000 });
    if (py.ok) {
      const version = await exec(["python3", "--version"], { timeoutMs: 2000 });
      facts.push({ label: "python helper", value: `${version.out || "python3"} · PyGObject (Gio, GLib)`, level: "ok" });
    } else {
      facts.push({ label: "python helper", value: "PyGObject is missing — install python3-gi", level: "block" });
    }
  }

  // GStreamer
  const gstTool = Bun.which("gst-launch-1.0");
  if (!gstTool) {
    facts.push({ label: "gstreamer", value: "gst-launch-1.0 not found", level: "block" });
  } else {
    const version = await exec(["gst-launch-1.0", "--version"], { timeoutMs: 2500 });
    const checks = await Promise.all(GST_ELEMENTS.map((element) => exec(["gst-inspect-1.0", element], { timeoutMs: 2500 })));
    const missing = GST_ELEMENTS.filter((_, index) => !checks[index].ok);
    const firstLine = version.out.split("\n")[0]?.replace(/^gst-launch-1\.0\s*/i, "GStreamer ") ?? "GStreamer";
    if (missing.length > 0) {
      facts.push({ label: "gstreamer", value: `${firstLine} · missing: ${missing.join(", ")}`, level: "block" });
    } else {
      facts.push({ label: "gstreamer", value: `${firstLine} · pipewiresrc, JPEG, multipartmux`, level: "ok" });
    }
  }

  // Network + port + running session
  const addresses = lanAddresses();
  const loopbackOnly = config?.host === "127.0.0.1" || config?.host === "localhost";
  if (addresses.length === 0) {
    facts.push({ label: "network", value: "no LAN IPv4 address — connect the laptop and iPad to Wi-Fi", level: loopbackOnly ? "note" : "block" });
  } else {
    const preferred = addresses[0];
    facts.push({
      label: "network",
      value: `${preferred.iface} ${preferred.address}${loopbackOnly ? " · config binds loopback only, the iPad cannot connect" : ""}`,
      level: loopbackOnly ? "note" : "ok",
    });
  }

  const existing = await readSessionFile(sessionPath());
  if (sessionAlive(existing)) {
    facts.push({
      label: "screen",
      value: `already running on port ${existing!.port} (${existing!.urls?.[0] ?? "?"})`,
      level: "ok",
    });
  } else {
    const free = await portFree(port);
    facts.push(
      free
        ? { label: "screen", value: "not running", level: "note" }
        : { label: "screen", value: `not running; port ${port} is owned by another program`, level: "block" },
    );
    if (free) {
      // Keep the port visible in the report even when the screen is stopped.
      const portFact = facts.find((fact) => fact.label === "port");
      if (portFact) portFact.value = `${port} · free`;
    }
  }

  return facts;
}
