import { describe, expect, test } from "bun:test";

import {
  brightnessRaw,
  brightnessTarget,
  clampPercent,
  parseBluetoothPowered,
  parseGsettingsBool,
  parseNmcliDevice,
  parseVolume,
  parseWifiRadio,
} from "../src/system.ts";

describe("volume parsing", () => {
  test("reads the PipeWire percentage", () => {
    expect(parseVolume("Volume: 0.76")).toEqual({ percent: 76, muted: false });
  });

  test("sees the muted marker", () => {
    expect(parseVolume("Volume: 1.00 [MUTED]")).toEqual({ percent: 100, muted: true });
  });

  test("a missing value is silence, not a crash", () => {
    expect(parseVolume("nonsense")).toEqual({ percent: 0, muted: false });
  });
});

describe("network parsing", () => {
  test("nmcli radio states", () => {
    expect(parseWifiRadio("enabled\n")).toBe(true);
    expect(parseWifiRadio("disabled\n")).toBe(false);
    expect(parseWifiRadio("")).toBe(false);
  });

  test("a connected device names its SSID", () => {
    const output = "GENERAL.STATE:100 (connected)\nGENERAL.CONNECTION:HomeNet";
    expect(parseNmcliDevice(output)).toBe("HomeNet");
  });

  test("nmcli escapes colons in SSIDs", () => {
    const output = "GENERAL.STATE:100 (connected)\nGENERAL.CONNECTION:Room\\:5G";
    expect(parseNmcliDevice(output)).toBe("Room:5G");
  });

  test("a disconnected device has no SSID", () => {
    expect(parseNmcliDevice("GENERAL.STATE:30 (disconnected)")).toBe("");
  });

  test("bluetooth power", () => {
    expect(parseBluetoothPowered("Controller 00:11\n\tPowered: yes\n")).toBe(true);
    expect(parseBluetoothPowered("Powered: no")).toBe(false);
  });
});

describe("gnome settings parsing", () => {
  test("booleans and the dark colour scheme", () => {
    expect(parseGsettingsBool("true\n")).toBe(true);
    expect(parseGsettingsBool("false\n")).toBe(false);
    expect(parseGsettingsBool("'prefer-dark'")).toBe(true);
  });
});

describe("brightness clamp", () => {
  test("relative steps never reach zero", () => {
    expect(clampPercent(-3)).toBe(1);
    expect(clampPercent(0.4)).toBe(1);
    expect(clampPercent(101)).toBe(100);
    expect(clampPercent(Number.NaN)).toBe(1);
    expect(clampPercent(54.5)).toBe(55);
  });

  test("an absolute fader value reaches zero", () => {
    expect(brightnessTarget(0)).toBe(0);
    expect(brightnessTarget(0.4)).toBe(0);
    expect(brightnessTarget(54.5)).toBe(55);
    expect(brightnessTarget(101)).toBe(100);
    expect(brightnessTarget(Number.NaN)).toBe(0);
    expect(brightnessRaw(1000, 0)).toBe(0);
    expect(brightnessRaw(1000, 55)).toBe(550);
  });
});
