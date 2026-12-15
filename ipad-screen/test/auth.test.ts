import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  Auth,
  COOKIE_NAME,
  cookieHeader,
  makeCode,
  normalizeCode,
  PairLimiter,
  parseCookie,
  safeEqual,
  sessionValue,
} from "../src/auth.ts";

describe("pairing and sessions", () => {
  test("codes are six unambiguous characters and normalize typed input", () => {
    const code = makeCode();
    expect(code).toHaveLength(6);
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(normalizeCode(" ab-c123 ")).toBe("ABC123");
    expect(normalizeCode(undefined)).toBe("");
    expect(makeCode(6, new Uint8Array([0, 1, 2, 3, 4, 5]))).toHaveLength(6);
  });

  test("the session value is a stable HMAC and comparison is timing safe", () => {
    const value = sessionValue("a".repeat(64));
    expect(value).toBe(sessionValue("a".repeat(64)));
    expect(value).not.toBe(sessionValue("b".repeat(64)));
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(safeEqual(value, value)).toBe(true);
    expect(safeEqual(value, value.slice(0, 10))).toBe(false);
  });

  test("the cookie is HttpOnly, SameSite=Lax and long lived", () => {
    const header = cookieHeader("token");
    expect(header).toContain(`${COOKIE_NAME}=token`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    expect(header).toContain("Max-Age=34560000");
    expect(cookieHeader("token", true)).toContain("Secure");
    expect(parseCookie("a=1; ipad_screen=token; b=2")).toBe("token");
    expect(parseCookie("other=1")).toBeNull();
    expect(parseCookie(null)).toBeNull();
  });

  test("the pair limiter blocks after ten wrong attempts and recovers later", () => {
    let now = 1_000;
    const limiter = new PairLimiter(2, 5_000, () => now);
    expect(limiter.allow("ipad").allowed).toBe(true);
    limiter.fail("ipad");
    limiter.fail("ipad");
    const blocked = limiter.allow("ipad");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBe(5);
    expect(limiter.allow("other").allowed).toBe(true);
    now += 5_001;
    expect(limiter.allow("ipad").allowed).toBe(true);
    limiter.fail("ipad");
    limiter.success("ipad");
    expect(limiter.allow("ipad").allowed).toBe(true);
  });

  test("Auth.load writes a private key once and reuses it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipad-screen-auth-"));
    try {
      const first = await Auth.load(dir);
      const file = join(dir, "auth.json");
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      const saved = JSON.parse(await readFile(file, "utf8"));
      expect(saved.secret).toHaveLength(64);
      const second = await Auth.load(dir);
      expect(second.secret).toBe(first.secret);
      expect(second.session).toBe(first.session);
      expect(first.code).toHaveLength(6);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("authentication accepts the cookie, bearer header, and query only when allowed", () => {
    const auth = new Auth("s".repeat(64), "ABC123");
    const url = new URL(`http://laptop/ws?k=${auth.session}`);
    const bare = new Request("http://laptop/api/state");
    expect(auth.isAuthed(bare)).toBe(false);
    expect(auth.isAuthed(new Request(`http://laptop/ws?k=${auth.session}`), url, false)).toBe(false);
    expect(auth.isAuthed(new Request(`http://laptop/ws?k=${auth.session}`), url, true)).toBe(true);
    expect(auth.isAuthed(new Request("http://laptop/api/state", { headers: { cookie: `${COOKIE_NAME}=${auth.session}` } }))).toBe(true);
    expect(auth.isAuthed(new Request("http://laptop/api/state", { headers: { authorization: `Bearer ${auth.session}` } }))).toBe(true);
    expect(auth.isAuthed(new Request("http://laptop/api/state", { headers: { authorization: "Bearer wrong" } }))).toBe(false);
    expect(auth.isAuthed(new Request("http://laptop/api/state", { headers: { cookie: `${COOKIE_NAME}=wrong` } }))).toBe(false);
    expect(auth.codeMatches("abc-123")).toBe(true);
    expect(auth.codeMatches("ZZZZZZ")).toBe(false);
  });
});
