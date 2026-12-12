import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "nec-eleven-tests-"));
process.env.VOICE_ASSISTANT_HOME = join(root, "data");

type Eleven = typeof import("../src/voice/elevenlabs.ts");
type Tts = typeof import("../src/voice/tts.ts");
type ConfigModule = typeof import("../src/config.ts");

let eleven: Eleven;
let tts: Tts;
let configModule: ConfigModule;

beforeAll(async () => {
    eleven = await import("../src/voice/elevenlabs.ts");
    tts = await import("../src/voice/tts.ts");
    configModule = await import("../src/config.ts");
});

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

function cfg() {
    const value = configModule.defaultConfig();
    value.tts.elevenlabs.keyFile = join(root, "elevenlabs.key");
    return value;
}

describe("ElevenLabs voice", () => {
    test("a missing key is reported, not thrown", () => {
        delete process.env.ELEVENLABS_API_KEY;
        const c = cfg();
        expect(eleven.elevenKey(c)).toBeNull();
        const status = eleven.elevenStatus(c);
        expect(status.ok).toBe(false);
        expect(status.reason).toContain("API key");
    });

    test("a key with no voice asks for a voice", () => {
        const c = cfg();
        process.env.ELEVENLABS_API_KEY = "sk-test-1234567890abcdef";
        try {
            const status = eleven.elevenStatus(c);
            expect(status.ok).toBe(false);
            expect(status.reason).toContain("voice");
        } finally {
            delete process.env.ELEVENLABS_API_KEY;
        }
    });

    test("the key file is mode 600 and is read back", () => {
        const c = cfg();
        const key = `sk_${"a".repeat(24)}`;
        const file = eleven.saveElevenKey(c, key);
        try {
            expect(readFileSync(file, "utf8").trim()).toBe(key);
            expect(statSync(file).mode & 0o777).toBe(0o600);
            expect(eleven.elevenKey(c)).toBe(key);
        } finally {
            rmSync(file, { force: true });
        }
    });

    test("a value that is not a key is refused", () => {
        const c = cfg();
        expect(() => eleven.saveElevenKey(c, "not a key")).toThrow();
    });

    test("an API error becomes a reason, so the local voice can take over", async () => {
        const c = cfg();
        c.tts.elevenlabs.voiceId = "voice-1";
        process.env.TEST_ELEVEN_KEY = `sk_${"b".repeat(24)}`;
        c.tts.elevenlabs.apiKeyEnv = "TEST_ELEVEN_KEY";
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async () =>
            new Response(JSON.stringify({ detail: { message: "invalid api key" } }), {
                status: 401,
                headers: { "content-type": "application/json" },
            })) as unknown as typeof fetch;
        try {
            const result = await eleven.elevenSpeak(c, "hello");
            expect(result.ok).toBe(false);
            expect(result.reason).toContain("401");
            expect(result.reason).toContain("invalid api key");
            expect(result.played).toBe(false);
        } finally {
            globalThis.fetch = realFetch;
            delete process.env.TEST_ELEVEN_KEY;
        }
    });
});

describe("cloud voice text", () => {
    test("plainText drops markdown but keeps file names exact", () => {
        expect(tts.plainText("**Done** — see `notes.md` and https://example.com")).toBe(
            "Done — see notes.md and link",
        );
    });

    test("Piper still gets its pronunciation rewrites", () => {
        expect(tts.speakable("notes.md")).toContain("dot markdown");
    });
});
