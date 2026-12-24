import { useEffect, useRef, useState } from 'react';
import kantoMapUrl from '../assets/kanto-world.webp';
import { resolveJumpClip, resolveWalkClip, type CutSheet } from '../lib/spriteSheet';
import type { AnimationClip, SpriteAnimation, WalkDirection } from '../lib/types';

interface AnimationPreviewProps {
  animation: SpriteAnimation | null;
  cut: CutSheet | null;
  /** Increment to play the jump clip once. */
  jumpSignal: number;
}

const DIRECTION_CYCLE: WalkDirection[] = ['right', 'down', 'left', 'up'];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Small live preview for the Sprite Studio. It draws the same cut frames the
 * Kanto world uses. Here the Pokémon walks left and right to show every row and
 * hops when "Test jump" is chosen; in Kanto it plays the walk frames in place
 * without moving from its spot.
 */
export function AnimationPreview({ animation, cut, jumpSignal }: AnimationPreviewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const triggerRef = useRef<(() => void) | null>(null);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (jumpSignal <= 0) return;
    triggerRef.current?.();
  }, [jumpSignal]);

  const hasFrames = Boolean(animation && cut && cut.frames.size > 0 && cut.maxHeight > 0);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    triggerRef.current = null;
    let disposed = false;
    let raf = 0;
    let lastTime = 0;
    const layout = { width: 1, height: 1, dpr: 1 };
    let facing: WalkDirection = 'right';
    let xFrac = 0.42;
    let dirClock = 0;
    let walkClock = 0;
    let jumpStart = -1;
    let jumpDuration = 0.6;

    const clearCanvas = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    if (!animation || !cut || cut.frames.size === 0 || cut.maxHeight <= 0) {
      clearCanvas();
      return;
    }

    const activeAnimation = animation;
    const activeCut = cut;
    const jumpClip = resolveJumpClip(activeAnimation);
    const jumpFrameCount = jumpClip?.frames.length ?? 0;

    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      layout.width = width;
      layout.height = height;
      layout.dpr = dpr;
    };

    const draw = () => {
      const { width, height, dpr } = layout;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const spriteHeight = Math.min(72, Math.max(48, height * 0.3));
      const scale = spriteHeight / activeCut.maxHeight;
      const groundY = height * 0.8;
      const x = width * xFrac;

      let clip: AnimationClip | null = null;
      let flip = false;
      let frameIndex: number | null = null;
      let jumpLift = 0;

      if (jumpStart >= 0) {
        const elapsed = (performance.now() - jumpStart) / 1000;
        const progress = Math.min(1, Math.max(0, elapsed / Math.max(0.1, jumpDuration)));
        jumpLift = Math.sin(Math.PI * progress) * spriteHeight * 0.58;
        if (jumpClip) {
          clip = jumpClip;
          frameIndex = jumpClip.frames[Math.min(jumpFrameCount - 1, Math.floor(progress * jumpFrameCount))];
        }
      }
      if (frameIndex === null) {
        const walk = resolveWalkClip(activeAnimation, facing);
        if (walk) {
          clip = walk.clip;
          flip = walk.flip;
          const position = reducedMotion ? 0 : walkClock * walk.clip.fps;
          frameIndex = walk.clip.frames[Math.floor(position) % walk.clip.frames.length];
        } else if (jumpClip) {
          clip = jumpClip;
          flip = false;
          frameIndex = jumpClip.frames[0];
        }
      }

      let frame = frameIndex !== null ? activeCut.frames.get(frameIndex) : undefined;
      if (!frame && clip) {
        for (const candidate of clip.frames) {
          const found = activeCut.frames.get(candidate);
          if (found) {
            frame = found;
            break;
          }
        }
      }
      if (!frame) return;

      const dw = Math.max(1, Math.round(frame.width * scale));
      const dh = Math.max(1, Math.round(frame.height * scale));
      const dx = Math.round(x - dw / 2);
      const dy = Math.round(groundY - dh - jumpLift);

      ctx.save();
      const shadowScale = 1 - jumpLift / (spriteHeight * 1.8);
      ctx.fillStyle = 'rgba(8, 18, 12, 0.32)';
      ctx.beginPath();
      ctx.ellipse(
        Math.round(x),
        Math.round(groundY) - 1,
        Math.max(4, dw * 0.34 * shadowScale),
        Math.max(2.5, spriteHeight * 0.08 * shadowScale),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.imageSmoothingEnabled = false;
      if (flip) {
        ctx.translate(dx + dw, dy);
        ctx.scale(-1, 1);
        ctx.drawImage(frame.canvas, 0, 0, dw, dh);
      } else {
        ctx.drawImage(frame.canvas, dx, dy, dw, dh);
      }
      ctx.restore();
    };

    const step = (now: number) => {
      if (disposed) return;
      if (lastTime === 0) lastTime = now;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (jumpStart >= 0 && now - jumpStart >= jumpDuration * 1000) jumpStart = -1;
      if (jumpStart < 0) {
        walkClock += dt;
        dirClock += dt;
        if (dirClock >= 1.9) {
          dirClock = 0;
          facing = DIRECTION_CYCLE[(DIRECTION_CYCLE.indexOf(facing) + 1) % DIRECTION_CYCLE.length];
        }
        const speed = 44;
        if (facing === 'right') {
          xFrac += (speed * dt) / layout.width;
          if (xFrac >= 0.78) {
            xFrac = 0.78;
            facing = 'down';
            dirClock = 0;
          }
        } else if (facing === 'left') {
          xFrac -= (speed * dt) / layout.width;
          if (xFrac <= 0.22) {
            xFrac = 0.22;
            facing = 'up';
            dirClock = 0;
          }
        }
        xFrac = Math.min(0.82, Math.max(0.18, xFrac));
      }
      draw();
      raf = requestAnimationFrame(step);
    };

    triggerRef.current = () => {
      if (reducedMotion) return;
      jumpStart = performance.now();
      jumpDuration = jumpClip ? Math.max(0.5, jumpFrameCount / Math.max(1, jumpClip.fps)) : 0.55;
    };

    const resizeObserver = new ResizeObserver(() => {
      measure();
      if (reducedMotion) draw();
    });
    resizeObserver.observe(wrap);
    measure();

    if (!reducedMotion) {
      raf = requestAnimationFrame(step);
    } else {
      facing = 'down';
      draw();
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      triggerRef.current = null;
    };
  }, [animation, cut, reducedMotion]);

  return (
    <div
      ref={wrapRef}
      className="relative h-[220px] overflow-hidden rounded-[20px] border border-line-soft bg-surface sm:h-[250px]"
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute inset-[-20px] bg-cover opacity-40 blur-[6px]"
          style={{ backgroundImage: `url(${kantoMapUrl})`, backgroundPosition: '50% 42%' }}
        />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_62%,rgba(11,19,21,0.06)_0%,rgba(11,19,21,0.72)_84%)]" />
        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#0B1315]/50 to-transparent" />
      </div>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/15 bg-[#0B1315]/70 px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink">
        Live preview
      </span>
      {!hasFrames ? (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
          <p className="rounded-full border border-white/10 bg-[#0B1315]/75 px-4 py-2 text-[11.5px] font-semibold text-ink-soft backdrop-blur-sm">
            Load a sheet and map a row to see the cut frames move.
          </p>
        </div>
      ) : null}
    </div>
  );
}
