"""Colour pipeline self checks, runnable on any machine.

Pure logic: no screen access, no hardware writes.
"""

from __future__ import annotations

import tempfile
import tomllib
from pathlib import Path

from . import arbiter
from .color import Analyzer, ColorConfig, Smoother, hex_to_rgb, rgb_to_hex
from .control import Control
from .config import Config
from .frame import Frame
from .png import encode_png


def _solid(width: int, height: int, color) -> Frame:
    return Frame(width, height, bytes(color) * (width * height))


def _split(width: int, height: int, left, right, bars: int = 0) -> Frame:
    rows = []
    for y in range(height):
        if bars and (y < bars or y >= height - bars):
            rows.append(b"\x00\x00\x00" * width)
        else:
            rows.append(bytes(left) * (width // 2) + bytes(right) * (width - width // 2))
    return Frame(width, height, b"".join(rows))


def run(cfg: Config, out=print) -> int:
    failures = 0
    analyzer = Analyzer(cfg.color)

    def check(name: str, condition: bool, detail: str = "") -> None:
        nonlocal failures
        if not condition:
            failures += 1
        mark = "PASS" if condition else "FAIL"
        out(f"  [{mark}] {name}" + (f"  ({detail})" if detail else ""))

    green = analyzer.analyze(_solid(160, 90, (0, 255, 0)))
    check(
        "pure green frame -> green zones",
        all(zone[1] > 200 and zone[0] < 40 and zone[2] < 40 for zone in green.zones),
        str(["#" + rgb_to_hex(z) for z in green.zones]),
    )

    black = analyzer.analyze(_solid(160, 90, (0, 0, 0)))
    check("black frame -> keyboard off", all(zone == (0, 0, 0) for zone in black.zones))
    check("black frame -> zero level", black.level < 0.01, f"{black.level:.3f}")

    white = analyzer.analyze(_solid(160, 90, (255, 255, 255)))
    check(
        "white frame stays white",
        all(min(zone) > 230 for zone in white.zones),
        str(["#" + rgb_to_hex(z) for z in white.zones]),
    )

    lifted = Analyzer(ColorConfig(lift=0.45, vivid=0.0, saturation=1.0)).analyze(
        _solid(160, 90, (40, 36, 32))
    )
    check(
        "a dark frame is lifted to a visible level",
        max(lifted.zones[0]) >= 100,
        str(["#" + rgb_to_hex(z) for z in lifted.zones]),
    )
    dimmer = Analyzer(ColorConfig(lift=0.45, vivid=0.0, saturation=1.0)).analyze(
        _solid(160, 90, (20, 18, 16))
    )
    check(
        "the lift keeps a darker zone darker",
        max(dimmer.zones[0]) < max(lifted.zones[0]),
        f"{max(dimmer.zones[0])} < {max(lifted.zones[0])}",
    )
    raw = Analyzer(ColorConfig(lift=1.0, vivid=0.0, saturation=1.0)).analyze(
        _solid(160, 90, (40, 36, 32))
    )
    check(
        "lift 1 keeps the raw dark colour",
        max(raw.zones[0]) <= 45,
        str(["#" + rgb_to_hex(z) for z in raw.zones]),
    )
    off = Analyzer(ColorConfig(lift=0.0, vivid=0.0, saturation=1.0)).analyze(
        _solid(160, 90, (40, 36, 32))
    )
    check(
        "lift 0 also disables the lift",
        max(off.zones[0]) <= 45,
        str(["#" + rgb_to_hex(z) for z in off.zones]),
    )
    near_black = Analyzer(ColorConfig(lift=0.45, vivid=0.0, saturation=1.0)).analyze(
        _solid(160, 90, (2, 2, 2))
    )
    check(
        "near-black does not jump to half brightness",
        max(near_black.zones[0]) < 40,
        str(["#" + rgb_to_hex(z) for z in near_black.zones]),
    )

    bars = analyzer.analyze(_split(160, 90, (255, 0, 0), (0, 0, 255)))
    check(
        "split frame maps left to right",
        bars.zones[0][0] > 200 and bars.zones[0][2] < 40 and bars.zones[3][2] > 200,
        str(["#" + rgb_to_hex(z) for z in bars.zones]),
    )

    letterbox = analyzer.analyze(_split(160, 90, (255, 0, 0), (0, 0, 255), bars=12))
    check(
        "letterbox bars are ignored",
        letterbox.band[0] > 0 and letterbox.zones[0][0] > 180,
        f"band={letterbox.band} z1=#{rgb_to_hex(letterbox.zones[0])}",
    )

    smoother = Smoother(cfg.color, fps=15.0)
    first = smoother.update([(255, 255, 255)] * 4, 1.0 / 15.0)
    check("first update primes immediately", first[0][0] > 200, str(first[0][0]))
    down = smoother.update([(0, 0, 0)] * 4, 1.0 / 15.0)
    check("release eases down instead of snapping", 0 < down[0][0] < 255, str(down[0][0]))
    up = smoother.update([(255, 255, 255)] * 4, 1.0 / 15.0)
    release_progress = (first[0][0] - down[0][0]) / max(1, first[0][0])
    attack_progress = (up[0][0] - down[0][0]) / max(1, 255 - down[0][0])
    check(
        "attack reaches further than release",
        attack_progress > release_progress + 0.2,
        f"attack {attack_progress:.2f} release {release_progress:.2f}",
    )

    encoded = encode_png(4, 3, bytes(4 * 3 * 3))
    check(
        "png encoder emits a PNG",
        encoded.startswith(b"\x89PNG\r\n\x1a\n") and len(encoded) > 50,
        f"{len(encoded)} bytes",
    )

    plain = Config()
    try:
        parsed = tomllib.loads(plain.to_toml())
        okay = (
            parsed["color"]["brightness"] == plain.color.brightness
            and parsed["capture"]["source"] == plain.capture.source
            and parsed["color"]["white_balance"] == list(plain.color.white_balance)
        )
        detail = "toml round trip"
    except Exception as exc:  # noqa: BLE001
        okay = False
        detail = str(exc)
    check("config serialises to valid TOML", okay, detail)

    from .output.acer import encode_zones

    payload = encode_zones([(255, 0, 0), (0, 255, 0), (0, 0, 255), (128, 0, 255)], 85)
    check(
        "keyboard payload format",
        payload == "ff0000,00ff00,0000ff,8000ff,85",
        payload,
    )

    check(
        "hex helpers",
        hex_to_rgb("#7af") == (119, 170, 255) and rgb_to_hex((0, 16, 255)) == "0010ff",
    )

    ladder = Control(levels=(30, 60, 90), path=None, enabled=False, level=60)
    check("control starts switched off", ladder.brightness == 0)
    check(
        "first press turns the effect on at the dimmest level",
        ladder.up() == "30%" and ladder.enabled and ladder.level == 30,
    )
    ladder.up()
    ladder.up()
    check("presses walk up the ladder", ladder.level == 90, f"{ladder.level}%")
    ladder.up()
    check("the top of the ladder is a ceiling", ladder.level == 90)
    check(
        "the physical key wraps from the top to off",
        ladder.cycle() == "off" and not ladder.enabled and ladder.brightness == 0,
    )
    check("dimmer stays off when already off", ladder.down() == "off" and not ladder.enabled)
    check(
        "on returns to the last lit level",
        ladder.on() == "90%" and ladder.enabled and ladder.level == 90,
    )
    ladder.down()
    ladder.down()
    check("dimmer steps down one level at a time", ladder.level == 30, f"{ladder.level}%")
    check(
        "dimmer below the lowest level switches off",
        ladder.down() == "off" and not ladder.enabled,
    )
    check(
        "brighter switches the effect back on",
        ladder.up() == "30%" and ladder.enabled and ladder.level == 30,
        f"{ladder.level}%",
    )
    check(
        "an explicit level snaps to the ladder",
        ladder.set_level(85) == "90%" and ladder.enabled and ladder.level == 90,
        f"{ladder.level}%",
    )
    check("level zero switches off", ladder.set_level(0) == "off" and not ladder.enabled)

    ladder.set_level(90)
    check(
        "the on/off button switches the effect off",
        ladder.toggle() == "off" and not ladder.enabled,
    )
    check(
        "the same button turns it back on at the previous level",
        ladder.toggle() == "90%" and ladder.enabled and ladder.level == 90,
        f"{ladder.level}%",
    )

    with tempfile.TemporaryDirectory() as folder:
        saved = Path(folder) / "control.json"
        first = Control(levels=(40, 80), path=saved, level=40)
        first.up()
        second = Control(levels=(40, 80), path=saved, level=40)
        check(
            "control state survives a restart",
            second.enabled and second.level == 80,
            f"{second.level}%",
        )
        second.set_level(40, persist=False)
        third = Control(levels=(40, 80), path=saved, level=40)
        check(
            "a run-only brightness override is not saved",
            third.level == 80,
            f"{third.level}%",
        )

    with tempfile.TemporaryDirectory() as folder:
        table = Path(folder) / "config.toml"
        table.write_text("[control]\nlevels = [20, 40, 60, 80]\n", encoding="utf-8")
        from .config import load as load_config

        wide = load_config(table)
        check(
            "a four-rung ladder loads from TOML",
            [int(value) for value in wide.control.levels] == [20, 40, 60, 80],
            str(wide.control.levels),
        )

    from .hotkeys import (
        EVENT,
        KEY_KBDILLUMTOGGLE,
        HotkeyListener,
        find_devices,
        key_setup_files,
        parse_events,
    )

    hwdb, rules = key_setup_files("tester")
    check(
        "the key setup maps both backlight scancodes",
        "KEYBOARD_KEY_f0=kbdillumtoggle" in hwdb
        and "KEYBOARD_KEY_ef=kbdillumup" in hwdb
        and 'OWNER="tester"' in rules,
    )

    press = EVENT.pack(0, 0, 1, KEY_KBDILLUMTOGGLE, 1)
    release = EVENT.pack(0, 0, 1, KEY_KBDILLUMTOGGLE, 0)
    events, rest = parse_events((press + release)[:19])
    check("hotkey reader tolerates a partial event", events == [] and len(rest) == 19)
    events, rest = parse_events(rest + (press + release)[19:])
    check(
        "hotkey reader decodes the backlight key",
        events[0] == (1, KEY_KBDILLUMTOGGLE, 1) and events[1][2] == 0,
        str(events),
    )
    seen: list[str] = []
    listener = HotkeyListener(lambda action: (seen.append(action), action)[1], debounce=0.25)
    listener.handle(1, KEY_KBDILLUMTOGGLE, 1, now=10.0)
    listener.handle(1, KEY_KBDILLUMTOGGLE, 1, now=10.1)
    listener.handle(1, KEY_KBDILLUMTOGGLE, 0, now=10.2)
    listener.handle(1, KEY_KBDILLUMTOGGLE, 1, now=10.6)
    check("hotkey presses are debounced, releases ignored", seen == ["cycle", "cycle"], str(seen))

    with tempfile.TemporaryDirectory() as folder:
        sysfs = Path(folder) / "sys"
        devfs = Path(folder) / "dev"
        devfs.mkdir()
        names = (
            "Acer WMI hotkeys",
            "AT Translated Set 2 keyboard",
            "2.4G Mouse Consumer Control",
        )
        for index, name in enumerate(names):
            node = sysfs / f"event{index}" / "device"
            node.mkdir(parents=True)
            (node / "name").write_text(name, encoding="utf-8")
            (devfs / f"event{index}").write_text("", encoding="utf-8")
        found = [path.name for path in find_devices(root=str(sysfs), dev=str(devfs))]
        check(
            "keyboard discovery: both known devices, not the mouse",
            found == ["event0", "event1"],
            str(found),
        )
        other = [
            path.name
            for path in find_devices(
                preferred="2.4G Mouse Consumer Control", root=str(sysfs), dev=str(devfs)
            )
        ]
        check(
            "keyboard discovery honours a configured device outside the defaults",
            bool(other) and other[0] == "event2",
            str(other),
        )

    from .engine import IDLE_ZONE, Engine

    class _IdleSink:
        name = "fake"

        def __init__(self) -> None:
            self.writes: list[tuple[list, int]] = []

        def open(self) -> None:
            pass

        def write(self, zones, brightness, level=0.0, force=False) -> None:
            self.writes.append(
                ([tuple(zone) for zone in zones], int(brightness), bool(force))
            )

        def close(self) -> None:
            pass

    class _IdleSource:
        name = "demo"

        def open(self) -> None:
            pass

        def latest(self):
            return None

        def close(self) -> None:
            pass

        @property
        def error(self):
            return None

    class _IdleMonitor:
        def __init__(self) -> None:
            self.pushes: list[tuple] = []

        def push(self, zones, level, frame, stats, badge="live") -> None:
            self.pushes.append((zones, level, badge))

        def heartbeat(self, stats) -> None:
            pass

    with tempfile.TemporaryDirectory() as folder:
        idle = Control(levels=(60, 80, 100), path=Path(folder) / "idle.json", level=80)
        sink = _IdleSink()
        watch = _IdleMonitor()
        engine = Engine(_IdleSource(), sink, Config(), monitor=watch, control=idle)
        engine._sync_idle(0.0)
        engine._sync_idle(0.1)
        check(
            "idle paint lights the keyboard once at the saved level",
            len(sink.writes) == 1 and sink.writes[0][1] == 80 and sink.writes[0][0][0] == IDLE_ZONE,
            str(sink.writes),
        )
        idle.set_level(100)
        engine._sync_idle(0.2)
        check(
            "idle paint follows a brightness change before any frame",
            len(sink.writes) == 2 and sink.writes[1][1] == 100,
            str(sink.writes[-1]),
        )
        check(
            "idle paint forces past the sink's payload dedupe",
            sink.writes[0][2] is True,
            str(sink.writes[0][2]),
        )
        check(
            "idle paint is published so the page shows the amber keys",
            bool(watch.pushes)
            and watch.pushes[0][0][0] == IDLE_ZONE
            and watch.pushes[0][2] == "waiting",
            str(watch.pushes[:1]),
        )
        idle.apply("off")
        engine._sync_idle(0.3)
        check(
            "idle paint honours off",
            sink.writes[-1][0] == [(0, 0, 0)] * 4 and sink.writes[-1][1] == 0,
            str(sink.writes[-1]),
        )

    class _StillSource(_IdleSource):
        def __init__(self, frame) -> None:
            self.frame = frame

        def latest(self):
            return self.frame

        @property
        def alive(self):
            return True

    still_sink = _IdleSink()
    still = Engine(_StillSource(_solid(160, 90, (255, 0, 0))), still_sink, Config())
    still.smoother.state = [[0.0, 0.0, 0.0] for _ in range(4)]
    still.smoother._primed = True
    still.run(duration=1.0)
    check(
        "a stalled capture settles on the last frame's colour",
        still_sink.writes[-1][0] == [(255, 0, 0)] * 4,
        str(still_sink.writes[-1]),
    )
    check(
        "the settle stops writing once it converges",
        len(still_sink.writes) < 30,
        str(len(still_sink.writes)),
    )

    from .engine import Stats
    from .webui import Monitor

    monitor = Monitor(port=0, control=Control(levels=(60, 80, 100), level=100))
    monitor_stats = Stats()
    monitor_stats.frames = 12
    monitor.push([(1, 2, 3)] * 4, 0.5, None, monitor_stats)
    monitor._updated -= 10.0
    check(
        "monitor reports a stopped engine loop as stale",
        monitor.state()["stale"] is True,
        str(monitor.state()["stale"]),
    )
    monitor.heartbeat(monitor_stats)
    state = monitor.state()
    check(
        "heartbeat keeps the page live without changing the colour",
        state["stale"] is False and state["zones"][0] == [1, 2, 3],
        f"{state['stale']} {state['zones'][0]}",
    )

    from .output.acer import AcerSink

    with tempfile.TemporaryDirectory() as folder:
        attribute = Path(folder) / "per_zone_mode"
        attribute.write_text("000000,000000,000000,000000,0", encoding="utf-8")
        device = AcerSink(path=str(attribute), restore=False)
        device.open()
        colour = [(10, 20, 30)] * 4
        device.write(colour, 80)
        first = device.writes
        device.write(colour, 80)
        deduped = device.writes
        device.write(colour, 80, force=True)
        forced = device.writes
        device.close()
        check(
            "acer sink skips an unchanged payload unless forced",
            (first, deduped, forced) == (1, 1, 2),
            f"{first} {deduped} {forced}",
        )
        check(
            "forced write re-asserts the keyboard colours",
            attribute.read_text(encoding="utf-8").strip()
            == "0a141e,0a141e,0a141e,0a141e,80",
            attribute.read_text(encoding="utf-8").strip(),
        )

    from .capture.portal import PortalSource

    command = PortalSource().command(fd=7, node=42)
    check(
        "portal pipeline targets the node id with path",
        "path=42" in command and not any(part.startswith("target-object") for part in command),
        " ".join(command[:7]),
    )

    import os

    with tempfile.TemporaryDirectory() as folder:
        previous_runtime = os.environ.get("XDG_RUNTIME_DIR")
        os.environ["XDG_RUNTIME_DIR"] = folder
        try:
            levels = Control(
                levels=(60, 80, 100),
                path=Path(folder) / "lease-control.json",
                level=80,
            )
            lease_sink = _IdleSink()
            lease_engine = Engine(
                _IdleSource(), lease_sink, Config(), control=levels
            )
            lease_engine._sync_idle(100.0)
            baseline = len(lease_sink.writes)
            check(
                "ambient-keys paints its idle colour with a free keyboard",
                baseline == 1 and lease_sink.writes[0][0][0] == IDLE_ZONE,
                str(lease_sink.writes[:1]),
            )
            arbiter.claim(
                arbiter.OWNER_DASHBOARD,
                arbiter.PRIORITY_DASHBOARD_ALERT,
                "notification",
                ttl=10.0,
                now=100.0,
            )
            lease_engine._sync_idle(100.1)
            check(
                "ambient-keys yields to a dashboard alert",
                len(lease_sink.writes) == baseline,
                str(lease_sink.writes),
            )
            arbiter.release(arbiter.OWNER_DASHBOARD)
            lease_engine._sync_idle(100.2)
            check(
                "ambient-keys repaints as soon as the dashboard hands back",
                len(lease_sink.writes) == baseline + 1
                and lease_sink.writes[-1][2] is True,
                str(lease_sink.writes[-1]),
            )
        finally:
            arbiter.release(arbiter.OWNER_AMBIENT)
            if previous_runtime is None:
                os.environ.pop("XDG_RUNTIME_DIR", None)
            else:
                os.environ["XDG_RUNTIME_DIR"] = previous_runtime

    out("")
    if failures:
        out(f"  {failures} check(s) failed")
        return 1
    out("  all checks passed")
    return 0
