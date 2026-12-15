# ipad-screen

Use an iPad as a real second screen for the **Acer Nitro 5 (AN515-57)**.

The laptop asks GNOME to create a temporary virtual monitor, extends the desktop
onto it, and streams that monitor to Safari on the iPad over the local Wi-Fi.
The iPad shows the screen in a full-screen canvas and can send touch and
keyboard input back. When the laptop screen stops, the virtual monitor and its
processes are removed; the laptop returns to its normal display layout.

There is no app to install, no cloud, no account, no package to add and no
outside script to load. Everything the iPad opens is served by this project on
the laptop.

```
$ ./bin/ipad-screen run
  ipad-screen 1.0.0 · skmpatil-Nitro-AN515-57
  screen    http://192.168.0.60:8779
  code      LMSVLQ      type this once on the iPad
  display   1440×960 · Meta-0 at x=1920, y=0 (extended desktop)
  mode      touch + keyboard

  iPad      open the screen URL in Safari, type the code, then
            Share → Add to Home Screen and set Auto-Lock → Never
  safe      no app, profile or setting is installed on the iPad;
            no camera, microphone, photos or files are used
  stop      Ctrl-C closes the extra screen and removes it
```

## Safe for the iPad

- Nothing is installed on the iPad: no app, configuration profile, certificate,
  MDM enrolment, jailbreak, shortcut, extension or Safari setting.
- The iPad page only receives JPEG pictures of the **virtual monitor** and sends
  touch/keyboard events back. It cannot read the iPad's photos, files, camera,
  microphone, location, clipboard or contacts, and does not ask for those
  permissions. The server also sends `Permissions-Policy` headers that disable
  camera, microphone, geolocation, payment and USB for the page.
- All page files come from the laptop. There are no CDN links, analytics,
  fonts, trackers or third-party scripts, and the Content-Security-Policy allows
  scripts only from the laptop.
- It works on the local Wi-Fi only. There is no cloud, account, telemetry or
  port forwarding, and the server has no CORS access.
- Nothing on the iPad is changed. To stop using it, close the Safari tab or
  remove the Home Screen icon; the iPad is back to normal.

What it changes on the **laptop** while running is temporary and visible: one
virtual monitor (`Meta-0`) is added to the right of the built-in screen
(`eDP-1`), and the processes are cleaned up when the screen stops. It does not
edit the laptop's display configuration permanently, read files for the iPad,
record audio, or stream the built-in screen: only windows moved onto the
virtual monitor are visible to the iPad.

## Requirements

- GNOME Wayland with Mutter `RemoteDesktop` v1 and `ScreenCast` v2 or newer
  (tested on Ubuntu 26.04 / GNOME 50.1). X11 and other desktop shells are not
  supported.
- Bun 1.1 or newer.
- Python 3 with PyGObject (`Gio`, `GLib`).
- GStreamer 1.x tools and plugins: `pipewiresrc`, `videoconvert`,
  `videoscale`, `videorate`, `jpegenc`, `multipartmux`, `fdsink`.
- iPad and laptop on the same trusted Wi-Fi network. A DHCP reservation for the
  laptop keeps the Home Screen address stable.

No packages are downloaded by this project. Run `./bin/ipad-screen doctor` to
check the session, Mutter, Python, GStreamer, network and port before starting.
It never creates a monitor or changes a setting.

## Quick start

```bash
cd ~/necro/ipad-screen
./bin/ipad-screen doctor
./bin/ipad-screen run
```

1. Put the iPad on the same Wi-Fi as the laptop.
2. Open the printed `http://192.168.0.60:8779` in Safari.
3. Type the six-character code from the laptop terminal. The code changes every
   run and is rate-limited to ten wrong tries per ten minutes per address.
4. Tap **Share → Add to Home Screen** so it opens without Safari's bars.
5. In **Settings → Display & Brightness**, set **Auto-Lock → Never** while using
   it as a screen, or keep it locked to this page with **Guided Access**
   (Settings → Accessibility). Plain HTTP does not get iOS's screen Wake Lock,
   so the iPad's own Auto-Lock setting is what keeps the page awake.
6. Drag a laptop window to the right edge (or use Super+P / GNOME display
   settings) to move it onto the new 1440×960 screen.

`./bin/ipad-screen pair` prints the URL and code of a running screen again.
The code is valid for that run. A paired iPad keeps a signed, HttpOnly,
SameSite=Lax session cookie for 400 days, so it reconnects without typing the
code next time. Delete `~/.config/ipad-screen/auth.json` to revoke every paired
device at once.

## Using the screen

- **Tap** — left click.
- **Drag** — press and drag with one finger.
- **Two-finger drag** — scroll. A mouse wheel or trackpad scroll also works.
- **Long press (0.6 s)** — right click at that point. Or open the toolbar and
  tap **Right click**, then tap the screen once.
- **Toolbar** (small handle at the bottom center) — **Keys** opens the iPad soft
  keyboard, **Esc**, **Tab**, and **Right click**. The toolbar hides itself
  after a few seconds.
- **Keyboard** — an iPad hardware keyboard (Magic Keyboard, Bluetooth) sends
  keys directly while the screen view is active. Use **Keys** for the on-screen
  keyboard. Text is sent as single key taps using the laptop's **US keymap**;
  Ctrl/Alt/Meta/Shift shortcuts with one key work. Non-ASCII characters are
  ignored rather than typed as the wrong key, and holding a key for autorepeat
  is not supported.
- **View only** — start with `--view-only` or set `"viewOnly": true` in the
  config to watch the screen without allowing any input. The iPad receives a
  warning and a `VIEW ONLY` badge.

One virtual screen is created per run. More than one paired iPad can view and
control the same virtual screen; input from them is rate-limited and validated.

## Configuration

`./bin/ipad-screen init-config` writes the defaults to
`~/.config/ipad-screen/config.json`; restart the screen after editing it. The
same options are available as flags such as
`./bin/ipad-screen run --width 1280 --height 800 --fps 12 --quality 65`.

```json
{
  "port": 8779,
  "host": "0.0.0.0",
  "width": 1440,
  "height": 960,
  "fps": 15,
  "quality": 70,
  "viewOnly": false
}
```

- `width`/`height` — virtual monitor size, even numbers from 640×480 up to
  3840×2160 (default 1440×960, a 3:2 iPad-friendly shape).
- `fps` — frame cap, 5–30 (default 15).
- `quality` — JPEG quality, 40–95 (default 70).
- `port` — HTTP port, 1024–65535 (default 8779; siblings use 8777/8778/8780).
- `host` — bind address; keep `0.0.0.0` so the iPad can connect. `127.0.0.1`
  makes it laptop-only.
- `viewOnly` — refuse every input action.

A bad config is reported with the field name and the screen refuses to start.
If the port is already used, stop the other program or pass another port.

## Start with the desktop (optional)

Stop a manually started screen first, then:

```bash
./bin/ipad-screen install-service --apply
./bin/ipad-screen status
```

This writes `~/.config/systemd/user/ipad-screen.service`, reloads the user
manager and enables the unit on `graphical-session.target` with a bounded
`Restart=on-failure` policy. It never starts a root service and is not applied
unless `--apply` is given. Remove it with:

```bash
./bin/ipad-screen install-service --remove
```

The unit starts `bun src/cli.ts run --port 8779` from this checkout. A manually
started screen takes priority; the service then exits 0 instead of looping.

## How it works

1. `helper/display_bridge.py` opens a GNOME Mutter RemoteDesktop session and a
   ScreenCast session, then calls `RecordVirtual` with `cursor-mode=1` and a
   custom 1440×960@60 mode. Mutter adds `Meta-0` to the right of `eDP-1`.
2. GStreamer reads that PipeWire node as BGRx, converts to I420, caps the rate
   with `videorate`, encodes JPEG (`jpegenc`) and writes boundary-framed JPEGs
   to the helper's stdout over a framed binary protocol.
3. The Bun server (`src/server.ts`) serves the iPad page, broadcasts JPEG
   frames over an authenticated WebSocket, and validates each input message.
   Input is a closed set: pointer motion, left/middle/right button, scroll,
   scroll end and single key taps with modifiers. There is no shell command,
   file access or arbitrary action in the protocol.
4. The helper translates normalized coordinates and keys to evdev codes using
   the US layout and sends them to Mutter's RemoteDesktop session, which scopes
   input to the virtual monitor. The helper validates every command again,
   refuses input in view-only mode, and releases any held buttons/keys or
   unfinished scroll gesture when the screen stops. The server also releases
   mouse buttons and finishes scrolls left open by an iPad that disconnects
   mid-gesture.
5. Ctrl-C (SIGINT/SIGTERM) closes capture, stops the RemoteDesktop session and
   removes the virtual monitor. The session file is deleted and no helper or
   GStreamer process is left behind. On a crash or D-Bus disconnect, Mutter
   removes the session's virtual monitor as well.

`./bin/ipad-screen status` shows the display, connected iPads and frame rate;
`status --json` never prints the session token. `./bin/ipad-screen doctor`
reports anything missing without creating a monitor or injecting input.

## Privacy and network security

- Pairing requires the per-run code from the laptop terminal, checks the request
  origin, requires JSON, and rate-limits wrong attempts per client address.
- The session cookie is a random per-install HMAC secret (stored with mode
  `0600` in `~/.config/ipad-screen/auth.json`) and a 400-day cookie; the session
  token is never logged and is never accepted in an ordinary HTTP URL. It is
  accepted in the WebSocket URL only for the upgrade request, which the iPad
  page does not use itself (it authenticates the socket with its cookie).
- The static page is served with a strict Content-Security-Policy,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` and a
  restrictive `Permissions-Policy`. Responses are marked `no-store` where it
  matters.
- Input is limited to 2,400 events per 10 seconds per client, each WebSocket
  message is capped at 2 KB, and frames larger than 8 MiB are rejected.
- Server logs show pairing results, connection counts and display events; they
  do not contain key presses or screen contents.

This is a trusted-LAN tool: the page and frame stream use plain HTTP/WebSocket,
not TLS. Do not port-forward it to the internet or run it on an untrusted
network. Use `--view-only` when you only need to share the view.

## Troubleshooting

- **`./bin/ipad-screen doctor`** — start here. It checks Wayland/GNOME, Mutter
  API versions, PyGObject, every required GStreamer element, the LAN address
  and the port. A blocking line names what is missing.
- **iPad cannot open the page** — confirm both devices are on the same Wi-Fi
  (not a guest network with client isolation), the laptop firewall allows TCP
  8779, and `./bin/ipad-screen status` shows the URL. `http://skmpatil-Nitro-AN515-57.local:8779`
  may also work if Avahi resolves the hostname.
- **Pairing says the code is wrong** — the code changes every run; run
  `./bin/ipad-screen pair`. After ten wrong tries, wait ten minutes or restart
  the screen. A paired iPad normally reconnects by itself; if you deleted
  `auth.json`, all devices must pair again.
- **Page shows "Waiting for the laptop…"** — the laptop stopped or restarted.
  Start `./bin/ipad-screen run` again; a new run asks for the new code.
- **Black screen or low frame rate** — the virtual monitor only sends updates
  when its content changes; a static desktop can look still. Lower `width`,
  `height`, `fps` or `quality` if Wi-Fi is slow. If the display helper exits,
  the page shows the reason and the terminal reports it.
- **No input** — check the mode is not view-only, the screen shows
  `Connected`, and the toolbar is not covering the target. Buttons are released
  automatically if the iPad sleeps or disconnects.
- **Soft keyboard does not appear** — open the toolbar and tap **Keys**; tap the
  screen to dismiss it. For a hardware keyboard, keep the screen view focused.
- **A stuck modifier from a broken session** — stop the screen with Ctrl-C;
  stopping releases all held keys/buttons and removes the virtual monitor.
- **Port already in use** — another program owns 8779. Use another port:
  `./bin/ipad-screen run --port 8781`.

## Tests

```bash
bun test                                      # 42 tests across 9 files
python3 -m unittest discover -s helper -p 'test_*.py'   # 13 helper tests
```

The TypeScript tests cover pairing/auth, config validation, the binary frame
protocol, key translation and input parsing, the display bridge (with a fake
helper), the HTTP/WebSocket server (including view-only, rate limits, origin
checks, disconnect button release and frame streaming), doctor rendering and
the systemd unit. The Python tests cover GStreamer pipeline arguments, input
translation, view-only refusal and multipart frame parsing.

Verified live on this laptop (GNOME 50.1 Wayland, 1440×960 virtual monitor at
x=1920, 15 fps JPEG): the monitor appeared next to `eDP-1`, a paired WebSocket
client and a Chromium browser preview received JPEG frames of the real desktop,
pointer motion moved the cursor, the pairing page and toolbar rendered, and
Ctrl-C removed `Meta-0` with no helper or GStreamer processes left behind. A
physical iPad (Safari touch gestures, soft keyboard, Home Screen launch and
Auto-Lock) and live button/key injection through Mutter have not been exercised
on this machine; those paths are covered by the unit tests and the helper's
translation tests.

## Project layout

```
bin/ipad-screen          launcher
src/cli.ts               run / pair / status / doctor / init-config / install-service
src/server.ts            HTTP + WebSocket server, pairing, static UI
src/bridge.ts            owns the Python helper, parses framed frames
src/frames.ts            M/J frame protocol
src/input.ts             closed input schema + US-keyboard evdev translation
src/auth.ts              per-run code, HMAC cookie, pair limiter
src/config.ts            validated config and defaults
src/doctor.ts            read-only readiness checks
src/service.ts           optional systemd user unit
helper/display_bridge.py Mutter virtual monitor, GStreamer capture, input injection
helper/test_display_bridge.py  pure helper checks
public/                  iPad page, CSS, JS, manifest, icons
test/                    Bun tests
config.example.json      sample config
```

Runtime files live outside the checkout in `~/.config/ipad-screen/`:
`auth.json` (signing secret, mode 0600), optional `config.json`, and
`session.json` (present only while running, mode 0600, removed on exit).

No sibling project in `~/necro` is modified, and this project has no nested git
repository; it is committed from the root repository like the other projects.
