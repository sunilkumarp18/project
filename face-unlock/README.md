# face-unlock

Windows Hello style face authentication on the **Acer Nitro 5 (AN515-57)**
running Ubuntu 26.04: look at the laptop, and `sudo`, the lock screen, the login
screen and polkit password dialogs open without typing anything.

The engine is [Howdy](https://github.com/boltgolt/howdy), a PAM module — which is
the whole trick. One module in one place, and face auth appears in every program
that asks for a password: `sudo`, `su`, GDM login, GNOME lock screen, software
centres, everything. There is no per-app anything.

This repository is the part Howdy does not give you: an honest audit of what
*this* laptop can do, a reproducible install for Ubuntu 26.04 where Howdy is not
packaged at all, and PAM wiring that is verified on a throwaway service before it
is allowed near your login.

```
$ ./face-unlock doctor
...
  fail  no IR camera     no monochrome pixel format and no IR emitter; formats offered: MJPG, YUYV
...
  warn  No IR camera: Howdy can only work in a lit room on this machine.
```

## What was actually found on this machine

`./face-unlock doctor` re-checks all of this on demand. At build time
(December 2026):

| Item | Value |
| --- | --- |
| Machine | Acer Nitro AN515-57 · board `Scala_TLS` · Ubuntu 26.04.1 LTS · kernel 7.0.0-44 |
| Session | Wayland (GNOME 50.1, GDM 50.3) |
| Camera | Quanta/SunplusIT `0408:a061` "HD User Facing" — **one colour UVC camera** |
| `/dev/video0` | capture node: `MJPG`, `YUYV` · `/dev/v4l/by-id/usb-SunplusIT_Inc_HD_User_Facing-video-index0` |
| `/dev/video1` | metadata node of the same camera, no capture formats |
| IR camera | **none**: no monochrome pixel format, no IR emitter LED, one UVC function |
| Howdy in apt | **not packaged for 26.04** (`apt-cache policy howdy` is empty) |
| Current Howdy | 3.0.2 — a C++ `pam_howdy.so` plus a Python CLI, not the old `pam_python.so` script |
| dlib | not in the archive; system pip is PEP 668 managed → built in a root venv |
| PAM | Ubuntu `pam-auth-update` with `common-auth` = `pam_unix` + `pam_sss` |
| Who uses `common-auth` | `sudo`, `gdm-password` (login *and* lock screen), polkit — all at once |

## The IR part, honestly

The brief for this project is IR face unlock that works in the dark. **This
laptop cannot do that.** Dark operation needs a camera that sees infrared, and
the Nitro 5 has a single ordinary RGB webcam:

* the only pixel formats it offers are `MJPG` and `YUYV` — no `GREY`, no `Y10`;
* `/sys/class/leds` has no IR emitter;
* the USB device exposes one video function (`0e01:00`, `0e02:00`) — a Windows
  Hello module advertises a second, monochrome one.

Howdy itself says it best: *use your built-in IR emitters and camera*. Without
an emitter you are doing visible-light face recognition, which means:

* it works in a normally lit room, and stops working when the lights go out;
* a photo of you is a more realistic attack than it is against an IR sensor,
  because IR plus a depth-ish model is harder to spoof than RGB.

`./face-unlock ir` prints this verdict for the current hardware, and the install
still goes ahead — face auth in daylight is genuinely useful, it just is not the
"works in the dark" version.

**To actually get the brief**, plug in any USB camera that exposes a mono node
(a Windows Hello module, e.g. the ELECOM/Dell/Lenovo Hello cams). Then:

```bash
./face-unlock ir                       # confirm a GREY/Y10 node appeared
sudo ./face-unlock install --apply     # re-run; device_path picks the IR node
```

Howdy has the knobs for those sensors — `pixel_format = Y10`,
`raw_black_level = 64` for OmniVision parts, `dark_threshold` for the flashing
emitter — all documented in `/etc/howdy/config.ini` after install.

## Quick start

```bash
./face-unlock doctor            # what this machine can and cannot do
./face-unlock ir                # camera formats and the IR verdict
./face-unlock install           # dry run: every command, in order, nothing changes

sudo ./face-unlock install --apply     # packages, dlib, Howdy, models, polkit fix
sudo ./face-unlock enroll 3            # record your face three times
sudo ./face-unlock test                # prove it on a throwaway PAM service
sudo ./face-unlock enable              # now wire it into every service
```

`doctor` exits 0 when face auth is live, 1 when something is still missing, and 2
when there is no camera at all.

## How the pieces fit

1. **Howdy 3.x** is built from source: meson compiles `pam_howdy.so`, and
   `-Dpython_path=/opt/howdy-venv/bin/python` points the module at the venv that
   has dlib. This is the step every guide for older Ubuntu gets wrong — with the
   system Python, the module imports fine at build time and dies at every login.
2. **dlib** is built inside `/opt/howdy-venv` (`--system-site-packages`, so apt's
   OpenCV and NumPy are reused). There is no `python3-dlib` package on 26.04 and
   no way to pip into the system Python.
3. **The three face models** (`dlib_face_recognition_resnet_model_v1`,
   `mmod_human_face_detector`, `shape_predictor_5_face_landmarks`) go to
   `/usr/share/dlib-data`.
4. **PAM** gets one profile, `/usr/share/pam-configs/howdy`, and
   `pam-auth-update --enable howdy` inserts it into `common-auth` for every
   service at once. That is the whole "plugs into everything" claim, and it is
   reversible with `--disable`.
5. **polkit** authenticates inside a systemd sandbox with `PrivateDevices=yes`,
   which hides `/dev/video*`. `/etc/systemd/system/polkit-agent-helper@.service.d/howdy.conf`
   turns that off for the auth helper only, so GUI password dialogs can see you.
6. **Keyboard feedback** is best effort: `face-unlock test` and `enroll` send
   `event face scanning` while the camera runs, then a green wave on success
   or a red double flash on failure to `kbd-dashboard` (set
   `KBD_DASHBOARD_SOCKET` if its socket is not `/tmp/kbd.sock`). Real PAM
   logins cannot send the white chase because Howdy does not log when a scan
   starts, but `kbd-dashboard` watches the journal for `pam_howdy(...): Login
   approved` and failures, so a login still gets the green/red result. If the
   dashboard is not running, the helper is silent and authentication is
   unaffected.

## Commands

| Command | What it does |
| --- | --- |
| `doctor` | audit machine, cameras, IR, Howdy, models, PAM, keyring caveat |
| `status` | one-line state summary |
| `ir` | per-device formats, stable paths, IR verdict and why |
| `install` | print the plan; `--apply` executes it (root) |
| `enroll [n]` | run `howdy add` n times (default 3) |
| `test` | `pamtester` against `/etc/pam.d/face-unlock-test`, which runs Howdy and then your normal stack |
| `enable` | write the profile and run `pam-auth-update --enable howdy` |
| `disable` | `pam-auth-update --disable howdy`; password auth only again |
| `restore` | put back the backed-up `/etc/pam.d/common-auth` |
| `liveness [status\|on\|off]` | require open eyes before a face count as you |
| `selftest` | 58 offline checks of the PAM text, config editing, IR heuristics, install plan |

`enable` backs up `common-auth` to `/var/backups/face-unlock/` first, and refuses
to finish (restoring the backup automatically) if `pam_unix` disappears from the
stack. Face auth can never become the only way in.

## Tuning, and why each value

Written by `install --apply`; edit `/etc/howdy/config.ini` and read the comments
there for the full list.

| Setting | Value | Why |
| --- | --- | --- |
| `device_path` | the camera's `/dev/v4l/by-id/...` path | `/dev/videoN` numbering moves between boots |
| `timeout` | `6` | laptop cameras need ~1 s to settle exposure; 4 s times out mid-detection |
| `certainty` | `3.5` (default) | lower is stricter; below ~2.5 you start rejecting yourself |
| `use_cnn` | `false` | much more accurate, needs a GPU to be usable in a 6 s window |
| `dark_threshold` | `60` (default) | raise it if dim frames are being thrown away |
| `abort_if_ssh` | `true` | no face prompts over SSH, ever |

Enroll three or more times, in the posture and at the distance you actually use,
and once with glasses if you wear them. One model is not enough: the field
reports for this exact stack show single-model distances of 0.41–0.47 against a
0.35 pass threshold, and three models fix it.

## Closed eyes (liveness)

Howdy matches a face; it does not check that you are awake. Out of the box a
closed-eyes pose — or a printed photo — is enough. `liveness` closes that hole
using Howdy's "rubberstamps" hook, which runs *after* a successful match and
can refuse the authentication.

```bash
sudo ./face-unlock liveness on      # one-time: ~64 MB model, stamp, rule
sudo ./face-unlock liveness         # status
sudo ./face-unlock liveness off     # back to plain matching
```

What `on` does:

1. Downloads dlib's 68-point landmark model to `/usr/share/dlib-data`. Howdy
   ships the 5-point model, which only locates eye corners — it cannot tell an
   open eye from a closed one.
2. Installs `eyes.py` into `/usr/lib/x86_64-linux-gnu/howdy/rubberstamps/`.
3. Enables rubberstamps and sets one rule:
   `eyes  5s  failsafe  ear_threshold=0.20`.

The stamp measures the **eye aspect ratio** — eyelid opening divided by eye
width — for both eyes and takes the lower one, so a wink does not pass. It
needs `min_frames` (default 3) consecutive frames with open eyes before it
confirms. On timeout or any error it refuses, and the password prompt appears
instead of an unlock.

**The rule token reads backwards.** In Howdy's own stamps (`nod`, `hotkey`) the
token `failsafe` is the *strict* one — it denies when the stamp cannot confirm —
while `faildeadly` allows the authentication to continue on timeout. That is
visible in the code (`return not self.options["failsafe"]`) and in `hotkey`'s
countdown: with `failsafe` it announces "Aborting authorisation in …". So this
rule uses `failsafe`; switching it to `faildeadly` reopens the closed-eyes hole,
and `doctor` warns if you do.

Tuning, in `/etc/howdy/config.ini` under `[rubberstamps]`:

| Option | Default | When to change it |
| --- | --- | --- |
| `ear_threshold` | `0.20` | raise to ~0.23 if glasses or a heavy-lidded look are refused |
| `min_frames` | `3` | raise to make a fleeting frame count for less |
| timeout in the rule | `5s` | raise if your camera is slow to expose |

This raises the bar; it is not anti-spoofing research. A video of you with your
eyes open still passes. For the same reason Howdy's own README says face auth
is a convenience, never a replacement for a password.

## Safety

* **Keep a root shell open** in a second terminal (`sudo -i`) until you have
  logged in with your face. If the module misbehaves, that shell can run
  `pam-auth-update --disable howdy`.
* Every face attempt falls through to the password prompt after the timeout; a
  failed face is not a failed login.
* Face auth is **less** secure than a password: Howdy's own README says so. It is
  a convenience layer, and it stays behind `pam_unix`.
* A face login does not unlock the **GNOME keyring**, so Chrome and friends may
  ask for your password once per session. Logging in with the password at
  startup avoids it.
* If `howdy-gtk` is installed it crashes when PAM spawns it from `sudo`, showing
  an "internal error" dialog on every attempt. `doctor` flags it; remove the
  package, or the dialog is cosmetic.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| nothing happens on `sudo` | `sudo howdy test` — camera, detection, then comparison, in that order |
| `dlib` import error at auth time | `/opt/howdy-venv/bin/python -c 'import dlib'`; the module must point at that venv |
| works for `sudo`, not for login | log out fully; GDM reads `gdm-password` → `common-auth` at login, not on a live session |
| always times out | raise `timeout`, add models, better light (this machine has no IR) |
| camera busy | another app holds `/dev/video0`; Howdy cannot share it |
| a dialog still asks for a password | the polkit override needs `systemctl daemon-reload` and a fresh dialog |

Logs: `~/…` no — `/var/log/auth.log` (grep for `howdy`) and
`/var/log/howdy/` for snapshots if you enable them.

## Reverting

```bash
sudo ./face-unlock disable     # keep Howdy installed, password only
sudo ./face-unlock restore     # or put the backed-up common-auth back
```

To remove Howdy entirely: `sudo ./face-unlock disable`, then
`sudo rm -rf /usr/lib/x86_64-linux-gnu/security/pam_howdy.so /etc/howdy /usr/share/dlib-data`
and delete `/usr/share/pam-configs/howdy`. The venv at `/opt/howdy-venv` and the
source at `/opt/howdy-src` are self-contained and can go too.

## Licence

MIT, matching Howdy. Face models are dlib's, under their own licences
(CC0 for the landmark predictor, and Boost for the rest as published in
`davisking/dlib-models`).

Even the gerrit worked

Test for review
