import { useLiveQuery } from 'dexie-react-hooks';
import { Move, Plus, Scissors, Sparkles, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import atlasUrl from '../assets/spriteWorlds/atlas.png';
import { studioHash } from '../hooks/useHashRoute';
import { db } from '../lib/db';
import type { PokemonType } from '../lib/pokemonTypes';
import { animationLabel, cutSpriteSheet, resolveWalkClip, type CutSheet } from '../lib/spriteSheet';
import {
  MAX_SPRITE_WORLD_INSTANCES,
  SPRITE_WORLD_MAX_SCALE,
  SPRITE_WORLD_MIN_SCALE,
  SPRITE_WORLD_SCENE_HEIGHT,
  SPRITE_WORLD_SCENE_WIDTH,
  SPRITE_WORLD_SCALE_STEP,
  addSpriteWorldInstance,
  loadSpriteWorlds,
  removeSpriteWorldInstance,
  resolveSpriteWorld,
  updateSpriteWorldInstance,
} from '../lib/spriteWorld';
import { renderSpriteWorldPlan } from '../lib/spriteWorldTiles';
import type { SpriteAnimation, SpriteWorldInstance } from '../lib/types';

interface SpriteWorldSectionProps {
  pageId: number;
  name: string;
  types: PokemonType[];
  description: string;
  /** Optional page variants, so a custom regional form can add its own land. */
  variants?: Array<{ label?: string; types?: PokemonType[] }>;
  /** The page's saved animations, in display order (the first is the main one). */
  animations: SpriteAnimation[];
}

/** Sprite height at 100% in scene pixels (640 × 384 scene). */
const SPRITE_SCENE_HEIGHT = 42;
const SPRITE_MIN_SCENE_HEIGHT = 14;
const MIN_U = 0.04;
const MAX_U = 0.96;
const MIN_V = 0.08;
const MAX_V = 0.96;

const PRIMARY_BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-ink px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-[#142023] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50';
const SOFT_BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-line bg-surface/60 px-3.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:opacity-50';
const REMOVE_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-coral/40 bg-coral-soft/50 px-3 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-coral transition hover:border-coral hover:bg-coral-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral/40 disabled:cursor-not-allowed disabled:opacity-50';

/* -------------------------------------------------------------------------- */
/* Scene picture and sheet loading                                            */
/* -------------------------------------------------------------------------- */

let atlasPromise: Promise<HTMLImageElement> | null = null;

/** Loads the single tileset atlas that every Sprite World scene is drawn from. */
function loadWorldAtlas(): Promise<HTMLImageElement> {
  if (!atlasPromise) {
    atlasPromise = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => {
        atlasPromise = null;
        reject(new Error('The tileset atlas could not be loaded.'));
      };
      image.src = atlasUrl;
    });
  }
  return atlasPromise;
}

type SheetSource = ImageBitmap | HTMLImageElement;

function closeSource(source: SheetSource | null): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) source.close();
}

async function loadSheetSource(sheetId: string): Promise<SheetSource | null> {
  try {
    const record = await db.media.get(sheetId);
    if (!record) return null;
    if (typeof createImageBitmap === 'function') {
      try {
        return await createImageBitmap(record.blob);
      } catch {
        // Fall through to the image element decoder.
      }
    }
    const url = URL.createObjectURL(record.blob);
    try {
      const image = new Image();
      image.decoding = 'async';
      image.src = url;
      await image.decode();
      return image;
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function readReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Fixed 0–1 value from a string, so each copy keeps its own clock offset. */
function seeded01(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface SceneFrames {
  frames: HTMLCanvasElement[];
  fps: number;
  flip: boolean;
}

const EMPTY_FRAMES: HTMLCanvasElement[] = [];

/** Cuts the walk clip of one saved animation into scene frames. */
async function buildSceneFrames(animation: SpriteAnimation): Promise<SceneFrames | null> {
  const resolved =
    resolveWalkClip(animation, 'down') ??
    (animation.jump ? { clip: animation.jump, flip: false } : null);
  if (!resolved) return null;
  const source = await loadSheetSource(animation.sheet.id);
  if (!source) return null;
  let cut: CutSheet | null = null;
  try {
    cut = cutSpriteSheet(source, {
      columns: animation.columns,
      rows: animation.rows,
      background: animation.background ?? null,
      onlyFrames: resolved.clip.frames,
    });
  } catch {
    cut = null;
  }
  closeSource(source);
  if (!cut) return null;
  const frames: HTMLCanvasElement[] = [];
  for (const index of resolved.clip.frames) {
    const frame = cut.frames.get(index);
    if (frame) frames.push(frame.canvas);
  }
  if (frames.length === 0) return null;
  return { frames, fps: resolved.clip.fps, flip: resolved.flip };
}

interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LocalTransform {
  u?: number;
  v?: number;
  scale?: number;
}

/* -------------------------------------------------------------------------- */
/* The Sprite World section                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The small Sprite World inside a Pokémon page. The landscape comes from the
 * trained habitat model (all 1025 Pokédex entries); regional forms add their
 * own land to the scene. Each added copy plays any saved animation of the
 * page and can be dragged, resized, and removed.
 */
export function SpriteWorldSection({
  pageId,
  name,
  types,
  description,
  variants,
  animations,
}: SpriteWorldSectionProps) {
  const typeKey = types.join('|');
  const variantKey = (variants ?? [])
    .map((variant) => `${variant.label ?? ''}:${(variant.types ?? []).join('+')}`)
    .join('|');
  const scene = useMemo(
    () =>
      resolveSpriteWorld({
        pageId,
        name,
        types: typeKey ? (typeKey.split('|') as PokemonType[]) : [],
        description,
        variants: (variants ?? []).map((variant) => ({
          label: variant.label,
          types: variant.types,
        })),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageId, name, typeKey, description, variantKey],
  );
  const sceneKey = `${scene.familyKey}:${scene.id}:${scene.seed}`;

  const primaryAnimation = animations[0] ?? null;
  const animationIndexById = useMemo(() => {
    const map = new Map<string, number>();
    animations.forEach((animation, index) => map.set(animation.id, index));
    return map;
  }, [animations]);

  const storedWorlds = useLiveQuery(() => loadSpriteWorlds(), []);
  const instances = useMemo<SpriteWorldInstance[]>(
    () => storedWorlds?.[String(pageId)] ?? [],
    [storedWorlds, pageId],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addAnimationId, setAddAnimationId] = useState<string>('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sceneArt, setSceneArt] = useState<{
    key: string;
    image: HTMLCanvasElement;
  } | null>(null);
  const [framesByAnimation, setFramesByAnimation] = useState<Map<string, SceneFrames>>(
    () => new Map(),
  );
  const [framesLoaded, setFramesLoaded] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);
  const [inView, setInView] = useState(true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [localTransforms, setLocalTransforms] = useState<Record<string, LocalTransform>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitsRef = useRef<HitBox[]>([]);
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    setSelectedId(null);
    setError(null);
    setAddAnimationId('');
    setLocalTransforms({});
  }, [pageId]);

  const effectiveAddAnimationId = animations.some((animation) => animation.id === addAnimationId)
    ? addAnimationId
    : primaryAnimation?.id ?? '';

  // A just-added copy is selected before the live list has it; only a copy
  // that is really in the list counts as selected.
  const activeSelectedId =
    selectedId && instances.some((instance) => instance.id === selectedId) ? selectedId : null;

  // Copies with a local drag or size preview override the stored values.
  const displayInstances = useMemo(
    () =>
      instances.map((instance) => {
        const local = localTransforms[instance.id];
        if (!local) return instance;
        return {
          ...instance,
          u: local.u ?? instance.u,
          v: local.v ?? instance.v,
          scale: local.scale ?? instance.scale,
        };
      }),
    [instances, localTransforms],
  );

  // Drop a local preview once the stored copy has the same values.
  useEffect(() => {
    setLocalTransforms((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const [id, local] of Object.entries(previous)) {
        const stored = instances.find((instance) => instance.id === id);
        if (!stored) {
          delete next[id];
          changed = true;
          continue;
        }
        const sameU = local.u === undefined || Math.abs(stored.u - local.u) < 0.002;
        const sameV = local.v === undefined || Math.abs(stored.v - local.v) < 0.002;
        const sameScale =
          local.scale === undefined || Math.abs(stored.scale - local.scale) < 0.001;
        if (sameU && sameV && sameScale) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [instances]);

  // Draw the family's tileset map once for this scene.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const atlas = await loadWorldAtlas();
        if (!alive) return;
        const canvas = renderSpriteWorldPlan(scene.plan, atlas);
        setSceneArt({ key: sceneKey, image: canvas });
      } catch {
        if (alive) setSceneArt(null);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey]);

  // Reduced motion preference can change while the page is open.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  // The scene keeps a 5:3 frame; follow its real pixel size for a crisp draw.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const next = { width: Math.round(wrap.clientWidth), height: Math.round(wrap.clientHeight) };
      setSize((previous) =>
        previous.width === next.width && previous.height === next.height ? previous : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Stop the animation loop while the scene is off screen.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry) setInView(entry.isIntersecting);
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Cut the walk clip of every saved animation for the scene.
  useEffect(() => {
    let alive = true;
    setFramesLoaded(false);
    void (async () => {
      const next = new Map<string, SceneFrames>();
      for (const animation of animations) {
        const frames = await buildSceneFrames(animation).catch(() => null);
        if (frames) next.set(animation.id, frames);
      }
      if (alive) {
        setFramesByAnimation(next);
        setFramesLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [animations]);

  // Draw the scene and, when motion is allowed, loop the walk cycles.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < 8 || size.height < 8) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const cw = Math.round(size.width * dpr);
    const ch = Math.round(size.height * dpr);
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;

    const sceneScale = Math.min(
      size.width / SPRITE_WORLD_SCENE_WIDTH,
      size.height / SPRITE_WORLD_SCENE_HEIGHT,
    );
    const ordered = [...displayInstances].sort((a, b) => a.v - b.v);
    const primaryFrames = primaryAnimation
      ? framesByAnimation.get(primaryAnimation.id) ?? null
      : null;
    const currentSceneArt = sceneArt && sceneArt.key === sceneKey ? sceneArt.image : null;

    const draw = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, size.width, size.height);
      if (currentSceneArt) {
        ctx.drawImage(currentSceneArt, 0, 0, size.width, size.height);
      } else {
        ctx.fillStyle = '#16211f';
        ctx.fillRect(0, 0, size.width, size.height);
      }

      const hits: HitBox[] = [];
      for (const instance of ordered) {
        const x = instance.u * size.width;
        const y = instance.v * size.height;
        const selected = instance.id === activeSelectedId;
        const spriteH = Math.max(
          SPRITE_MIN_SCENE_HEIGHT,
          Math.round(SPRITE_SCENE_HEIGHT * sceneScale * (instance.scale || 1)),
        );
        const frameset =
          (instance.animationId ? framesByAnimation.get(instance.animationId) : undefined) ??
          primaryFrames;
        const frames = frameset?.frames ?? EMPTY_FRAMES;
        const framesFps = Math.max(1, frameset?.fps ?? 6);
        const shadowW = Math.max(14, spriteH * 0.66);

        ctx.fillStyle = 'rgba(10, 20, 18, 0.34)';
        ctx.beginPath();
        ctx.ellipse(x, y - spriteH * 0.02, shadowW * 0.5, Math.max(2.5, spriteH * 0.1), 0, 0, Math.PI * 2);
        ctx.fill();

        if (selected) {
          ctx.strokeStyle = '#f6c453';
          ctx.lineWidth = Math.max(2, spriteH * 0.06);
          ctx.beginPath();
          ctx.ellipse(x, y, shadowW * 0.6, Math.max(4, spriteH * 0.17), 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (frames.length > 0) {
          const cycle = frames.length / framesFps;
          const phase = seeded01(instance.id) * cycle;
          const frameIndex = reducedMotion || frames.length === 1
            ? 0
            : Math.floor((((now / 1000 + phase) % cycle) / cycle) * frames.length) % frames.length;
          const frame = frames[frameIndex];
          const ratio = frame.width / Math.max(1, frame.height);
          let dh = spriteH;
          let dw = Math.max(6, Math.round(dh * ratio));
          const maxW = spriteH * 1.3;
          if (dw > maxW) {
            dw = Math.round(maxW);
            dh = Math.round(dw / Math.max(0.1, ratio));
          }
          const dy = Math.round(y - dh + spriteH * 0.03);
          ctx.save();
          if (frameset?.flip) {
            ctx.translate(x, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(frame, -dw / 2, dy, dw, dh);
          } else {
            ctx.drawImage(frame, x - dw / 2, dy, dw, dh);
          }
          ctx.restore();
        }

        hits.push({ id: instance.id, x, y, w: Math.max(spriteH * 0.8, 22), h: spriteH + 8 });
      }
      hitsRef.current = hits;
    };

    draw(performance.now());

    if (reducedMotion || !inView || displayInstances.length === 0) return;
    let raf = 0;
    const loop = (now: number) => {
      draw(now);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [
    sceneArt,
    sceneKey,
    framesByAnimation,
    primaryAnimation,
    displayInstances,
    activeSelectedId,
    reducedMotion,
    inView,
    size.width,
    size.height,
  ]);

  const selectedInstance = activeSelectedId
    ? displayInstances.find((instance) => instance.id === activeSelectedId) ?? null
    : null;
  const selectedIndex = selectedInstance
    ? displayInstances.findIndex((instance) => instance.id === selectedInstance.id)
    : -1;
  const selectedAnimation = selectedInstance
    ? animations.find((animation) => animation.id === selectedInstance.animationId) ??
      primaryAnimation
    : null;
  const selectedAnimationLabel = selectedInstance
    ? selectedAnimation
      ? animationLabel(selectedAnimation, animationIndexById.get(selectedAnimation.id) ?? 0)
      : ''
    : '';

  const atCap = instances.length >= MAX_SPRITE_WORLD_INSTANCES;
  const framesReady = animations.some((animation) => framesByAnimation.has(animation.id));
  const displayName = name.trim();
  const addLabel = displayName ? `Add ${displayName}` : 'Add sprite';
  const activeAddAnimation = animations.find(
    (animation) => animation.id === effectiveAddAnimationId,
  );
  const activeAddLabel = activeAddAnimation
    ? animationLabel(activeAddAnimation, animationIndexById.get(activeAddAnimation.id) ?? 0)
    : '';

  const findHit = useCallback((clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (let index = hitsRef.current.length - 1; index >= 0; index -= 1) {
      const hit = hitsRef.current[index];
      if (Math.abs(x - hit.x) <= hit.w / 2 && y >= hit.y - hit.h && y <= hit.y + 8) {
        return hit.id;
      }
    }
    return null;
  }, []);

  const handleAdd = async () => {
    if (pending || animations.length === 0 || !framesReady || atCap) return;
    setPending(true);
    setError(null);
    try {
      const result = await addSpriteWorldInstance(
        pageId,
        scene,
        effectiveAddAnimationId || primaryAnimation?.id,
      );
      if (result.instance) {
        setSelectedId(result.instance.id);
      } else {
        setError('This Sprite World is full. Remove a sprite first.');
      }
    } catch {
      setError('Could not save this sprite. Check browser storage, then try again.');
    } finally {
      setPending(false);
    }
  };

  const handleRemove = async (instanceId: string) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await removeSpriteWorldInstance(pageId, instanceId);
      setSelectedId((previous) => (previous === instanceId ? null : previous));
      setLocalTransforms((previous) => {
        if (!(instanceId in previous)) return previous;
        const next = { ...previous };
        delete next[instanceId];
        return next;
      });
    } catch {
      setError('Could not remove this sprite. Try again.');
    } finally {
      setPending(false);
    }
  };

  const persistTransform = useCallback(
    (instanceId: string, patch: { u?: number; v?: number; scale?: number }) => {
      void updateSpriteWorldInstance(pageId, instanceId, patch)
        .then(() => undefined)
        .catch(() => {
          setLocalTransforms((previous) => {
            if (!(instanceId in previous)) return previous;
            const next = { ...previous };
            delete next[instanceId];
            return next;
          });
          setError('Could not save this sprite move. Check browser storage, then try again.');
        });
    },
    [pageId],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType !== 'touch') return;
    const hitId = findHit(event.clientX, event.clientY);
    if (!hitId) {
      setSelectedId(null);
      return;
    }
    const instance = displayInstances.find((item) => item.id === hitId);
    const canvas = event.currentTarget;
    if (!instance || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    dragRef.current = {
      id: instance.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: x - instance.u * size.width,
      offsetY: y - instance.v * size.height,
      moved: false,
    };
    setSelectedId(instance.id);
    setDraggingId(instance.id);
    setError(null);
    canvas.style.cursor = 'grabbing';
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail on some browsers; dragging still works inside the canvas.
    }
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      if (event.pointerType !== 'touch' && canvas) {
        canvas.style.cursor = findHit(event.clientX, event.clientY) ? 'grab' : 'default';
      }
      return;
    }
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3
    ) {
      return;
    }
    drag.moved = true;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const u = clamp((event.clientX - rect.left - drag.offsetX) / rect.width, MIN_U, MAX_U);
    const v = clamp((event.clientY - rect.top - drag.offsetY) / rect.height, MIN_V, MAX_V);
    setLocalTransforms((previous) => ({
      ...previous,
      [drag.id]: { ...previous[drag.id], u, v },
    }));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraggingId(null);
    const canvas = event.currentTarget;
    if (canvas) {
      try {
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be gone.
      }
      canvas.style.cursor = 'default';
    }
    if (!drag.moved || cancelled) {
      if (cancelled && drag.moved) {
        setLocalTransforms((previous) => {
          if (!(drag.id in previous)) return previous;
          const next = { ...previous };
          delete next[drag.id];
          return next;
        });
      }
      return;
    }
    const local = localTransforms[drag.id];
    const stored = instances.find((instance) => instance.id === drag.id);
    const u = local?.u ?? stored?.u;
    const v = local?.v ?? stored?.v;
    if (u !== undefined && v !== undefined) persistTransform(drag.id, { u, v });
  };

  const scaleFromPercent = (value: number): number =>
    clamp(
      Math.round(value / (SPRITE_WORLD_SCALE_STEP * 100)) * SPRITE_WORLD_SCALE_STEP,
      SPRITE_WORLD_MIN_SCALE,
      SPRITE_WORLD_MAX_SCALE,
    );

  const previewScale = (value: number) => {
    if (!selectedInstance) return;
    const scale = scaleFromPercent(value);
    const id = selectedInstance.id;
    setLocalTransforms((previous) => ({
      ...previous,
      [id]: { ...previous[id], scale },
    }));
  };

  const commitScale = (value: number) => {
    if (!selectedInstance) return;
    const stored = instances.find((instance) => instance.id === selectedInstance.id);
    const scale = scaleFromPercent(value);
    if (stored && Math.abs(stored.scale - scale) < 0.001) return;
    const id = selectedInstance.id;
    setLocalTransforms((previous) => ({
      ...previous,
      [id]: { ...previous[id], scale },
    }));
    persistTransform(id, { scale });
  };

  const handleResetScale = () => {
    if (!selectedInstance) return;
    previewScale(100);
    const stored = instances.find((instance) => instance.id === selectedInstance.id);
    if (stored && Math.abs(stored.scale - 1) < 0.001) return;
    persistTransform(selectedInstance.id, { scale: 1 });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (displayInstances.length === 0) return;
    const current = displayInstances.findIndex((instance) => instance.id === activeSelectedId);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedId(displayInstances[(current + 1 + displayInstances.length) % displayInstances.length].id);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedId(displayInstances[current <= 0 ? displayInstances.length - 1 : current - 1].id);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && activeSelectedId) {
      event.preventDefault();
      void handleRemove(activeSelectedId);
    } else if (event.key === 'Escape') {
      setSelectedId(null);
    }
  };

  const countLabel = `${instances.length} / ${MAX_SPRITE_WORLD_INSTANCES} sprites`;
  const emptyMessage =
    animations.length > 0
      ? `No sprites yet. Choose "${addLabel}" to place ${displayName || 'this Pokémon'} in this world.`
      : 'This world is ready for its Pokémon.';

  return (
    <div
      className="mx-auto w-full max-w-[780px] space-y-3.5"
      data-sprite-world={scene.id}
      data-sprite-world-primary={scene.primary.id}
      data-sprite-world-family={scene.familyKey}
      data-sprite-world-seed={scene.seed}
      data-sprite-world-regions={scene.regions.map((region) => region.biome.id).join(',')}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-coral/30 bg-coral-soft/50 px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-coral">
              <Sparkles className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
              Habitat map
            </span>
            <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink">
              {scene.label}
            </span>
          </div>
          <p className="mt-1 text-[12px] font-medium leading-relaxed text-ink-muted">
            {scene.tagline}
          </p>
        </div>
        <p
          className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ink-muted"
          aria-live="polite"
        >
          {countLabel}
        </p>
      </div>

      {scene.mixed ? (
        <div className="flex flex-wrap gap-1.5">
          {scene.regions.map((region) => (
            <span
              key={`${region.label}-${region.biome.id}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-surface/60 px-2.5 py-1 text-[10px] font-bold text-ink-soft"
            >
              <span className="truncate">{region.label}</span>
              <span className="text-ink-faint" aria-hidden="true">
                ·
              </span>
              <span className="font-extrabold uppercase tracking-[0.06em] text-steel">
                {region.biome.label}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      <div
        ref={wrapRef}
        className="relative aspect-[5/3] w-full overflow-hidden rounded-[20px] border border-line-soft/80 bg-[#16211f] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          role="img"
          aria-label={`Sprite World: ${scene.label}, ${instances.length} ${
            instances.length === 1 ? 'sprite' : 'sprites'
          }. Drag a sprite to move it. Arrow keys select a sprite; Delete removes the selected sprite.`}
          className="block h-full w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-steel/70"
          style={{ touchAction: 'none' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(event) => finishDrag(event, false)}
          onPointerCancel={(event) => finishDrag(event, true)}
          onPointerLeave={(event) => {
            if (!dragRef.current && event.currentTarget) event.currentTarget.style.cursor = 'default';
          }}
          onKeyDown={handleKeyDown}
        />
        {instances.length === 0 ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
            <span className="rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-center text-[10.5px] font-bold text-white/90 backdrop-blur-sm">
              {emptyMessage}
            </span>
          </div>
        ) : null}
      </div>

      {selectedInstance ? (
        <div
          className="rounded-[16px] border border-gold/35 bg-gold/10 px-3 py-2.5"
          data-sprite-selected-controls
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Move className="h-3.5 w-3.5 shrink-0 text-gold" strokeWidth={2.4} aria-hidden="true" />
            <span
              className="min-w-0 flex-1 text-[11.5px] font-bold text-ink"
              data-sw-selected-label
            >
              Sprite {selectedIndex + 1}
              {selectedAnimationLabel ? ` · ${selectedAnimationLabel}` : ''}
            </span>
            <span className="text-[10px] font-medium text-ink-muted">
              Drag on the map to move
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex min-w-[170px] flex-1 items-center gap-2">
              <span className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
                Size
              </span>
              <input
                id="sw-instance-scale"
                type="range"
                min={Math.round(SPRITE_WORLD_MIN_SCALE * 100)}
                max={Math.round(SPRITE_WORLD_MAX_SCALE * 100)}
                step={Math.round(SPRITE_WORLD_SCALE_STEP * 100)}
                value={Math.round((selectedInstance.scale || 1) * 100)}
                disabled={pending || draggingId === selectedInstance.id}
                onChange={(event) => previewScale(Number(event.target.value))}
                onPointerUp={(event) => commitScale(Number(event.currentTarget.value))}
                onTouchEnd={(event) => commitScale(Number(event.currentTarget.value))}
                onKeyUp={(event) => commitScale(Number(event.currentTarget.value))}
                onBlur={(event) => commitScale(Number(event.currentTarget.value))}
                aria-label="Selected sprite size"
                className="min-w-0 flex-1 accent-gold"
              />
              <span
                className="w-9 shrink-0 text-right text-[10px] font-extrabold text-ink"
                data-sw-scale-value
              >
                {Math.round((selectedInstance.scale || 1) * 100)}%
              </span>
            </label>
            <button
              type="button"
              onClick={handleResetScale}
              disabled={pending || Math.abs((selectedInstance.scale || 1) - 1) < 0.001}
              data-sw-reset-scale
              className={SOFT_BUTTON + ' !h-8 !px-3 !text-[9.5px]'}
            >
              Reset size
            </button>
            <button
              type="button"
              onClick={() => void handleRemove(selectedInstance.id)}
              disabled={pending}
              data-sw-remove
              aria-label={`Remove sprite ${selectedIndex + 1}`}
              className={REMOVE_BUTTON}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              Remove
            </button>
          </div>
        </div>
      ) : null}

      {animations.length === 0 ? (
        <p className="rounded-[16px] border border-dashed border-line bg-surface/40 px-3.5 py-3 text-[12px] font-medium leading-relaxed text-ink-muted">
          <span className="font-bold text-ink-soft">{displayName || 'This page'}</span> has no walk
          animation yet. Cut a sprite sheet in the Sprite Studio, then come back and add animated
          sprites here. You can save more than one animation for the same Pokémon.
        </p>
      ) : null}

      {animations.length > 0 && framesLoaded && framesReady === false ? (
        <p
          className="rounded-[16px] border border-dashed border-coral/40 bg-coral-soft/30 px-3.5 py-3 text-[12px] font-medium leading-relaxed text-ink-muted"
          role="alert"
        >
          The frames for these animations could not be read. Open Sprite Studio to check the sheet.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {animations.length > 0 ? (
          <>
            {animations.length > 1 ? (
              <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-line bg-surface/60 pl-3 pr-1 focus-within:border-steel-soft">
                <span className="sr-only">Animation to add</span>
                <select
                  id="sw-add-animation"
                  value={effectiveAddAnimationId}
                  disabled={pending || atCap}
                  onChange={(event) => setAddAnimationId(event.target.value)}
                  aria-label="Animation to add"
                  className="h-9 min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-[11px] font-bold text-ink outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {animations.map((animation, index) => (
                    <option key={animation.id} value={animation.id}>
                      {animationLabel(animation, index)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button
              type="button"
              onClick={() => void handleAdd()}
              disabled={pending || atCap || !framesReady}
              data-sw-add
              className={PRIMARY_BUTTON}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
              {atCap
                ? `Sprite limit reached (${MAX_SPRITE_WORLD_INSTANCES})`
                : addLabel}
            </button>
            <a href={studioHash(pageId)} className={SOFT_BUTTON}>
              <Scissors className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              New animation
            </a>
          </>
        ) : (
          <a href={studioHash(pageId)} className={PRIMARY_BUTTON}>
            <Scissors className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
            Animate in Sprite Studio
          </a>
        )}
      </div>

      {animations.length > 0 ? (
        <p className="text-[11px] font-medium leading-relaxed text-ink-faint">
          {animations.length > 1
            ? `Choose an animation (${activeAddLabel} is selected) and add it. Each sprite keeps its own spot and size.`
            : 'Save more animations for this Pokémon in Sprite Studio to add different poses here.'}{' '}
          Click a sprite to select it, drag it to move it, and use the size slider to resize it.
        </p>
      ) : null}

      {error ? (
        <p className="text-[11.5px] font-semibold text-coral" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
