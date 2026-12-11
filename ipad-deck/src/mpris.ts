/**
 * MPRIS is the desktop's own media interface: every player that supports the
 * media keys (Spotify, VLC, Chrome, Firefox, mpv, …) registers itself there.
 * gdbus is part of GNOME, so the deck needs no playerctl and no packages.
 */

import { fileURLToPath, pathToFileURL } from "node:url";

import { exec } from "./exec.ts";
import type { MediaStatus } from "./types.ts";

const Player = "org.mpris.MediaPlayer2.Player";
const ObjectPath = "/org/mpris/MediaPlayer2";

const PLAYER_PREFIX = "org.mpris.MediaPlayer2.";

/** Parse the single-quoted strings out of a gdbus reply. */
export function parseNames(output: string): string[] {
  const names: string[] = [];
  for (const match of output.matchAll(/'([^']+)'/g)) {
    const name = match[1];
    if (name.startsWith(PLAYER_PREFIX) && !names.includes(name)) names.push(name);
  }
  return names;
}

/** A GVariant string can contain an escaped quote, e.g. 'Don\'t Stop'. */
const QUOTED = String.raw`'((?:\\.|[^'\\])*)'`;

function unescapeVariant(value: string): string {
  return value.replace(/\\(.)/g, (_, char: string) => {
    if (char === "n") return "\n";
    if (char === "t") return "\t";
    if (char === "r") return "\r";
    return char;
  });
}

function quotedField(output: string, key: string): string {
  const match = output.match(new RegExp(`'${key}':\\s*<+${QUOTED}`));
  return match ? unescapeVariant(match[1]) : "";
}

/** Parse the GetAll reply for PlaybackStatus, metadata, art and position. */
export function parsePlayerProperties(output: string): Omit<MediaStatus, "player"> {
  const playing = /'PlaybackStatus':\s*<'Playing'>/.test(output) || /'PlaybackStatus':\s*'Playing'/.test(output);
  const title = quotedField(output, "xesam:title");
  const artistRaw = output.match(/'xesam:artist':\s*<+\[([^\]]*)\]/)?.[1] ?? "";
  const artists = [...artistRaw.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((match) => unescapeVariant(match[1]));
  const album = quotedField(output, "xesam:album");
  const artUrl = quotedField(output, "mpris:artUrl");
  const lengthUs = Number(output.match(/'mpris:length':\s*<+(?:int64\s+)?(\d+)/)?.[1]);
  const positionUs = Number(output.match(/'Position':\s*<+(?:int64\s+)?(\d+)/)?.[1]);
  const trackId = unescapeVariant(
    output.match(/'mpris:trackid':\s*<+objectpath\s+'((?:\\.|[^'\\])*)'/)?.[1] ??
      output.match(/'mpris:trackid':\s*<+'((?:\\.|[^'\\])*)'/)?.[1] ?? "",
  );
  const status: Omit<MediaStatus, "player"> = { playing, title, artist: artists.join(", ") };
  if (album) status.album = album;
  if (artUrl) status.artUrl = artUrl;
  if (Number.isFinite(lengthUs) && lengthUs > 0) status.lengthUs = lengthUs;
  if (Number.isFinite(positionUs) && positionUs >= 0) status.positionUs = positionUs;
  if (trackId) status.trackId = trackId;
  return status;
}

const NICE_NAMES: Record<string, string> = {
  brave: "Brave",
  chrome: "Chrome",
  chromium: "Chromium",
  firefox: "Firefox",
  spotify: "Spotify",
  vlc: "VLC",
  mpv: "mpv",
  celluloid: "Celluloid",
};

/** A short player name without the bus instance, e.g. Brave.instance123. */
export function displayName(player: string): string {
  const tail = player.slice(PLAYER_PREFIX.length);
  if (!tail) return "player";
  const base = tail.replace(/\.instance\d+$/i, "").split(".")[0] ?? tail;
  const nice = NICE_NAMES[base.toLowerCase()];
  if (nice) return nice;
  return base
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const LANDING_TITLES = [
  /^Prime Video:\s*Watch movies, TV shows, sports, and live TV$/i,
  /^Amazon Prime Video$/i,
  /^Prime Video$/i,
  /^YouTube( Music)?$/i,
  /^Netflix$/i,
  /^Disney\+$/i,
  /^Spotify(?: - Web Player.*)?$/i,
];

/**
 * A player with no title is a closed tab or a stale bus entry, not a track.
 * A browser also reports its landing page as media, so reject the site name
 * when the page shares no artist (a real YouTube video has its channel).
 */
export function hasTrack(status: Pick<MediaStatus, "title" | "artist">): boolean {
  const title = status.title.trim();
  if (!title) return false;
  if (status.artist.trim()) return true;
  return !LANDING_TITLES.some((pattern) => pattern.test(title));
}

/** A snap app sees a private /tmp; the same file is under its /proc root. */
export function procRootPath(pid: number, path: string): string {
  return `/proc/${pid}/root${path.startsWith("/") ? path : `/${path}`}`;
}

export async function listPlayers(): Promise<string[]> {
  const result = await exec(
    [
      "gdbus",
      "call",
      "--session",
      "--dest",
      "org.freedesktop.DBus",
      "--object-path",
      "/org/freedesktop/DBus",
      "--method",
      "org.freedesktop.DBus.ListNames",
    ],
    { timeoutMs: 2500 },
  );
  return result.ok ? parseNames(result.out) : [];
}

async function properties(player: string): Promise<string | null> {
  const result = await exec(
    [
      "gdbus",
      "call",
      "--session",
      "--dest",
      player,
      "--object-path",
      ObjectPath,
      "--method",
      "org.freedesktop.DBus.Properties.GetAll",
      Player,
    ],
    { timeoutMs: 2500 },
  );
  return result.ok ? result.out : null;
}

interface FoundPlayer {
  status: MediaStatus;
  busName: string;
}

/** The player to drive: one that is actually playing, otherwise the first. */
async function findPlayer(): Promise<FoundPlayer | undefined> {
  const players = await listPlayers();
  if (players.length === 0) return undefined;

  let fallback: FoundPlayer | undefined;
  let playingWithoutTrack = false;
  for (const player of players) {
    const raw = await properties(player);
    if (raw == null) continue;
    const parsed = parsePlayerProperties(raw);
    // A closed tab often leaves the bus name with empty metadata behind.
    if (!hasTrack(parsed)) {
      // Do not fall back to an old paused track while another player is active.
      if (parsed.playing) playingWithoutTrack = true;
      continue;
    }
    const status: MediaStatus = { player: displayName(player), ...parsed };
    if (parsed.playing) return { status, busName: player };
    fallback ??= { status, busName: player };
  }
  return playingWithoutTrack ? undefined : fallback;
}

export async function state(): Promise<MediaStatus | undefined> {
  return (await findPlayer())?.status;
}

async function playerPid(player: string): Promise<number | undefined> {
  const result = await exec(
    [
      "gdbus",
      "call",
      "--session",
      "--dest",
      "org.freedesktop.DBus",
      "--object-path",
      "/org/freedesktop/DBus",
      "--method",
      "org.freedesktop.DBus.GetConnectionUnixProcessID",
      player,
    ],
    { timeoutMs: 1500 },
  );
  if (!result.ok) return undefined;
  const pid = Number(result.out.match(/uint32\s+(\d+)/)?.[1]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

/** Make a file URL readable when a snap browser wrote it in its private tmp. */
export async function readableArtUrl(url: string, player: string): Promise<string | undefined> {
  if (!url.startsWith("file://")) return url;
  let path: string;
  try {
    path = fileURLToPath(url);
  } catch {
    return undefined;
  }
  if (await Bun.file(path).exists()) return url;
  const pid = await playerPid(player);
  if (!pid) return undefined;
  const hostPath = procRootPath(pid, path);
  if (!(await Bun.file(hostPath).exists())) return undefined;
  return pathToFileURL(hostPath).href;
}

/** The art source for the currently selected player, if it advertises one. */
export async function artSource(): Promise<string | undefined> {
  const found = await findPlayer();
  if (!found?.status.artUrl) return undefined;
  return readableArtUrl(found.status.artUrl, found.busName);
}

export async function command(action: string): Promise<{ ok: boolean; message: string }> {
  const method =
    action === "play_pause"
      ? "PlayPause"
      : action === "next"
        ? "Next"
        : action === "previous"
          ? "Previous"
          : action === "stop"
            ? "Stop"
            : "";
  if (!method) return { ok: false, message: `unknown media action ${action}` };

  const found = await findPlayer();
  const current = found?.status;
  if (!found || !current) return { ok: false, message: "No media player is running" };

  const target = found.busName;
  const result = await exec(
    ["gdbus", "call", "--session", "--dest", target, "--object-path", ObjectPath, "--method", `${Player}.${method}`],
    { timeoutMs: 3000 },
  );
  if (!result.ok) {
    return { ok: false, message: result.err || `The player refused ${method}` };
  }
  const verb =
    action === "play_pause" ? (current.playing ? "Paused" : "Playing") : action === "next" ? "Next track" : action === "previous" ? "Previous track" : "Stopped";
  return { ok: true, message: `${verb} · ${current.player}` };
}
