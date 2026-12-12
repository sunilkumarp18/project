import { describe, expect, test } from "bun:test";
// The pure helpers only: importing the listener would load the microphone, the
// voice stack and the learning store into the test process.
import { bargeThreshold, looksLikeEcho } from "../src/voice/barge.ts";

describe("barge-in", () => {
    test("the threshold follows the echo and stays in a sane range", () => {
        expect(bargeThreshold(-40)).toBe(-30);
        // A loud answer raises the bar, but never above a normal speaking voice.
        expect(bargeThreshold(-20)).toBe(-12);
        expect(bargeThreshold(-100)).toBe(-32);
        expect(bargeThreshold(-30, 6)).toBe(-24);
    });

    test("Necro's own words are not a new request", () => {
        expect(looksLikeEcho("the timer is set for five minutes", "The timer is set for five minutes.")).toBe(true);
        expect(looksLikeEcho("necro stop", "The timer is set for five minutes.")).toBe(false);
        expect(looksLikeEcho("what is the weather", "The timer is set.")).toBe(false);
    });
});
