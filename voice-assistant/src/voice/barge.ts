/**
 * Helpers for talking over an answer. Kept free of imports so a plain unit test can
 * check the maths without loading the microphone, the model, or the learning store.
 */

/**
 * The level a user must beat while Necro speaks. The echo of our own voice sets the
 * base, so a louder speaker raises the bar; a quiet room does not make the assistant
 * interrupt itself at a whisper.
 */
export function bargeThreshold(echoDb: number, rise = 10): number {
    return Math.max(-32, Math.min(-12, echoDb + rise));
}

/** Words worth comparing between what was heard and what was being said. */
function words(text: string): Set<string> {
    return new Set(
        text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((word) => word.length > 2),
    );
}

/**
 * Whisper sometimes hears the tail of Necro's own answer as speech. If most of the
 * interrupting words are words Necro was saying, it is echo, not a new request.
 */
export function looksLikeEcho(heard: string, spoken: string): boolean {
    const a = words(heard);
    if (a.size < 3) return false;
    const b = words(spoken);
    let hit = 0;
    for (const word of a) if (b.has(word)) hit++;
    return hit / a.size >= 0.7;
}
