/**
 * Browser input → the small, closed set of input actions the display helper
 * can send to GNOME's RemoteDesktop session.
 *
 * Nothing here can run a shell command, read a file, or touch the iPad. Keys
 * are translated to Linux evdev key codes using the US layout (the layout on
 * this laptop) and modifiers are pressed and released around each key tap.
 */

export type Modifier = "shift" | "ctrl" | "alt" | "meta";

export type HelperInput =
  | { type: "pointer"; x: number; y: number }
  | { type: "button"; button: 0 | 1 | 2; down: boolean }
  | { type: "scroll"; dx: number; dy: number; source: "touch" | "wheel" }
  | { type: "scrollEnd"; source: "touch" | "wheel" }
  | { type: "tap"; key: number; mods: Modifier[] };

const LETTER_KEYS: Record<string, number> = {
  a: 30, b: 48, c: 46, d: 32, e: 18, f: 33, g: 34, h: 35, i: 23, j: 36,
  k: 37, l: 38, m: 50, n: 49, o: 24, p: 25, q: 16, r: 19, s: 31, t: 20,
  u: 22, v: 47, w: 17, x: 45, y: 21, z: 44,
};

const CHAR_KEYS: Record<string, [number, boolean]> = {
  " ": [57, false],
  "1": [2, false], "!": [2, true],
  "2": [3, false], "@": [3, true],
  "3": [4, false], "#": [4, true],
  "4": [5, false], "$": [5, true],
  "5": [6, false], "%": [6, true],
  "6": [7, false], "^": [7, true],
  "7": [8, false], "&": [8, true],
  "8": [9, false], "*": [9, true],
  "9": [10, false], "(": [10, true],
  "0": [11, false], ")": [11, true],
  "-": [12, false], "_": [12, true],
  "=": [13, false], "+": [13, true],
  "[": [26, false], "{": [26, true],
  "]": [27, false], "}": [27, true],
  "\\": [43, false], "|": [43, true],
  ";": [39, false], ":": [39, true],
  "'": [40, false], "\"": [40, true],
  "`": [41, false], "~": [41, true],
  ",": [51, false], "<": [51, true],
  ".": [52, false], ">": [52, true],
  "/": [53, false], "?": [53, true],
};

const SPECIAL_KEYS: Record<string, number> = {
  Enter: 28,
  Backspace: 14,
  Tab: 15,
  Escape: 1,
  Esc: 1,
  Delete: 111,
  Insert: 110,
  Home: 102,
  End: 107,
  PageUp: 104,
  PageDown: 109,
  ArrowUp: 103,
  ArrowDown: 108,
  ArrowLeft: 105,
  ArrowRight: 106,
  CapsLock: 58,
  Spacebar: 57,
};

const F_KEYS: Record<string, number> = {
  F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66,
  F9: 67, F10: 68, F11: 87, F12: 88,
};

const DIGIT_CODES: Record<string, number> = {
  Digit0: 11, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5,
  Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10,
};

const CODE_KEYS: Record<string, number> = {
  Minus: 12, Equal: 13, BracketLeft: 26, BracketRight: 27, Backslash: 43,
  Semicolon: 39, Quote: 40, Backquote: 41, Comma: 51, Period: 52, Slash: 53,
  Space: 57, Enter: 28, NumpadEnter: 28, Backspace: 14, Tab: 15, Escape: 1,
  Delete: 111, Insert: 110, Home: 102, End: 107, PageUp: 104, PageDown: 109,
  ArrowUp: 103, ArrowDown: 108, ArrowLeft: 105, ArrowRight: 106, CapsLock: 58,
  ...F_KEYS,
};

const IGNORED_KEYS = new Set([
  "Shift", "Control", "Alt", "Meta", "AltGraph", "OS", "Fn", "FnLock",
  "Unidentified", "Process", "Dead", "Compose",
]);

export function keycodeForCode(code: string): number | undefined {
  if (DIGIT_CODES[code] !== undefined) return DIGIT_CODES[code];
  if (CODE_KEYS[code] !== undefined) return CODE_KEYS[code];
  if (code.length === 4 && code.startsWith("Key")) {
    const letter = code.slice(3).toLowerCase();
    if (letter in LETTER_KEYS) return LETTER_KEYS[letter];
  }
  return undefined;
}

/** Translate one browser key event into a single atomic tap. */
export function translateKey(raw: unknown): HelperInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const event = raw as Record<string, unknown>;
  const key = typeof event.key === "string" ? event.key : "";
  const code = typeof event.code === "string" ? event.code : "";
  if (!key || key.length > 32 || code.length > 32) return null;
  if (IGNORED_KEYS.has(key)) return null;
  // Characters outside ASCII (accented letters, combining marks, emoji, CJK)
  // cannot be typed with the US keymap. Ignore them instead of sending a
  // different key.
  for (const ch of key) {
    if ((ch.codePointAt(0) ?? 0) > 0x7e) return null;
  }

  let keycode: number | undefined;
  let implicitShift = false;

  if (key.length === 1) {
    if (key >= "a" && key <= "z") {
      keycode = LETTER_KEYS[key];
    } else if (key >= "A" && key <= "Z") {
      keycode = LETTER_KEYS[key.toLowerCase()];
      implicitShift = true;
    } else if (key in CHAR_KEYS) {
      [keycode, implicitShift] = CHAR_KEYS[key];
    }
  } else if (SPECIAL_KEYS[key] !== undefined) {
    keycode = SPECIAL_KEYS[key];
  } else if (F_KEYS[key] !== undefined) {
    keycode = F_KEYS[key];
  }

  if (keycode === undefined && code) {
    const byCode = keycodeForCode(code);
    if (byCode !== undefined) {
      keycode = byCode;
      implicitShift = event.shift === true;
    }
  }
  if (keycode === undefined) return null;

  const mods: Modifier[] = [];
  if (event.ctrl === true) mods.push("ctrl");
  if (event.alt === true) mods.push("alt");
  if (event.meta === true) mods.push("meta");
  if (implicitShift || event.shift === true) mods.push("shift");
  return { type: "tap", key: keycode, mods };
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function scrollSource(value: unknown): "touch" | "wheel" | null {
  if (value === undefined || value === "touch") return "touch";
  if (value === "wheel") return "wheel";
  return null;
}

/** Validate one decoded client message. Returns null for anything unknown. */
export function parseInput(raw: unknown): HelperInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const message = raw as Record<string, unknown>;
  switch (message.type) {
    case "pointer": {
      const x = finite(message.x);
      const y = finite(message.y);
      if (x === null || y === null) return null;
      return { type: "pointer", x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
    }
    case "button": {
      if (message.button !== 0 && message.button !== 1 && message.button !== 2) return null;
      if (typeof message.down !== "boolean") return null;
      return { type: "button", button: message.button, down: message.down };
    }
    case "scroll": {
      const dx = finite(message.dx);
      const dy = finite(message.dy);
      const source = scrollSource(message.source);
      if (dx === null || dy === null || source === null) return null;
      return {
        type: "scroll",
        dx: clamp(dx, -2000, 2000),
        dy: clamp(dy, -2000, 2000),
        source,
      };
    }
    case "scrollEnd": {
      const source = scrollSource(message.source);
      if (source === null) return null;
      return { type: "scrollEnd", source };
    }
    case "key":
      return translateKey(message);
    default:
      return null;
  }
}
