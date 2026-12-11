# ipad-deck

An iPad Air M3 becomes a Stream Deck for the **Acer Nitro 5 (AN515-57)** whenever
it is not being used: the iPad sits on a stand showing three pages of keys and a
live system page, and a tap changes the laptop's sound, brightness, media,
keyboard light, radios, apps or anything that fits in a shell command. Pick the iPad up and the deck fades into a
clock; put it back down and the keys come back.

There is no app to install, no cloud, no account and no package to add. The
laptop serves one page over the local Wi-Fi and the iPad opens it in Safari.

```
$ ./bin/ipad-deck run
  ipad-deck 1.0.0 · skmpatil-Nitro-AN515-57
  deck      http://192.168.0.60:8777
  code      4F7K2Q      type this once on the iPad (changes every run)
  pages     Desk · Apps · Web · Stats · 39 tiles

  iPad      open the deck URL in Safari
            Share → Add to Home Screen for the full-screen deck
            Settings → Display & Brightness → Auto-Lock → Never
```

## What the iPad shows

| Page | Keys |
| --- | --- |
| **Desk** | Volume − / Mute / Volume + · Dimmer / Brighter · Faders · Previous / Play–Pause / Next · Dark mode · Night light · Focus · Keyboard light · Power profile · Lock · Files · Sleep |
| **Apps** | Chrome · Brave · Firefox · VS Code · Text Editor · Terminal · Files · Settings · Calculator · VLC · Claude · Freebuff — with the real application icons |
| **Web** | YouTube · Prime Video · Spotify · WhatsApp · GitHub · ChatGPT · Claude · Gemini · Gmail · Drive · Moodle |
| **Stats** | Live CPU and GPU temperature, CPU load, memory, battery and sparklines, refreshed every two seconds |

The Desk page uses six columns in landscape and four in portrait; swipe sideways
or tap a page tab to move. Keys that change state light up: dark mode, night
light, Focus, the keyboard light and mute show the current state, and the volume,
brightness and track values update twice a second. The Apps page uses four
columns so its twelve icons fill three rows; the Web page uses four too, so its
eleven icons fill three rows.

Every key answers with its own short drawing and light: dark mode brings the
moon up inside a small ring of stars, and turning it off brings up the sun;
Lock closes its shackle, Sleep drifts three Zs, volume bars fill or drain,
night light sets or raises its sun, and the keyboard grid lights up. Apps draw
their own scene: a Chrome window, a Brave shield, a Firefox fox-flame, a typed
`</>`, a writing page, a terminal prompt, a turning gear, a calculator, the VLC
cone, a Claude star and a Freebuff stack. Web links do the same: a YouTube play
button, the Prime smile, a Spotify equalizer, a WhatsApp bubble, a GitHub branch, the ChatGPT knot,
a Gemini spark, a Gmail flap, the Drive triangle and a Moodle cap. The drawing
lives in its own layer, so the label never moves; `prefers-reduced-motion` turns
the stories into a single frame.

Around the keys the deck keeps a few quiet lights: a slow aurora drifts behind
the grid, a soft spotlight lights the key where you touch it, the active page
tab carries a moving band of light, and the numbers on Stats count up or down
when a value changes. These lights are decoration only;
`prefers-reduced-motion` turns off the aurora, the moving band and the count-up.

**Sleep** asks for a press and hold (0.7 s), so a stray finger cannot suspend the
laptop. The keyboard light is a plain tap: it writes the Nitro's four-zone
brightness to 0 and back, preserving the colours, and holds it off against
`kbd-dashboard` through the shared lease. The deck's Wi-Fi switch is gone on
purpose — switching Wi-Fi off would disconnect the iPad and the deck with it —
though the `wifi` action is still there for custom decks.

### Touch faders and repeat

**Faders** opens a large volume and brightness overlay. Letting go of a slider
sends its exact percentage to `POST /api/set`; it is not a relative step. The
Volume − / Volume + and Dimmer / Brighter keys repeat while you hold them. Those
four keys use a separate 180-presses-per-ten-seconds limit so a held key does not
hit the normal 30-press limit; every other key keeps the normal limit.

### Now Playing on the idle screen

After the idle timeout the screen shows a clock in a serif face above a compact
glass card with album art, title, artist or album, and a small playing indicator.
The AM/PM mark is set much smaller than the digits. There is no seek bar: the
idle screen is for looking, not for scrubbing. The art is read from the player's
`mpris:artUrl` and proxied through `/api/art`. Snap browsers write the cover in a
private `/tmp`; when the direct path is not readable, the deck reads the same file
through `/proc/<pid>/root`. A dim, blurred copy of the art becomes the screen's
watermark. The card reloads the art on every track change and checks again after
a few seconds, because Chromium often writes the cover after the title changes.
While the clock is open it also asks `/api/state` for fresh media, so a quiet
socket cannot leave an old song on screen. A player with empty metadata (a closed
tab), or a browser on a landing page such as YouTube or Prime Video, is ignored,
so the card hides instead of showing “Unknown track”. A square browser logo with
no artist or album is not used as cover art. Prime Video does not put the episode
poster in MPRIS, so when a streaming title has no art the deck looks the show up
on TVmaze (free and keyless) and shows that poster; only the show name is sent.
If the lookup misses, the card keeps a play mark.

### Power profile

**Power profile** cycles Quiet → Balanced → Turbo through `powerprofilesctl`.
The value reads back from the same command, so the key shows the profile the
laptop actually selected.

### Live stats

The **Stats** page reads `/proc/stat`, `/proc/meminfo`, `/proc/uptime`, the
battery sysfs and the hwmon/thermal sensors. It shows CPU temperature and load,
GPU temperature, memory, battery charge and time left, plus sparklines from the
last 90 samples. The GPU reading asks `nvidia-smi` first, then the NVIDIA/AMD
driver hwmon sensor, then Acer's EC sensor. Acer's EC sensor reads 0 while the
discrete GPU is powered off, so the page then says `GPU is off` instead of
`no GPU sensor`. This laptop needs the NVIDIA module that matches the running
kernel; after a kernel update, install the driver for the new kernel before the
GPU temperature comes back. A missing sensor shows `—` and does not fail the
page.

## Quick start

```bash
cd ~/necro/ipad-deck
./bin/ipad-deck run
```

1. Put the iPad on the same Wi-Fi as the laptop.
2. Open the printed `http://192.168.0.60:8777` in Safari.
3. Type the six-character code from the terminal. The iPad is now paired.
4. Share → **Add to Home Screen**. It opens full screen with no browser chrome.
5. Settings → Display & Brightness → **Auto-Lock → Never**, and/or keep the iPad
   on the deck with **Guided Access** (Settings → Accessibility → Guided Access).
   This matters: iOS only grants the web Wake Lock API on HTTPS, and the deck is
   plain HTTP on the LAN, so the iPad's own auto-lock is what keeps the keys up.
6. Stop the manual deck (Ctrl-C), then `./bin/ipad-deck install-service --apply`
   if it should start with the desktop session (systemd user unit). The installer
   checks that the unit is actually active, not just that systemd accepted it.

The code changes every run, but a paired iPad stays paired: it keeps a signed,
HttpOnly session cookie for 400 days. Delete `~/.config/ipad-deck/auth.json` to
revoke every device at once.

### Bringing the deck back automatically

iOS does not let a web page open itself, but Shortcuts can. On the iPad, open
**Shortcuts → Automation → +** and pick a trigger that means “I just put the iPad
down”: **When iPad connects to power** (the stand or charger), **When Focus turns
off**, or **When an app closes** (the one you were using). The action is
**Open URL** → the printed deck address, with **Ask Before Running** off. The
already-paired deck comes back without typing anything. iOS may still ask to
unlock once; for a completely tap-free return, add the deck to the Home Screen
and launch it from there instead.

### Keep the address stable

`192.168.0.60` is a DHCP lease. Give the laptop a **DHCP reservation** (a “static
lease”) in the router, otherwise the Home Screen icon and the Shortcut stop
working the next time the router hands out addresses. Avahi is running here, so
`skmpatil-Nitro-AN515-57.local` usually resolves too, but the reservation is the
one that survives reboots and network changes.

## When you are not using the iPad

- **Presence.** The iPad reports `active`, `idle` or `away` over its WebSocket.
  `./bin/ipad-deck status` shows who is attached and when it was last seen.
- **Idle clock.** After 60 seconds without a touch the deck dims into a large
  clock; after 5 minutes it goes black with a faint clock. The small clock button
  at the right of the header opens the clock and Now Playing immediately, and it
  stays open until you touch the screen. The first touch only wakes it — it never
  presses the key underneath. Both timings live in the deck file (`idle.dimAfter`,
  `idle.sleepAfter`).
- **Cheap when away.** With no iPad connected the server stops polling the
  sensors and only answers when someone asks. When the iPad is picked up for
  something else, Safari backgrounds the page, the socket closes, and the deck
  reconnects when the tab returns.
- **No screen recording, no camera, no microphone.** The deck only reads the
  handful of values it displays.

## Making it yours

`./bin/ipad-deck init-config` writes the built-in deck to
`~/.config/ipad-deck/deck.json`. Restart the deck after editing it; a bad tile is
reported by name and the deck refuses to start rather than half-working.

```json
{
  "idle": { "dimAfter": 60, "sleepAfter": 300 },
  "pages": [
    {
      "id": "dev",
      "title": "Dev",
      "columns": 4,
      "tiles": [
        { "id": "build", "label": "Build", "icon": "terminal", "action": "command",
          "arg": "cd ~/necro/ipad-deck && bun test", "accent": "green" },
        { "id": "branch", "label": "Branch", "icon": "github", "action": "command",
          "arg": "git -C ~/necro status --short --branch" },
        { "id": "music", "label": "VLC", "app": "vlc", "action": "app", "accent": "green" },
        { "id": "desk", "label": "Back to desk", "icon": "grid", "action": "page", "arg": "desk" }
      ]
    }
  ]
}
```

Tile fields: `id` (unique, lowercase), `label`, `icon` (glyph name), `app`
(desktop-entry id, also used for the real icon), `action`, `arg`, `step`,
`confirm`, `accent` (`slate`, `blue`, `green`, `amber`, `violet`, `rose`, `cyan`),
`page` for page tiles and `browser` (`default`, `chrome`, `brave`, `firefox`) for
URL tiles. The deck also takes an optional `theme`, and `classic` is the only
value; anything else is refused by name. A page can set `columns`; the deck
otherwise uses 5 in landscape and 4 in portrait.

### Actions

| `action` | `arg` | What happens |
| --- | --- | --- |
| `volume` | `up`, `down`, `toggle`, `mute`, `unmute` | PipeWire through `wpctl`; `step` is the percentage (default 5) |
| `brightness` | `up`, `down` | the real backlight through systemd-logind (`session/auto`), then `brightnessctl`, then sysfs; `step` defaults to 10 |
| `media` | `play_pause`, `next`, `previous`, `stop` | MPRIS through `gdbus`; works with Spotify, VLC, Chrome, Firefox, mpv |
| `toggle` | `dark_mode`, `dnd`, `night_light` | the GNOME settings, read back after writing |
| `wifi` | `toggle`, `on`, `off` | `nmcli radio wifi`; supported, but not on the default deck because switching it off disconnects the iPad |
| `bluetooth` | `toggle`, `on`, `off` | `rfkill` then `bluetoothctl` |
| `keyboard` | `toggle`, `on`, `off` | the Nitro's four-zone brightness, held off against `kbd-dashboard` with its shared lease |
| `lock` | — | `loginctl lock-session` |
| `sleep` | — | `systemctl suspend` (put `"confirm": true` on it) |
| `app` | — (`app` field) | the `.desktop` entry's real `Exec`, detached |
| `url` | `https://…` | `xdg-open`, or the browser named in `browser` (`chrome`, `brave`, `firefox`); a running browser gets a new tab, a closed one gets a window; only http and https |
| `command` | a shell line | `bash -lc`, 10 s timeout, output as the toast |
| `keys` | `ctrl+alt+t` | `ydotool` (Wayland) or `xdotool` (X11), if installed |
| `page` | a page id (`arg` or `page`) | switches page on the iPad |
| `fader` | — | opens the absolute volume/brightness sliders on the iPad |
| `performance` | `cycle`, `quiet`, `balanced`, `turbo` | the GNOME power profile through `powerprofilesctl` |

Icons are the small stroke glyphs built into `public/app.js` (`volume-2`, `sun`,
`moon`, `wifi`, `unlock`, `terminal`, …); app tiles use the application's own
icon from the desktop theme. Web tiles use the filled brand marks in
`public/brand-icons.js` (YouTube, Prime Video, Spotify, WhatsApp, GitHub, ChatGPT,
Claude, Gemini, Gmail, Drive and Moodle).

## Commands

| Command | What it does |
| --- | --- |
| `./bin/ipad-deck run [--port 8777] [--host 0.0.0.0] [--config PATH] [--open]` | serve the deck |
| `./bin/ipad-deck pair` | print the URL and the current six-character code |
| `./bin/ipad-deck status [--json]` | live values, connected iPads and last seen |
| `./bin/ipad-deck doctor [--config PATH]` | session, backlight, sound, radios, app installs, LAN, port |
| `./bin/ipad-deck init-config [--force] [--stdout]` | write the editable deck file |
| `./bin/ipad-deck install-service [--apply\|--remove] [--port 8777]` | systemd user unit |
| `bun test` | 155 offline checks |

`doctor` never presses a key or writes the hardware. It exits 1 only for things
that stop the deck working (invalid deck, no backlight, no LAN address, or a
port owned by another program); missing optional tools are reported as notes.

## Security, honestly

- The deck is reachable by anything on the same Wi-Fi that has the code or the
  session cookie. It is plain **HTTP**, not HTTPS, so treat it like any other
  LAN service.
- Pairing needs a six-character code that is regenerated on every start and is
  rate-limited to ten attempts per ten minutes per address. The session cookie is
  `HttpOnly`, `SameSite=Lax`, signed with a key in `~/.config/ipad-deck/auth.json`
  (0600) and valid for 400 days.
- Actions are POSTs with a JSON content type, checked against the request's
  `Origin`, and rate-limited. There is no CORS header, so a web page on another
  site cannot read the deck or drive it.
- The session token travels in an HttpOnly cookie (or a bearer header for the
  local CLI). Only the WebSocket upgrade may put it in `?k=`, because a browser
  socket cannot set headers; every other route rejects a token in the URL.
- The only unauthenticated routes are `/health` (a liveness string) and the
  static UI files; the pairing endpoint is the only unauthenticated write.
- `command` tiles run `bash -lc` as you. They are as powerful as your shell, which
  is the point — keep them in your own deck file.

## What was actually found on this machine

`./bin/ipad-deck doctor` re-checks all of this on demand. At build time
(December 2026):

| Item | Value |
| --- | --- |
| Machine | Acer Nitro AN515-57 · Ubuntu 26.04.1 LTS · GNOME 50.1 Wayland |
| Runtime | Bun 1.4.2, TypeScript straight from source (no bundler, no node_modules) |
| LAN | `wlp0s20f3` 192.168.0.60/24, firewall off (`ufw` disabled) |
| Deck port | 8777 (kbd-dashboard already owns 8780) |
| Backlight | `intel_backlight`, 0–19200 raw; `SetBrightness` through logind works without sudo |
| Sound | PipeWire 1.6.2, `wpctl` on the default sink; `pactl` not installed and not needed |
| Media | MPRIS over `gdbus`; `playerctl` is not installed, and no player was running during the build |
| Wi-Fi | `nmcli`, connected to `Vodafone-EB6F` |
| Bluetooth | `bluetoothctl` and `rfkill`, powered on |
| GNOME | dark mode on · Focus off · night light off |
| Apps | all twelve default app tiles installed, icons resolved from 128 to 1024 px |
| Key injection | **unavailable**: no `ydotool`, no `xdotool`, no `wtype`; `keys` tiles say so |
| Screenshots | not offered: GNOME Shell's screenshot DBus method is access-denied, and the portal version asks for a dialog on every press |
| Tests | 155 pass (`bun test`) |

## How it works

`src/server.ts` is one Bun server: static files, a small JSON API and a
WebSocket. The iPad loads `public/index.html`, pairs once, then keeps a socket
open. Twice a second the server samples the laptop (battery sysfs, `wpctl`,
backlight sysfs, `nmcli`, `bluetoothctl`, `gsettings`, MPRIS through `gdbus`)
and pushes only that small status object; the iPad patches its keys in place.
Pressing a key is one `POST /api/press`; the server serialises actions, runs one,
returns the new status and a message for the toast.

Brightness goes through `org.freedesktop.login1.Session.SetBrightness` on
`session/auto`, which is the same path GNOME's own brightness keys use, so no
root and no udev rule is involved. Media keys use MPRIS, the interface every
player already implements. Apps are launched from their `.desktop` entries, and
the entry's `Icon=` is resolved against the icon theme and served to the iPad, so
the Apps page shows Chrome, Claude, Freebuff and friends rather than placeholder
squares. Pairing, sessions and rate limits live in `src/auth.ts`.

## Files

```
ipad-deck/
├── bin/ipad-deck          # launcher (bun src/cli.ts)
├── public/                # the iPad page: HTML, CSS, JS, brand marks, manifest, icons
├── src/
│   ├── actions.ts         # one tile → one action
│   ├── apps.ts            # .desktop parsing, launching, real icons
│   ├── auth.ts            # pairing code, signed session cookie, rate limit
│   ├── cli.ts             # run / pair / status / doctor / init-config / service
│   ├── deck.ts            # the default deck, config loading, validation
│   ├── doctor.ts          # the honest machine report
│   ├── exec.ts            # subprocess with a timeout
│   ├── mpris.ts           # media players and album art through gdbus
│   ├── net.ts             # LAN addresses and URLs
│   ├── profile.ts         # GNOME power profiles through powerprofilesctl
│   ├── server.ts          # HTTP + WebSocket + pairing + presses + stats
│   ├── service.ts         # systemd user unit
│   ├── stats.ts           # /proc and /sys readers for the Stats page
│   └── system.ts          # battery, volume, backlight, radios, GNOME, media
├── test/                  # 155 checks, including a real server + WebSocket
├── config.example.json    # the default deck, ready to copy
└── package.json
```

This is one plain directory in the `necro` working tree, like its siblings: no
submodule and no second `.git`.

## Limits worth knowing

- **Plain HTTP on the LAN.** Wake Lock needs a secure context on iOS, so the
  iPad's Auto-Lock setting is what keeps the screen on. A reverse proxy with a
  trusted certificate would fix that if you want it.
- **One deck at a time.** `pair` and `status` read a single session file, so a
  second `run` refuses while one is live instead of silently taking over.
- **Key presses** need `ydotool` on Wayland (or `xdotool` on X11); GNOME does not
  expose a supported way to inject keys without one. The rest of the deck does not
  need it.
- **Wi-Fi off** disconnects the iPad, by definition, so the switch is not on the
  default deck. The action still exists for custom decks.
- **MPRIS only lists players that are running**; Play/Pause on an empty desktop
  reports "No media player is running" instead of failing silently.
- **App icons** come from the current icon theme; an app with no icon falls back
  to a glyph rather than a broken image.
