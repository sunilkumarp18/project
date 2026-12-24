import { useRef } from 'react';
import type { Variants } from 'framer-motion';

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const EASE_IN: [number, number, number, number] = [0.4, 0, 1, 1];
const EASE_FLIP: [number, number, number, number] = [0.3, 0.08, 0.18, 1];
const FLIP_ANGLE = -104;

/**
 * Shared 3D sheet flip around the left spine. On Next the current sheet lifts
 * from the right and turns over to the left while the next sheet waits
 * underneath. On Previous the earlier sheet unfolds from the left over the
 * current one. Only rotateY and opacity change, so tall sheets stay smooth.
 * The page view uses a slower, more readable turn than the binder.
 */
function createSheetFlipVariants(flipDuration: number): Variants {
  return {
    enter: (direction: number) => {
      if (direction === 0) return { opacity: 0, y: 12, rotateY: 0 };
      if (direction > 0) return { opacity: 1, y: 0, rotateY: 0 };
      return { opacity: 1, y: 0, rotateY: FLIP_ANGLE };
    },
    center: (direction: number) => ({
      opacity: 1,
      y: 0,
      rotateY: 0,
      transition: {
        duration: direction < 0 ? flipDuration : direction === 0 ? 0.3 : 0.4,
        ease: direction < 0 ? EASE_FLIP : EASE_OUT,
      },
    }),
    exit: (direction: number) => {
      if (direction === 0) {
        return {
          opacity: 0,
          y: -6,
          rotateY: 0,
          transition: { duration: 0.16, ease: EASE_IN },
        };
      }
      if (direction > 0) {
        return {
          opacity: 1,
          y: 0,
          rotateY: FLIP_ANGLE,
          transition: { duration: flipDuration, ease: EASE_FLIP },
        };
      }
      // Previous: the old sheet holds the background flat while the earlier
      // sheet swings back over it.
      return {
        opacity: 0.995,
        y: 0,
        rotateY: 0,
        transition: { duration: flipDuration, ease: EASE_FLIP },
      };
    },
  };
}

/** Paper shading that sweeps over a sheet as it lifts or settles. */
function createSheetFlipShadeVariants(flipDuration: number): Variants {
  return {
    enter: { opacity: 0.6 },
    center: {
      opacity: 0,
      transition: { duration: flipDuration * 0.8, ease: EASE_OUT, delay: 0.04 },
    },
    exit: {
      opacity: 0.72,
      transition: { duration: flipDuration * 0.85, ease: EASE_FLIP },
    },
  };
}

/** The vault page turn is deliberately slower than the binder page turn. */
export const pageFlipVariants = createSheetFlipVariants(1.05);
export const pageFlipShadeVariants = createSheetFlipShadeVariants(1.05);
export const binderFlipVariants = createSheetFlipVariants(0.62);
export const binderFlipShadeVariants = createSheetFlipShadeVariants(0.62);

export type FlipTurn = 'next' | 'prev' | 'idle';

/**
 * Tracks the last settled sheet index and returns the turn direction for the
 * current render, so the next or previous sheet starts in the correct
 * direction on its first frame.
 */
export function useFlipDirection(current: number): { direction: number; turn: FlipTurn } {
  const lastRef = useRef(current);
  const directionRef = useRef(0);
  if (lastRef.current !== current) {
    directionRef.current = current > lastRef.current ? 1 : -1;
    lastRef.current = current;
  }
  const direction = directionRef.current;
  return {
    direction,
    turn: direction > 0 ? 'next' : direction < 0 ? 'prev' : 'idle',
  };
}
