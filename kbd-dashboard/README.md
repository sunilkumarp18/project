# kbd-dashboard

Your keyboard becomes a glanceable battery dashboard. The Wi-Fi strength bar
was removed completely: joining or leaving a Wi-Fi network sends one yellow
wave instead. On battery, below 10% one yellow/red wave fires and the whole
keyboard then slowly breathes bright blue. CPU heat turns the left end red and GPU heat turns the right
end red, breathing over everything. Left and right fan changes send a purple
wave in their direction. Command completion, desktop notifications and the
water reminder send a yellow wave followed by red. Every event wave turns
the whole keyboard dark first, sweeps across it, and then the idle layer
returns unchanged; the assistant's speaking wave hides it too, and
`voice idle` brings it back. The battery bar is blue in every state; green
is reserved for a completed charge, whose single centre-out ripple hands the
idle layer to the Open-Meteo weather tint, and for the charger/face waves.
While `ambient-keys` is on, the screen mimic owns the keyboard at idle; the
dashboard takes it back only for these alerts and a hot end, then hands it
over again.

**No screen recording and no screen sharing.** The screen was the original
ambient base layer, but that path is removed: there is no portal request, no
ScreenCast permission, no `gst-launch` capture and no `[ambient]` setting. The
base is a single configured colour (a dim blue by default), and status or
events paint over it only when something is notable. The daemon never asks
for access to your screen.

The four-zone RGB keyboard and its sysfs writer are already solved in the
sibling [`ambient-keys`](../ambient-keys) project; this repository reuses its
output sink only. No pip packages beyond `psutil`; no cloud; no per-key
lighting.

## What was actually found on this machine

`./kbd-dashboard doctor` re-checks all of this on demand. At build time
(December 2026):

| Item | Value |
| --- | --- |
| Machine | Acer Nitro AN515-57 · Ubuntu 26.04 · kernel 7.0.0-44 |
| Session | Wayland (GNOME) |
| Keyboard driver | `linuwu_sense` DKMS — the four-zone `acer-wmi` interface |
| Zone attribute | `/sys/devices/platform/acer-wmi/four_zoned_kb/per_zone_mode` |
| Format | `RRGGBB,RRGGBB,RRGGBB,RRGGBB,brightness` (zones left → right, brightness 0–100) |
| Permissions | `0660 root:linuwu_sense`, and your user is in `linuwu_sense` — no sudo |
| Current state | `6c4688,845d97,c37965,a85c66,100` |
| Python | 3.14.4 |
| `psutil` | 7.1.0 (CPU load, network counters, battery, hwmon temps) |
| `dbus-next`, `pynvml`, `evdev` | **not installed**; none is needed |
| CPU temperature | `coretemp` package, 61 °C at build time (also `acer`, `acpitz`) |
| GPU | NVIDIA GeForce GTX 1650, 4 GiB, `nvidia-smi` present |
| Network | `wlp0s20f3` (the IPv4 default route) |
| Internal keyboard | `/dev/input/event4`, readable by your user |
| Notifications | `dbus-monitor` sees `org.freedesktop.Notifications.Notify` method calls |
| Screen recording | **none** — the capture layer and its config were removed |
| Sibling | `../ambient-keys` is found; only its zone writer is reused |
| Shell | bash 5 (`EPOCHREALTIME`); zsh is not installed here |

Why each missing package is not a problem:

* **dbus-next / pydbus** — notifications are a method call, not a signal.
  `dbus-monitor` already observes them; the watcher parses its output.
* **pynvml** — `nvidia-smi` is installed by the driver and answers a CSV
  query in a few milliseconds; the GPU is polled every 1.8 s.
* **evdev** — the typing counter reads the fixed 24-byte `input_event`
  struct from the keyboard node directly, so typing heat is a bonus with no
  extra dependency.

## What the keyboard shows

The keyboard has four physical zones and one firmware brightness. There is
no Wi-Fi strength bar and no four-zone display mode; the normal layer is a
left-to-right battery bar, replaced by the weather tint while plugged at 100%
after a full charge.

| State | The whole keyboard |
| --- | --- |
| normal | a blue battery bar filled from the left over a dim blue base |
| full charge (100%, plugged) | one slow green ripple from the middle out, then the weather idle tint |
| weather idle | cold blue or warm orange; a slow flicker in rain; a yellow/white flash before a thunderstorm |
| while `ambient-keys` is on | the screen mimic owns the keyboard; the dashboard takes it over only for alerts and heat |
| sudo or recursive delete | all four zones blink red three times slowly, then the layer underneath resumes |
| face scan (CLI) | a white chase while scanning, a green wave on success, two slow red bursts on failure |
| on battery below 10% | one yellow/red wave, then every zone slowly breathes bright blue; plugging in stops it |
| CPU hot | the left end breathes red over the battery or low-battery layer |
| GPU hot | the right end breathes red over the battery or low-battery layer |
| Wi-Fi joined or left | one yellow wave across all zones |
| left fan changed | one purple wave travelling left → right |
| right fan changed | one purple wave travelling right → left |
| command / desktop notification | a yellow wave, then a red wave, then the idle layer |
| charger plugged / unplugged | green / blue wave left → right / right → left, then the idle layer |

A wave is not drawn on top of the bar: it hides the battery bar, the typing
glow and the heat ends while it travels, so the keyboard is dark except for
the band.

A bar fills from the left and dims from the right to the left: 25% lights
only the first zone, 30–35% lights only part of the second, 50% lights the
first two fully, and the unfilled zones keep the base colour. On battery the
bar is blue in every battery state. At 10% or above the bar is normal; on
battery, strictly below 10% one yellow/red wave fires and the whole keyboard
then breathes bright blue, so a very low battery is visible everywhere.
Plugging the charger in stops that breathing at once and the blue bar comes
back. Green is reserved for
the charger-plugged wave, a completed charge's ripple and face success.
CPU/GPU heat has the final visual word: a hot left side or right side stays
red over the blue warning.

When the charger is plugged and the level first reaches 100%, one slow
green ripple travels from the middle out. The idle layer then becomes the
current weather from Open-Meteo (no API key): cold temperatures tint it
blue, warm ones orange, rain adds a slow flicker and a thunderstorm gets a
brief yellow/white flash. The location is found by keyless IP geolocation
once a day, or set `weather.latitude`/`weather.longitude`; the last good
reading survives a network failure. This tint is used only while plugged at
100%; unplugging returns to the battery bar.

CPU heat is always the left end and GPU heat is always the right end,
independently, and both can breathe red at once. A fan change of at least
`events.fan_delta` RPM sends one purple wave; gradual ramps count too, so a
fan climbing 20 RPM every second reaches the threshold and sends one wave.
Each fan is reported separately, so the wave direction follows the side
that changed. A wave hides the layers underneath while it travels: the
keyboard goes dark, the band sweeps across, and the battery bar, typing
glow and heat resume when the wave expires.

Wi-Fi never shows a strength percentage. Joining a network, leaving it, or
switching to a different SSID sends one yellow wave; the radio being turned
on or off is not treated as a network event. The daemon reads association
with `iw`, not a signal meter.

### Ambient-keys coexistence

The separate `ambient-keys` mimic (`lightOn`) and the dashboard write the
same hardware attribute. They now share a 0.6 s lease in
`$XDG_RUNTIME_DIR/kbd-dashboard/keyboard.lease` instead of refusing to run
together. The mimic owns the keyboard at idle. A notification wave,
fan/charger edge, low battery or hot end claims a higher-priority lease and
takes over; when it ends the dashboard drops its lease and the mimic
repaints the screen colour. `lightOff` stops the mimic only, so the
dashboard's idle layer returns within a second without restarting it: the
blue battery bar, or the weather tint after a full charge.

## Quick start

```bash
# from this project's directory
./kbd-dashboard selftest                      # colour, layers, hook and server checks
./kbd-dashboard doctor                        # what this machine can do
./kbd-dashboard run --dry-run                 # a whole dashboard in the log
./kbd-dashboard run                           # the real keyboard
```

For a copy-pasteable end-to-end test sheet, including the mock journal lines
for sudo and face results, see [MANUAL_TESTING.md](MANUAL_TESTING.md).

There is **no screen-sharing dialog** and no portal permission step. The
default base is a dim blue, so the idle keyboard reads as a blue battery
bar; the keyboard changes when a status threshold, event, alert or typing
heat adds a colour. Set `color.base` to `#000000` if you want it dark at
idle.

Stop with `Ctrl+C`. The keyboard is restored to whatever state it was in
before `kbd-dashboard` started (disable with `output.restore = false`). The
event socket is at `/tmp/kbd.sock`, the status endpoint is at
<http://127.0.0.1:8780/>, and the status page is at
<http://127.0.0.1:8780/ui>.

## Commands

| Command | What it does |
| --- | --- |
| `./kbd-dashboard run [--dry-run] [--fps N] [--brightness N] [--mode battery] [--socket PATH] [--no-http] [--duration N]` | the daemon |
| `./kbd-dashboard mode [battery\|next] [--socket PATH]` | keep the live keyboard on battery |
| `./kbd-dashboard event NAME [ARGS…] [--socket PATH]` | send one event |
| `./kbd-dashboard water` | record a drink and reset the reminder |
| `./kbd-dashboard status [--json] [--socket PATH]` | what the daemon is showing |
| `./kbd-dashboard zones COLOURS [--brightness N] [--off] [--restore] [--dry-run]` | static zone colours; stop the daemon first (single-writer lock) |
| `./kbd-dashboard doctor` | hardware, sensors, daemon, service and hooks report |
| `./kbd-dashboard selftest` | offline checks; no hardware or screen access |
| `./kbd-dashboard config [--write]` | print or write the configuration |
| `./kbd-dashboard install-hooks [--apply] [--remove] [--shell bash\|zsh\|both]` | long-command feedback and the red sudo/rm guard for your shell |
| `./kbd-dashboard install-service [--apply] [--start] [--remove]` | the systemd user unit |
| `./kbd-dashboard watch-voice [--log PATH] [--from-start] [--print]` | turn the voice assistant's log into voice states |

## Events

The daemon listens on a Unix socket. Every line is one event; the reply is
one JSON line, so `nc` shows it:

```bash
printf 'event build_done success\n' | nc -U /tmp/kbd.sock
./kbd-dashboard event command_finished failure 42
./kbd-dashboard event notification telegram
./kbd-dashboard event voice listening
./kbd-dashboard event flash '#ff8800'
./kbd-dashboard water
```

A command's raw shell status is accepted too: `0` is a success and any
other status (`2` from `make`, `127` from a missing command, `130` from
Ctrl+C) is a failure, so the installed hook can send `$?` unchanged.

The same events are available over loopback HTTP for local scripts and
webhooks that cannot speak Unix sockets. It is a loopback API, not a browser
API: there is no CORS and a page on another origin cannot call it directly.

```bash
curl -s 127.0.0.1:8780/status
curl -s -X POST 127.0.0.1:8780/event -d 'event build_done success'
curl -s -X POST '127.0.0.1:8780/event/notification?arg=telegram'
curl -s -X POST 127.0.0.1:8780/mode -d 'battery'
curl -s 127.0.0.1:8780/ui
curl -s -X POST 127.0.0.1:8780/event -H 'Content-Type: application/json' \
     -d '{"event": "voice", "args": ["speaking"]}'
```

| Event | Effect | Priority |
| --- | --- | --- |
| `command_finished` / `build_done` / `command` `success` `[seconds]` | yellow wave, then red wave | 50 |
| the same with `failure`, or any non-zero exit status | yellow wave, then red wave | 50 |
| `notification [app]` | yellow wave, then red wave | 60 |
| `wifi_change connected\|disconnected [ssid]` | one yellow wave | 55 |
| `mode [battery\|next]` | keep the whole keyboard on battery | — |
| `charger_plugged` | one green wave sweeping left → right | 55 |
| `charger_unplugged` | one blue wave sweeping right → left | 55 |
| `fan_change [left\|right] [rpm]` | one purple wave in that direction | 55 |
| `water_due` | yellow wave, then red wave | 50 |
| `danger [rm\|rmdir\|sudo]` | all four zones blink red three times slowly (about 2.2 s) | 85 |
| `face scanning` | an exclusive white chase across the zones | 78 |
| `face success` | one green wave | 80 |
| `face failure` | two slow red bursts (about 1.3 s) | 80 |
| `charge_complete` | one slow green ripple from the middle out | 65 |
| `charge_full` / `facelock` / `sudo` | aliases for `charge_complete` / `face` / `danger` | — |
| `flash [#rrggbb]` | two flashes across all zones | 70 |
| `voice listening` | white breathing pulse | 30 |
| `voice thinking` | purple chase across the zones | 30 |
| `voice speaking` | blue-violet wave on a dark keyboard | 30 |
| `voice idle` | clears any voice animation | — |
| `water_drank` / `water` | resets the water reminder | — |

Events are temporary and expire; the manager keeps at most `events.queue`
waiting, plays the highest priority first and preempts a lower priority
event with a higher one. A notification therefore interrupts a build wave.
Repeated notifications are throttled by `notifications.min_gap`.

The persistent layers are the battery bar, the weather tint while plugged at
100% after a full charge, and the on-battery below-10% bright-blue
breathing; CPU/GPU heat can breathe red over them. Wi-Fi connection, fan
speed, charger, command completion, desktop notification and water reminders
are all waves that expire back to the current idle layer. The assistant's
speaking wave hides it too; `voice idle` brings it back.

### Long commands: the shell hook

```bash
./kbd-dashboard install-hooks              # print the block, write nothing
./kbd-dashboard install-hooks --apply      # install it in ~/.bashrc
./kbd-dashboard install-hooks --apply --shell both
./kbd-dashboard install-hooks --remove
```

The hook measures only the command, not the time you spent typing it. Bash
has no `preexec`, so the block uses a `DEBUG` trap to mark a command's
start and `PROMPT_COMMAND` to measure it; zsh uses its `preexec`/`precmd`
hooks. The block is prepended to `PROMPT_COMMAND`, before any existing
prompt hook, so it reads the command's `$?` rather than another hook's
status. It is also appended after the existing hooks as a reset, so the
`DEBUG` trap starts timing at your command, not at the prompt hook; time
spent at the prompt is not counted. The mark ignores `__kbd_dashboard_done`
and the reset themselves; otherwise a prompt hook would set the start time
and every command would look instant. A command that took at least
`events.slow_seconds` (10 s by default, baked into the installed block) is
sent as `event command_finished <status> <seconds>`. The raw exit status is
still sent, and every long command draws the same yellow wave followed by
red; the status is no longer colour-coded.

The hook uses `nc -U` when it exists and the launcher otherwise; it runs in
the background in a subshell, so your prompt never waits and bash does not
print a `Done` notice for it. Open a new shell, or `source ~/.bashrc`,
after installing; the block upgrades an older install in place. If another program already owns a `DEBUG` trap, the hook does
not steal it: both long-command timing and the rm/sudo pre-check are
skipped in that shell rather than breaking the other tool; the journal
watcher still covers sudo. Re-run `install-hooks --apply` after changing
`events.slow_seconds`, because the threshold is written into the block.

### Sudo, recursive delete and face unlock

The installed shell hook blinks red on all four zones before a command that
starts with `sudo`, an `rm` carrying `-r`/`-R`/`-d`/`--recursive`/`--dir`,
or `rmdir`. Absolute paths (`/usr/bin/sudo`, `/bin/rm`) are matched by
their basename too. The guard reads the first word of each command segment,
so removals hidden in wrappers (`env rm`, `xargs rm`), scripts, or a file
manager are not seen; sudo from those is still covered by the journal
watcher.
The journal watcher does the same for every sudo invocation, including from
another terminal, a script or a GUI prompt, so it covers more than the
interactive shell. Each danger warning is three slow red bursts (0.45 s on,
0.40 s off; about 2.2 s total); repeated sudo blinks are throttled to one
per 2.5 s.

Face feedback hooks into `face-unlock`: `test` and `enroll` send a white
chase while the camera scans, a green wave on success and two slow red
bursts on failure. Howdy's PAM module does not log the moment a scan starts,
so a real login gets the green/red outcome from the journal but not the
white chase; the CLI gets all three. If the dashboard is not running the
helper is silent and authentication is unaffected.

### Desktop notifications

`dbus-monitor --session` watches `org.freedesktop.Notifications.Notify`
method calls. The watcher reads the app name (or the icon name when the app
is empty) for the log and status, then sends the same wave for every app:

Every desktop notification uses the same yellow wave followed by red; the
app name is logged and shown in status, but it no longer chooses a colour.
Set `notifications.enabled = false` to turn the watcher off while keeping
manual `event notification …` working.

To check the watcher without showing a real notification, send a fake
`Notify` call to the bus daemon; it is visible to `dbus-monitor` (the reply
is an error, which is expected):

```bash
dbus-send --session --print-reply --dest=org.freedesktop.DBus \
  /org/freedesktop/Notifications \
  org.freedesktop.Notifications.Notify \
  string:test uint32:0 string: string:hello string:body \
  array:string: dict:string:string: int32:-1
```

### Battery and water

`psutil.sensors_battery()` reports the level and whether the charger is
plugged. The bar is blue in every battery state; charging is shown in
`status` and by the green plug-in wave, not by a green bar. On battery,
strictly below `status.battery_low` (10%) the whole keyboard slowly breathes bright blue after one yellow/red notification wave;
plugging the charger in stops the breathing at once and the blue bar comes
back, even at 9%. At 10% and above
the normal bar is shown. CPU/GPU heat has
precedence over the low-battery layer and keeps the hot side red. A
connection edge produces the quick green `charger_plugged` band sweeping
left to right, and unplugging produces a blue `charger_unplugged` band
sweeping right to left; the battery bar resumes afterwards. No sudo, no
ACPI parsing.

Wi-Fi is read with `iw` as an associated/not-associated state and an SSID,
not as a signal percentage. Joining or leaving a network sends one yellow
wave; switching SSID also sends it. Turning the radio on or off is not
reported as a network connection.

The water reminder keeps `last_drink` in
`~/.local/state/kbd-dashboard/state.json`. After `water.interval` minutes
(45 by default) it uses the same yellow-then-red notification wave, then
the battery bar resumes. Reset it:

```bash
./kbd-dashboard water
curl -s -X POST 127.0.0.1:8780/event/water_drank
```

The timer survives daemon restarts; if the daemon is not running,
`./kbd-dashboard water` still updates the state file, and the next run knows
about it. The sibling water-bottle-tracker is a Cloudflare app, so it cannot
reach this machine's loopback endpoint directly. Trigger one of these calls
from a local helper or Shortcut, or run `kbd-dashboard water` by hand; a
remote browser cannot use the loopback HTTP endpoint (no CORS).

### Voice assistant

The sibling `voice-assistant` (`nec`) writes one block per utterance to
`~/.local/share/voice-assistant/conversation.log`:

```text
HEARD  "necro, goodbye"
COMMAND "goodbye" tools=...
ANSWER "Goodbye."  (heard 2.1s, thought 0.0s, spoke 3.6s)
```

`./kbd-dashboard watch-voice` follows that file and sends `voice thinking`
on `HEARD`/`COMMAND`, `voice speaking` on `ANSWER`, and `voice idle` after
the logged speaking time plus a short grace. Ignored hearsay (no wake word)
never lights the keyboard. The speaking wave hides the battery bar while it
lasts; `voice idle` clears it and the bar resumes. Nothing in the assistant
is modified, and no audio or text is stored.

```bash
./kbd-dashboard watch-voice              # in the running daemon's session
./kbd-dashboard watch-voice --print      # see the states, send nothing
./kbd-dashboard watch-voice --from-start # replay the current log once
```

Run it in its own terminal, or as a transient user unit:

```bash
systemd-run --user --unit=kbd-voice-watch --collect \
  /home/sunil/necro/kbd-dashboard/kbd-dashboard watch-voice
```

### Typing speed as heat

The bonus: faster typing makes the keyboard glow warmer, and it cools down
when you stop. The counter reads the built-in keyboard's
`/dev/input/event4` directly. 8 keys per second is full heat by default;
the glow is capped at alpha 0.4, so it tints rather than repaints. It needs
no per-key lighting and no `evdev` package.

The device is readable here because the node belongs to your user. On
another machine, add a udev rule or your user to the `input` group; `doctor`
says exactly what is missing. Typing heat can be set to `enabled = false`.

## How a frame is composed

```text
static base colour ──────┐
typing heat (evdev)     ─┤
battery / weather idle  ─┼─▶ layers ─▶ fader ─▶ waves ─▶ 4 colours @30 fps
CPU left / GPU right    ─┤                (glide)  (hide bar)     │
command / notification  ─┘                                      ▼
                                                    per_zone_mode sysfs
```

The base is a constant colour, not a screen sample. The battery bar is the
idle layer; on battery strictly below 10% a yellow/red wave fires once and
then it becomes a whole-keyboard bright-blue breath. CPU/GPU heat overlays the ends, then a Wi-Fi, fan,
charger, command, notification or water wave replaces the visible layers
while it travels: the keyboard goes dark, the wave sweeps, and the idle
layer resumes untouched when the wave expires. When ambient-keys is running,
it owns this whole stack at idle through the shared lease; the dashboard then
composites only a wave or a hot end over the mimic's last frame.

* **Fades.** Below the events, each channel follows its target with a time
  constant (0.18 s brightening, 0.55 s darkening), so a colour change and a
  temperature crossing glide instead of snapping. At 30 fps that is a real
  time constant, not a per-frame magic number.
* **Crisp events.** The animated events are already smooth curves, so they
  are composited after the fader; a sweep or a double flash stays sharp.
  Waves are exclusive: while one travels the layers underneath are hidden,
  so the previous light is gone and only the wave is on the keyboard.
* **Writes.** The compositor runs at 30 fps, but hardware writes are capped
  at 24/s and deduplicated by `color.min_delta`; a still keyboard costs one
  keepalive write every 3 s. A write error backs off (up to 30 s) instead of
  killing the dashboard; a missing keyboard at startup is a real error.
* **One dashboard, shared keyboard.** A lock file in
  `~/.local/state/kbd-dashboard/` stops a second dashboard. `ambient-keys`
  is not a conflict: a short lease in the runtime directory decides which
  process writes each frame, the dashboard yields to the mimic at idle and
  preempts it for alerts and heat, and a crashed writer's lease expires in
  0.6 s. The one-shot `zones` command uses the dashboard lock, so stop the
  daemon before using it.
* **One brightness.** The hardware brightness is fixed by
  `color.brightness`; load and pulses are encoded in the zone colours.

## Configuration

```bash
./kbd-dashboard config --write     # ~/.config/kbd-dashboard/config.toml
./kbd-dashboard config             # print the effective values
```

Every key is documented in [`config.example.toml`](config.example.toml),
including the absence of any screen-capture setting. The ones worth touching:

| Setting | Default | Why |
| --- | --- | --- |
| `color.base` | `#0a2140` | steady dim blue base, so the idle bar reads blue; set `#000000` for dark |
| `color.brightness` | `100` | the firmware level; per-zone intensity lives in the colours |
| `color.keepalive` | `3` | how often an unchanged frame is re-asserted |
| `status.cpu_hot` / `gpu_hot` | `85` / `83` | breathe red on the left / right end |
| `status.battery_low` | `10` | on battery below it the keyboard breathes bright blue; plugging in stops it |
| `status.mode` | `battery` | the only display layer; Wi-Fi strength is gone |
| `events.slow_seconds` | `10` | the long-command threshold (reinstall the hook after changing) |
| `events.queue` | `8` | queued temporary animations |
| `notifications.min_gap` | `2` | notifications cannot strobe the keyboard |
| `events.fan_delta` | `120` | accumulated fan RPM change for one purple wave |
| `water.interval` | `45` | minutes between water reminders |
| `typing.heat` | `0.4` | maximum warmth of the typing glow |
| `weather.refresh_seconds` | `900` | how often Open-Meteo is asked again |
| `weather.latitude` / `longitude` | `0` / `0` | set both to skip IP geolocation |
| `watch.enabled` | `true` | journal feedback for sudo and Howdy results |
| `watch.face_timeout` | `12` | how long the white chase runs without a result |
| `dashboard.fps` | `30` | composite rate; hardware writes are capped separately |

## Autostart

```bash
./kbd-dashboard install-service --apply --start
systemctl --user status kbd-dashboard
journalctl --user -u kbd-dashboard -f
```

The unit runs after `graphical-session.target` and restarts on failure with
a finite retry budget (10 starts per 10 minutes). It does not request screen
access, so it starts without a portal dialog. A second `kbd-dashboard`
exits with status 6 and stays stopped instead of looping. `ambient-keys` is
not a conflict: both units can be enabled, the runtime lease decides which
process writes each frame, and the dashboard yields at idle and takes over
for alerts. Only stop the daemon for the one-shot `zones` command. The unit
is only written with `--apply`; without it the unit is printed. Remove it
with `install-service --remove`.

## Troubleshooting

| Symptom | Check and fix |
| --- | --- |
| `no write permission on …/per_zone_mode` | Your user is not in the attribute's group: `sudo usermod -aG linuwu_sense $USER`, then log out and in. `doctor` prints the exact group. |
| `the Acer four-zone keyboard interface was not found` | `linuwu_sense` is not loaded, or the model is not four-zone. `doctor` shows the module and the path. |
| Keyboard is dark | Check `./kbd-dashboard status` for the battery bar; for a hardware check stop the daemon, then use `./kbd-dashboard zones 7aff3b --restore`. |
| Keyboard flickers or blinks continuously | Another program is writing the same keyboard. `./kbd-dashboard status` shows the lease owner and the running `ambient-keys`; stop the non-cooperating writer or restart the service. |
| Colours look washed out | Raise `color.brightness`, or choose a brighter `color.base`. |
| Typing glow never appears | `doctor` says whether `/dev/input/event4` is readable; fix the permission or set `typing.enabled = false`. |
| Notifications never wave | `doctor` shows `dbus-monitor`; check with the fake `dbus-send` above. A locked screen may not deliver notifications to the session. |
| `a kbd-dashboard is already answering on …` | Another daemon owns the socket. Stop it or pass `--socket` / change `dashboard.socket`. |
| `cannot listen on 127.0.0.1:8780` | The HTTP port is taken; change `dashboard.http_port` or run `--no-http`. |
| The hook does nothing | Open a new shell; check the daemon is running; bash needs `EPOCHREALTIME` (bash 5). Reinstall with `./kbd-dashboard install-hooks --apply` after changing `events.slow_seconds`; commands shorter than 10 s are intentionally ignored. |
| The water reminder keeps waving | It waves once when due. `./kbd-dashboard water` (or the HTTP event) resets the timer; state is in `~/.local/state/kbd-dashboard/state.json`. |
| Daemon starts but no frame | `./kbd-dashboard status` shows the base, sensors and writes; `doctor` covers the rest. |

## Limits

* Four zones, one hardware brightness. Per-zone brightness is encoded in
  the colour, and the firmware's per-zone effects (`four_zone_mode`) would
  fight this writer; `per_zone_mode` is used instead.
* **No screen capture.** The base is static; it cannot follow a video or the
  desktop. This is intentional: the daemon never requests screen sharing.
* There is one battery bar and no Wi-Fi strength bar. A hot CPU turns the
  left end red and a hot GPU turns the right end red; on battery strictly
  below 10% a wave fires and the whole keyboard breathes bright blue, with
  heat keeping its side red, and plugging in stops the breathing. Wi-Fi only reports
  association changes as a yellow wave.
* The notification watcher depends on `dbus-monitor` and the session bus. It
  observes method calls, is best-effort, and cannot see notifications from a
  different user's session.
* Network rates are read from the interface that owns the IPv4 default
  route; VPN traffic can count twice.
* The GPU is polled through `nvidia-smi` every 1.8 s; `pynvml` is not
  required.
* Typing heat reads the keyboard's input node directly and is off when the
  node is not readable. It is a glow, not per-key lighting.
* The event socket is local, 0600 and unauthenticated: anything that can
  write it can send an event. The HTTP endpoint listens on 127.0.0.1 only;
  do not expose it to a network.
* The output lock stops two kbd-dashboard processes; a 0.6 s runtime lease
  coordinates the dashboard with ambient-keys. Neither can stop an
  unrelated program from writing `per_zone_mode` directly; the shared
  keyboard is only as orderly as the cooperative programs on the machine.
* One machine, one user service; `doctor` is the source of truth for what
  is actually available.
