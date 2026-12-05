"""Command line interface."""

from __future__ import annotations

import argparse
import getpass
import json
import os
import pwd
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from . import __version__, selftest, systeminfo
from .capture import build as build_source
from .capture.base import SourceError, wait_for_frame
from .color import Analyzer, hex_to_rgb, rgb_to_hex
from .config import (
    Config,
    ConfigError,
    SCANOUT_PAINT,
    default_config_path,
    load,
    scanout_env_path,
    state_home,
)
from .control import Control
from .engine import Engine
from .hotkeys import HotkeyListener, find_devices, key_setup_files
from .output import build as build_sink
from .output.acer import set_static
from .output.base import SinkError
from .webui import Monitor, free_port, port_file, running_port

SOURCE_CHOICES = ("auto", "portal", "x11", "video", "demo")
SINK_CHOICES = ("auto", "acer", "openrgb", "log")
OFF_WORDS = ("off", "none", "black", "0")


def _err(message: str = "") -> None:
    print(message, file=sys.stderr, flush=True)


def _out(message: str = "") -> None:
    print(message, flush=True)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="ambient-keys",
        description="Screen reactive ambient lighting for a four-zone RGB keyboard.",
    )
    parser.add_argument("--version", action="version", version=f"ambient-keys {__version__}")
    parser.add_argument("--config", metavar="PATH", help="configuration file to use")
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="match the keyboard to the screen")
    run.add_argument("--source", choices=SOURCE_CHOICES)
    run.add_argument("--video", metavar="FILE", help="video file, implies --source video")
    run.add_argument("--fps", type=float)
    run.add_argument("--brightness", type=int)
    run.add_argument("--sink", choices=SINK_CHOICES)
    run.add_argument(
        "--web",
        nargs="?",
        const=0,
        type=int,
        metavar="PORT",
        help="serve the live monitor page (default port 8778)",
    )
    run.add_argument("--duration", type=float, default=0.0, help="stop after N seconds")
    run.add_argument("--dry-run", action="store_true", help="do not touch the hardware")

    zones = sub.add_parser("zones", help="write static zone colours and exit")
    zones.add_argument(
        "colors",
        nargs="?",
        default="",
        help='one colour, four left to right, or "off": 7aff3b or ff0000,00ff00,0000ff,8b2cff',
    )
    zones.add_argument("--brightness", type=int)
    zones.add_argument("--off", action="store_true", help="switch the zones off")

    probe = sub.add_parser("probe", help="measure a few frames without touching the keyboard")
    probe.add_argument("--source", choices=SOURCE_CHOICES)
    probe.add_argument("--video", metavar="FILE")
    probe.add_argument("--frames", type=int, default=6)
    probe.add_argument("--fps", type=float)

    sub.add_parser("doctor", help="check hardware, permissions and capture support")
    sub.add_parser("selftest", help="run the colour pipeline checks")
    sub.add_parser("toggle", help="switch the running effect on or off")
    scanout = sub.add_parser(
        "scanout-workaround",
        help="keep fullscreen video visible to the capture on GNOME Wayland",
    )
    scanout.add_argument("--remove", action="store_true", help="undo the workaround")

    conf = sub.add_parser("config", help="show or write the configuration")
    conf.add_argument("--write", action="store_true", help="write it to the default path")

    service = sub.add_parser("install-service", help="install a systemd user unit")
    service.add_argument("--remove", action="store_true")

    key = sub.add_parser("install-key", help="install the hwdb/udev rule for the Fn key")
    key.add_argument(
        "--system",
        action="store_true",
        help="write to /etc and reload udev (needs root)",
    )
    key.add_argument("--user", metavar="NAME", help="user who should own the keyboard node")
    key.add_argument(
        "--directory",
        metavar="DIR",
        default="~/.local/share/ambient-keys/system",
        help="where to write the files without --system",
    )

    return parser


# -- run ----------------------------------------------------------------


def cmd_run(args, cfg: Config) -> int:
    if args.video:
        cfg.capture.video = args.video
        if not args.source:
            cfg.capture.source = "video"
    if args.source:
        cfg.capture.source = args.source
    if args.fps:
        cfg.capture.fps = args.fps
    if args.brightness is not None:
        cfg.color.brightness = args.brightness
    if args.sink:
        cfg.output.sink = args.sink
    if args.web is not None:
        cfg.web.enabled = True
        if args.web:
            cfg.web.port = args.web
    cfg.validate()

    source = build_source(cfg.capture)
    sink = build_sink(cfg.output, dry_run=args.dry_run)
    control = Control(
        cfg.control.levels,
        path=state_home() / "control.json",
        level=cfg.color.brightness,
    )
    if args.brightness is not None:
        control.set_level(int(args.brightness), persist=False)

    def apply_control(action: str) -> str:
        label = control.apply(action)
        _err(f"  control   {label}")
        return label

    _out(f"ambient-keys {__version__} · {systeminfo.machine_label()}")
    _out(
        f"  capture   {source.name} · {cfg.capture.fps:g} fps · "
        f"{cfg.capture.width}x{cfg.capture.height}"
    )
    sink_label = "dry run" if args.dry_run else sink.name
    _out(f"  output    {sink_label} · 4 zones")
    _out(
        f"  control   {'on' if control.enabled else 'off'} · {control.level}% "
        f"({', '.join(f'{level}%' for level in control.levels)})"
    )

    listener = None
    if cfg.control.hotkeys:
        devices = find_devices(cfg.control.device)
        if devices:
            nodes = ", ".join(str(device) for device in devices)
            _out(f"  hotkeys   {nodes} · Fn+F9 cycles · Fn+F10 brighter")
        else:
            _err("  hotkeys   no readable backlight device; use the page buttons")
        listener = HotkeyListener(
            apply_control,
            preferred=cfg.control.device,
            log=lambda message: _err(f"  {message}"),
        )
        listener.start()
    if cfg.unknown:
        _err(f"  warning   ignoring unknown config keys: {', '.join(cfg.unknown)}")

    monitor = None
    if cfg.web.enabled:
        port = free_port(cfg.web.port or 8778)
        monitor = Monitor(
            port=port,
            meta={
                "machine": systeminfo.machine_label(),
                "source": source.name,
                "sink": sink_label,
                "hint": "ctrl+c to stop",
            },
            control=control,
        ).start()
        _out(f"  monitor   {monitor.url}")
        try:
            path = port_file()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(str(monitor.port), encoding="utf-8")
        except OSError:
            pass

    engine = Engine(
        source,
        sink,
        cfg,
        monitor=monitor,
        log=lambda message: _err(f"  {message}"),
        source_factory=lambda: build_source(cfg.capture),
        control=control,
    )
    previous = engine.install_signals()
    try:
        code = engine.run(args.duration or None)
    except SourceError as exc:
        _err(f"capture error: {exc}")
        return 3
    except SinkError as exc:
        _err(f"output error: {exc}")
        return 4
    finally:
        Engine.restore_signals(previous)
        if listener is not None:
            listener.close()
        if monitor is not None:
            monitor.stop()
            try:
                port_file().unlink()
            except OSError:
                pass

    stats = engine.stats
    summary = f"  stopped   {stats.frames} frames · {stats.writes} writes"
    if stats.sink_errors:
        summary += f" · {stats.sink_errors} output errors"
    summary += f" · {stats.restarts} capture restarts"
    _out(summary)
    return code


# -- zones --------------------------------------------------------------


def cmd_zones(args, cfg: Config) -> int:
    brightness = cfg.color.brightness if args.brightness is None else int(args.brightness)
    word = (args.colors or "").strip().lower()
    if args.off or word in OFF_WORDS:
        colors = [(0, 0, 0)] * 4
    elif not word:
        _err('nothing to do: give a colour (7aff3b), four colours, or "off"')
        return 2
    else:
        raw = [part.strip().lstrip("#") for part in word.replace(",", " ").split()]
        raw = [part for part in raw if part]
        try:
            parsed = [hex_to_rgb(part) for part in raw]
        except ValueError as exc:
            _err(f"colour error: {exc}")
            return 2
        if len(parsed) == 1:
            parsed = parsed * 4
        if len(parsed) != 4:
            _err("give one colour, or four zone colours left to right")
            return 2
        colors = parsed
    payload = set_static(colors, brightness, cfg.output.sysfs_path)
    _out(f"  wrote {payload}")
    return 0


# -- probe --------------------------------------------------------------


def cmd_probe(args, cfg: Config) -> int:
    if args.video:
        cfg.capture.video = args.video
        cfg.capture.source = "video"
    if args.source:
        cfg.capture.source = args.source
    if args.fps:
        cfg.capture.fps = args.fps
    cfg.validate()

    source = build_source(cfg.capture)
    analyzer = Analyzer(cfg.color)
    timeout = 180.0 if source.name == "portal" else 20.0
    source.open()
    try:
        def announce() -> None:
            if source.name == "portal":
                _err(
                    "  waiting for the first screen frame (the compositor only sends "
                    "frames when the screen changes)…"
                )

        first = wait_for_frame(source, timeout, on_wait=announce)
        if first is None:
            raise SourceError(f"no frames from {source.name} within {timeout:.0f}s")

        _out(f"  source {source.name} · {source.description}")
        _out(f"  frame  {first.width}x{first.height}")
        _out("")
        _out("  #   zone1     zone2     zone3     zone4     level   analyse")
        analysis = analyzer.analyze(first)
        for index in range(max(1, args.frames)):
            frame = source.latest()
            if frame is None:
                continue
            began = time.perf_counter()
            analysis = analyzer.analyze(frame)
            elapsed = (time.perf_counter() - began) * 1000.0
            cells = "  ".join("#" + rgb_to_hex(zone) for zone in analysis.zones)
            _out(f"  {index + 1:<3} {cells}  {analysis.level * 100:5.1f}%  {elapsed:5.2f} ms")
            time.sleep(1.0 / max(1.0, cfg.capture.fps))
        _out("")
        _out(
            f"  content rows {analysis.band[0]}..{analysis.band[1]} of {first.height} "
            "(letterbox trimmed)"
        )
    finally:
        source.close()
    return 0


# -- doctor -------------------------------------------------------------


def cmd_doctor(args, cfg: Config) -> int:
    from . import doctor

    facts = doctor.collect(cfg)
    _out(doctor.render(facts, cfg))
    return 1 if doctor.problems(facts) else 0


# -- toggle -------------------------------------------------------------


def cmd_toggle(args, cfg: Config) -> int:
    """Flip the effect from a launcher or a keyboard shortcut."""
    port = running_port(cfg.web.port)
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/control?action=toggle", method="POST"
    )
    try:
        with urllib.request.urlopen(request, timeout=2.0) as response:
            state = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError) as exc:
        _err(
            f"toggle: nothing is answering on 127.0.0.1:{port} ({exc}); "
            "start it with: systemctl --user start ambient-keys"
        )
        return 1
    if state.get("enabled"):
        _out(f"  ambient effect on · {state.get('level')}%")
    else:
        _out("  ambient effect off")
    return 0


def cmd_scanout_workaround(args, cfg: Config) -> int:
    """Turn off direct scanout, so GNOME keeps sending frames during video."""
    path = scanout_env_path()
    if args.remove:
        try:
            path.unlink()
        except FileNotFoundError:
            _out("  nothing to remove")
            return 0
        _out(f"  removed {path}")
        _out("  log out and back in for GNOME to forget it")
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "# Written by ambient-keys: keep screen capture alive during fullscreen\n"
        "# video on GNOME (mutter#3074). Undo with: ambient-keys scanout-workaround --remove\n"
        f"{SCANOUT_PAINT}\n",
        encoding="utf-8",
    )
    _out(f"  wrote {path}")
    _out("  After you log back in, GNOME will composite fullscreen video instead")
    _out("  of scanning it out, so the capture keeps up. Applies to every")
    _out("  fullscreen app (a little more GPU work). --remove undoes it.")
    return 0


# -- config -------------------------------------------------------------


def cmd_config(args, cfg: Config) -> int:
    if cfg.unknown:
        _err(f"unknown keys: {', '.join(cfg.unknown)}")
    if not args.write:
        _out(cfg.to_toml())
        return 0
    path = default_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        backup = path.with_suffix(".toml.bak")
        backup.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
        _out(f"  backed up existing config to {backup}")
    path.write_text(cfg.to_toml(), encoding="utf-8")
    _out(f"  wrote {path}")
    return 0


# -- service ------------------------------------------------------------


def _service_unit(project_root: Path) -> str:
    return f"""[Unit]
Description=Ambient Keys - screen reactive RGB keyboard
Documentation=file://{project_root}/README.md
PartOf=graphical-session.target
After=graphical-session.target
# A generous, finite retry budget: a portal that is slow at login must not
# park the unit in "failed" for the whole session (3 strikes did exactly
# that), while an instant crash loop still stops instead of spinning forever.
StartLimitIntervalSec=600
StartLimitBurst=10

[Service]
Type=simple
WorkingDirectory={project_root}
ExecStart=/usr/bin/env python3 {project_root}/ambient-keys run --web
Environment=PYTHONUNBUFFERED=1
Restart=always
RestartSec=10

[Install]
WantedBy=graphical-session.target
"""


def _systemctl(*args: str) -> tuple[bool, str]:
    """Run one ``systemctl --user`` command without ever raising."""
    tool = shutil.which("systemctl")
    if not tool:
        return (False, "systemctl not found")
    try:
        done = subprocess.run(
            [tool, "--user", *args], capture_output=True, text=True, timeout=30
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return (False, str(exc))
    if done.returncode != 0:
        return (False, (done.stderr or done.stdout).strip() or f"exit {done.returncode}")
    return (True, "")


def cmd_install_service(args, cfg: Config) -> int:
    project_root = Path(__file__).resolve().parent.parent
    target = Path.home() / ".config" / "systemd" / "user" / "ambient-keys.service"
    unit = "ambient-keys.service"
    if args.remove:
        ok, detail = _systemctl("disable", "--now", unit)
        if not ok and detail:
            _out(f"  note: {detail}")
        if target.exists():
            target.unlink()
            _out(f"  removed {target}")
        else:
            _out("  no unit installed")
        ok, detail = _systemctl("daemon-reload")
        if not ok:
            _err(f"  systemctl --user daemon-reload failed: {detail}")
            return 1
        return 0
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(_service_unit(project_root), encoding="utf-8")
    _out(f"  wrote {target}")
    legacy = Path.home() / ".config" / "systemd" / "user" / "acer-backlight.service"
    if legacy.exists():
        _out("")
        _out(f"  note: {legacy.name} listens for the same Fn key and writes the keyboard too.")
        _out("        systemctl --user disable --now acer-backlight")
    ok, detail = _systemctl("daemon-reload")
    if not ok:
        _err(f"  systemctl --user daemon-reload failed: {detail}")
        return 1
    # An installed unit that nobody enabled is how the lighting goes missing
    # after a reboot; installing implies starting at login.
    ok, detail = _systemctl("enable", unit)
    if not ok:
        _err(f"  systemctl --user enable {unit} failed: {detail}")
        _err("  the unit is written but will not start at login; fix the error above")
        return 1
    _out("")
    _out(f"  enabled {unit} — it now starts with the graphical session")
    _out("  systemctl --user start ambient-keys     # start it in this session")
    _out("  journalctl --user -u ambient-keys -f")
    return 0


def cmd_install_key(args, cfg: Config) -> int:
    """Write the hwdb entry and udev rule that turn scancode 0xf0 into the key."""
    user = args.user or os.environ.get("SUDO_USER") or ""
    if not user and os.environ.get("PKEXEC_UID"):
        try:
            user = pwd.getpwuid(int(os.environ["PKEXEC_UID"])).pw_name
        except (KeyError, ValueError):
            user = ""
    if args.system and not user:
        _err(
            "install-key --system needs --user NAME (or run it with sudo): "
            "the keyboard node must be owned by your desktop user"
        )
        return 2
    user = user or getpass.getuser()
    hwdb, rules = key_setup_files(user)
    directory = Path(args.directory).expanduser()
    if args.system:
        if os.geteuid() != 0:
            _err("install-key --system needs root: sudo ./ambient-keys install-key --system")
            return 2
        targets = [
            (Path("/etc/udev/hwdb.d/90-acer-ambient-keys.hwdb"), hwdb),
            (Path("/etc/udev/rules.d/70-ambient-keys.rules"), rules),
        ]
    else:
        targets = [
            (directory / "90-acer-ambient-keys.hwdb", hwdb),
            (directory / "70-ambient-keys.rules", rules),
        ]
    try:
        if not args.system:
            directory.mkdir(parents=True, exist_ok=True)
        for path, text in targets:
            path.write_text(text, encoding="utf-8")
            _out(f"  wrote {path}")
    except OSError as exc:
        _err(f"install-key: {exc}")
        return 2
    if not args.system:
        _out("  install them with:")
        for path, _text in targets:
            folder = "/etc/udev/hwdb.d" if path.suffix == ".hwdb" else "/etc/udev/rules.d"
            _out(f"    sudo install -m 644 {path} {folder}/")
        _out("    sudo systemd-hwdb update")
        _out("    sudo udevadm control --reload-rules")
        _out("    sudo udevadm trigger --subsystem-match=input --action=change")
        return 0
    failed = False
    for command in (
        ["systemd-hwdb", "update"],
        ["udevadm", "control", "--reload-rules"],
        ["udevadm", "trigger", "--subsystem-match=input", "--action=change"],
    ):
        try:
            done = subprocess.run(command, capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as exc:
            _err(f"  {' '.join(command)} failed: {exc}")
            failed = True
            continue
        if done.returncode != 0:
            _err(f"  {' '.join(command)} failed: {done.stderr.strip() or done.returncode}")
            failed = True
    if failed:
        _err("  the key setup is incomplete; fix the errors above and run it again")
        return 1
    _out("  done — doctor should now list both keyboard devices and the keymap")
    return 0


# -- entry point --------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        cfg = load(args.config)
    except ConfigError as exc:
        _err(f"config error: {exc}")
        return 2

    if args.command == "selftest":
        try:
            return selftest.run(cfg, out=_out)
        except Exception as exc:  # noqa: BLE001 - a broken check must not traceback
            _err(f"selftest error: {exc}")
            return 1

    handlers = {
        "run": cmd_run,
        "zones": cmd_zones,
        "probe": cmd_probe,
        "doctor": cmd_doctor,
        "toggle": cmd_toggle,
        "scanout-workaround": cmd_scanout_workaround,
        "config": cmd_config,
        "install-service": cmd_install_service,
        "install-key": cmd_install_key,
    }
    try:
        return handlers[args.command](args, cfg)
    except ConfigError as exc:
        _err(f"config error: {exc}")
        return 2
    except SourceError as exc:
        _err(f"capture error: {exc}")
        return 3
    except SinkError as exc:
        _err(f"output error: {exc}")
        return 4
    except KeyboardInterrupt:
        return 130
