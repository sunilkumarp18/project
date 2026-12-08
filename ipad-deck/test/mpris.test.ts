import { describe, expect, test } from "bun:test";

import { displayName, parseNames, parsePlayerProperties } from "../src/mpris.ts";

describe("mpris parsing", () => {
  test("finds player names among the session's other bus names", () => {
    const output = `(\n  'org.freedesktop.DBus',\n  'org.gnome.Shell',\n  'org.mpris.MediaPlayer2.vlc',\n  'org.mpris.MediaPlayer2.vlc.instance123',\n  'org.mpris.MediaPlayer2.vlc'\n)`;
    expect(parseNames(output)).toEqual(["org.mpris.MediaPlayer2.vlc", "org.mpris.MediaPlayer2.vlc.instance123"]);
  });

  test("reads a playing player with title and several artists", () => {
    const output = `(('PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'Windowlicker'>, 'xesam:artist': <['Aphex Twin', 'Guest']>}>,),)`;
    expect(parsePlayerProperties(output)).toEqual({
      playing: true,
      title: "Windowlicker",
      artist: "Aphex Twin, Guest",
    });
  });

  test("reads a paused player with no metadata", () => {
    const output = `(('PlaybackStatus': <'Paused'>, 'Metadata': <{}>,),)`;
    expect(parsePlayerProperties(output)).toEqual({ playing: false, title: "", artist: "" });
  });

  test("uses a friendly name for the status line", () => {
    expect(displayName("org.mpris.MediaPlayer2.vlc")).toBe("Vlc");
    expect(displayName("org.mpris.MediaPlayer2.chromium.instance2")).toBe("Chromium.instance2");
    expect(displayName("org.mpris.MediaPlayer2.")).toBe("player");
  });
});
