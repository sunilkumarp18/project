import { describe, expect, test } from "bun:test";

import {
  Auth,
  cookieHeader,
  makeCode,
  normalizeCode,
  PairLimiter,
  parseCookie,
  safeEqual,
  sessionValue,
} from "../src/auth.ts";

describe("pairing codes", () => {
  test("use only the unambiguous alphabet", () => {
    const code = makeCode(6, new Uint8Array([0, 1, 2, 3, 4, 5]));
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect(code).not.toContain("O");
    expect(code).not.toContain("0");
    expect(code).not.toContain("I");
  });

  test("normalise what a human types", () => {
    expect(normalizeCode(" ab-c 12 ")).toBe("ABC12");
    expect(normalizeCode(undefined)).toBe("");
  });

  test("the auth object accepts the code case insensitively", () => {
    const auth = new Auth("f".repeat(64), "K7QM2X");
    expect(auth.codeMatches("k7qm2x")).toBe(true);
    expect(auth.codeMatches("K7-QM-2X")).toBe(true);
    expect(auth.codeMatches("K7QM2Y")).toBe(false);
    expect(auth.codeMatches("")).toBe(false);
  });
});

describe("sessions", () => {
  test("are deterministic per secret and different across secrets", () => {
    expect(sessionValue("a").length).toBe(64);
    expect(sessionValue("a")).toBe(sessionValue("a"));
    expect(sessionValue("a")).not.toBe(sessionValue("b"));
  });

  test("constant-time compare still compares correctly", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  test("the cookie is HttpOnly, same-site and long lived", () => {
    const header = cookieHeader("deadbeef");
    expect(header).toContain("ipad_deck=deadbeef");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Max-Age=");
    expect(header).not.toContain("Secure");
    expect(cookieHeader("x", true)).toContain("Secure");
  });

  test("the cookie parser finds our value among others", () => {
    expect(parseCookie("a=1; ipad_deck=abc=def; b=2")).toBe("abc=def");
    expect(parseCookie("a=1")).toBeNull();
    expect(parseCookie(null)).toBeNull();
  });

  test("the request check accepts the cookie and the bearer, not the pairing code", () => {
    const auth = new Auth("b".repeat(64), "ABC123");
    const withCookie = new Request("http://deck.local/api/state", {
      headers: { cookie: `ipad_deck=${auth.session}` },
    });
    expect(auth.isAuthed(withCookie)).toBe(true);

    const withBearer = new Request("http://deck.local/api/state", {
      headers: { authorization: `Bearer ${auth.session}` },
    });
    expect(auth.isAuthed(withBearer)).toBe(true);

    const withCode = new Request(`http://deck.local/api/state?k=ABC123`);
    expect(auth.isAuthed(withCode, new URL(withCode.url))).toBe(false);

    const withSession = new Request(`http://deck.local/ws?k=${auth.session}`);
    expect(auth.isAuthed(withSession, new URL(withSession.url), true)).toBe(true);

    // The session token is only allowed in a URL for the socket upgrade; on
    // API routes it would end up in logs and browser history.
    const onApi = new Request(`http://deck.local/api/state?k=${auth.session}`);
    expect(auth.isAuthed(onApi, new URL(onApi.url))).toBe(false);
  });
});

describe("pairing rate limit", () => {
  test("blocks after the tenth wrong attempt, then frees the window", () => {
    let now = 1000;
    const limiter = new PairLimiter(3, 60_000, () => now);
    expect(limiter.allow("1.2.3.4").allowed).toBe(true);
    limiter.fail("1.2.3.4");
    limiter.fail("1.2.3.4");
    limiter.fail("1.2.3.4");
    const blocked = limiter.allow("1.2.3.4");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(limiter.allow("5.6.7.8").allowed).toBe(true);

    now += 61_000;
    expect(limiter.allow("1.2.3.4").allowed).toBe(true);
  });

  test("a good pairing clears the count", () => {
    const limiter = new PairLimiter(2, 60_000, () => 0);
    limiter.fail("ip");
    limiter.success("ip");
    limiter.fail("ip");
    expect(limiter.allow("ip").allowed).toBe(true);
  });
});
