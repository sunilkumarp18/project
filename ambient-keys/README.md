# ambient-keys

Screen-reactive ambient lighting for the **Acer Nitro 5 (AN515-57)** four-zone
RGB keyboard on Linux: whatever is on screen is sampled ~15 times a second and
each of the four keyboard zones is lit with the colour of the screen band above
it. Green throne room, green keyboard; the tree in green and violet, the
keyboard in green on the left and violet on the right.

This is the *Chroma Ambient Awareness / iCUE Murals / Adaptive Color* idea,
reverse engineered for this laptop instead of bolted on from Windows software.
No pip packages, no daemons to install, no RGB vendor cloud.

## What was actually found on this machine

`ambient-keys doctor` re-checks all of this on demand. At install time:

| Item | Value |
| --- | --- |
| Machine | Acer Nitro AN515-57 · board `Scala_TLS` · Ubuntu 26.04 · kernel 7.0.0-44 |
| Session | Wayland (GNOME) |
| Keyboard driver | `linuwu_sense` DKMS 1.0 ([acer-wmi-linuwu](https://github.com/adityaruplaha/acer-wmi-linuwu)) — it replaces the in-tree `acer_wmi`, so that module is not loaded |
| Sysfs interface | `/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode` |
| Format | `RRGGBB,RRGGBB,RRGGBB,RRGGBB,brightness` (zones left → right, brightness 0–100) |
| Permissions | `0660 root:linuwu_sense`, and your user is in `linuwu_sense` — **no sudo needed** |
| Write cost | ~0.26 ms per full four-zone update (measured), so 15 fps is comfortable |
| Screen capture | XDG ScreenCast portal v5 + PipeWire (`pipewiresrc`, GStreamer 1.28) |
| Fallback capture | `ffmpeg -f x11grab` (X11 session, or XWayland windows only) |

The Nitro 5 does not expose per-key RGB to ACPI — four zones is the hardware
limit, so four zones is what this drives.

## Quick start

```bash
# from this project's directory
./ambient-keys doctor                     # what this machine can do
./ambient-keys selftest                   # colour pipeline checks, no hardware
./ambient-keys run --source demo          # try it with no movie playing
./ambient-keys run                        # follow the real screen
```

On the first real run GNOME asks *"Allow screen sharing?"* once. Approve it and
the permission is persisted (`persist_mode=2`), so later runs start silently.

Stop with `Ctrl+C`. The keyboard is restored to whatever state it was in before
`ambient-keys` started (disable with `restore = false`, or `--dry-run` to never
touch it).

While it runs, the laptop's own backlight keys switch the effect on and step
its brightness, and the control page has **Brighter** / **Dimmer · off**
buttons — see [Turning it on, off and brighter](#turning-it-on-off-and-brighter).

## Commands

| Command | What it does |
| --- | --- |
| `ambient-keys run [--source …] [--fps 15] [--brightness 85] [--web [PORT]]` | the daemon |
| `ambient-keys doctor` | hardware, permissions, portal and OpenRGB report |
| `ambient-keys probe [--source …] [--frames 6]` | print zone colours for a few frames without writing to the keyboard |
| `ambient-keys zones 7aff3b` / `zones ff0000,00ff00,0000ff,8b2cff` | static colours, useful for checking the zones line up |
| `ambient-keys selftest` | asserts the colour pipeline behaves |
| `ambient-keys toggle` | switch the running effect on/off (same as the page button) |
| `ambient-keys scanout-workaround [--remove]` | stop GNOME freezing the capture during fullscreen video |
| `ambient-keys config [--write]` | print or write `~/.config/ambient-keys/config.toml` |
| `ambient-keys install-service` | systemd user unit for autostart |
| `ambient-keys install-key [--system]` | hwdb/udev rule that makes the Fn key work |

Sources: `auto` (portal on Wayland, x11 otherwise), `portal`, `x11`, `video`,
`demo`.

## How the screen becomes four colours

```
framebuffer ──▶ 240×135 RGB ──▶ letterbox rows trimmed
                              ──▶ mean per vertical quarter, in linear light
                              ──▶ sRGB encode + vividness/saturation lift
                              ──▶ gamma lift, so dark scenes stay visible
                              ──▶ attack/release smoothing
                              ──▶ RRGGBB ×4 + brightness ──▶ sysfs
```

Details that matter in practice:

* **Linear-light averaging.** Averaging gamma-encoded pixels turns a saturated
  green/purple frame into grey. Averaging in linear light keeps the hue.
* **Letterbox trimming.** A 2.39:1 episode has black bars that would otherwise
  drag every zone towards black; rows that are essentially pure black are
  ignored (only pure black, so a dark scene keeps its colours).
* **Vividness lift.** LEDs read far duller than an emissive panel, so dim
  colours are pushed towards their own peak before being sent.
* **Gamma lift (`lift = 0.45`).** A dark desktop averages to near-black, which
  reads as "the effect is off". The lift raises each zone's peak along a gamma
  curve, preserving hue and order, so a darker part of the screen still gives a
  darker zone. Set `lift = 1` to turn it off.
* **Attack 0.62 / release 0.16.** Cuts feel immediate, fades glide, and a
  scene change does not strobe the keyboard.
* **Write cap 12 Hz with a 2-unit deadband.** A still picture costs only the
  keepalive write every 3 s, plus a short burst that settles a change (it can
  briefly exceed 12 Hz while the fade finishes), so WMI traffic stays low. The keepalive bypasses the payload dedupe, so it also
  takes the keyboard back when the firmware or another tool changed it.

## Turning it on, off and brighter

The keyboard's own backlight keys drive the effect. On this laptop they never
reach the `Acer WMI hotkeys` device the driver publishes — the built-in keyboard
sends them as raw PS/2 scancodes `0xf0` (Fn+F9) and `0xef` (Fn+F10). The default
keymap drops `0xf0` as unknown and reads `0xef` as screen-brightness down, so
neither one reaches the effect. A one-time root setup maps both to
`KEY_KBDILLUMTOGGLE` and `KEY_KBDILLUMUP` and lets your user read the keyboard
device (see [One-time key setup](#one-time-key-setup)); Fn+F10 then steps the
keyboard light instead of dimming the screen.

Fn+F9 walks the ladder and wraps:

```
off  ──▶  60%  ──▶  80%  ──▶  100%  ──▶  off
```

Fn+F10 steps up, and from off it switches the effect on at the dimmest level
(60%), then 80%, then 100%. Not every Nitro reports Fn+F10 to Linux; if yours
does nothing, press Fn+F9 again or use the page's **Turn on** button, which
always brings it back. The state is kept in
`~/.local/state/ambient-keys/control.json`, so a keyboard you switched off
stays off after a reboot.

Every run serves the control page at <http://127.0.0.1:8778/> (set
`[web] enabled = false` to turn it off, `--web PORT` to pick another port):

* **Brighter** — on at 60%, then 80%, then 100%
* **Dimmer · off** — one level down, and off below 60%
* **Turn off / Turn on** — the single on/off button: one click switches the
  whole effect off, one click brings it back at the level you left it
* the line under them shows `on · 80%` or `off`

Both the key and the page write the same state, so they always agree. The
installed service passes `--web`, so the page is there whenever the daemon is.
If the screen has not changed yet (the compositor only sends frames on
damage), the keyboard is lit in warm amber at the saved level so a fresh run
is never dark; the first real frame replaces it.

## Sharing the keyboard with kbd-dashboard

`kbd-dashboard` writes the same `per_zone_mode` attribute. The two processes
no longer exclude each other: whichever is writing refreshes a 0.6 s lease
in `$XDG_RUNTIME_DIR/kbd-dashboard/keyboard.lease`, and the highest fresh
priority owns the keyboard. This mimic holds priority 40 at idle. The
dashboard claims 100 for a notification wave, fan or charger edge, low
battery and a hot end, so those take precedence; when the alert ends the
dashboard drops its lease and this service repaints the screen colour.
`lightOn` starts this service and switches the effect on, even when the last
state was off after Fn+F9. `lightOff` switches the effect off and stops the
service. With it off, the dashboard's idle layer returns without a restart:
the blue battery bar, or the weather tint after a full charge.

## One-time key setup

The backlight key is a raw scancode the kernel does not know. The app ships the
two files and reloads udev for you:

```bash
sudo ./ambient-keys install-key --system
```

Without root, `./ambient-keys install-key` writes them to
`~/.local/share/ambient-keys/system/` and prints the five `sudo` lines to run.
They are a hwdb entry for the PS/2 keyboard (`0xf0 → kbdillumtoggle` for
Fn+F9, `0xef → kbdillumup` for Fn+F10) and a udev rule that gives your user
read access to the built-in keyboard.

`doctor` should then list both `/dev/input/event12` and `/dev/input/event4`
under **control** and confirm the scancode is mapped. The app picks out only
codes 228–230, but the permission does let your user read every key on that
device; remove the rule if you would rather not have that.

The ladder lives in the config:

```toml
[control]
hotkeys = true
levels = [60, 80, 100]
device = "Acer WMI hotkeys"
```

Set `hotkeys = false` if another program already owns that key. If the older
`acer-backlight.service` is installed, disable it: it listens for the same key
and writes a flat colour, so the two would fight.

```bash
systemctl --user disable --now acer-backlight
```

### The camera is never used

`ambient-keys` does not open `/dev/video*`; capture is one XDG ScreenCast
stream. `./ambient-keys doctor` has a **privacy** section that lists the camera
devices present and any process holding one open, so you can check rather than
trust. While the capture runs, GNOME shows its orange screencast pill in the
top bar — that is the portal stream, not the keyboard effect; its stop square
ends the capture (the app asks again next time). The portal pipeline also stops the run if it ever finds itself linked to
a V4L2 camera instead of the screen, checked about once a second while the
first frame is pending (at most a minute if no frame ever arrives) and not
again once frames flow (it needs `pw-dump` for that; `doctor` reports whether
it is there).

## Configuration

`./ambient-keys config --write` creates `~/.config/ambient-keys/config.toml`;
every key is documented in [`config.example.toml`](config.example.toml). The
ones worth touching:

```toml
[color]
brightness = 85      # starting level; the key/page own the live level
vivid = 0.62         # how hard dim colours are saturated
saturation = 1.18
lift = 0.45          # gamma on the peak: lifts a dark desktop, stays ordered
attack = 0.62        # brighten quickly…
release = 0.16       # …and fade slowly
white_balance = [1.0, 1.0, 0.9]   # per-channel trim

[capture]
fps = 15.0
letterbox = true

[control]
levels = [60, 80, 100]   # the backlight key walks this ladder
hotkeys = true
```

Tuning for a specific film: `./ambient-keys run --source video --video
~/Videos/loki-s02e06.mkv --web` gives the same effect from a file, and
`--brightness 60` keeps that run subtle at night without changing the saved
level (the key and the page are what persist).

## Autostart

```bash
./ambient-keys install-service      # writes and enables the unit
systemctl --user start ambient-keys
journalctl --user -u ambient-keys -f
```

`install-service` enables the unit, so it comes back at every login; a unit
that is written but not enabled is how the lighting goes missing after a
reboot. `./ambient-keys doctor` reports both facts in its **service** section
and exits 1 when the unit is installed but nothing is running.

Do the [one-time key setup](#one-time-key-setup) first, or the service will
run but the Fn key will still do nothing.

The unit runs after `graphical-session.target` and restarts whenever it exits,
with a generous retry budget (10 starts per 10 minutes), so a slow portal at
login cannot leave it dead for the session while an instant crash loop still
stops instead of spinning forever. It passes `--web`, so the control page stays
available at
<http://127.0.0.1:8778/>. The first start after login may still need the portal
dialog, so run `./ambient-keys run` once by hand before enabling the service.

If `acer-backlight.service` exists on your machine, disable it first — it
listens for the same Fn key and would write over the effect:

```bash
systemctl --user disable --now acer-backlight
```

## Other keyboards (OpenRGB)

If you want the same effect on a USB keyboard that OpenRGB supports, start
OpenRGB with its SDK server (default `127.0.0.1:6742`) and use:

```bash
./ambient-keys run --sink openrgb
```

Set `openrgb_zones = 4` if the device exposes four zones; the default `1`
blends the four bands into one colour for single-zone devices. This backend
speaks the original OpenRGB network protocol and is verified against a
protocol-level mock, not against a physical OpenRGB device — check it with
`./ambient-keys doctor` before relying on it.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `no write permission on …/per_zone_mode` | Your user is not in the attribute's group: `sudo usermod -aG linuwu_sense $USER`, then log out and in. `doctor` prints the exact group. |
| `per-zone RGB interface not found` | The `linuwu_sense` module is not loaded, or the model is not four-zone. |
| Portal dialog never appears | Run from a terminal inside the graphical session, not from a bare SSH shell; a systemd unit must be a **user** unit. |
| `screen sharing was cancelled` | Approve the dialog; the decision is remembered afterwards. |
| Colours look washed out | Raise `vivid` towards 1.0 and `saturation` above 1.2. |
| Keyboard flickers between two colours | Raise `min_delta` to 4–6, or lower `attack`. |
| Everything is dark during a night scene | That is intended; `vivid = 0.8` lifts it if you prefer. |
| Keyboard freezes on one colour during a fullscreen video | GNOME stops sending frames to monitor screen captures while a fullscreen surface is scanned out directly (mutter#3074). Run `ambient-keys scanout-workaround`, then log out and back in; or watch the video in a window instead of fullscreen. The workaround disables direct scanout for every fullscreen app while installed (slightly more GPU compositing); `--remove` undoes it. |
| Keyboard looks off on a dark desktop | `lift` (default `0.45`) is a gamma that keeps dark scenes visibly lit while preserving which zone is darker; set it to `1.0` to disable the lift (vividness still applies). |
| Keyboard stays lit after Ctrl+C | `restore = true` puts the pre-run state back; if the process was killed with `-9`, run `./ambient-keys zones off`. |
| Camera light comes on | It should not: capture is a ScreenCast stream. `./ambient-keys doctor` → **privacy** lists camera holders, and the portal pipeline aborts rather than capture a camera. |
| Fn key does nothing | The one-time keymap is missing — see [One-time key setup](#one-time-key-setup); `doctor` lists the readable devices. After it, Fn+F9 cycles on/brighter/off and Fn+F10 steps brighter. If Fn+F10 does nothing on your unit, press Fn+F9 again or use the page's **Turn on** button. |
| Keyboard dark after login | `./ambient-keys doctor` → **service** says whether the unit is enabled and running; `systemctl --user enable --now ambient-keys` fixes a disabled one. |

## Limits

* Four zones, not per-key — that is what the AN515-57 exposes.
* Fn+F9 emits `KEY_KBDILLUMTOGGLE` and cycles on → brighter → off; Fn+F10
  emits `KEY_KBDILLUMUP` and steps brighter, switching on from off. The page
  has the same two actions as buttons.
* The portal stream is damage driven: frames arrive when the screen changes.
  On a static desktop the keyboard keeps its last colour and costs no CPU.
  Until the first frame after startup, it is lit in warm amber at the saved
  level, and the key and page keep working; the run says so while it waits.
* Wayland capture needs one portal approval; there is no way around the
  compositor's consent model, and that is a good thing.
* `x11` capture under Wayland only sees XWayland windows, so `portal` is the
  default there.
* The keyboard backlight can also be driven by the firmware effects
  (`four_zone_mode`: breathing, neon, wave, shifting, zoom, meteor, twinkling).
  `ambient-keys` uses per-zone static control instead, which the firmware
  effects would otherwise fight.
