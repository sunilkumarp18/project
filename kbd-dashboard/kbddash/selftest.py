"""Offline checks: colour, layers, protocol, hooks and the two servers.

Nothing here touches the keyboard or a screen. The only file writes are in
temporary directories, and the server checks use a fake sink.
"""

from __future__ import annotations

import asyncio
import json
import os
import stat
import subprocess
import tempfile
import time
import types
from pathlib import Path

from . import arbiter
from .animations import (
    AlertWave,
    AnimationManager,
    Chase,
    DangerBlink,
    DirectionalWave,
    DoubleFlash,
    FaceScan,
    Pulse,
    Ripple,
    Sweep,
    VoicePulse,
    Wave,
    WeatherFlash,
    GREEN,
    RED,
    WHITE,
    YELLOW,
    burst_envelope,
)
from .color import Fader, hex_to_rgb, mix, rgb_to_hex, temperature_color
from .compositor import Compositor
from .daemon import Dashboard, Stats, _battery_status, full_charge_transition
from .config import (
    Config,
    ConfigError,
    TypingConfig,
    WaterConfig,
    WeatherConfig,
    load,
)
from .hooks import apply as apply_hook
from .hooks import bash_block, remove as remove_hook, zsh_block
from .notifications import parse_block
from .output import (
    AcerOutput,
    OutputConfig,
    OutputError,
    OutputLease,
    encode_zones,
    read_zones,
)
from .protocol import (
    Action,
    ProtocolError,
    get_status_http,
    parse_line,
    send_http,
    send_unix,
)
from .server import EventServer
from .service import unit as service_unit
from .sensors import (
    NetworkMeter,
    Snapshot,
    TypingWatcher,
    _wifi_radio_blocked,
)
from .state import WaterTracker
from .voicelog import parse_line as parse_voice_line
from .watcher import parse_line as parse_journal_line
from .weather import (
    Weather,
    WeatherWatcher,
    base_color,
    flicker,
    kind_for,
    parse_current,
    parse_location,
    tint,
)


def run(cfg: Config, out=print) -> int:
    failures = 0

    def check(name: str, condition: bool, detail: str = "") -> None:
        nonlocal failures
        if not condition:
            failures += 1
        mark = "PASS" if condition else "FAIL"
        out(f"  [{mark}] {name}" + (f"  ({detail})" if detail else ""))

    def section(title: str) -> None:
        out("")
        out(f"  {title}")

    section("colour")
    check("hex round trip", hex_to_rgb("#7aff3b") == (122, 255, 59)
          and rgb_to_hex((122, 255, 59)) == "7aff3b")
    check("short hex is expanded", hex_to_rgb("7af") == (119, 170, 255))
    check("temperature is blue when cold", temperature_color(20)[2] > 200)
    check("temperature is red when hot",
          temperature_color(85)[0] > 200 and temperature_color(85)[1] < 80)
    check("mix lands in the middle", mix((0, 0, 0), (200, 100, 40), 0.5) == (100, 50, 20))

    hot = Fader(attack=0.1, release=1.0)
    hot.prime([(0, 0, 0)] * 4)
    bright = hot.update([(255, 255, 255)] * 4, 0.1)
    cold = Fader(attack=0.1, release=1.0)
    cold.prime([(255, 255, 255)] * 4)
    dark = cold.update([(0, 0, 0)] * 4, 0.1)
    check(
        "the fader brightens faster than it darkens",
        bright[0][0] > 255 - dark[0][0],
        f"{bright[0][0]} vs {255 - dark[0][0]}",
    )
    check("the fader stays in range",
          all(0 <= channel <= 255 for zone in bright for channel in zone))

    section("no screen capture")
    module_dir = Path(__file__).resolve().parent
    check("the ambient screen module is gone", not (module_dir / "ambient.py").exists())
    daemon_source = (module_dir / "daemon.py").read_text(encoding="utf-8")
    check(
        "the daemon has no screen-capture import",
        "ambientkeys.capture" not in daemon_source
        and "ScreenCast" not in daemon_source,
    )
    check("there is no ambient configuration", not hasattr(Config(), "ambient"))

    section("config")
    Config().validate()
    check("defaults validate", True)
    broken = Config()
    broken.color.base = "not-a-colour"
    try:
        broken.validate()
        raised = False
    except ConfigError:
        raised = True
    check("a bad static base colour is refused", raised)
    broken = Config()
    broken.status.mode = "zones"
    try:
        broken.validate()
        raised = False
    except ConfigError:
        raised = True
    check("the removed four-zone mode is refused", raised)
    broken = Config()
    broken.events.fan_delta = 0
    try:
        broken.validate()
        raised = False
    except ConfigError:
        raised = True
    check("a zero fan delta is refused", raised)

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "config.toml"
        example = Config()
        example.color.brightness = 77
        example.color.base = "#102030"
        example.dashboard.socket = str(Path(folder) / "kbd.sock")
        path.write_text(example.to_toml(), encoding="utf-8")
        loaded = load(path)
        check(
            "TOML round trip keeps values",
            loaded.color.brightness == 77
            and loaded.color.base == "#102030",
        )
        unknown_path = Path(folder) / "unknown.toml"
        unknown_path.write_text("[status]\nbogus = 1\n", encoding="utf-8")
        unknown = load(unknown_path)
        check("unknown keys are reported", "status.bogus" in unknown.unknown)
        try:
            load(Path(folder) / "missing.toml")
            raised = False
        except ConfigError:
            raised = True
        check("a missing explicit config is an error", raised)
        old_wifi = Path(folder) / "old-wifi.toml"
        old_wifi.write_text('[status]\nmode = "wifi"\n', encoding="utf-8")
        old_wifi_cfg = load(old_wifi)
        check("an old Wi-Fi mode opens as battery",
              old_wifi_cfg.status.mode == "battery")

    check("a low 9.96% status stays below 10%",
          _battery_status(9.96, 10.0) == 9.9)
    check("exactly 10% status is not low",
          _battery_status(10.0, 10.0) == 10.0)

    section("rfkill")
    with tempfile.TemporaryDirectory() as tmp:
        rfkill = Path(tmp) / "rfkill"
        net = Path(tmp) / "net"
        rfkill.mkdir()
        net.mkdir()
        for index, name, blocked in (
            (0, "phy0", False),
            (1, "phy1", True),
            (2, "acer-wireless", False),
        ):
            node = rfkill / f"rfkill{index}"
            node.mkdir()
            (node / "type").write_text("wlan", encoding="utf-8")
            (node / "name").write_text(name, encoding="utf-8")
            (node / "soft").write_text("1" if blocked else "0", encoding="utf-8")
            (node / "hard").write_text("0", encoding="utf-8")
        for index, phy in ((0, "phy0"), (1, "phy1")):
            interface = net / f"wlan{index}"
            interface.mkdir()
            phy_dir = net / phy
            phy_dir.mkdir()
            (interface / "phy80211").symlink_to(phy_dir)
        check("a blocked secondary radio is ignored for a working interface",
              not _wifi_radio_blocked("wlan0", rfkill, net))
        check("a blocked interface radio is detected",
              _wifi_radio_blocked("wlan1", rfkill, net))
        check("the working interface is not suppressed by the secondary",
              not _wifi_radio_blocked("", rfkill, net))
        platform = rfkill / "rfkill2" / "soft"
        platform.write_text("1", encoding="utf-8")
        check("a blocked platform WLAN node is a radio-off",
              _wifi_radio_blocked("wlan0", rfkill, net))

    section("protocol")
    action = parse_line("event build_done success")
    check("build_done is a command event", action.event == "command_finished"
          and action.args[0] == "success")
    action = parse_line("event command_finished failure 42.5")
    check("a failure keeps its duration", action.args == ("failure", "42.5"))
    action = parse_line("event command_finished 2 45")
    check("a non-zero shell status is a failure", action.args == ("failure", "45"))
    action = parse_line("event command_finished 130 41")
    check("a signal status is a failure", action.args == ("failure", "41"))
    action = parse_line("event notification Google Chrome")
    check("a notification keeps the app name", action.args == ("Google Chrome",))
    action = parse_line("event mode battery")
    check("mode is part of the protocol", action.event == "mode" and action.args == ("battery",))
    action = parse_line("event charger_unplugged")
    check("charger_unplugged is accepted", action.event == "charger_unplugged")
    action = parse_line("event fan_change 2500")
    check("a fan change defaults to the left fan",
          action.event == "fan_change" and action.args == ("left", "2500"))
    action = parse_line("event fan_change right 2600")
    check("a right fan change keeps its side",
          action.args == ("right", "2600"))
    action = parse_line("event wifi_change disconnected MyNet")
    check("a Wi-Fi disconnect keeps its state",
          action.event == "wifi_change"
          and action.args == ("disconnected", "MyNet"))
    action = parse_line("event wifi_disconnected")
    check("wifi_disconnected aliases a disconnect, not a connect",
          action.event == "wifi_change"
          and action.args == ("disconnected", ""))
    action = parse_line("event wifi_connected")
    check("wifi_connected aliases a connection",
          action.event == "wifi_change"
          and action.args == ("connected", ""))
    for line in ("event mode zones", "event mode vu", "event mode wifi"):
        try:
            parse_line(line)
            raised = False
        except ProtocolError:
            raised = True
        check(f"removed mode is refused: {line!r}", raised)
    action = parse_line("event voice stop")
    check("voice stop means idle", action.args == ("idle",))
    action = parse_line("event flash #ff0000")
    check("a flash keeps its colour", action.args == ("#ff0000",))
    action = parse_line("event water")
    check("water is an alias for a drink", action.event == "water_drank")
    action = parse_line("event water_due")
    check("water_due is a notification wave", action.event == "water_due")
    action = parse_line("event charger_plugged")
    check("charger_plugged is accepted", action.event == "charger_plugged")
    for line in (
        "build_done success",
        "event",
        "event nope",
        "event command_finished maybe",
        "event voice dancing",
        "event flash nope",
        "event water extra",
        "event command_finished success 400000",
    ):
        try:
            parse_line(line)
            raised = False
        except ProtocolError:
            raised = True
        check(f"malformed line is refused: {line!r}", raised)
    try:
        parse_line("event " + "x" * 600)
        raised = False
    except ProtocolError:
        raised = True
    check("an over-long line is refused", raised)
    check(
        "control characters are removed from an app",
        parse_line("event notification \x01bad\x02").args[0] == "bad",
    )
    action = parse_line("event danger rm -rf /tmp/x")
    check("danger keeps its reason",
          action.event == "danger" and action.args == ("rm -rf /tmp/x",))
    action = parse_line("event face scanning")
    check("face scanning is part of the protocol",
          action.event == "face" and action.args == ("scanning",))
    action = parse_line("event facelock success")
    check("facelock is an alias for face",
          action.event == "face" and action.args == ("success",))
    action = parse_line("event charge_complete")
    check("a complete charge has its own event", action.event == "charge_complete")
    for line in (
        "event face dancing",
        "event face success extra",
        "event charge_complete now",
    ):
        try:
            parse_line(line)
            raised = False
        except ProtocolError:
            raised = True
        check(f"malformed face/charge line is refused: {line!r}", raised)

    section("animations")
    sweep = Sweep(duration=1.0)
    sweep.begin(0.0)
    middle = sweep.render(0.55)
    check("the success sweep lights up mid-way", any(alpha > 0.2 for _, alpha in middle))
    check("the sweep is empty at the start", all(alpha == 0 for _, alpha in sweep.render(0.0)))
    check("the sweep is empty at the end", all(alpha == 0 for _, alpha in sweep.render(1.0)))

    flash = DoubleFlash(bursts=2, on=0.24, off=0.30, soft=0.07)
    flash.begin(0.0)
    check("the failure flash is on in its first burst",
          all(alpha > 0.5 for _, alpha in flash.render(0.1)))
    check("the failure flash has a dark gap",
          all(alpha == 0 for _, alpha in flash.render(0.40)))
    check("the failure flash fires twice",
          all(alpha > 0.5 for _, alpha in flash.render(0.60)))
    check("the burst envelope is bounded",
          0.0 <= burst_envelope(0.1, 2, 0.24, 0.30, 0.07) <= 1.0)

    voice = VoicePulse(duration=2.0)
    voice.begin(0.0)
    check("voice fades in", all(alpha < 0.1 for _, alpha in voice.render(0.01)))
    check("voice fades out", all(alpha < 0.1 for _, alpha in voice.render(1.99)))
    chase = Chase(duration=30.0)
    chase.begin(0.0)
    wave = Wave(duration=30.0)
    wave.begin(0.0)
    check("the chase and wave stay in range",
          all(0 <= alpha <= 1 for _, alpha in chase.render(1.0))
          and all(0 <= alpha <= 1 for _, alpha in wave.render(1.0)))

    manager = AnimationManager(max_queue=4, min_gap=0.4)
    first = Sweep(duration=0.4, name="first")
    urgent = DoubleFlash(duration=0.4, name="urgent", priority=90)
    manager.submit(first, 0.0)
    manager.submit(urgent, 0.1)
    check("a higher priority preempts the visible event", manager.active == "urgent")

    queued = AnimationManager(max_queue=4, min_gap=0.0)
    short = Sweep(duration=0.2, name="short")
    later = Pulse(duration=0.2, name="later")
    queued.submit(short, 0.0)
    queued.submit(later, 0.0)
    check("a lower priority waits its turn", queued.active == "short" and queued.queue_len == 1)
    _, next_name = queued.render(0.3)
    check("the queued event starts when the first ends", next_name == "later")

    throttled = AnimationManager(min_gap=1.0)
    throttled.submit(Wave(color=(1, 1, 1)), 0.0, key="notification", gap=1.0)
    second = throttled.submit(Wave(color=(1, 1, 1)), 0.2, key="notification", gap=1.0)
    check("repeat notifications are throttled", second.startswith("throttled"))

    voice_group = AnimationManager()
    voice_group.submit(Chase(duration=30.0), 0.0)
    voice_group.submit(VoicePulse(duration=30.0), 0.1, replace_group=True)
    check("a new voice state replaces the old one",
          voice_group.active == "voice:listening" and voice_group.queue_len == 0)

    section("sensors")
    meter = NetworkMeter()
    counters = {"wlan0": types.SimpleNamespace(bytes_recv=1000, bytes_sent=100)}
    meter.update(0.0, counters, "wlan0")
    counters = {"wlan0": types.SimpleNamespace(bytes_recv=1_001_000, bytes_sent=100_100)}
    down, up, interface = meter.update(1.0, counters, "wlan0")
    check("network rates move", down > 0 and up > 0 and interface == "wlan0",
          f"{down:.0f} {up:.0f}")
    check("network rates cannot go negative",
          meter.update(2.0, {"wlan0": types.SimpleNamespace(bytes_recv=0, bytes_sent=0)}, "wlan0")[0] == 0)
    check("empty counters mean zero",
          NetworkMeter().update(1.0, {}, "") == (0.0, 0.0, "none"))
    typing = TypingWatcher(TypingConfig(enabled=False))
    check("typing is off when disabled", typing.heat(0.0) == 0.0 and typing.error == "")

    section("water reminder")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "state.json"
        tracker = WaterTracker(WaterConfig(interval=30.0), path=path, now=1000.0)
        check("a fresh timer is not due", not tracker.due(1000.0))
        check("the timer becomes due", tracker.due(1000.0 + 1801.0))
        tracker.mark_drank(1000.0 + 1801.0)
        check("drinking resets the timer", not tracker.due(1000.0 + 1801.0))
        again = WaterTracker(WaterConfig(interval=30.0), path=path, now=1000.0 + 1802.0)
        check("the timer survives a restart", not again.due(1000.0 + 1802.0))
        path.write_text("not json\n", encoding="utf-8")
        corrupt = WaterTracker(WaterConfig(interval=30.0), path=path, now=5000.0)
        check("a corrupt state file starts a fresh timer", not corrupt.due(5000.0))

    section("single writer")
    with tempfile.TemporaryDirectory() as folder:
        previous_state = os.environ.get("XDG_STATE_HOME")
        os.environ["XDG_STATE_HOME"] = folder
        try:
            first = OutputLease().acquire()
            try:
                try:
                    OutputLease().acquire()
                    blocked = False
                except OutputError:
                    blocked = True
                check("a second dashboard cannot take the output lease", blocked)
            finally:
                first.release()
            reclaimed = OutputLease().acquire()
            reclaimed.release()
            check("the output lease is released cleanly", True)
        finally:
            if previous_state is None:
                os.environ.pop("XDG_STATE_HOME", None)
            else:
                os.environ["XDG_STATE_HOME"] = previous_state

    section("zone writer")
    with tempfile.TemporaryDirectory() as folder:
        attribute = Path(folder) / "per_zone_mode"
        initial = "000000,000000,000000,000000,0"
        attribute.write_text(initial, encoding="utf-8")
        sink = AcerOutput(OutputConfig(sysfs_path=str(attribute), restore=True))
        sink.open()
        colour = [(1, 2, 3)] * 4
        sink.write(colour, 50)
        written = attribute.read_text(encoding="utf-8").strip()
        first = sink.writes
        sink.write(colour, 50)
        deduped = sink.writes
        sink.write(colour, 50, force=True)
        forced = sink.writes
        sink.close()
        check("the payload matches per_zone_mode", written == "010203,010203,010203,010203,50",
              written)
        check("unchanged payloads are skipped", (first, deduped, forced) == (1, 1, 2))
        check("close restores the previous bytes",
              attribute.read_text(encoding="utf-8").strip() == initial)
        check("encode_zones is stable", encode_zones(colour, 50) == written)

    section("static base")
    base = Config()
    base.color.base = "#102030"
    base.typing.enabled = False
    base_comp = Compositor(base, AnimationManager())
    result = base_comp.render(1.0, Snapshot(at=1.0), [hex_to_rgb("#102030")] * 4)
    check("the static base is the compositor's base layer",
          result.zones == [(16, 32, 48)] * 4, str(result.zones))

    section("compositor")
    base = [(10, 20, 30)] * 4
    modes = Config()
    modes.typing.enabled = False

    def composed(snapshot, mode="battery"):
        return Compositor(modes, AnimationManager()).render(
            1.0, snapshot, base, mode=mode
        )

    quarter = composed(Snapshot(battery_percent=25.0, battery_plugged=False))
    check("25% battery lights only zone 1",
          quarter.zones[0] != base[0]
          and quarter.zones[1] == base[1]
          and quarter.zones[2] == base[2]
          and quarter.zones[3] == base[3], str(quarter.zones))
    thirty = composed(Snapshot(battery_percent=30.0, battery_plugged=False))
    check("30% battery lights zone 2 only partly",
          thirty.zones[0] != base[0]
          and thirty.zones[1] != base[1]
          and thirty.zones[2] == base[2]
          and thirty.zones[3] == base[3], str(thirty.zones))
    thirty_five = composed(
        Snapshot(battery_percent=35.0, battery_plugged=False)
    )
    half = composed(Snapshot(battery_percent=50.0, battery_plugged=False))
    check("35% lights zone 2 less than 50% does",
          thirty_five.zones[1] != base[1]
          and sum(thirty_five.zones[1]) < sum(half.zones[1]),
          f"{thirty_five.zones[1]} vs {half.zones[1]}")
    check("50% battery lights zones 1 and 2 fully",
          half.zones[0] != base[0] and half.zones[1] != base[1]
          and half.zones[2] == base[2] and half.zones[3] == base[3],
          str(half.zones))
    check("the battery bar dims from the right to the left",
          quarter.zones[1] == base[1] and half.zones[1] != base[1],
          str(quarter.zones))

    charging = composed(Snapshot(battery_percent=55.0, battery_plugged=True))
    check("charging shows the same blue bar",
          charging.zones[0][2] > charging.zones[0][1]
          and charging.zones[1] != base[1]
          and charging.zones[2] != base[2]
          and charging.zones[3] == base[3],
          str(charging.zones))
    discharging = composed(
        Snapshot(battery_percent=55.0, battery_plugged=False)
    )
    check("on battery is blue",
          discharging.zones[0][2] > discharging.zones[0][1],
          str(discharging.zones[0]))
    low_battery = composed(
        Snapshot(battery_percent=9.0, battery_plugged=False)
    )
    check("below 10% the whole keyboard breathes blue",
          all(zone[2] > zone[0] for zone in low_battery.zones)
          and low_battery.alert == "battery low", str(low_battery.zones))
    breath = Compositor(modes, AnimationManager())
    peak = [[float(channel) for channel in base[0]] for _ in range(4)]
    breath._apply_low_battery(peak, 1.25)
    trough = [[float(channel) for channel in base[0]] for _ in range(4)]
    breath._apply_low_battery(trough, 3.75)
    check("the low-battery breath swings from almost dark to bright blue",
          min(zone[2] for zone in trough) < 80.0
          and min(zone[2] for zone in peak) > 220.0,
          f"{trough[0]} {peak[0]}")
    breather = Compositor(modes, AnimationManager())
    low_snapshot = Snapshot(battery_percent=9.0, battery_plugged=False)
    blues = []
    for step in range(300):
        frame = breather.render(1.0 + step / 30.0, low_snapshot, base)
        blues.append(frame.zones[0][2])
    check("the low-battery breath survives the fader",
          min(blues) < 80 and max(blues) > 220,
          f"{min(blues)}..{max(blues)}")
    switcher = Compositor(modes, AnimationManager())
    on_charging = Snapshot(battery_percent=9.0, battery_plugged=True)
    swings = []
    for step in range(80):
        frame = switcher.render(1.0 + step / 30.0, low_snapshot, base)
        swings.append(frame.zones[0][2])
    for step in range(200):
        settled = switcher.render(1.0 + (80 + step) / 30.0, on_charging, base)
    check("plugging in stops the breath and the blue bar settles",
          max(swings) - min(swings) > 120
          and settled.zones[0] == (42, 142, 255)
          and settled.alert == "charging",
          f"{min(swings)}..{max(swings)} {settled.zones[0]}")
    low_charging = composed(
        Snapshot(battery_percent=5.0, battery_plugged=True)
    )
    check("below 10% while charging stops the breath for the blue bar",
          low_charging.zones[0][2] > low_charging.zones[0][1]
          and low_charging.zones[1] == base[1]
          and low_charging.zones[2] == base[2]
          and low_charging.zones[3] == base[3]
          and low_charging.alert == "charging",
          str(low_charging.zones))
    low_on_battery = Snapshot(battery_percent=9.0, battery_plugged=False)
    low_on_charger = Snapshot(battery_percent=9.0, battery_plugged=True)
    check("the low-battery predicate is false while charging",
          not low_on_charger.is_battery_low(10.0)
          and low_on_battery.is_battery_low(10.0))
    at_ten = composed(
        Snapshot(battery_percent=10.0, battery_plugged=False)
    )
    check("10% is not the bright-blue warning",
          at_ten.zones[0][2] > at_ten.zones[0][0]
          and at_ten.zones[1] == base[1]
          and at_ten.zones[2] == base[2]
          and at_ten.zones[3] == base[3]
          and at_ten.alert == "", str(at_ten.zones))
    zero_battery = composed(
        Snapshot(battery_percent=0.0, battery_plugged=False)
    )
    check("0% also breathes the whole keyboard bright blue",
          all(zone[2] > zone[0] for zone in zero_battery.zones)
          and zero_battery.alert == "battery low",
          str(zero_battery.zones))
    low_cpu = composed(
        Snapshot(battery_percent=9.0, battery_plugged=False, cpu_temp=90.0)
    )
    check("CPU heat wins over the bright-blue low battery",
          low_cpu.zones[0][0] > low_cpu.zones[0][2]
          and low_cpu.zones[1][2] > low_cpu.zones[1][0]
          and low_cpu.zones[2][2] > low_cpu.zones[2][0]
          and low_cpu.zones[3][2] > low_cpu.zones[3][0]
          and low_cpu.alert == "cpu hot", str(low_cpu.zones))
    low_gpu = composed(
        Snapshot(battery_percent=9.0, battery_plugged=False, gpu_temp=90.0)
    )
    check("GPU heat wins over the bright-blue low battery",
          low_gpu.zones[3][0] > low_gpu.zones[3][2]
          and low_gpu.zones[0][2] > low_gpu.zones[0][0]
          and low_gpu.zones[1][2] > low_gpu.zones[1][0]
          and low_gpu.zones[2][2] > low_gpu.zones[2][0]
          and low_gpu.alert == "gpu hot", str(low_gpu.zones))

    hot_cpu = composed(Snapshot(cpu_temp=86.0))
    check("a hot CPU turns only the left zone red",
          hot_cpu.zones[0][0] > hot_cpu.zones[0][1]
          and hot_cpu.zones[3] == base[3]
          and hot_cpu.alert == "cpu hot", str(hot_cpu.zones))
    hot_gpu = composed(Snapshot(gpu_temp=84.0))
    check("a hot GPU turns only the right zone red",
          hot_gpu.zones[3][0] > hot_gpu.zones[3][1]
          and hot_gpu.zones[0] == base[0]
          and hot_gpu.alert == "gpu hot", str(hot_gpu.zones))
    board = object.__new__(Dashboard)
    board.cfg = Config()
    board._fan_reference = (None, None)
    ramp = []
    for rpm in range(2000, 2161, 10):
        ramp.extend(board._fan_jump(Snapshot(fan_rpm=float(rpm))))
    check("a gradual 10 RPM/s left fan ramp sends one left wave",
          ramp == [("left", 2120.0)], str(ramp))
    one_step = object.__new__(Dashboard)
    one_step.cfg = Config()
    one_step._fan_reference = (None, None)
    one_step._fan_jump(Snapshot(fan_rpm=2000.0))
    check("one large left fan step sends its speed",
          one_step._fan_jump(Snapshot(fan_rpm=2200.0))
          == [("left", 2200.0)])
    right = object.__new__(Dashboard)
    right.cfg = Config()
    right._fan_reference = (None, None)
    right._fan_jump(Snapshot(fan_rpm=2000.0, fan2_rpm=2000.0))
    check("the right fan reports the right side",
          right._fan_jump(Snapshot(fan_rpm=2000.0, fan2_rpm=2200.0))
          == [("right", 2200.0)])
    late = object.__new__(Dashboard)
    late.cfg = Config()
    late._fan_reference = (2000.0, None)
    check("a late right fan is seeded without a false wave",
          late._fan_jump(Snapshot(fan_rpm=2000.0, fan2_rpm=2200.0))
          == [])
    check("a late right fan is detected after its first reading",
          late._fan_jump(Snapshot(fan_rpm=2000.0, fan2_rpm=2320.0))
          == [("right", 2320.0)])
    late_left = object.__new__(Dashboard)
    late_left.cfg = Config()
    late_left._fan_reference = (None, 2100.0)
    check("a late left fan is seeded without a false wave",
          late_left._fan_jump(Snapshot(fan_rpm=1900.0, fan2_rpm=2100.0))
          == [])
    check("a late left fan is detected after its first reading",
          late_left._fan_jump(Snapshot(fan_rpm=2020.0, fan2_rpm=2100.0))
          == [("left", 2020.0)])

    alert_wave = AlertWave(duration=2.6)
    alert_wave.begin(0.0)
    yellow_frame = alert_wave.render(0.1)
    red_frame = alert_wave.render(1.8)
    check("a notification starts yellow and then turns red",
          any(alpha > 0.0 for _, alpha in yellow_frame)
          and any(color == YELLOW for color, _ in yellow_frame)
          and any(color[0] > 150 and color[1] < 100
                  for color, alpha in red_frame if alpha > 0.1),
          f"{yellow_frame} {red_frame}")
    forward = DirectionalWave(duration=1.6)
    forward.begin(0.0)
    forward_pixels = forward.render(0.15)
    backward = DirectionalWave(duration=1.6, reverse=True)
    backward.begin(0.0)
    backward_pixels = backward.render(0.15)
    check("a left fan wave travels left to right",
          forward_pixels[0][1] > forward_pixels[3][1]
          and backward_pixels[3][1] > backward_pixels[0][1]
          and forward_pixels[0][0][2] > 200,
          f"{forward_pixels} {backward_pixels}")
    wifi_wave = DirectionalWave(
        color=YELLOW, duration=1.5, name="wifi:test"
    )
    wifi_wave.begin(0.0)
    wifi_pixels = wifi_wave.render(0.3)
    check("a Wi-Fi connection wave is yellow",
          any(color == YELLOW and alpha > 0.1 for color, alpha in wifi_pixels),
          str(wifi_pixels))
    crest = AlertWave(duration=2.0)
    crest.begin(0.0)
    crest_frame = crest.render(0.75)
    check("a wave crest is fully bright and hides the layers",
          any(alpha == 1.0 for _, alpha in crest_frame)
          and AlertWave().exclusive
          and DirectionalWave().exclusive
          and Wave().exclusive,
          str(crest_frame))

    ripple = Ripple(duration=2.0)
    ripple.begin(0.0)
    middle = ripple.render(0.7)
    ends = ripple.render(1.7)
    check("the full-charge ripple starts in the middle",
          middle[1][1] > middle[0][1] and middle[2][1] > middle[3][1],
          str(middle))
    check("the ripple reaches the ends and hides the layers",
          ends[0][1] > 0.45 and ends[3][1] > 0.45 and Ripple.exclusive,
          str(ends))
    blink = DangerBlink()
    blink.begin(0.0)
    check("sudo/danger blinks the whole keyboard red",
          all(pixel[0] == RED and pixel[1] > 0.5 for pixel in blink.render(0.25))
          and DangerBlink.exclusive)
    check("the danger blink is slow, about two seconds",
          abs(blink.duration - 2.15) < 0.01,
          f"{blink.duration:.2f}s")
    check("the danger blink has a dark gap between bursts",
          blink.render(0.60)[0][1] < 0.1,
          str(blink.render(0.60)[0]))
    check("the third danger burst is near the end",
          blink.render(2.00)[0][0] == RED
          and blink.render(2.00)[0][1] > 0.5,
          str(blink.render(2.00)[0]))
    face_failure = DangerBlink(
        bursts=2, name="face:failure", group="face", priority=80
    )
    face_failure.begin(0.0)
    check("face failure keeps two full red bursts",
          abs(face_failure.duration - 1.30) < 0.01
          and face_failure.render(1.05)[0][0] == RED
          and face_failure.render(1.05)[0][1] > 0.5
          and not face_failure.finished(1.29)
          and face_failure.finished(1.30),
          f"{face_failure.duration:.2f}s {face_failure.render(1.05)[0]}")
    face_chase = FaceScan()
    face_chase.begin(0.0)
    check("the face scan is an exclusive white chase",
          FaceScan.exclusive
          and face_chase.color == WHITE
          and any(color == WHITE and alpha > 0.1
                  for color, alpha in face_chase.render(0.4)),
          str(face_chase.render(0.4)))
    thunder = WeatherFlash(duration=1.0)
    thunder.begin(0.0)
    check("a thunder warning flashes yellow then white",
          thunder.render(0.15)[0][0] == YELLOW
          and thunder.render(0.8)[0][0] == WHITE,
          f"{thunder.render(0.15)[0]} {thunder.render(0.8)[0]}")
    check("the thunder flash waits for the full-charge ripple",
          WeatherFlash().priority < Ripple().priority,
          f"{WeatherFlash().priority} < {Ripple().priority}")
    queued = AnimationManager()
    queued.submit(Ripple(duration=1.0), 0.0)
    queued.submit(WeatherFlash(duration=1.0), 0.0)
    check("a thunder flash queues behind the charge ripple",
          queued.current is not None
          and queued.current.name.startswith("charge")
          and queued.queue_len == 1,
          f"{queued.active} queued {queued.queue_len}")
    queued.update(1.05)
    check("the queued flash plays after the ripple",
          queued.current is not None
          and queued.current.name == "weather:thunder",
          queued.active)

    wifi = object.__new__(Dashboard)
    check("a new Wi-Fi association reports connected",
          wifi._wifi_change(
              Snapshot(wifi_connected=False),
              Snapshot(wifi_connected=True, wifi_ssid="NewNet"),
          ) == ("connected", "NewNet"))
    check("leaving a Wi-Fi network reports disconnected",
          wifi._wifi_change(
              Snapshot(wifi_connected=True, wifi_ssid="NewNet"),
              Snapshot(wifi_connected=False),
          ) == ("disconnected", ""))
    check("switching SSID reports connected",
          wifi._wifi_change(
              Snapshot(wifi_connected=True, wifi_ssid="OldNet"),
              Snapshot(wifi_connected=True, wifi_ssid="NewNet"),
          ) == ("connected", "NewNet"))

    hot_both = composed(Snapshot(cpu_temp=86.0, gpu_temp=84.0))
    check("a hot CPU and GPU use both ends",
          hot_both.zones[0][0] > hot_both.zones[0][1]
          and hot_both.zones[3][0] > hot_both.zones[3][1]
          and hot_both.zones[1] == base[1]
          and hot_both.zones[2] == base[2]
          and hot_both.alert == "cpu and gpu hot", str(hot_both.zones))
    hot_green = Compositor(modes, AnimationManager()).render(
        1.0, Snapshot(cpu_temp=95.0), [(46, 204, 113)] * 4
    )
    check("a hot end is still red over a bright green bar",
          hot_green.zones[0][0] > 190 and hot_green.zones[0][1] < 110,
          str(hot_green.zones[0]))

    resume = Snapshot(battery_percent=50.0, battery_plugged=False, at=1.0)
    resume_manager = AnimationManager()
    resume_comp = Compositor(modes, resume_manager)
    resume_manager.submit(
        VoicePulse(color=(180, 80, 255), duration=5.0, name="voice:test"),
        1.0,
    )
    during = resume_comp.render(1.0, resume, base)
    after = resume_comp.render(6.0, resume, base)
    check("a voice breathing state leaves the battery bar visible",
          during.active == "voice:test"
          and after.active == ""
          and after.zones[0] != base[0]
          and after.zones[1] != base[1], str(after.zones))

    full = Snapshot(battery_percent=100.0, battery_plugged=False, at=1.0)
    exclusive_manager = AnimationManager()
    exclusive_comp = Compositor(modes, exclusive_manager)
    exclusive_comp.render(1.0, full, base)  # prime the fader with the bar
    exclusive_manager.submit(
        AlertWave(duration=2.0, name="notification:test"), 1.2
    )
    dark = exclusive_comp.render(1.6, full, base)
    resumed = exclusive_comp.render(3.4, full, base)
    check("an exclusive wave turns the keyboard dark while it travels",
          dark.active == "notification:test"
          and dark.zones[3] == (0, 0, 0)
          and dark.zones[1] != (0, 0, 0), str(dark.zones))
    check("the battery bar resumes after the exclusive wave",
          resumed.active == ""
          and all(zone != (0, 0, 0) for zone in resumed.zones),
          str(resumed.zones))

    def charger_event(event):
        board = object.__new__(Dashboard)
        board.cfg = Config()
        board.stats = Stats()
        board.log = lambda message: None
        board.manager = AnimationManager()
        reply = board.submit(Action(event))
        return reply, board.manager.current

    plugged_reply, plugged_wave = charger_event("charger_plugged")
    unplugged_reply, unplugged_wave = charger_event("charger_unplugged")
    check("the charger event is an exclusive band that starts dark",
          plugged_reply.get("ok") is True
          and plugged_wave is not None
          and plugged_wave.name == "power:charger_plugged"
          and plugged_wave.exclusive
          and plugged_wave.color == (46, 204, 113)
          and all(alpha == 0.0 for _, alpha in plugged_wave.render(
              plugged_wave.start_at)),
          str(plugged_reply))
    check("plugging and unplugging sweep in opposite directions",
          unplugged_reply.get("ok") is True
          and unplugged_wave is not None
          and unplugged_wave.name == "power:charger_unplugged"
          and unplugged_wave.color == (42, 142, 255)
          and plugged_wave.reverse is False
          and unplugged_wave.reverse is True,
          str(unplugged_reply))

    glow = Config()
    glow_comp = Compositor(glow, AnimationManager())
    typing_hot = Snapshot(typing_heat=1.0, at=1.0)
    result = glow_comp.render(1.0, typing_hot, [(0, 0, 0)] * 4)
    check("typing heat warms the keyboard",
          result.zones[0][0] > result.zones[0][1] > 0,
          str(result.zones[0]))

    events = Config()
    events.typing.enabled = False
    event_manager = AnimationManager()
    event_comp = Compositor(events, event_manager)
    event_manager.submit(Sweep(duration=1.0), 10.0)
    result = event_comp.render(10.5, Snapshot(at=10.5), base)
    check("a success sweep is visible over the layers",
          any(zone[1] > 100 for zone in result.zones), str(result.zones))

    section("ambient precedence")
    default_base = hex_to_rgb(Config().color.base)
    check("the ambient-off default base is blue",
          default_base[2] > default_base[0]
          and default_base[2] > default_base[1],
          str(default_base))
    with tempfile.NamedTemporaryFile(
        "w", suffix="per_zone_mode", delete=False
    ) as handle:
        handle.write("56ca70,2ecc71,2ecc71,2ecc71,100\n")
        zone_path = handle.name
    try:
        check("the zone reader parses ambient-keys' frame",
              read_zones(zone_path) == [
                  (0x56, 0xCA, 0x70),
                  (0x2E, 0xCC, 0x71),
                  (0x2E, 0xCC, 0x71),
                  (0x2E, 0xCC, 0x71),
              ],
              str(read_zones(zone_path)))
    finally:
        os.unlink(zone_path)
    board = object.__new__(Dashboard)
    board.cfg = Config()
    board.manager = AnimationManager()
    check("idle does not override ambient-keys",
          board._override_reason(
              Snapshot(battery_percent=55.0, battery_plugged=False)
          ) == "")
    check("low battery overrides ambient-keys",
          board._override_reason(
              Snapshot(battery_percent=9.0, battery_plugged=False)
          ) == "low battery")
    check("a hot end overrides ambient-keys",
          board._override_reason(Snapshot(cpu_temp=90.0)) == "heat")
    board.manager.submit(Sweep(duration=1.0), 0.0)
    check("a wave overrides ambient-keys",
          board._override_reason(Snapshot()) == "animation")
    check("a full charge is a one-time transition",
          full_charge_transition(
              Snapshot(battery_percent=99.0, battery_plugged=True),
              Snapshot(battery_percent=100.0, battery_plugged=True),
          ))
    check("an already full battery does not repeat it",
          not full_charge_transition(
              Snapshot(battery_percent=100.0, battery_plugged=True),
              Snapshot(battery_percent=100.0, battery_plugged=True),
          ))
    check("a daemon starting full does not celebrate",
          not full_charge_transition(
              Snapshot(), Snapshot(battery_percent=100.0, battery_plugged=True)
          ))
    check("unplugged full does not celebrate",
          not full_charge_transition(
              Snapshot(battery_percent=99.0, battery_plugged=False),
              Snapshot(battery_percent=100.0, battery_plugged=False),
          ))
    weather_frame = Compositor(modes, AnimationManager()).render(
        1.0,
        Snapshot(battery_percent=100.0, battery_plugged=True),
        [(0, 0, 0)] * 4,
        weather=[(20, 60, 150)] * 4,
    )
    check("the weather idle replaces the battery bar",
          weather_frame.mode == "weather"
          and weather_frame.alert == "weather idle"
          and weather_frame.zones == [(20, 60, 150)] * 4,
          str(weather_frame))
    mimic = Compositor(modes, AnimationManager()).render(
        1.0,
        Snapshot(cpu_temp=90.0),
        [(10, 20, 30)] * 4,
        ambient_heat=True,
    )
    check("ambient heat keeps the cool zones and paints the hot end red",
          mimic.mode == "ambient"
          and mimic.zones[1] == (10, 20, 30)
          and mimic.zones[2] == (10, 20, 30)
          and mimic.zones[0][0] > 190
          and mimic.zones[0][1] < 100,
          str(mimic.zones))

    section("keyboard lease")
    with tempfile.TemporaryDirectory() as folder:
        previous_runtime = os.environ.get("XDG_RUNTIME_DIR")
        os.environ["XDG_RUNTIME_DIR"] = folder
        try:
            screen = arbiter.claim(
                arbiter.OWNER_AMBIENT,
                arbiter.PRIORITY_AMBIENT,
                "screen",
                ttl=10.0,
                now=100.0,
            )
            idle = arbiter.claim(
                arbiter.OWNER_DASHBOARD,
                arbiter.PRIORITY_DASHBOARD_IDLE,
                "battery",
                ttl=10.0,
                now=100.1,
            )
            check("ambient-keys keeps the idle battery bar out",
                  idle.owner == arbiter.OWNER_AMBIENT, idle.owner)
            check("the ambient lease is recorded", screen.owner == "ambient-keys")
            alert = arbiter.claim(
                arbiter.OWNER_DASHBOARD,
                arbiter.PRIORITY_DASHBOARD_ALERT,
                "notification",
                ttl=10.0,
                now=100.2,
            )
            check("a notification preempts the screen mimic",
                  alert.owner == arbiter.OWNER_DASHBOARD, alert.owner)
            refused = arbiter.claim(
                arbiter.OWNER_AMBIENT,
                arbiter.PRIORITY_AMBIENT,
                "screen",
                ttl=10.0,
                now=100.3,
            )
            check("ambient-keys cannot write during the wave",
                  refused.owner == arbiter.OWNER_DASHBOARD, refused.owner)
            check("a stale lease frees the keyboard",
                  arbiter.holder(now=200.0) is None)
            again = arbiter.claim(
                arbiter.OWNER_AMBIENT,
                arbiter.PRIORITY_AMBIENT,
                "screen",
                ttl=10.0,
                now=200.0,
            )
            check("ambient-keys takes the keyboard back",
                  again.owner == arbiter.OWNER_AMBIENT)
            check("releasing frees the keyboard",
                  arbiter.release(arbiter.OWNER_AMBIENT)
                  and arbiter.holder(now=200.0) is None)
            real = time.monotonic()
            arbiter.claim(
                arbiter.OWNER_AMBIENT,
                arbiter.PRIORITY_AMBIENT,
                "screen",
                ttl=10.0,
                now=real,
            )
            board = object.__new__(Dashboard)
            board._ambient_process = ""
            check("a fresh screen lease counts as ambient",
                  board._ambient_active())
            arbiter.claim(
                arbiter.OWNER_AMBIENT,
                arbiter.PRIORITY_AMBIENT_OFF,
                "off",
                ttl=10.0,
                now=real + 0.1,
            )
            check("a switched-off ambient leaves the bar alone",
                  not board._ambient_active())
            arbiter.release(arbiter.OWNER_AMBIENT)
            arbiter.claim(
                arbiter.OWNER_DASHBOARD,
                arbiter.PRIORITY_DASHBOARD_IDLE,
                "battery",
                ttl=10.0,
                now=real + 0.2,
            )
            board._ambient_process = (
                "python3 /home/sunil/necro/ambient-keys/ambient-keys run --web"
            )
            check("a fresh dashboard lease beats the process scan",
                  not board._ambient_active())
            arbiter.release(arbiter.OWNER_DASHBOARD)
            check("with no lease the process scan counts as ambient",
                  board._ambient_active())
            board._ambient_process = ""
            dry = object.__new__(Dashboard)
            dry.dry_run = True
            dry_lease = dry._take_lease(
                arbiter.PRIORITY_DASHBOARD_IDLE, "dry"
            )
            check("a dry run leases locally and writes no shared lease",
                  arbiter.granted(dry_lease, arbiter.OWNER_DASHBOARD)
                  and arbiter.holder() is None)
            dry._drop_lease()
            check("a dry run never drops the live lease",
                  arbiter.holder() is None)
            os.environ["XDG_RUNTIME_DIR"] = "/proc/1"
            try:
                failed = arbiter.claim(
                    arbiter.OWNER_DASHBOARD,
                    arbiter.PRIORITY_DASHBOARD_IDLE,
                    "test",
                    ttl=1.0,
                )
                check("an unwritable runtime directory fails open",
                      arbiter.granted(failed, arbiter.OWNER_DASHBOARD))
            finally:
                os.environ["XDG_RUNTIME_DIR"] = folder
            sibling = (
                Path(__file__).resolve().parents[2]
                / "ambient-keys"
                / "ambientkeys"
                / "arbiter.py"
            )
            if sibling.exists():
                import importlib.util

                spec = importlib.util.spec_from_file_location(
                    "ambient_arbiter_copy", sibling
                )
                module = importlib.util.module_from_spec(spec)
                assert spec.loader is not None
                import sys

                sys.modules[spec.name] = module
                spec.loader.exec_module(module)
                names = (
                    "TTL",
                    "PRIORITY_AMBIENT",
                    "PRIORITY_DASHBOARD_IDLE",
                    "PRIORITY_DASHBOARD_ALERT",
                    "PRIORITY_AMBIENT_OFF",
                    "OWNER_DASHBOARD",
                    "OWNER_AMBIENT",
                )
                check("the ambient-keys lease copy has the same contract",
                      all(
                          getattr(module, name) == getattr(arbiter, name)
                          for name in names
                      ))
        finally:
            if previous_runtime is None:
                os.environ.pop("XDG_RUNTIME_DIR", None)
            else:
                os.environ["XDG_RUNTIME_DIR"] = previous_runtime

    section("weather idle")
    payload = {
        "current": {
            "temperature_2m": 2.0,
            "weather_code": 3,
            "is_day": 1,
            "precipitation": 0.0,
            "wind_speed_10m": 5.0,
        }
    }
    weather = parse_current(payload, 50.9, 8.0, "Siegen", now=1.0)
    check("Open-Meteo's current block parses",
          weather.temperature == 2.0 and weather.kind == "clouds",
          str(weather.facts()))
    cold = base_color(Weather(temperature=0.0, code=0))
    warm = base_color(Weather(temperature=28.0, code=0))
    check("cold weather is blue and warm weather is orange",
          cold[2] > cold[0] and warm[0] > warm[2], f"{cold} {warm}")
    rain = Weather(temperature=10.0, code=61)
    values = [tint(rain, second)[0][1] for second in (0.0, 1.2, 2.4, 3.6)]
    check("rain flickers slowly", max(values) - min(values) > 10, str(values))
    check("the WMO codes map to rain, snow and thunder",
          kind_for(61) == "rain"
          and kind_for(71) == "snow"
          and kind_for(95) == "thunder")
    check("a weather flicker stays in range",
          0.0 < flicker(rain, 1.0) <= 1.0)
    from .system import _ambient_run

    check("the ambient process scan matches the real engine only",
          _ambient_run(["python3", "/home/sunil/necro/ambient-keys/ambient-keys", "run", "--web"])
          and _ambient_run(["/usr/bin/ambient-keys", "run"])
          and _ambient_run(["python3", "-m", "ambientkeys", "run"])
          and not _ambient_run(["python3", "./ambient-keys", "selftest"])
          and not _ambient_run(["vim", "ambient-keys", "run"])
          and not _ambient_run(["systemctl", "--user", "start", "ambient-keys"]))
    check("geolocation parses both services",
          parse_location({"latitude": "50.9", "longitude": "8.0", "city": "Siegen"})
          == (50.9, 8.0, "Siegen")
          and parse_location({"lat": 50.9, "lon": 8.0})[0] == 50.9)
    try:
        parse_current({"current": {"temperature_2m": "warm"}}, 0, 0)
        raised = False
    except ValueError:
        raised = True
    check("a malformed weather payload is refused", raised)
    with tempfile.TemporaryDirectory() as folder:
        previous_state = os.environ.get("XDG_STATE_HOME")
        os.environ["XDG_STATE_HOME"] = folder
        try:
            cache = WeatherWatcher(WeatherConfig())
            cache.weather = Weather(
                temperature=3.0, code=3, place="Siegen"
            )
            cache._save_location(50.9, 8.0, "Siegen")
            cache.save()
            stored = json.loads(
                (Path(folder) / "kbd-dashboard" / "weather.json").read_text(
                    encoding="utf-8"
                )
            )
            check("the weather cache keeps the geolocation",
                  stored.get("location", {}).get("place") == "Siegen"
                  and stored.get("weather", {}).get("temperature") == 3.0,
                  str(stored))
            restarted = WeatherWatcher(WeatherConfig())
            restarted.load()
            check("the weather cache reloads",
                  restarted.weather is not None
                  and restarted.weather.code == 3)
        finally:
            if previous_state is None:
                os.environ.pop("XDG_STATE_HOME", None)
            else:
                os.environ["XDG_STATE_HOME"] = previous_state

    section("journal watch")
    check("a Howdy approval is a face success",
          parse_journal_line(
              "pam_howdy(gdm-password:auth): Login approved"
          ) == ("face", "success"))
    check("a Howdy timeout is a face failure",
          parse_journal_line(
              "pam_howdy(sudo:auth): Failure, timeout reached"
          ) == ("face", "failure"))
    check("a sudo execution line is a danger",
          parse_journal_line(
              "sunil: Executing command [USER=root] [TTY=/dev/pts/0] "
              "[COMMAND=/usr/bin/apt update]"
          ) == ("danger", "/usr/bin/apt update"))
    check("unrelated journal output is ignored",
          parse_journal_line("wpa_supplicant: CTRL-EVENT-BEACON-LOSS") is None)

    section("notification parser")
    sample = [
        "method call time=1.0 sender=:1.1 -> destination=org.freedesktop.DBus "
        "serial=2 path=/org/freedesktop/Notifications; "
        "interface=org.freedesktop.Notifications; member=Notify\n",
        '   string "kdash-test"\n',
        "   uint32 0\n",
        '   string ""\n',
        '   string "test"\n',
        '   string "body"\n',
        "   array [\n",
        "   ]\n",
        "   int32 -1\n",
    ]
    check("a Notify call names its app", parse_block(sample) == "kdash-test")
    signal = [
        "signal time=1.0 sender=:1.1 -> destination=:1.2 serial=2 "
        "path=/org/freedesktop/Notifications; "
        "interface=org.freedesktop.Notifications; member=Notify\n",
    ]
    check("a signal is not a notification call", parse_block(signal) is None)
    icon = [
        "method call time=1.0 sender=:1.1 -> destination=:1.2 serial=2 "
        "path=/org/freedesktop/Notifications; "
        "interface=org.freedesktop.Notifications; member=Notify\n",
        '   string ""\n',
        '   string "/usr/share/icons/telegram.png"\n',
        '   string "hello"\n',
        '   string "body"\n',
    ]
    check("an empty app name falls back to the icon", parse_block(icon) == "telegram")
    other = [
        "method call time=1.0 sender=:1.1 -> destination=:1.2 serial=2 "
        "path=/org/freedesktop/DBus; interface=org.freedesktop.DBus; "
        "member=NameAcquired\n",
        '   string "kdash"\n',
    ]
    check("a non-Notify method call is ignored", parse_block(other) is None)

    section("voice log")
    check("a wake word starts thinking",
          parse_voice_line(
              '2026-12-06 01:32:17 HEARD  "necro, goodbye"\n'
          ) == ("thinking", 0.0))
    check("an ignored line is skipped",
          parse_voice_line(
              '2026-12-06 01:30:12 HEARD  "see you soon"  (ignored, no wake word)\n'
          ) is None)
    check("an answer starts speaking",
          parse_voice_line(
              '2026-12-06 01:32:17 ANSWER "Goodbye."  '
              "(heard 2.1s, thought 0.0s, spoke 3.6s)\n"
          ) == ("speaking", 3.6))
    check("a command keeps thinking",
          parse_voice_line(
              '2026-12-05 15:56:57 COMMAND "restart" tools=restart_laptop\n'
          ) == ("thinking", 0.0))
    check("unrelated output is ignored", parse_voice_line("hello\n") is None)

    section("shell hook")
    with tempfile.TemporaryDirectory() as folder:
        rc = Path(folder) / ".bashrc"
        rc.write_text("# my shell\n", encoding="utf-8")
        block = bash_block("/tmp/kd.sock", "/tmp/kbd-dashboard", 10)
        check("the bash hook installs", apply_hook(rc, block))
        text = rc.read_text(encoding="utf-8")
        check("the hook keeps the existing rc", text.startswith("# my shell"))
        check("the hook is installed once", text.count("# >>> kbd-dashboard >>>") == 1)
        apply_hook(rc, block)
        text = rc.read_text(encoding="utf-8")
        check("installing twice is still one block",
              text.count("# >>> kbd-dashboard >>>") == 1)
        parsed = subprocess.run(
            ["bash", "-n", str(rc)], capture_output=True, text=True
        )
        check("the bash hook parses", parsed.returncode == 0,
              (parsed.stderr or "").strip())
        check("the hook sends the socket", "/tmp/kd.sock" in text)
        check("the hook has the 10s rule", "elapsed >= 10" in text)
        check("the hook does not measure its own prompt command",
              "BASH_COMMAND == __kbd_dashboard_done*" in text)
        check("the hook measures before the prompt",
              "EPOCHREALTIME" in text)
        check("the hook resets after the prompt hooks",
              "__kbd_dashboard_ready" in text)
        check("the hook upgrades an older install",
              'PROMPT_COMMAND="${PROMPT_COMMAND}; __kbd_dashboard_ready"' in text)
        check("the send does not join the job table",
              "( printf '%s\\n'" in text)
        check("the hook guards sudo and recursive rm",
              "__kbd_dashboard_guard" in text
              and "event danger" in text
              and "rmdir" in text)
        check("the hook runs before an existing prompt command",
              '"__kbd_dashboard_done; ${PROMPT_COMMAND}; __kbd_dashboard_ready"' in text
              or "(__kbd_dashboard_done" in text)
        with tempfile.TemporaryDirectory() as hook_folder:
            hook_folder = Path(hook_folder)
            interactive_rc = hook_folder / "rc"
            sent = hook_folder / "sent"
            prior = hook_folder / "prior"
            interactive_hook = bash_block("/tmp/kd.sock", "/tmp/kbd-dashboard", 1)
            interactive_rc.write_text(
                "PS1='TEST> '\n"
                f"PROMPT_COMMAND='echo prior:$? >> {prior}; sleep 1'\n"
                + interactive_hook
                + f"\n__kbd_dashboard_send() {{ echo \"$1 $2\" >> {sent}; }}\n",
                encoding="utf-8",
            )
            shell = subprocess.run(
                ["bash", "--noprofile", "--norc", "-i"],
                input=(
                    f"source {interactive_rc}\n"
                    f"source {interactive_rc}\n"
                    "sleep 1\n"
                    "sleep 1 && false\n"
                    "true\n"
                    "exit\n"
                ),
                capture_output=True,
                text=True,
                timeout=15,
            )
            sent_lines = (
                sent.read_text(encoding="utf-8").splitlines()
                if sent.exists()
                else []
            )
            prior_lines = (
                prior.read_text(encoding="utf-8").splitlines()
                if prior.exists()
                else []
            )
            check(
                "the hook reports a success and a non-zero status",
                [line.split()[0] for line in sent_lines] == ["0", "1"],
                repr((sent_lines, shell.stderr[-80:])),
            )
            check(
                "an existing prompt command sees the command's status",
                "prior:1" in prior_lines,
                repr(prior_lines),
            )
            # A shell that loaded an older block gets the reset when the rc is
            # sourced again, so `source ~/.bashrc` repairs the running shell.
            older_rc = hook_folder / "older-rc"
            older_sent = hook_folder / "older-sent"
            older_rc.write_text(
                "PS1='TEST> '\n"
                "prompt_hook() { sleep 1; }\n"
                "__kbd_dashboard_done() { :; }\n"
                "__kbd_dashboard_mark_old() {\n"
                "    if [[ $BASH_COMMAND == __kbd_dashboard_done* ]]; then\n"
                "        return 0\n"
                "    fi\n"
                "    if [[ -z ${__kbd_dashboard_armed:-} ]]; then\n"
                "        __kbd_dashboard_armed=1\n"
                "        __kbd_dashboard_start=${EPOCHREALTIME//[.,]/}\n"
                "    fi\n"
                "}\n"
                "PROMPT_COMMAND='__kbd_dashboard_done; prompt_hook'\n"
                "trap '__kbd_dashboard_mark_old' DEBUG\n"
                + bash_block("/tmp/kd.sock", "/tmp/kbd-dashboard", 1)
                + f"\n__kbd_dashboard_send() {{ echo \"$1 $2\" >> {older_sent}; }}\n",
                encoding="utf-8",
            )
            shell = subprocess.run(
                ["bash", "--noprofile", "--norc", "-i"],
                input=(
                    f"source {older_rc}\n"
                    f"source {older_rc}\n"
                    "sleep 1\n"
                    "true\n"
                    "exit\n"
                ),
                capture_output=True,
                text=True,
                timeout=15,
            )
            older_lines = (
                older_sent.read_text(encoding="utf-8").splitlines()
                if older_sent.exists()
                else []
            )
            check(
                "the migration upgrades a running shell",
                [line.split()[0] for line in older_lines] == ["0"],
                repr((older_lines, shell.stderr[-80:])),
            )
            danger_rc = hook_folder / "danger-rc"
            danger_events = hook_folder / "danger-events"
            danger_rc.write_text(
                "PS1='TEST> '\n"
                + bash_block("/tmp/kd.sock", "/tmp/kbd-dashboard", 10)
                + f"\n__kbd_dashboard_send_line() {{ echo \"$*\" >> {danger_events}; }}\n"
                + "rm() { :; }\nrmdir() { :; }\n"
                + "sudo() { :; }\n",
                encoding="utf-8",
            )
            shell = subprocess.run(
                ["bash", "--noprofile", "--norc", "-i"],
                input=(
                    f"source {danger_rc}\n"
                    "echo sudo\n"
                    "grep sudo /etc/hosts\n"
                    "rm -rf /tmp/kbd-danger-test\n"
                    "rm -d /tmp/kbd-danger-test\n"
                    "rm file.txt\n"
                    "rmdir /tmp/kbd-danger-test\n"
                    "sudo true\n"
                    "true | sudo true\n"
                    "__kbd_dashboard_guard '/usr/bin/sudo true'\n"
                    "__kbd_dashboard_guard '/bin/rm -rf /tmp/x'\n"
                    "exit\n"
                ),
                capture_output=True,
                text=True,
                timeout=20,
            )
            danger_lines = (
                danger_events.read_text(encoding="utf-8").splitlines()
                if danger_events.exists()
                else []
            )
            check(
                "the guard blinks for sudo, rm -r and rmdir only",
                danger_lines == [
                    "event danger rm",
                    "event danger rm",
                    "event danger rmdir",
                    "event danger sudo",
                    "event danger sudo",
                    "event danger sudo",
                    "event danger rm",
                ],
                repr((danger_lines, shell.stderr[-120:])),
            )
        check("removing the hook works", remove_hook(rc))
        text = rc.read_text(encoding="utf-8")
        check("removing leaves the rc clean",
              "# my shell" in text and "kbd-dashboard" not in text)
        check("removing twice is harmless", not remove_hook(rc))
        zsh = zsh_block("/tmp/kd.sock", "/tmp/kbd-dashboard", 30)
        check("the zsh hook uses preexec and precmd",
              "add-zsh-hook preexec" in zsh and "add-zsh-hook precmd" in zsh)

    section("service unit")
    unit = service_unit()
    check("the unit runs the launcher", "kbd-dashboard run" in unit)
    check("the unit starts with the graphical session",
          "graphical-session.target" in unit)
    check("the unit restarts", "Restart=always" in unit)
    check("the unit stops on a deliberate output-busy refusal",
          "RestartPreventExitStatus=6" in unit)

    section("event server")
    class FakeSink:
        def __init__(self) -> None:
            self.actions = []

        def submit(self, action):
            self.actions.append(action)
            return {"ok": True, "message": f"got {action.event}", "active": action.event}

        def status(self):
            return {"ok": True, "frames": 7}

    async def exercise() -> dict:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "kbd.sock"
            sink = FakeSink()
            server = EventServer(sink, str(path), True, 0)
            await server.start()
            try:
                mode = stat.S_IMODE(os.stat(path).st_mode)
                ping = await asyncio.to_thread(send_unix, str(path), "ping", 1.5)
                event = await asyncio.to_thread(
                    send_unix, str(path), "event command_finished success 45", 1.5
                )
                status = await asyncio.to_thread(get_status_http, server.http_port, 1.5)
                posted = await asyncio.to_thread(
                    send_http, server.http_port, "event voice listening", 1.5
                )
                return {
                    "mode": mode,
                    "ping": ping,
                    "event": event,
                    "status": status,
                    "posted": posted,
                    "actions": [(action.event, action.args) for action in sink.actions],
                    "removed": not path.exists(),
                }
            finally:
                await server.stop()
                removed = not path.exists()
                if removed:
                    exercise.removed = True

    result = asyncio.run(exercise())
    check("the socket is private", result["mode"] == 0o600, oct(result["mode"]))
    check("the socket answers ping", result["ping"].get("pong") is True)
    check("the socket accepts an event", result["event"].get("message") == "got command_finished")
    check("HTTP status returns the sink's status", result["status"].get("frames") == 7)
    check("HTTP accepts an event", result["posted"].get("ok") is True)
    check(
        "both adapters reach the same sink",
        ("command_finished", ("success", "45")) in result["actions"]
        and ("voice", ("listening",)) in result["actions"],
    )
    check("stopping removes the socket", getattr(exercise, "removed", False))

    out("")
    if failures:
        out(f"  {failures} check(s) failed")
        return 1
    out("  all checks passed")
    return 0
