/**
 * Pairing and sessions without a password manager: the laptop prints a short
 * one-time code; typing it on the iPad swaps it for a long-lived, signed
 * session cookie. The signing key lives in ~/.config/ipad-deck/auth.json, so
 * deleting that file revokes every paired iPad.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const COOKIE_NAME = "ipad_deck";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

export function normalizeCode(raw: unknown): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function makeCode(length = 6, bytes: Uint8Array = randomBytes(length)): string {
  let out = "";
  for (let index = 0; index < length; index += 1) {
    out += CODE_ALPHABET[bytes[index % bytes.length] % CODE_ALPHABET.length];
  }
  return out;
}

export function sessionValue(secret: string): string {
  return createHmac("sha256", secret).update("ipad-deck-session-v1").digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function cookieHeader(value: string, secure = false): string {
  return [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${COOKIE_MAX_AGE}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function parseCookie(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE_NAME) return rest.join("=");
  }
  return null;
}

export interface AuthFile {
  secret: string;
  createdAt: string;
}

export class PairLimiter {
  private attempts = new Map<string, { count: number; first: number; blockedUntil: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(ip: string): { allowed: boolean; retryAfter?: number } {
    const now = this.now();
    const entry = this.attempts.get(ip);
    if (!entry) return { allowed: true };
    if (entry.blockedUntil > now) {
      return { allowed: false, retryAfter: Math.ceil((entry.blockedUntil - now) / 1000) };
    }
    if (now - entry.first > this.windowMs) {
      this.attempts.delete(ip);
      return { allowed: true };
    }
    if (entry.count >= this.max) {
      entry.blockedUntil = entry.first + this.windowMs;
      return { allowed: false, retryAfter: Math.ceil((entry.blockedUntil - now) / 1000) };
    }
    return { allowed: true };
  }

  fail(ip: string): void {
    const now = this.now();
    const entry = this.attempts.get(ip);
    if (!entry || now - entry.first > this.windowMs) {
      this.attempts.set(ip, { count: 1, first: now, blockedUntil: 0 });
      return;
    }
    entry.count += 1;
    if (entry.count >= this.max) entry.blockedUntil = entry.first + this.windowMs;
  }

  success(ip: string): void {
    this.attempts.delete(ip);
  }

}

export class Auth {
  readonly limiter = new PairLimiter();
  private sessionCache: string | null = null;

  constructor(
    private readonly secret: string,
    public code: string = makeCode(),
  ) {}

  static async load(dir: string): Promise<Auth> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, "auth.json");
    try {
      const parsed = JSON.parse(await readFile(path, "utf8")) as AuthFile;
      if (typeof parsed.secret === "string" && parsed.secret.length >= 32) {
        return new Auth(parsed.secret);
      }
    } catch {
      /* first run, or a corrupt file: start over */
    }
    const secret = randomBytes(32).toString("hex");
    const file: AuthFile = { secret, createdAt: new Date().toISOString() };
    await writeFile(path, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
    await chmod(path, 0o600).catch(() => undefined);
    return new Auth(secret);
  }

  get session(): string {
    this.sessionCache ??= sessionValue(this.secret);
    return this.sessionCache;
  }

  codeMatches(input: unknown): boolean {
    return safeEqual(normalizeCode(input), normalizeCode(this.code));
  }

  isAuthed(request: Request, url?: URL, allowQueryToken = false): boolean {
    const cookie = parseCookie(request.headers.get("cookie"));
    if (cookie && safeEqual(cookie, this.session)) return true;

    const authorization = request.headers.get("authorization") ?? "";
    if (authorization.toLowerCase().startsWith("bearer ")) {
      if (safeEqual(authorization.slice(7).trim(), this.session)) return true;
    }

    // A WebSocket cannot always set headers; allow the signed session in the
    // query string for the upgrade only. Every other route requires a cookie
    // or bearer header so the token never lands in a URL or access log. The
    // short pairing code is never accepted here.
    if (!allowQueryToken) return false;
    const key = url?.searchParams.get("k");
    return Boolean(key) && safeEqual(key!, this.session);
  }
}
