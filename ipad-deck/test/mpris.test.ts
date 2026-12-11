import { describe, expect, test } from "bun:test";

import { displayName, hasTrack, parseNames, parsePlayerProperties, procRootPath } from "../src/mpris.ts";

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

  test("reads album art, album, track length and position", () => {
    const output = `(('PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'Song'>, 'xesam:artist': <['A', 'B']>, 'xesam:album': <'The Album'>, 'mpris:artUrl': <'file:///tmp/a.jpg'>, 'mpris:length': <int64 240000000>, 'mpris:trackid': <objectpath '/org/mpris/MediaPlayer2/Track/1'>}>, 'Position': <int64 30000000>),)`;
    expect(parsePlayerProperties(output)).toEqual({
      playing: true,
      title: "Song",
      artist: "A, B",
      album: "The Album",
      artUrl: "file:///tmp/a.jpg",
      lengthUs: 240000000,
      positionUs: 30000000,
      trackId: "/org/mpris/MediaPlayer2/Track/1",
    });
  });

  test("keeps apostrophes in titles, artists and albums", () => {
    const output = `(('PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'Don\\'t Stop'>, 'xesam:artist': <['Guns N\\' Roses']>, 'xesam:album': <'Appetite for Destruction'>}>,),)`;
    expect(parsePlayerProperties(output)).toEqual({
      playing: true,
      title: "Don't Stop",
      artist: "Guns N' Roses",
      album: "Appetite for Destruction",
    });
  });

  test("reads a paused player with no metadata", () => {
    const output = `(('PlaybackStatus': <'Paused'>, 'Metadata': <{}>,),)`;
    expect(parsePlayerProperties(output)).toEqual({ playing: false, title: "", artist: "" });
  });

  test("uses a friendly name without the bus instance", () => {
    expect(displayName("org.mpris.MediaPlayer2.vlc")).toBe("VLC");
    expect(displayName("org.mpris.MediaPlayer2.vlc.instance123")).toBe("VLC");
    expect(displayName("org.mpris.MediaPlayer2.brave.instance73949")).toBe("Brave");
    expect(displayName("org.mpris.MediaPlayer2.chromium.instance2")).toBe("Chromium");
    expect(displayName("org.mpris.MediaPlayer2.spotify")).toBe("Spotify");
    expect(displayName("org.mpris.MediaPlayer2.")).toBe("player");
  });

  test("ignores empty metadata and browser landing pages", () => {
    expect(hasTrack({ title: "", artist: "" })).toBe(false);
    expect(hasTrack({ title: "   ", artist: "" })).toBe(false);
    expect(hasTrack({ title: "YouTube", artist: "" })).toBe(false);
    expect(hasTrack({ title: "Prime Video: Watch movies, TV shows, sports, and live TV", artist: "" })).toBe(false);
    expect(hasTrack({ title: "Windowlicker", artist: "" })).toBe(true);
    expect(hasTrack({ title: "Prime Video: Brooklyn Nine-Nine - Season 4", artist: "" })).toBe(true);
    expect(hasTrack({ title: "YouTube", artist: "Akshay Vashisht" })).toBe(true);
  });

  test("maps a snap cover path through the player's proc root", () => {
    expect(procRootPath(83932, "/tmp/.org.chromium.Chromium.dK8dTb"))
      .toBe("/proc/83932/root/tmp/.org.chromium.Chromium.dK8dTb");
    expect(procRootPath(7, "tmp/a.png")).toBe("/proc/7/root/tmp/a.png");
  });
});
