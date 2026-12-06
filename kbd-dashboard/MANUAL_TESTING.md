# Manual test sheet

Everything below is meant to be pasted into your **interactive shell**. Run it
from the three project directories; no command here needs to be run by the
assistant.

```bash
KD=~/necro/kbd-dashboard
AK=~/necro/ambient-keys
FU=~/necro/face-unlock
```

The dashboard service should be active for the live tests:

```bash
systemctl --user start kbd-dashboard
cd "$KD"
./kbd-dashboard status
```

`lightOn` and `lightOff` are your aliases for
`systemctl --user start|stop ambient-keys`. If the aliases are not loaded in
the current shell, use the `systemctl` commands shown instead.

**The red danger blink is deliberately slow now:** three 0.45 s red bursts
with 0.40 s gaps, about **2.15 s** in total. Watch for that timing in the
danger tests.

## 0. Health, configuration and logs

```bash
cd "$KD"
./kbd-dashboard --version
./kbd-dashboard selftest
./kbd-dashboard doctor
./kbd-dashboard status
./kbd-dashboard status --json | python3 -m json.tool | head -60
./kbd-dashboard config
systemctl --user status kbd-dashboard --no-pager
journalctl --user -u kbd-dashboard -n 50 --no-pager
curl -s 127.0.0.1:8780/status | python3 -m json.tool | head -30
curl -s 127.0.0.1:8780/ui | head -5
```

Expected: `selftest` ends with “all checks passed”, `doctor` ends with “the
essentials are present”, `status` shows `active` and a blue battery bar, and
the two `curl` commands return JSON and the small HTML control page.

If `doctor` reports a problem, fix that before testing events.

## 1. Idle battery, charging and low battery

### Blue battery bar and charger waves

Watch the keyboard while you plug and unplug the charger. The idle bar should
be blue (not green while charging). Unplugging gives a blue wave right to
left; plugging in gives a green wave left to right, then the blue bar.

```bash
cd "$KD"
./kbd-dashboard status | grep -E 'battery|frame'
```

Visual test without moving the cable:

```bash
./kbd-dashboard event charger_unplugged   # blue wave, right to left
sleep 4
./kbd-dashboard event charger_plugged     # green wave, left to right
sleep 4
./kbd-dashboard status
```

### Low battery (real condition)

The low-battery layer only exists while the laptop is **on battery** and the
charge is **strictly below 10%**. Below 10% you get one yellow/red wave, then
the whole keyboard slowly breathes bright blue. Plugging the charger in stops
the breathing and restores the blue bar.

```bash
cd "$KD"
./kbd-dashboard status | grep -E 'battery|frame|alert'
```

If the battery is not below 10%, the low-battery animation is covered by
`./kbd-dashboard selftest`; waiting for a real low battery is the only way to
see it with real sensors.

Optional threshold test while **unplugged**. It runs a second, temporary
daemon from a copy of your config, so your installed config and service are
never edited. The temporary threshold is `100.0`, above any partial charge,
so it fires now; at a full 100% it cannot fire, because the low layer is
strictly below the threshold. Stop the service and the mimic first, then
Ctrl+C the temporary daemon after the wave and breath. A shell trap restarts
the service and removes the temporary config even if the daemon exits early
or the terminal closes.

```bash
cd "$KD"
lightOff                              # or: systemctl --user stop ambient-keys
systemctl --user stop kbd-dashboard
(
  trap 'systemctl --user start kbd-dashboard; rm -f /tmp/kbd-low.toml' EXIT INT TERM HUP
  ./kbd-dashboard config > /tmp/kbd-low.toml
  sed -i 's/^battery_low = .*/battery_low = 100.0/' /tmp/kbd-low.toml
  # unplug the charger now, then:
  ./kbd-dashboard --config /tmp/kbd-low.toml run
  # Expected: one yellow/red wave, then the bright-blue breath.
  # Press Ctrl+C; the trap starts the service and removes the temp config.
)
./kbd-dashboard status
```

Your installed config is untouched; the temporary `/tmp/kbd-low.toml` is
removed. This test needs the laptop on battery; while the charger is plugged
in the low-battery layer is off by design.

## 2. Every event animation

These are visual-only events; none of them deletes anything or changes a
system setting. Wait for each animation before sending the next one (the
`sleep`s below do that).

```bash
cd "$KD"

# notification: yellow wave then red wave
./kbd-dashboard event notification "manual test"
sleep 4

# command success / failure, including a raw non-zero shell status
./kbd-dashboard event command_finished success 12
sleep 4
./kbd-dashboard event command_finished failure 3
sleep 4
./kbd-dashboard event command_finished 2 1
sleep 4

# Wi-Fi joined / left: one yellow wave
./kbd-dashboard event wifi_change connected TestNet
sleep 4
./kbd-dashboard event wifi_change disconnected
sleep 4

# Fan speed change: purple wave in the fan's direction
./kbd-dashboard event fan_change left 4200
sleep 4
./kbd-dashboard event fan_change right 3000
sleep 4

# charger waves
./kbd-dashboard event charger_plugged
sleep 4
./kbd-dashboard event charger_unplugged
sleep 4

# water reminder: yellow wave then red wave
./kbd-dashboard event water_due
sleep 4
# the only display mode:
./kbd-dashboard mode battery

# danger: three SLOW red bursts, about 2.15 s
./kbd-dashboard event danger manual
sleep 4

# face lock: white chase, green success, two slow red bursts on failure
./kbd-dashboard event face scanning
sleep 3
./kbd-dashboard event face success
sleep 4
./kbd-dashboard event face failure
sleep 3
./kbd-dashboard event face idle

# full-charge green ripple (visual only; does not fake battery state)
./kbd-dashboard event charge_complete
sleep 4

# two flashes in a colour
./kbd-dashboard event flash '#ff8800'
sleep 3

# voice assistant states
./kbd-dashboard event voice listening
sleep 3
./kbd-dashboard event voice thinking
sleep 3
./kbd-dashboard event voice speaking
sleep 3
./kbd-dashboard event voice idle
```

The event table in `README.md` is the reference for every alias and priority.
Useful aliases: `build_done`, `sudo`, `facelock`, `charge_full`, `notify`.

### Water reminder reset (optional; changes state)

`water` records a drink and resets the 45-minute reminder. It is the same as
`event water_drank`; it is separate from the visual `water_due` wave above.

```bash
cd "$KD"
./kbd-dashboard water
./kbd-dashboard status | grep -i water
```

Expected: the status changes from `due now` to `next in 45 min` (or close)
and the breathing/water layer clears. The command also works when the daemon
is stopped, by writing the drink time locally for the next run.

### Voice log watcher (optional)

`watch-voice` turns the voice assistant's conversation log into the same
voice states as the manual events:

```bash
cd "$KD"
./kbd-dashboard watch-voice --print      # print states, send nothing
# or send them to the keyboard:
./kbd-dashboard watch-voice
```

Expected: `HEARD` -> thinking, `ANSWER` -> speaking, then idle; Ctrl+C to
stop. Without the assistant log it exits with a clear error and does not
affect the dashboard. The manual `event voice ...` block above is the
no-assistant test.

### Real desktop notifications, typing heat and Wi-Fi

These exercise the sensor/watcher paths, not just the event parser.

```bash
cd "$KD"

# A real desktop notification (a notification bubble will appear):
notify-send "kbd-dashboard test" "desktop notification path"
sleep 4

# If notify-send is unavailable, the fake Notify call from the README:
dbus-send --session --print-reply --dest=org.freedesktop.DBus \
  /org/freedesktop/Notifications \
  org.freedesktop.Notifications.Notify \
  string:test uint32:0 string: string:hello string:body \
  array:string: dict:string:string: int32:-1
# The fake call's reply is an error, which is expected; dbus-monitor sees it.
sleep 4

# The watcher state and the last app it saw:
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["notifications"])'
```

Typing heat is a warm glow driven by your actual key presses. Type quickly
in a terminal or editor for 10–15 seconds while watching the keyboard, then
check the counter:

```bash
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["typing"])'
```

If the heat never moves, `./kbd-dashboard doctor` shows whether the input
device is readable; the config has `[typing]` to change the device.

Wi-Fi association is read with `iw`, not from the event socket. This brief
disconnect is optional and will interrupt network traffic; use the desktop
Wi-Fi menu if you prefer:

```bash
nmcli radio wifi off
sleep 3
nmcli radio wifi on
sleep 3
./kbd-dashboard status | grep -i wifi
```

Expected: one yellow wave on losing the association and one on returning.

### HTTP and socket

The same events over the loopback endpoint:

```bash
curl -s 127.0.0.1:8780/status
curl -s -X POST 127.0.0.1:8780/event -d 'event notification http-test'
curl -s -X POST '127.0.0.1:8780/event/face?arg=scanning'
curl -s -X POST 127.0.0.1:8780/event -H 'Content-Type: application/json' \
     -d '{"event": "voice", "args": ["speaking"]}'
curl -s -X POST 127.0.0.1:8780/mode -d 'battery'
```

Raw Unix socket:

```bash
printf 'event notification socket-test\n' | nc -U /tmp/kbd.sock
```

## 3. The shell hook and real danger triggers

Install / refresh the hook, then **open a new terminal** or source the rc:

```bash
cd "$KD"
./kbd-dashboard install-hooks
./kbd-dashboard install-hooks --apply
# in an interactive shell:
source ~/.bashrc
```

Check the trap after sourcing:

```bash
trap -p DEBUG
```

If it prints `__kbd_dashboard_mark`, the dashboard guard is active. If it
prints a different handler (or nothing), another tool already owned the bash
`DEBUG` trap and the block skipped both the timing and the `rm` guard; the
journal watcher still covers sudo, and you should test the `rm` guard in a
fresh shell that does not load the other tool.

Long command (10 s or more): yellow/red command wave.

```bash
sleep 11
```

Long command that fails: same wave, with the failure status.

```bash
bash -c 'sleep 11; exit 2'
```

Recursive delete of a **temporary** directory: slow red danger before the
command runs.

```bash
mkdir -p /tmp/kbd-danger-test
rm -r /tmp/kbd-danger-test
```

`rmdir` is also a danger; a plain file `rm` is not:

```bash
mkdir -p /tmp/kbd-danger-test-empty
rmdir /tmp/kbd-danger-test-empty
touch /tmp/kbd-danger-file
rm /tmp/kbd-danger-file
```

Absolute paths are matched too:

```bash
mkdir -p /tmp/kbd-danger-test
/bin/rm -r /tmp/kbd-danger-test
```

Every sudo invocation from any terminal or GUI is also caught by the journal
watcher, not only by the shell hook. Run this yourself (it asks for your
password), then watch the slow red blink:

```bash
sudo true
```

The blink is throttled to one per 2.5 s, so a rapid burst of sudo commands
does not produce an unreadable strobe.

## 4. Journal watcher: sudo and face results without logging out

These synthetic `logger` lines exercise the same parser as real sudo and
Howdy entries. They do **not** run sudo, unlock anything, or change PAM. They
are tagged `kbd-manual-test` so they are easy to recognise in the journal.

```bash
# face success: green wave
logger -t kbd-manual-test -p auth.info 'pam_howdy(gdm-password:auth): Login approved'
sleep 4

# face failure: two slow red bursts
logger -t kbd-manual-test -p auth.info 'pam_howdy(sudo:auth): Failure, timeout reached'
sleep 4

# sudo danger: slow red three-burst blink
logger -t kbd-manual-test -p auth.info 'sunil: Executing command [USER=root] [COMMAND=/usr/bin/true]'
sleep 4
```

Verify that the lines reached the journal and the watcher:

```bash
cd "$KD"
journalctl --user -u kbd-dashboard -n 30 --no-pager | grep -Ei 'face|danger|journal'
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["watch"])'
```

## 5. Full charge and the weather idle

This is the one test that cannot be faked: the weather idle starts only when
the battery is **at least 99.5% and the charger is plugged in**, after crossing
100%. Let it charge and watch:

```bash
cd "$KD"
watch -n 5 './kbd-dashboard status'
# exact weather object, in another terminal:
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["sensors"]["battery"], d["sensors"]["plugged"], d["weather"]["idle"], d["weather"]["current"])'
```

When it reaches full charge, the log and status show the single green ripple
and the weather idle:

```bash
journalctl --user -u kbd-dashboard -n 100 --no-pager | grep -Ei 'charge|weather|ripple'
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print("weather", d["weather"]); print("frame", d["frame"])'
cat ~/.local/state/kbd-dashboard/weather.json 2>/dev/null | python3 -m json.tool
```

Expected: the green ripple goes from the middle to the ends, then the idle
colour is the Open-Meteo tint. The tint is blue for cold, orange for warm,
flickers slowly in rain, and a thunderstorm queues a brief yellow/white flash.
The current Open-Meteo reading is whatever your location reports; rain and
thunder cannot be forced from the keyboard. The offline selftest covers the
four tint renderings and the cached fallback.

To test the weather fetch itself, disconnect the network, wait for the next
refresh, and check that `weather.error` is set while the last good tint stays:

```bash
cd "$KD"
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["weather"])'
```

## 6. Heat and fans

CPU heat turns the left end red; GPU heat turns the right end red. A short
CPU load is the easiest heat test (no root):

```bash
cd "$KD"
pids=()
for i in 1 2 3 4; do yes > /dev/null & pids+=($!); done
sleep 20
kill "${pids[@]}" 2>/dev/null || true
unset pids
```

Watch the left zone redden; `status` shows the temperatures and the fan
change wave if the fan speed jumps. A GPU load (for example a game or a
video render) is the only way to heat the right end.

Fan waves without heat:

```bash
./kbd-dashboard event fan_change left 4200
sleep 4
./kbd-dashboard event fan_change right 3000
```

## 7. Ambient coexistence

First check the mimic on its own:

```bash
cd "$AK"
./ambient-keys selftest
./ambient-keys doctor
./ambient-keys run --source demo --dry-run   # no hardware; Ctrl+C to stop
```

`ambient-keys doctor` exits 1 while the mimic is installed but intentionally
stopped; it prints `ambient-keys.service is installed but disabled and not
running`. That is the service check, not a hardware failure. `lightOn` starts
it, and the hardware rows above that line are the real capability report.

To see the demo colours on the keyboard, stop the ambient service first if it
is running, then run the demo and press Ctrl+C:

```bash
systemctl --user stop ambient-keys
cd "$AK"
./ambient-keys run --source demo
```

Now the live service and the dashboard together:

```bash
cd "$KD"
lightOn                      # or: systemctl --user start ambient-keys
sleep 3
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["ambient"]); print(d["frame"])'
```

While the mimic owns the idle keyboard, send a dashboard alert:

```bash
./kbd-dashboard event notification ambient-test
sleep 5
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["ambient"]); print(d["frame"])'
```

Expected: the notification wave takes over; when it ends the screen mimic
repaints and resumes. Check the ambient control page and its on/off toggle:

```bash
curl -s 127.0.0.1:8778/ | head -5
ambient-keys toggle          # effect off, service still running
sleep 2
./kbd-dashboard status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["ambient"]); print(d["frame"])'
ambient-keys toggle          # effect back on
sleep 2
```

Open <http://127.0.0.1:8778/> for the **Brighter** / **Dimmer · off** /
**Turn off** buttons. Finally:

```bash
lightOff                     # or: systemctl --user stop ambient-keys
sleep 2
./kbd-dashboard status
```

Expected after `lightOff`: the dashboard is still active, its lease is
`kbd-dashboard` at priority 10, and the idle layer is back. The dashboard must
not stop or fail (the old bug).

If the first real `ambient-keys` run (not the demo) asks for screen sharing,
approve it once; the demo and `--dry-run` never ask.

## 8. Face lock

Check the face tool without changing PAM:

```bash
cd "$FU"
./face-unlock doctor
./face-unlock ir
./face-unlock status
./face-unlock selftest
```

`face-unlock doctor` exits 1 on this laptop by design: there is no IR camera,
and the root-only Howdy model files are reported as unknown. `./face-unlock
ir` explains the IR verdict; `status` may print a root-only note for the
models. This is the documented hardware result, not a setup failure.

The three keyboard states without opening the camera:

```bash
cd "$KD"
./kbd-dashboard event face scanning    # white chase
./kbd-dashboard event face success     # green wave
./kbd-dashboard event face failure     # two slow red bursts
./kbd-dashboard event face idle        # clear
```

With a camera and a Howdy enrolment, the real CLI test (asks for your
password / runs your normal PAM stack; it does not change the login stack):

```bash
cd "$FU"
sudo ./face-unlock test
```

Expected: white chase while the camera scans, green wave on success, two slow
red bursts on failure. `enroll` records face models and is not a routine
test:

```bash
sudo ./face-unlock enroll 3
```

A real GDM/polkit login gets the green/red result from the journal watcher,
but **not** the white scan-start chase: Howdy does not log the moment a scan
starts. The CLI `test`/`enroll` paths do get all three. This is the documented
limitation; adding the chase to a real login needs an opt-in root `pam_exec`
start signal.

## 9. Static zones (stop both writers first)

`zones` needs the single-writer output lock, and a running ambient mimic can
repaint over the static test. Stop the mimic **and** the service, test the
four zones, then start the service again:

```bash
lightOff                          # or: systemctl --user stop ambient-keys
systemctl --user stop kbd-dashboard
cd "$KD"

./kbd-dashboard zones --dry-run 7aff3b,ff0000,0000ff,8b2cff
./kbd-dashboard zones 7aff3b,ff0000,0000ff,8b2cff   # green red blue purple
./kbd-dashboard zones --brightness 25 ff8800        # all four orange, dim
./kbd-dashboard zones 7aff3b                        # all four green
./kbd-dashboard zones --off                         # dark
sleep 2
systemctl --user start kbd-dashboard
./kbd-dashboard status
```

`zones --restore` puts the previous colours back when it exits instead of
leaving the test colour on. Starting the dashboard restores its own bar. If
you want the mimic back afterwards, `lightOn`; it will replace the static test
colours with the screen colours.

The ambient keyboard's static test is the same idea, with the service and
dashboard stopped or paused:

```bash
systemctl --user stop ambient-keys kbd-dashboard
cd "$AK"
./ambient-keys zones 7aff3b
./ambient-keys zones ff0000,00ff00,0000ff,8b2cff
./ambient-keys zones off
systemctl --user start kbd-dashboard
```

## 10. Failure modes and final state

```bash
cd "$KD"

# no daemon: a clear error, not a traceback
systemctl --user stop kbd-dashboard
./kbd-dashboard event notification no-daemon
./kbd-dashboard status

# start it again
systemctl --user start kbd-dashboard
sleep 2
./kbd-dashboard status

# a second daemon refuses cleanly with exit 6
./kbd-dashboard run

# the journal watcher should be running without an error
./kbd-dashboard doctor
systemctl --user is-active kbd-dashboard ambient-keys
```

Expected: the stopped-daemon event prints “the daemon is not running” and
exits 1; the second `run` prints “output busy” and exits 6; the service's
`RestartPreventExitStatus=6` is only for that genuine second-daemon case and
must not be triggered by ambient-keys. Finish with:

```bash
systemctl --user start kbd-dashboard
lightOff                       # leave the mimic off, as it was
cd "$KD"
./kbd-dashboard status
journalctl --user -u kbd-dashboard -n 20 --no-pager | grep -Ei 'error|traceback' || true
rm -rf /tmp/kbd-danger-test /tmp/kbd-danger-file
```

If you ran the optional low-battery test, confirm that only the temporary
file was used:

```bash
test ! -e /tmp/kbd-low.toml && echo 'temporary low-battery config removed'
./kbd-dashboard config | grep '^battery_low'
```

The installed config was never edited; the second line shows your normal
threshold, normally `10` (it may be printed as `10` or `10.0`).
