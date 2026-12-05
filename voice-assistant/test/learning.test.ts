import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "nec-learning-tests-"));
const data = join(root, "data");
const workspace = join(root, "workspace");
process.env.VOICE_ASSISTANT_HOME = data;

type Learning = typeof import("../src/learning.ts");
type Agent = typeof import("../src/brain/agent.ts");
type Rules = typeof import("../src/brain/rules.ts");
type Actions = typeof import("../src/actions.ts");
type Policy = typeof import("../src/policy.ts");
type ConfigModule = typeof import("../src/config.ts");

let learning: Learning;
let agent: Agent;
let rules: Rules;
let actions: Actions;
let policy: Policy;
let configModule: ConfigModule;

beforeAll(async () => {
    learning = await import("../src/learning.ts");
    agent = await import("../src/brain/agent.ts");
    rules = await import("../src/brain/rules.ts");
    actions = await import("../src/actions.ts");
    policy = await import("../src/policy.ts");
    configModule = await import("../src/config.ts");
});

beforeEach(() => {
    rmSync(data, { recursive: true, force: true });
    mkdirSync(workspace, { recursive: true });
    agent.resetHistory();
});

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

function cfg() {
    const value = configModule.defaultConfig();
    value.llm.provider = "off";
    value.llm.allowFallback = true;
    value.tts.enabled = false;
    value.wake.enabled = false;
    value.policy.readRoots = [root];
    value.policy.writeAllow = [join(workspace, "**")];
    value.policy.deny = [];
    policy.setPolicy(value.policy);
    return value;
}

describe("detectCorrection", () => {
    test("does not turn a repeated command into a correction", () => {
        expect(learning.detectCorrection("I said set a timer for 5 minutes")).toBeNull();
    });

    test("does not turn a decline into a correction", () => {
        expect(learning.detectCorrection("no, not now")).toBeNull();
        expect(learning.detectCorrection("no, not that one")).toBeNull();
    });

    test("recognizes explicit browser and app corrections", () => {
        expect(learning.detectCorrection("I meant text editor, not calculator")).toEqual({
            corrected: "text editor",
            wrong: "calculator",
        });
        expect(learning.detectCorrection("no, text editor, not calculator")).toEqual({
            corrected: "text editor",
            wrong: "calculator",
        });
        expect(learning.detectCorrection("not calculator, text editor")).toEqual({
            corrected: "text editor",
            wrong: "calculator",
        });
    });

    test("the parser runs a repeated command after stripping 'I said'", () => {
        const parsed = rules.parseCommand("I said set a timer for 5 minutes");
        expect(parsed?.kind).toBe("tool");
        if (parsed?.kind === "tool") {
            expect(parsed.tool).toBe("set_timer");
            expect(parsed.args.seconds).toBe(300);
        }
    });
});

describe("wake learning", () => {
    test("requires three sightings on two days, then a confirmation", () => {
        const wake = ["necro"];
        expect(learning.learnWakeMishearing("nico what are you doing", wake, new Date("2026-01-01T10:00:00"))?.ready).toBe(false);
        expect(learning.learnWakeMishearing("nico what are you doing", wake, new Date("2026-01-01T10:01:00"))?.ready).toBe(false);
        const third = learning.learnWakeMishearing("nico what are you doing", wake, new Date("2026-01-02T10:00:00"));
        expect(third?.ready).toBe(true);

        // A candidate must never be a live wake word before the user confirms it.
        expect(learning.learnedWakeWords()).not.toContain("nico");
        expect(learning.acceptWakeCase("nico", "necro")).not.toBeNull();
        expect(learning.learnedWakeWords()).toContain("nico");
    });

    test("a rejected candidate is removed", () => {
        const wake = ["necro"];
        learning.learnWakeMishearing("nico are you there", wake, new Date("2026-01-01T10:00:00"));
        learning.learnWakeMishearing("nico are you there", wake, new Date("2026-01-01T10:01:00"));
        learning.learnWakeMishearing("nico are you there", wake, new Date("2026-01-02T10:00:00"));
        expect(learning.rejectWakeCandidate("nico", "necro")).toBe(1);
        expect(learning.loadLearning().wake).toHaveLength(0);
        expect(learning.learnedWakeWords()).not.toContain("nico");
    });
});

describe("turn ordering and approvals", () => {
    test("an exact routine phrase runs before a pending unresolved answer", async () => {
        const config = cfg();
        learning.saveRoutine("work mode", [{ tool: "system_status", args: { topic: "time" } }], "typed");
        learning.recordUnresolved("work mode", "typed");
        await Bun.sleep(5100);
        expect(learning.askUnresolvedLater()).not.toBeNull();

        const turn = await agent.runTurn(config, "work mode");
        expect(turn.calls[0]?.tool).toBe("system_status");
        expect(turn.answer).not.toContain("Earlier you said");
        // The deferred question must no longer be waiting. The pending slot itself can
        // hold a curiosity question asked right after the routine, which is a different
        // kind of pending and must not be mistaken for the unresolved one.
        expect(learning.loadLearning().pending?.kind).not.toBe("unresolved");
    }, 10_000);

    test("a risky one-off uses an approval slot, not a saved routine", async () => {
        const config = cfg();
        const turn = await agent.runTurn(config, "open https://example.com");
        expect(turn.calls).toHaveLength(0);
        const state = learning.loadLearning();
        expect(state.pending?.kind).toBe("approval");
        expect(state.routines).toHaveLength(0);
    });
});

describe("close_app", () => {
    test("refuses an arbitrary process name instead of scanning /proc", () => {
        const result = actions.closeApp("definitely-not-installed-necro-app");
        expect(result.ok).toBe(false);
        expect(result.text).toContain("installed app");
    });
});
