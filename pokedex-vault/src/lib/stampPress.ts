/**
 * Timing for the in-page stamp press. PageReader passes these values to CSS as
 * custom properties; the CSS keyframe percentages scale with the duration.
 */
export const STAMP_PRESS_SECONDS = 1.15;
/** Extra pause so the Complete dialog can fade before the stamp drops. */
export const STAMP_PRESS_MODAL_DELAY_SECONDS = 0.5;
/** Ring start offsets after the stamp begins to drop. */
export const STAMP_PRESS_RING_OFFSET_SECONDS = 0.44;
export const STAMP_PRESS_INNER_RING_OFFSET_SECONDS = 0.52;

const PRESS_END_BUFFER_MS = 80;

/**
 * How long the completion ceremony waits before opening the unlock overlay or
 * the Wing-complete dialog. The normal value adds a small buffer after the CSS
 * animation ends so the press layer is gone first. Reduced motion skips the
 * animation, so it only waits for the Complete dialog to fade.
 */
export function stampPressWaitMs(waitedForModal: boolean, reducedMotion: boolean): number {
  if (reducedMotion) return waitedForModal ? 520 : 200;
  const delay = waitedForModal ? STAMP_PRESS_MODAL_DELAY_SECONDS : 0;
  return Math.round((delay + STAMP_PRESS_SECONDS) * 1000) + PRESS_END_BUFFER_MS;
}
