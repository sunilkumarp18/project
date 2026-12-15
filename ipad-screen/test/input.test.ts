import { describe, expect, test } from "bun:test";

import { parseInput, translateKey } from "../src/input.ts";

describe("keyboard translation", () => {
  test("maps letters, capitals and shifted symbols to evdev taps", () => {
    expect(translateKey({ key: "a", code: "KeyA" })).toEqual({ type: "tap", key: 30, mods: [] });
    expect(translateKey({ key: "A", code: "KeyA", shift: true })).toEqual({ type: "tap", key: 30, mods: ["shift"] });
    expect(translateKey({ key: "A", code: "KeyA", shift: false })).toEqual({ type: "tap", key: 30, mods: ["shift"] });
    expect(translateKey({ key: "!", code: "Digit1", shift: true })).toEqual({ type: "tap", key: 2, mods: ["shift"] });
    expect(translateKey({ key: "/", code: "Slash" })).toEqual({ type: "tap", key: 53, mods: [] });
    expect(translateKey({ key: "?", code: "Slash", shift: true })).toEqual({ type: "tap", key: 53, mods: ["shift"] });
    expect(translateKey({ key: " ", code: "Space" })).toEqual({ type: "tap", key: 57, mods: [] });
    expect(translateKey({ key: "\"", code: "Quote" })).toEqual({ type: "tap", key: 40, mods: ["shift"] });
  });

  test("maps navigation, editing and function keys", () => {
    expect(translateKey({ key: "Enter", code: "Enter" })).toEqual({ type: "tap", key: 28, mods: [] });
    expect(translateKey({ key: "Backspace", code: "Backspace" })).toEqual({ type: "tap", key: 14, mods: [] });
    expect(translateKey({ key: "Tab", code: "Tab" })).toEqual({ type: "tap", key: 15, mods: [] });
    expect(translateKey({ key: "Escape", code: "Escape" })).toEqual({ type: "tap", key: 1, mods: [] });
    expect(translateKey({ key: "Delete", code: "Delete" })).toEqual({ type: "tap", key: 111, mods: [] });
    expect(translateKey({ key: "ArrowLeft", code: "ArrowLeft" })).toEqual({ type: "tap", key: 105, mods: [] });
    expect(translateKey({ key: "ArrowUp", code: "ArrowUp", shift: true })).toEqual({ type: "tap", key: 103, mods: ["shift"] });
    expect(translateKey({ key: "F11", code: "F11" })).toEqual({ type: "tap", key: 87, mods: [] });
    expect(translateKey({ key: "F12", code: "F12" })).toEqual({ type: "tap", key: 88, mods: [] });
    expect(translateKey({ key: "CapsLock", code: "CapsLock" })).toEqual({ type: "tap", key: 58, mods: [] });
  });

  test("keeps modifier combinations in a fixed order", () => {
    expect(translateKey({ key: "c", code: "KeyC", ctrl: true })).toEqual({ type: "tap", key: 46, mods: ["ctrl"] });
    expect(translateKey({ key: "C", code: "KeyC", ctrl: true, shift: true })).toEqual({
      type: "tap",
      key: 46,
      mods: ["ctrl", "shift"],
    });
    expect(translateKey({ key: "z", code: "KeyZ", ctrl: true, alt: true, meta: true, shift: true })).toEqual({
      type: "tap",
      key: 44,
      mods: ["ctrl", "alt", "meta", "shift"],
    });
  });

  test("falls back to the physical code when the browser hides the character", () => {
    expect(translateKey({ key: "\u0003", code: "KeyC", ctrl: true })).toEqual({ type: "tap", key: 46, mods: ["ctrl"] });
    expect(translateKey({ key: "UnknownKey", code: "KeyQ" })).toEqual({ type: "tap", key: 16, mods: [] });
    expect(translateKey({ key: "UnknownKey", code: "Digit4", shift: true })).toEqual({ type: "tap", key: 5, mods: ["shift"] });
    expect(translateKey({ key: "UnknownKey", code: "ArrowDown" })).toEqual({ type: "tap", key: 108, mods: [] });
  });

  test("ignores standalone modifiers, dead keys and characters it cannot send", () => {
    for (const key of ["Shift", "Control", "Alt", "Meta", "AltGraph", "Dead", "Compose", "Unidentified", "Process"]) {
      expect(translateKey({ key, code: "" })).toBeNull();
    }
    expect(translateKey({ key: "é", code: "KeyE" })).toBeNull();
    expect(translateKey({ key: "e\u0301", code: "KeyE" })).toBeNull();
    expect(translateKey({ key: "MediaPlayPause", code: "" })).toBeNull();
    expect(translateKey({ key: "a".repeat(40), code: "KeyA" })).toBeNull();
    expect(translateKey(null)).toBeNull();
    expect(translateKey("a")).toBeNull();
    expect(translateKey({ key: 65 })).toBeNull();
  });
});

describe("client input validation", () => {
  test("pointer coordinates are finite and clamped to the screen", () => {
    expect(parseInput({ type: "pointer", x: 0.25, y: 0.75 })).toEqual({ type: "pointer", x: 0.25, y: 0.75 });
    expect(parseInput({ type: "pointer", x: 2, y: -3 })).toEqual({ type: "pointer", x: 1, y: 0 });
    for (const bad of [
      { type: "pointer", x: "0.5", y: 0.5 },
      { type: "pointer", x: Number.NaN, y: 0.5 },
      { type: "pointer", x: Infinity, y: 0.5 },
      { type: "pointer", x: 0.5 },
    ]) {
      expect(parseInput(bad)).toBeNull();
    }
  });

  test("buttons, scrolls and scroll-end events accept only known shapes", () => {
    expect(parseInput({ type: "button", button: 0, down: true })).toEqual({ type: "button", button: 0, down: true });
    expect(parseInput({ type: "button", button: 2, down: false })).toEqual({ type: "button", button: 2, down: false });
    expect(parseInput({ type: "button", button: 3, down: true })).toBeNull();
    expect(parseInput({ type: "button", button: 0, down: 1 })).toBeNull();

    expect(parseInput({ type: "scroll", dx: 4, dy: -10 })).toEqual({ type: "scroll", dx: 4, dy: -10, source: "touch" });
    expect(parseInput({ type: "scroll", dx: 1, dy: 2, source: "wheel" })).toEqual({
      type: "scroll",
      dx: 1,
      dy: 2,
      source: "wheel",
    });
    expect(parseInput({ type: "scroll", dx: 99999, dy: -99999 })).toEqual({
      type: "scroll",
      dx: 2000,
      dy: -2000,
      source: "touch",
    });
    expect(parseInput({ type: "scroll", dx: 1, dy: 2, source: "magic" })).toBeNull();
    expect(parseInput({ type: "scrollEnd", source: "touch" })).toEqual({ type: "scrollEnd", source: "touch" });
    expect(parseInput({ type: "scrollEnd", source: "wheel" })).toEqual({ type: "scrollEnd", source: "wheel" });
    expect(parseInput({ type: "scrollEnd", source: "bad" })).toBeNull();
  });

  test("key messages become taps and everything else is ignored", () => {
    expect(parseInput({ type: "key", key: "c", code: "KeyC", ctrl: true })).toEqual({
      type: "tap",
      key: 46,
      mods: ["ctrl"],
    });
    expect(parseInput({ type: "key", key: "Shift" })).toBeNull();
    expect(parseInput({ type: "exec", command: "rm -rf /" })).toBeNull();
    expect(parseInput({ type: "keys", arg: "ctrl+alt+t" })).toBeNull();
    expect(parseInput({ type: "unknown" })).toBeNull();
    expect(parseInput("pointer")).toBeNull();
    expect(parseInput(null)).toBeNull();
    expect(parseInput([])).toBeNull();
  });
});
