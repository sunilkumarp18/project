"""Command line interface."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

from . import __version__, hooks, service
from .color import hex_to_rgb, rgb_to_hex
from .config import Config, ConfigError, default_config_path, load
from .output import OutputBusy, OutputError, set_static
from .protocol import (
    MAX_LINE,
    ProtocolError,
    get_status_http,
    send_http,
    send_unix,
)
from .state import WaterTracker

OFF_WORDS = ("off", "none", "black", "0")
SHELL_CHOICES = ("auto", "bash", "zsh", "both")


def _err(message: str = "") -> None:
    print(message, file=sys.stderr, flush=True)


def _out(message: str = "") -> None:
    print(message, flush=True)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="kbd-dashboard",
        description="A four-zone keyboard with a battery bar and event waves.",
    )
    parser.add_argument("--version", action="version", version=f"kbd-dashboard {__version__}")
    parser.add_argument("--config", metavar="PATH", help="configuration file to use")
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="run the dashboard daemon")
    run.add_argument("--dry-run", action="store_true", help="never touch the hardware")
    run.add_argument("--fps", type=float, help="composite frames per second")
    run.add_argument("--brightness", type=int, help="keyboard brightness 0..100")
    run.add_argument("--mode", choices=("battery",))
    run.add_argument("--socket", metavar="PATH", help="Unix event socket")
    run.add_argument("--no-http", action="store_true", help="Unix socket only")
    run.add_argument("--duration", type=float, default=0.0, help="stop after N seconds")

    event = sub.add_parser("event", help="send one event to a running daemon")
    event.add_argument("name", help="build_done, notification, voice, flash, ...")
    event.add_argument("args", nargs="*", help="success/failure, app name, voice state, ...")
    event.add_argument("--socket", metavar="PATH")

    mode = sub.add_parser("mode", help="select the battery bar")
    mode.add_argument(
        "name",
        nargs="?",
        default="next",
        choices=("battery", "next"),
        help="battery or next (the default)",
    )
    mode.add_argument("--socket", metavar="PATH")

    water = sub.add_parser("water", help="record a drink and reset the reminder")
    water.add_argument("--socket", metavar="PATH")

    status = sub.add_parser("status", help="show what the daemon is showing")
    status.add_argument("--json", action="store_true", help="print the raw status")
    status.add_argument("--socket", metavar="PATH")

    zones = sub.add_parser("zones", help="write static zone colours and exit")
    zones.add_argument(
        "colors",
        nargs="?",
        default="",
        help='one colour, four left to right, or "off": 7aff3b or ff0000,00ff00,0000ff,8b2cff',
    )
    zones.add_argument("--brightness", type=int)
    zones.add_argument("--off", action="store_true", help="switch the zones off")
    zones.add_argument(
        "--restore",
        action="store_true",
        help="put the previous colours back when done instead of leaving them",
    )
    zones.add_argument("--dry-run", action="store_true", help="print the payload only")

    sub.add_parser("doctor", help="check the hardware, sensors and services")
    sub.add_parser("selftest", help="run the offline checks")

    config = sub.add_parser("config", help="show or write the configuration")
    config.add_argument("--write", action="store_true", help="write it to the config path")

    hook = sub.add_parser("install-hooks", help="long-command feedback for bash/zsh")
    hook.add_argument("--apply", action="store_true", help="write the shell rc block")
    hook.add_argument("--remove", action="store_true", help="remove the shell rc block")
    hook.add_argument("--shell", choices=SHELL_CHOICES, default="auto")
    hook.add_argument("--file", metavar="PATH", help="write this file instead of an rc")

    unit = sub.add_parser("install-service", help="the systemd user unit")
    unit.add_argument("--apply", action="store_true", help="write and enable the unit")
    unit.add_argument("--remove", action="store_true", help="disable and remove it")
    unit.add_argument("--start", action="store_true", help="start it after installing")

    voice = sub.add_parser(
        "watch-voice",
        help="turn the voice assistant's conversation log into voice states",
    )
    voice.add_argument(
        "--log",
        metavar="PATH",
        default="~/.local/share/voice-assistant/conversation.log",
    )
    voice.add_argument("--from-start", action="store_true", help="replay the whole log")
    voice.add_argument("--socket", metavar="PATH")
    voice.add_argument("--print", action="store_true", help="print states, send nothing")

    return parser


# -- clients -------------------------------------------------------------


def _send(cfg: Config, line: str, socket: str = "") -> dict:
    path = socket or cfg.dashboard.socket
    try:
        return send_unix(path, line)
    except ProtocolError as socket_error:
        if not cfg.dashboard.http:
            raise
        try:
            return send_http(cfg.dashboard.http_port, line)
        except ProtocolError as http_error:
            raise ProtocolError(
                f"{socket_error}; the HTTP endpoint also failed: {http_error}"
            ) from http_error


def cmd_event(args, cfg: Config) -> int:
    line = "event " + " ".join([args.name, *args.args])
    if len(line) > MAX_LINE:
        _err(f"event error: the line is longer than {MAX_LINE} characters")
        return 2
    try:
        reply = _send(cfg, line, args.socket)
    except ProtocolError as exc:
        _err(f"event error: {exc}")
        _err("  start the daemon with: kbd-dashboard run   (or systemctl --user start kbd-dashboard)")
        return 1
    message = reply.get("message") or reply.get("error") or ""
    if reply.get("ok") is False:
        _err(f"event error: {message}")
        return 1
    _out(f"  {message or 'accepted'}")
    return 0


def cmd_mode(args, cfg: Config) -> int:
    line = f"event mode {args.name}"
    try:
        reply = _send(cfg, line, args.socket)
    except ProtocolError as exc:
        _err(f"mode error: {exc}")
        _err("  start the daemon with: kbd-dashboard run   (or systemctl --user start kbd-dashboard)")
        return 1
    if reply.get("ok") is False:
        _err(f"mode error: {reply.get('error', 'the daemon refused the mode')}")
        return 1
    _out(f"  {reply.get('message') or 'mode switched'}")
    return 0


def cmd_water(args, cfg: Config) -> int:
    try:
        reply = _send(cfg, "event water_drank", args.socket)
    except ProtocolError as exc:
        tracker = WaterTracker(cfg.water)
        tracker.mark_drank()
        _err(f"note: no daemon answered ({exc})")
        _out("  noted the drink locally; the reminder timer is reset for the next run")
        return 0
    if reply.get("ok") is False:
        _err(f"water error: {reply.get('error', 'the daemon refused the event')}")
        return 1
    _out(f"  {reply.get('message') or 'water reminder reset'}")
    return 0


def _status(cfg: Config, socket: str = "") -> dict:
    path = socket or cfg.dashboard.socket
    try:
        return send_unix(path, "status")
    except ProtocolError as socket_error:
        if not cfg.dashboard.http:
            raise
        try:
            return get_status_http(cfg.dashboard.http_port)
        except ProtocolError as http_error:
            raise ProtocolError(
                f"{socket_error}; the HTTP endpoint also failed: {http_error}"
            ) from http_error


def _bytes(rate: float) -> str:
    for unit in ("B", "KiB", "MiB", "GiB"):
        if abs(rate) < 1024.0 or unit == "GiB":
            return f"{rate:.1f} {unit}/s" if unit != "B" else f"{rate:.0f} B/s"
        rate /= 1024.0
    return f"{rate:.1f} GiB/s"


def _human_status(status: dict) -> str:
    frame = status.get("frame", {})
    sensors = status.get("sensors", {})
    water = status.get("water", {})
    typing = status.get("typing", {})
    events = status.get("events", {})
    base = status.get("base", {})
    server = status.get("server", {})
    stats = status.get("stats", {})
    zones = " ".join(frame.get("zones", []))
    lines = [
        f"kbd-dashboard {status.get('version', '?')} · {status.get('machine', '?')} "
        f"· {status.get('uptime', 0)}s",
        f"  frame     {zones}",
        f"            active {frame.get('active') or 'none'} · "
        f"alert {frame.get('alert') or 'none'} · mode {status.get('mode', '?')}",
    ]
    cpu = sensors.get("cpu_temp")
    cpu_load = sensors.get("cpu_load")
    gpu = sensors.get("gpu_temp")
    gpu_load = sensors.get("gpu_load")
    lines.append(
        "  sensors   "
        f"cpu {cpu if cpu is not None else '?'}°C {cpu_load if cpu_load is not None else '?'}% · "
        f"gpu {gpu if gpu is not None else '?'}°C {gpu_load if gpu_load is not None else '?'}% · "
        f"net {_bytes(float(sensors.get('net_down') or 0) + float(sensors.get('net_up') or 0))} "
        f"({sensors.get('net_iface') or '?'}) · battery "
        f"{sensors.get('battery') if sensors.get('battery') is not None else '?'}%"
    )
    wifi = sensors.get("wifi_connected")
    if wifi is None:
        wifi_text = "state unknown"
    elif wifi:
        wifi_text = (
            "connected · "
            f"{sensors.get('wifi_ssid') or sensors.get('wifi_iface') or '?'}"
        )
    else:
        wifi_text = "disconnected"
    lines.append(
        f"  wifi      {wifi_text} · "
        f"battery {'charging' if sensors.get('plugged') else 'on battery'}"
    )
    if water:
        due = "due now" if water.get("due") else f"next in {water.get('next_in', '?')} min"
        lines.append(f"  water     {due} · last {water.get('minutes_since', '?')} min ago")
    lines.append(
        f"  events    {events.get('active') or 'none'} · "
        f"{events.get('queue', 0)} queued · typing heat {typing.get('heat', 0)}"
    )
    lines.append(
        f"  base      {base.get('color', '?')} · static · no screen capture"
    )
    if status.get("notifications", {}).get("error"):
        lines.append(
            f"  notify    off · {status['notifications']['error']}"
        )
    lines.append(
        f"  output    {status.get('output', {}).get('name', '?')} · "
        f"{stats.get('writes', 0)} writes · {stats.get('frames', 0)} frames"
    )
    where = server.get("socket", "?")
    if server.get("http"):
        where += f" · {server['http']}"
    lines.append(f"  server    {where}")
    if server.get("http"):
        lines.append(f"  control   {server['http']}ui · status and waves")
    return "\n".join(lines)


def cmd_status(args, cfg: Config) -> int:
    try:
        status = _status(cfg, args.socket)
    except ProtocolError as exc:
        _err(f"status error: {exc}")
        _err("  the daemon is not running; start it with: kbd-dashboard run")
        return 1
    if args.json:
        _out(json.dumps(status, indent=2, sort_keys=True))
    else:
        _out(_human_status(status))
    return 0


# -- daemon --------------------------------------------------------------


def cmd_run(args, cfg: Config) -> int:
    if args.fps:
        cfg.dashboard.fps = args.fps
    if args.brightness is not None:
        cfg.color.brightness = args.brightness
    if args.mode:
        cfg.status.mode = args.mode
    if args.socket:
        cfg.dashboard.socket = args.socket
    if args.no_http:
        cfg.dashboard.http = False
    cfg.validate()

    from .daemon import Dashboard
    from .server import ServerError

    dashboard = Dashboard(cfg, dry_run=args.dry_run, say=_out, log=_err)
    try:
        return asyncio.run(dashboard.run(duration=args.duration or None))
    except OutputBusy as exc:
        _err(f"output busy: {exc}")
        return 6
    except OutputError as exc:
        _err(f"output error: {exc}")
        return 4
    except ServerError as exc:
        _err(f"server error: {exc}")
        return 5
    except KeyboardInterrupt:
        return 130


# -- static zones --------------------------------------------------------


def _parse_colors(word: str) -> list[tuple[int, int, int]]:
    raw = [part.strip().lstrip("#") for part in word.replace(",", " ").split()]
    raw = [part for part in raw if part]
    if not raw:
        raise ValueError('give a colour (7aff3b), four colours, or "off"')
    colors = [hex_to_rgb(part) for part in raw]
    if len(colors) == 1:
        colors = colors * 4
    if len(colors) != 4:
        raise ValueError("give one colour, or four zone colours left to right")
    return colors


def cmd_zones(args, cfg: Config) -> int:
    word = (args.colors or "").strip().lower()
    try:
        if args.off or word in OFF_WORDS:
            colors = [(0, 0, 0)] * 4
        elif not word:
            raise ValueError('nothing to do: give a colour or "off"')
        else:
            colors = _parse_colors(word)
    except ValueError as exc:
        _err(f"colour error: {exc}")
        return 2
    brightness = int(cfg.color.brightness if args.brightness is None else args.brightness)
    payload = ",".join(rgb_to_hex(zone) for zone in colors) + f",{brightness}"
    if args.dry_run:
        _out(f"  would write {payload}")
        return 0
    try:
        written = set_static(
            colors,
            brightness,
            cfg.output.sysfs_path,
            restore=args.restore,
        )
    except OutputError as exc:
        _err(f"output error: {exc}")
        return 4
    _out(f"  wrote {written}")
    if args.restore:
        _out("  the previous colours were restored")
    else:
        _out("  these stay until another program changes them; use `zones off` to clear")
    return 0


# -- configuration -------------------------------------------------------


def cmd_config(args, cfg: Config) -> int:
    if not args.write:
        _out(cfg.to_toml())
        if cfg.unknown:
            _err(f"unknown keys: {', '.join(cfg.unknown)}")
        return 0
    path = Path(args.config).expanduser() if args.config else default_config_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            backup = path.with_suffix(".toml.bak")
            backup.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
            _out(f"  backed up existing config to {backup}")
        path.write_text(cfg.to_toml(), encoding="utf-8")
    except OSError as exc:
        _err(f"config error: {exc}")
        return 2
    _out(f"  wrote {path}")
    return 0


# -- hooks ---------------------------------------------------------------


def _hook_targets(args) -> list[tuple[str, Path]]:
    if args.file:
        return [("bash", Path(args.file).expanduser())]
    if args.shell == "both":
        shells = ["bash", "zsh"]
    elif args.shell == "auto":
        shells = [hooks.shell_for_auto()]
    else:
        shells = [args.shell]
    return [(shell, hooks.rc_path(shell)) for shell in shells]


def cmd_hooks(args, cfg: Config) -> int:
    targets = _hook_targets(args)
    launcher = Path(__file__).resolve().parent.parent / "kbd-dashboard"
    slow = max(1, int(cfg.events.slow_seconds))
    if args.remove:
        for shell, path in targets:
            removed = hooks.remove(path)
            _out(f"  {path}: {'removed the block' if removed else 'no block found'}")
        _out("  open a new shell for the change to take effect")
        return 0
    if not args.apply:
        for shell, path in targets:
            _out(hooks.block_for(shell, cfg.dashboard.socket, str(launcher), slow))
            _err(f"  -- {path} (not written; re-run with --apply)")
        return 0
    failed = False
    for shell, path in targets:
        block = hooks.block_for(shell, cfg.dashboard.socket, str(launcher), slow)
        ok = hooks.apply(path, block)
        _out(f"  {path}: {'installed' if ok else 'failed'}")
        if not ok:
            failed = True
    if not failed:
        _out("  open a new shell, or source ~/.bashrc; commands over "
             f"{slow}s now report to the dashboard")
        _out("  bash notes: if another program owns the DEBUG trap, long-command "
             "feedback is skipped rather than stealing it")
    return 1 if failed else 0


# -- service -------------------------------------------------------------


def cmd_service(args, cfg: Config) -> int:
    if args.remove:
        ok, lines = service.remove()
        for line in lines:
            (_out if ok else _err)(f"  {line}")
        return 0 if ok else 1
    if not args.apply:
        _out(service.unit())
        _err(f"  -- {service.target()} (not written; re-run with --apply)")
        return 0
    ok, lines = service.install(start=args.start)
    for line in lines:
        (_out if ok else _err)(f"  {line}")
    if ok:
        if not args.start:
            _out("  systemctl --user start kbd-dashboard   # start it in this session")
        _out("  journalctl --user -u kbd-dashboard -f")
    return 0 if ok else 1


# -- voice log -----------------------------------------------------------


def cmd_watch_voice(args, cfg: Config) -> int:
    from .voicelog import VoiceLogWatcher

    last = {"at": 0.0, "error": ""}

    def tell(state: str) -> None:
        if args.print:
            _out(f"  {state}")
            return
        try:
            reply = _send(cfg, f"event voice {state}", args.socket)
            if reply.get("ok") is False:
                raise ProtocolError(reply.get("error", "the daemon refused it"))
        except ProtocolError as exc:
            now = time.monotonic()
            if now - last["at"] > 15.0 or str(exc) != last["error"]:
                last["at"] = now
                last["error"] = str(exc)
                _err(f"  voice     {exc}")

    watcher = VoiceLogWatcher(
        args.log,
        tell,
        log=_err,
        from_start=args.from_start,
    )
    if not watcher.start():
        _err(f"voice error: {watcher.error}")
        _err("  start the assistant first, or pass --log PATH")
        return 1
    _out(f"  watching {watcher.path}")
    _out("  HEARD -> thinking, ANSWER -> speaking, then idle (Ctrl+C to stop)")
    try:
        while watcher.facts().get("running", False):
            time.sleep(0.5)
        if watcher.error:
            _err(f"voice error: {watcher.error}")
            return 1
    except KeyboardInterrupt:
        pass
    finally:
        watcher.stop()
    return 0


# -- doctor / selftest ---------------------------------------------------


def cmd_doctor(args, cfg: Config) -> int:
    from .doctor import collect, problems, render

    facts = collect(cfg)
    _out(render(facts, cfg))
    return 1 if problems(facts) else 0


def cmd_selftest(args, cfg: Config) -> int:
    from . import selftest

    try:
        return selftest.run(cfg, out=_out)
    except Exception as exc:  # noqa: BLE001 - a broken check must not traceback
        _err(f"selftest error: {exc}")
        return 1


# -- main ----------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        cfg = load(args.config)
    except ConfigError as exc:
        _err(f"config error: {exc}")
        return 2

    handlers = {
        "run": cmd_run,
        "event": cmd_event,
        "mode": cmd_mode,
        "water": cmd_water,
        "status": cmd_status,
        "zones": cmd_zones,
        "doctor": cmd_doctor,
        "selftest": cmd_selftest,
        "config": cmd_config,
        "install-hooks": cmd_hooks,
        "install-service": cmd_service,
        "watch-voice": cmd_watch_voice,
    }
    try:
        return handlers[args.command](args, cfg)
    except ConfigError as exc:
        _err(f"config error: {exc}")
        return 2
    except ProtocolError as exc:
        _err(f"error: {exc}")
        return 1
    except KeyboardInterrupt:
        return 130
