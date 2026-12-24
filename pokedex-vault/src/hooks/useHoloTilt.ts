import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * Pointer-driven tilt, shimmer position, and glow shift for a clean-view
 * card. Values are written as CSS variables in a rAF so pointer movement
 * never blocks React rendering. Touch input and reduced-motion users are
 * left alone.
 */
export function useHoloTilt(enabled: boolean) {
  const stageRef = useRef<HTMLDivElement>(null);
  const tiltFrameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (tiltFrameRef.current !== null) cancelAnimationFrame(tiltFrameRef.current);
    },
    [],
  );

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!enabled || event.pointerType === 'touch') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));

    if (tiltFrameRef.current !== null) cancelAnimationFrame(tiltFrameRef.current);
    tiltFrameRef.current = requestAnimationFrame(() => {
      tiltFrameRef.current = null;
      stage.style.setProperty('--holo-x', `${(px * 100).toFixed(1)}%`);
      stage.style.setProperty('--holo-y', `${(py * 100).toFixed(1)}%`);
      stage.style.setProperty('--tilt-x', `${((0.5 - py) * 10).toFixed(2)}deg`);
      stage.style.setProperty('--tilt-y', `${((px - 0.5) * 12).toFixed(2)}deg`);
      stage.style.setProperty('--glow-x', `${((px - 0.5) * 18).toFixed(1)}px`);
      stage.style.setProperty('--glow-y', `${((py - 0.5) * 18).toFixed(1)}px`);
      stage.dataset.holoActive = 'true';
    });
  };

  const resetHolo = () => {
    if (tiltFrameRef.current !== null) {
      cancelAnimationFrame(tiltFrameRef.current);
      tiltFrameRef.current = null;
    }
    const stage = stageRef.current;
    if (!stage) return;
    stage.dataset.holoActive = 'false';
    stage.style.setProperty('--holo-x', '50%');
    stage.style.setProperty('--holo-y', '50%');
    stage.style.setProperty('--tilt-x', '0deg');
    stage.style.setProperty('--tilt-y', '0deg');
    stage.style.setProperty('--glow-x', '0px');
    stage.style.setProperty('--glow-y', '0px');
  };

  return { stageRef, handlePointerMove, resetHolo };
}
