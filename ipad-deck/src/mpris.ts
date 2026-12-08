/**
 * MPRIS is the desktop's own media interface: every player that supports the
 * media keys (Spotify, VLC, Chrome, Firefox, mpv, …) registers itself there.
 * gdbus is part of GNOME, so the deck needs no playerctl and no packages.
 */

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

/** Parse the GetAll reply for PlaybackStatus and the title/artist metadata. */
export function parsePlayerProperties(output: string): Omit<MediaStatus, "player"> {
  const playing = /'PlaybackStatus':\s*<'Playing'>/.test(output) || /'PlaybackStatus':\s*'Playing'/.test(output);
  const title = output.match(/'xesam:title':\s*<+'([^']*)'/)?.[1] ?? "";
  const artistRaw = output.match(/'xesam:artist':\s*<+\[([^\]]*)\]/)?.[1] ?? "";
  const artists = [...artistRaw.matchAll(/'([^']*)'/g)].map((match) => match[1]);
  return { playing, title, artist: artists.join(", ") };
}

export function displayName(player: string): string {
  const tail = player.slice(PLAYER_PREFIX.length);
  if (!tail) return "player";
  return tail.charAt(0).toUpperCase() + tail.slice(1);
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

/** The player to drive: one that is actually playing, otherwise the first. */
export async function state(): Promise<MediaStatus | undefined> {
  const players = await listPlayers();
  if (players.length === 0) return undefined;

  let fallback: MediaStatus | undefined;
  for (const player of players) {
    const raw = await properties(player);
    if (raw == null) continue;
    const parsed = parsePlayerProperties(raw);
    const status: MediaStatus = { player: displayName(player), ...parsed };
    if (parsed.playing) return status;
    fallback ??= status;
  }
  return fallback;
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

  const current = await state();
  if (!current) return { ok: false, message: "No media player is running" };

  const players = await listPlayers();
  const target = players.find((name) => displayName(name) === current.player) ?? players[0];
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
