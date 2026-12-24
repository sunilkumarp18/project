import { Move, Pencil, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import kantoMapUrl from '../assets/kanto-world.webp';
import { pageHash } from '../hooks/useHashRoute';
import { db } from '../lib/db';
import { formatPageNumber } from '../lib/pages';
import {
  cutSpriteSheet,
  getUsedFrameIndices,
  resolveJumpClip,
  resolveWalkClip,
  type CutSheet,
} from '../lib/spriteSheet';
import type {
  AnimationClip,
  SpriteAnimation,
  WorldPlacement,
  WorldPlacementMap,
  WorldSpriteEditMap,
} from '../lib/types';
import {
  KANTO_MAP_HEIGHT,
  KANTO_MAP_WIDTH,
  WORLD_SPRITE_HEIGHT_RATIO,
  homeForPage,
  spriteWalkFps,
} from '../lib/world';

export interface WorldActor {
  pageId: number;
  name: string;
  animation: SpriteAnimation;
}

interface PreparedSprite {
  cut: CutSheet;
  animation: SpriteAnimation;
}

interface LiveActor {
  pageId: number;
  name: string;
  sprite: PreparedSprite;
  /** Home spot in map pixels (900 × 1600 space), with any shared-spot offset. */
  homeX: number;
  homeY: number;
  u: number;
  v: number;
  mode: 'idle' | 'jump';
  /** Clock for the in-place walk cycle, in seconds. */
  walkClock: number;
  jumpTime: number;
  jumpDuration: number;
  /** Manual spot in map pixels, or null while the actor uses its home spot. */
  placedX: number | null;
  placedY: number | null;
  /** True while the pointer or keyboard is moving this actor. */
  dragging: boolean;
  dragX: number;
  dragY: number;
  /** Grab offset from the ground point to the pointer, in CSS pixels. */
  dragGrabX: number;
  dragGrabY: number;
}

/** Keeps a dropped sprite fully inside the map frame, in map pixels. */
const PLACE_MARGIN_X = 26;
const PLACE_MARGIN_TOP = 46;
const PLACE_MARGIN_BOTTOM = 14;

/** Map zoom limits in The world tab. */
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.5;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value / ZOOM_STEP) * ZOOM_STEP));
}

function clampMapX(value: number): number {
  return Math.min(KANTO_MAP_WIDTH - PLACE_MARGIN_X, Math.max(PLACE_MARGIN_X, value));
}

function clampMapY(value: number): number {
  return Math.min(KANTO_MAP_HEIGHT - PLACE_MARGIN_BOTTOM, Math.max(PLACE_MARGIN_TOP, value));
}

interface HitBox {
  pageId: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Layout {
  width: number;
  height: number;
  dpr: number;
  planeW: number;
  planeH: number;
  offsetX: number;
  offsetY: number;
  spriteH: number;
}

interface Engine {
  jump: (pageId: number) => void;
  hitTest: (x: number, y: number) => number | null;
  /** Ground point of an actor in stage CSS pixels, plus the sprite height. */
  actorPos: (pageId: number) => { x: number; y: number; h: number } | null;
  /** Starts moving an actor under the pointer, keeping the grab offset. */
  dragStart: (
    pageId: number,
    pointerX: number,
    pointerY: number,
    grabDX: number,
    grabDY: number,
  ) => boolean;
  dragMove: (pointerX: number, pointerY: number) => void;
  dragNudge: (dxMap: number, dyMap: number) => void;
  /** Ends the active move. Commit keeps the new spot; cancel restores it. */
  dragEnd: (commit: boolean) => { pageId: number; u: number; v: number } | null;
  dragPageId: () => number | null;
  /** Pans a zoomed map by a pointer step in stage CSS pixels. */
  panBy: (dxPx: number, dyPx: number) => void;
}

let mapImagePromise: Promise<HTMLImageElement> | null = null;

function loadMapImage(): Promise<HTMLImageElement> {
  if (!mapImagePromise) {
    mapImagePromise = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('The Kanto map could not be loaded.'));
      image.src = kantoMapUrl;
    });
  }
  return mapImagePromise;
}

function seeded(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function closeSource(source: ImageBitmap | HTMLImageElement | null): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

async function loadSheetSource(
  sheetId: string,
): Promise<ImageBitmap | HTMLImageElement | null> {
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

interface WorldStageProps {
  actors: WorldActor[];
  /** Saved manual spots, keyed by page number as a string. */
  placements: WorldPlacementMap;
  /** Saved size and walk speed for each page, keyed by page number as a string. */
  edits: WorldSpriteEditMap;
  /** Page whose sprite is in Move mode, or null. */
  movingId: number | null;
  onStartMove: (pageId: number) => void;
  onEndMove: () => void;
  /** Saves a dropped spot (0–1 shares of the map). */
  onPlace: (pageId: number, u: number, v: number) => void;
  /** Opens the edit window for one Pokémon (size and walk speed). */
  onEdit: (pageId: number) => void;
  /** Removes a Pokémon's sprite from the world at once. */
  onRemove: (pageId: number) => void;
}

/**
 * The Kanto scene: the whole pixel-art map drawn on one canvas. Every animated,
 * completed Pokémon stands on its spot and plays its walk cycle in place; it
 * never walks across the map by itself. The collector can drag a Pokémon to
 * another spot, where it keeps animating in place. Sprites are cut from their
 * saved sheets on screen only; the sheet files stay as-is.
 */
export function WorldStage({
  actors,
  placements,
  edits,
  movingId,
  onStartMove,
  onEndMove,
  onPlace,
  onEdit,
  onRemove,
}: WorldStageProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [sprites, setSprites] = useState<Record<string, PreparedSprite>>({});
  const actorsRef = useRef(actors);
  actorsRef.current = actors;
  const liveActorsRef = useRef<Map<number, LiveActor>>(new Map());
  const engineRef = useRef<Engine | null>(null);
  const selectedRef = useRef<number | null>(null);
  const hoveredRef = useRef<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const pendingDragRef = useRef<{
    pointerId: number;
    pageId: number;
    startX: number;
    startY: number;
    startLocalX: number;
    startLocalY: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const swallowClickUntilRef = useRef(0);
  const overlayDragRef = useRef<{ pointerId: number } | null>(null);
  const moveOverlayRef = useRef<HTMLDivElement>(null);
  const lastMovingRef = useRef<number | null>(null);
  const [dragTip, setDragTip] = useState<{
    pageId: number;
    name: string;
    x: number;
    y: number;
    h: number;
  } | null>(null);
  const [hoverTip, setHoverTip] = useState<{
    pageId: number;
    name: string;
    x: number;
    y: number;
  } | null>(null);
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  /** Centre of the visible map area in map pixels (zoom only). */
  const viewRef = useRef({ cx: KANTO_MAP_WIDTH / 2, cy: KANTO_MAP_HEIGHT / 2 });
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastDx: number;
    lastDy: number;
    moved: boolean;
  } | null>(null);
  const editsRef = useRef(edits);
  editsRef.current = edits;

  const spriteKey = actors
    .map((actor) => {
      const animation = actor.animation;
      const used = getUsedFrameIndices(animation).join('.');
      return [
        actor.pageId,
        animation.sheet.id,
        animation.columns,
        animation.rows,
        animation.background?.color ?? '',
        animation.background?.tolerance ?? '',
        used,
        animation.updatedAt,
      ].join('|');
    })
    .join('~');

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // After a drop, swallow the trailing click so a card that appears under the
  // pointer (most likely on touch screens) is never pressed by that same gesture.
  useEffect(() => {
    const swallow = (event: MouseEvent) => {
      if (performance.now() >= swallowClickUntilRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    window.addEventListener('click', swallow, true);
    return () => window.removeEventListener('click', swallow, true);
  }, []);

  // Cut every actor's sheet once per sheet + grid + background + frame set.
  useEffect(() => {
    let cancelled = false;
    const list = actorsRef.current;
    const cache = new Map<string, Promise<CutSheet | null>>();

    const run = async () => {
      const prepared: Record<string, PreparedSprite> = {};
      for (const actor of list) {
        const animation = actor.animation;
        const used = getUsedFrameIndices(animation);
        if (used.length === 0) continue;
        const signature = [
          animation.sheet.id,
          animation.columns,
          animation.rows,
          animation.background?.color ?? '',
          animation.background?.tolerance ?? '',
          used.join('.'),
        ].join('|');
        let cutPromise = cache.get(signature);
        if (!cutPromise) {
          cutPromise = (async () => {
            const source = await loadSheetSource(animation.sheet.id);
            if (!source) return null;
            try {
              return cutSpriteSheet(source, {
                columns: animation.columns,
                rows: animation.rows,
                background: animation.background ?? null,
                onlyFrames: used,
              });
            } catch {
              return null;
            } finally {
              closeSource(source);
            }
          })();
          cache.set(signature, cutPromise);
        }
        const cut = await cutPromise;
        if (cancelled) return;
        if (cut && cut.frames.size > 0) {
          prepared[String(actor.pageId)] = { cut, animation };
        }
      }
      if (!cancelled) {
        setSprites(prepared);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [spriteKey]);

  // The scene engine: sizing, in-place animation, drawing, hit testing, jumping.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const zoomLevel = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));

    let disposed = false;
    let raf = 0;
    let lastTime = 0;
    let mapImage: HTMLImageElement | null = null;
    const layout: Layout = {
      width: 1,
      height: 1,
      dpr: 1,
      planeW: 1,
      planeH: 1,
      offsetX: 0,
      offsetY: 0,
      spriteH: 30,
    };
    const hitBoxes: HitBox[] = [];
    const live = liveActorsRef.current;

    /** Keeps the view centre inside the map bounds for a zoom level. */
    const clampView = (
      view: { cx: number; cy: number },
      viewWidth: number,
      viewHeight: number,
      cssPerMapX: number,
      cssPerMapY: number,
    ) => {
      const halfW = Math.min(KANTO_MAP_WIDTH / 2, viewWidth / (2 * cssPerMapX));
      const halfH = Math.min(KANTO_MAP_HEIGHT / 2, viewHeight / (2 * cssPerMapY));
      view.cx = Math.min(KANTO_MAP_WIDTH - halfW, Math.max(halfW, view.cx));
      view.cy = Math.min(KANTO_MAP_HEIGHT - halfH, Math.max(halfH, view.cy));
    };

    /** Turns the actor's spot into a point on the map. */
    const placeActor = (actor: LiveActor) => {
      if (actor.dragging) {
        actor.u = actor.dragX / KANTO_MAP_WIDTH;
        actor.v = actor.dragY / KANTO_MAP_HEIGHT;
        return;
      }
      if (actor.placedX !== null && actor.placedY !== null) {
        actor.u = actor.placedX / KANTO_MAP_WIDTH;
        actor.v = actor.placedY / KANTO_MAP_HEIGHT;
        return;
      }
      actor.u = actor.homeX / KANTO_MAP_WIDTH;
      actor.v = actor.homeY / KANTO_MAP_HEIGHT;
    };

    /** Makes an existing actor follow the saved spot, or its home spot again. */
    const syncPlacement = (actor: LiveActor, placement: WorldPlacement | null) => {
      if (actor.dragging) return;
      if (placement) {
        const x = clampMapX(placement.u * KANTO_MAP_WIDTH);
        const y = clampMapY(placement.v * KANTO_MAP_HEIGHT);
        if (
          actor.placedX !== null &&
          Math.abs(actor.placedX - x) < 0.5 &&
          Math.abs((actor.placedY ?? 0) - y) < 0.5
        ) {
          return;
        }
        actor.placedX = x;
        actor.placedY = y;
        placeActor(actor);
        return;
      }
      if (actor.placedX === null) return;
      actor.placedX = null;
      actor.placedY = null;
      placeActor(actor);
    };

    const createLiveActor = (
      actor: WorldActor,
      sprite: PreparedSprite,
      placement: WorldPlacement | null,
    ): LiveActor => {
      const home = homeForPage(actor.pageId);
      // Home spot, with a small sideways offset when neighbours share it.
      const along = -home.spot.ty * home.lane;
      const across = home.spot.tx * home.lane;
      const liveActor: LiveActor = {
        pageId: actor.pageId,
        name: actor.name,
        sprite,
        homeX: home.spot.u * KANTO_MAP_WIDTH + along,
        homeY: home.spot.v * KANTO_MAP_HEIGHT + across,
        u: 0,
        v: 0,
        mode: 'idle',
        walkClock: seeded(actor.pageId + 11) * 2,
        jumpTime: 0,
        jumpDuration: 0.55,
        placedX: placement ? clampMapX(placement.u * KANTO_MAP_WIDTH) : null,
        placedY: placement ? clampMapY(placement.v * KANTO_MAP_HEIGHT) : null,
        dragging: false,
        dragX: 0,
        dragY: 0,
        dragGrabX: 0,
        dragGrabY: 0,
      };
      placeActor(liveActor);
      return liveActor;
    };

    const advanceActors = (dt: number) => {
      for (const actor of live.values()) {
        if (actor.dragging) {
          placeActor(actor);
          continue;
        }
        if (actor.mode === 'jump') {
          actor.jumpTime += dt;
          if (actor.jumpTime >= actor.jumpDuration) {
            actor.jumpTime = 0;
            actor.mode = 'idle';
          }
          placeActor(actor);
          continue;
        }
        // Animate the walk cycle on the spot; no actor moves on its own.
        actor.walkClock += dt;
        placeActor(actor);
      }
    };

    const triggerJump = (pageId: number) => {
      const actor = live.get(pageId);
      if (!actor || actor.mode === 'jump' || actor.dragging) return;
      if (reducedMotion) {
        drawFrame(0, false);
        return;
      }
      const jump = resolveJumpClip(actor.sprite.animation);
      const frames = jump?.frames.length ?? 0;
      actor.jumpDuration = jump ? Math.max(0.5, frames / Math.max(1, jump.fps)) : 0.55;
      actor.jumpTime = 0;
      actor.mode = 'jump';
    };

    const drawFrame = (dt: number, advance: boolean) => {
      const { width, height, dpr, planeW, planeH, offsetX, offsetY, spriteH } = layout;
      if (advance) advanceActors(dt);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#1d2f20';
      ctx.fillRect(0, 0, width, height);
      if (mapImage && mapImage.naturalWidth > 0) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(mapImage, offsetX, offsetY, planeW, planeH);
      }

      hitBoxes.length = 0;
      // Front-to-back order: actors lower on the map draw over actors above them.
      // A sprite that is being moved draws on top of every other sprite.
      const sorted = Array.from(live.values()).sort(
        (a, b) => Number(b.dragging) - Number(a.dragging) || a.v - b.v || a.u - b.u,
      );

      for (const actor of sorted) {
        const { cut, animation } = actor.sprite;
        if (cut.frames.size === 0 || cut.maxHeight <= 0) continue;
        const edit = editsRef.current[String(actor.pageId)];
        const sizeMult = edit && Number.isFinite(edit.scale) ? edit.scale : 1;
        const actorH = Math.max(8, spriteH * sizeMult);
        const scale = actorH / cut.maxHeight;

        let clip: AnimationClip | null = null;
        let flip = false;
        let frameIndex: number | null = null;
        let jumpLift = 0;
        let jumpProgress = 0;
        const jumpClip = resolveJumpClip(animation);

        if (actor.mode === 'jump') {
          jumpProgress = Math.min(
            1,
            Math.max(0, actor.jumpTime / Math.max(0.01, actor.jumpDuration)),
          );
          jumpLift = Math.sin(Math.PI * jumpProgress) * actorH * 0.6;
          if (jumpClip) {
            clip = jumpClip;
            frameIndex =
              jumpClip.frames[
                Math.min(jumpClip.frames.length - 1, Math.floor(jumpProgress * jumpClip.frames.length))
              ];
          }
        }
        if (frameIndex === null) {
          const walk = resolveWalkClip(animation, 'down');
          if (walk) {
            clip = walk.clip;
            flip = actor.mode === 'jump' ? false : walk.flip;
            if (actor.mode === 'jump') {
              frameIndex = walk.clip.frames[0];
            } else {
              // Walk frames loop on the actor's spot; it never moves sideways.
              const fps = spriteWalkFps(animation, edit ?? null);
              const position = reducedMotion ? 0 : actor.walkClock * fps;
              frameIndex = walk.clip.frames[Math.floor(position) % walk.clip.frames.length];
            }
          } else if (jumpClip) {
            clip = jumpClip;
            frameIndex = jumpClip.frames[0];
          }
        }

        let frame = frameIndex !== null ? cut.frames.get(frameIndex) : undefined;
        if (!frame && clip) {
          for (const candidate of clip.frames) {
            const found = cut.frames.get(candidate);
            if (found) {
              frame = found;
              break;
            }
          }
        }
        if (!frame) continue;

        const x = offsetX + actor.u * planeW;
        const groundY = offsetY + actor.v * planeH;
        const dw = Math.max(1, Math.round(frame.width * scale));
        const dh = Math.max(1, Math.round(frame.height * scale));
        // A sprite that is being moved lifts a little under the pointer.
        const lift = jumpLift + (actor.dragging ? actorH * 0.4 : 0);
        const dx = Math.round(x - dw / 2);
        const dy = Math.round(groundY - dh - lift);

        const hovered = hoveredRef.current === actor.pageId;
        const selected = selectedRef.current === actor.pageId;
        const shadowScale = 1 - lift / (actorH * 1.9);

        ctx.save();
        ctx.fillStyle = 'rgba(8, 18, 12, 0.34)';
        ctx.beginPath();
        ctx.ellipse(
          Math.round(x),
          Math.round(groundY) - 1,
          Math.max(2.5, dw * 0.32 * shadowScale),
          Math.max(1.4, actorH * 0.075 * shadowScale),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        if (actor.dragging || hovered || selected) {
          ctx.strokeStyle = actor.dragging
            ? 'rgba(228, 181, 108, 0.98)'
            : selected
              ? 'rgba(246, 239, 226, 0.95)'
              : 'rgba(246, 239, 226, 0.62)';
          ctx.lineWidth = actor.dragging ? 2 : 1.75;
          ctx.beginPath();
          ctx.ellipse(
            Math.round(x),
            Math.round(groundY) - 1,
            Math.max(7, dw * 0.46),
            Math.max(3, actorH * 0.12),
            0,
            0,
            Math.PI * 2,
          );
          ctx.stroke();
        }
        ctx.imageSmoothingEnabled = false;
        if (flip) {
          ctx.translate(dx + dw, dy);
          ctx.scale(-1, 1);
          ctx.drawImage(frame.canvas, 0, 0, dw, dh);
        } else {
          ctx.drawImage(frame.canvas, dx, dy, dw, dh);
        }
        ctx.restore();

        // Generous hit area around the small sprite, easier to tap on phones.
        const padX = Math.max(6, Math.round(actorH * 0.32));
        const padTop = Math.max(5, Math.round(actorH * 0.28));
        const padBottom = Math.max(4, Math.round(actorH * 0.22));
        hitBoxes.push({
          pageId: actor.pageId,
          x: dx - padX,
          y: dy - padTop,
          w: dw + padX * 2,
          h: dh + padTop + padBottom,
        });
      }
    };

    // Sync live actors with the prepared sprites and saved spots, keeping
    // positions on updates.
    const activeIds = new Set<number>();
    for (const actor of actors) {
      const sprite = sprites[String(actor.pageId)];
      if (!sprite) continue;
      activeIds.add(actor.pageId);
      const placement = placements[String(actor.pageId)] ?? null;
      const existing = live.get(actor.pageId);
      if (existing) {
        existing.name = actor.name;
        existing.sprite = sprite;
        syncPlacement(existing, placement);
      } else {
        live.set(actor.pageId, createLiveActor(actor, sprite, placement));
      }
    }
    for (const id of Array.from(live.keys())) {
      if (!activeIds.has(id)) live.delete(id);
    }

    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      // At 100% the whole map fits the frame. Zooming scales the map and its
      // sprites around the view centre; panning moves that centre.
      const fitScale = Math.min(width / KANTO_MAP_WIDTH, height / KANTO_MAP_HEIGHT);
      const cssPerMapX = fitScale * zoomLevel;
      const cssPerMapY = fitScale * zoomLevel;
      const planeW = KANTO_MAP_WIDTH * cssPerMapX;
      const planeH = KANTO_MAP_HEIGHT * cssPerMapY;
      const view = viewRef.current;
      if (zoomLevel <= ZOOM_MIN) {
        view.cx = KANTO_MAP_WIDTH / 2;
        view.cy = KANTO_MAP_HEIGHT / 2;
      } else {
        clampView(view, width, height, cssPerMapX, cssPerMapY);
      }
      layout.width = width;
      layout.height = height;
      layout.dpr = dpr;
      layout.planeW = planeW;
      layout.planeH = planeH;
      layout.offsetX = width / 2 - view.cx * cssPerMapX;
      layout.offsetY = height / 2 - view.cy * cssPerMapY;
      const fitPlaneW = KANTO_MAP_WIDTH * fitScale;
      const baseSpriteH = Math.min(34, Math.max(16, fitPlaneW * WORLD_SPRITE_HEIGHT_RATIO));
      layout.spriteH = baseSpriteH * zoomLevel;
      if (reducedMotion) drawFrame(0, false);
    };

    const step = (now: number) => {
      if (disposed) return;
      if (lastTime === 0) lastTime = now;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      drawFrame(dt, true);
      raf = requestAnimationFrame(step);
    };

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(wrap);
    measure();

    const findDragging = (): LiveActor | null => {
      for (const actor of live.values()) {
        if (actor.dragging) return actor;
      }
      return null;
    };

    const dragToPointer = (actor: LiveActor, pointerX: number, pointerY: number) => {
      const mapX =
        ((pointerX - actor.dragGrabX - layout.offsetX) / Math.max(1, layout.planeW)) *
        KANTO_MAP_WIDTH;
      const mapY =
        ((pointerY - actor.dragGrabY - layout.offsetY) / Math.max(1, layout.planeH)) *
        KANTO_MAP_HEIGHT;
      actor.dragX = clampMapX(mapX);
      actor.dragY = clampMapY(mapY);
    };

    engineRef.current = {
      jump: triggerJump,
      hitTest: (x, y) => {
        for (let index = hitBoxes.length - 1; index >= 0; index -= 1) {
          const box = hitBoxes[index];
          if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
            return box.pageId;
          }
        }
        return null;
      },
      actorPos: (pageId) => {
        const actor = live.get(pageId);
        if (!actor) return null;
        const sizeMult = editsRef.current[String(pageId)]?.scale ?? 1;
        return {
          x: layout.offsetX + actor.u * layout.planeW,
          y: layout.offsetY + actor.v * layout.planeH,
          h: layout.spriteH * sizeMult,
        };
      },
      dragStart: (pageId, pointerX, pointerY, grabDX, grabDY) => {
        const actor = live.get(pageId);
        if (!actor || findDragging()) return false;
        actor.dragging = true;
        actor.dragGrabX = grabDX;
        actor.dragGrabY = grabDY;
        actor.dragX = actor.u * KANTO_MAP_WIDTH;
        actor.dragY = actor.v * KANTO_MAP_HEIGHT;
        actor.mode = 'idle';
        actor.jumpTime = 0;
        dragToPointer(actor, pointerX, pointerY);
        placeActor(actor);
        drawFrame(0, false);
        return true;
      },
      dragMove: (pointerX, pointerY) => {
        const actor = findDragging();
        if (!actor) return;
        dragToPointer(actor, pointerX, pointerY);
        placeActor(actor);
        drawFrame(0, false);
      },
      dragNudge: (dxMap, dyMap) => {
        const actor = findDragging();
        if (!actor) return;
        actor.dragX = clampMapX(actor.dragX + dxMap);
        actor.dragY = clampMapY(actor.dragY + dyMap);
        placeActor(actor);
        drawFrame(0, false);
      },
      dragEnd: (commit) => {
        const actor = findDragging();
        if (!actor) return null;
        actor.dragging = false;
        if (commit) {
          actor.placedX = actor.dragX;
          actor.placedY = actor.dragY;
          actor.mode = 'idle';
          actor.jumpTime = 0;
          placeActor(actor);
          drawFrame(0, false);
          return { pageId: actor.pageId, u: actor.u, v: actor.v };
        }
        actor.mode = 'idle';
        actor.jumpTime = 0;
        placeActor(actor);
        drawFrame(0, false);
        return null;
      },
      dragPageId: () => findDragging()?.pageId ?? null,
      panBy: (dxPx, dyPx) => {
        if (zoomLevel <= ZOOM_MIN) return;
        const cssPerMapX = layout.planeW / KANTO_MAP_WIDTH;
        const cssPerMapY = layout.planeH / KANTO_MAP_HEIGHT;
        const view = viewRef.current;
        view.cx -= dxPx / cssPerMapX;
        view.cy -= dyPx / cssPerMapY;
        clampView(view, layout.width, layout.height, cssPerMapX, cssPerMapY);
        measure();
        if (!reducedMotion) drawFrame(0, false);
      },
    };

    loadMapImage()
      .then((image) => {
        if (disposed) return;
        mapImage = image;
        if (reducedMotion) drawFrame(0, false);
      })
      .catch(() => undefined);

    if (!reducedMotion) {
      raf = requestAnimationFrame(step);
    } else {
      drawFrame(0, false);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      if (engineRef.current?.jump === triggerJump) engineRef.current = null;
    };
  }, [actors, placements, edits, sprites, reducedMotion, zoom]);

  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);

  // A new zoom level stops any pan in progress and keeps the cursor right.
  useEffect(() => {
    panRef.current = null;
    setPanning(false);
    if (canvasRef.current) {
      canvasRef.current.style.cursor =
        zoom > ZOOM_MIN ? 'grab' : hoveredRef.current !== null ? 'grab' : 'default';
    }
  }, [zoom]);

  const selectedActor = useMemo(
    () => (selectedId !== null ? actors.find((actor) => actor.pageId === selectedId) ?? null : null),
    [actors, selectedId],
  );

  useEffect(() => {
    if (selectedId !== null && !actors.some((actor) => actor.pageId === selectedId)) {
      setSelectedId(null);
    }
  }, [actors, selectedId]);

  const selectedPlaced = selectedActor
    ? Boolean(placements[String(selectedActor.pageId)])
    : false;
  const movingActor = useMemo(
    () => (movingId !== null ? actors.find((actor) => actor.pageId === movingId) ?? null : null),
    [actors, movingId],
  );

  // Leaving, cancelling, or switching Move mode drops any stale drag state
  // and puts keyboard focus on the map overlay.
  useEffect(() => {
    const engine = engineRef.current;
    pendingDragRef.current = null;
    overlayDragRef.current = null;
    panRef.current = null;
    setPanning(false);
    setDragTip(null);
    setHoverTip(null);
    hoveredRef.current = null;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = zoom > ZOOM_MIN ? 'grab' : 'default';
    }
    if (movingId === null) {
      if (engine?.dragPageId() != null) engine.dragEnd(false);
      // Put focus back on a place/move control for the same Pokémon.
      const last = lastMovingRef.current;
      lastMovingRef.current = null;
      if (last !== null) {
        const cardButton = wrapRef.current?.querySelector<HTMLElement>(
          `[data-card-move="${last}"]`,
        );
        const rosterButton = document.querySelector<HTMLElement>(
          `[data-roster-place="${last}"]`,
        );
        (cardButton ?? rosterButton)?.focus({ preventScroll: true });
      }
      return;
    }
    lastMovingRef.current = movingId;
    pendingDragRef.current = null;
    const dragged = engine?.dragPageId() ?? null;
    if (dragged !== null && dragged !== movingId) engine?.dragEnd(false);
    moveOverlayRef.current?.focus({ preventScroll: true });
  }, [movingId]);

  // A page that leaves the world while in Move mode closes Move mode.
  useEffect(() => {
    if (movingId !== null && !actors.some((actor) => actor.pageId === movingId)) {
      onEndMove();
    }
  }, [actors, movingId, onEndMove]);

  const pointInWrap = (clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const paintDragTip = (pageId: number) => {
    const actor = actorsRef.current.find((item) => item.pageId === pageId);
    const pos = engineRef.current?.actorPos(pageId);
    if (!actor || !pos) {
      setDragTip(null);
      return;
    }
    setDragTip({ pageId, name: actor.name, x: pos.x, y: pos.y, h: pos.h });
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (movingId !== null) return;
    if (event.button !== 0) return;
    if (engineRef.current?.dragPageId() != null) return;
    const { x, y } = pointInWrap(event.clientX, event.clientY);
    const hit = engineRef.current?.hitTest(x, y) ?? null;
    if (hit === null) {
      // Drag the empty map to pan while zoomed in.
      if (zoom > ZOOM_MIN) {
        panRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastDx: 0,
          lastDy: 0,
          moved: false,
        };
        setPanning(true);
        if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Pointer capture is optional; panning still works inside the map.
        }
      }
      return;
    }
    if (event.pointerType === 'touch') return;
    pendingDragRef.current = {
      pointerId: event.pointerId,
      pageId: hit,
      startX: event.clientX,
      startY: event.clientY,
      startLocalX: x,
      startLocalY: y,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional; the drag still works inside the map.
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const pan = panRef.current;
    if (pan) {
      if (pan.pointerId !== event.pointerId) return;
      const dx = event.clientX - pan.startX;
      const dy = event.clientY - pan.startY;
      if (!pan.moved && Math.hypot(dx, dy) >= 3) pan.moved = true;
      const stepX = dx - pan.lastDx;
      const stepY = dy - pan.lastDy;
      pan.lastDx = dx;
      pan.lastDy = dy;
      if (stepX !== 0 || stepY !== 0) engineRef.current?.panBy(stepX, stepY);
      return;
    }

    const pending = pendingDragRef.current;
    if (pending && movingId === null) {
      if (pending.pointerId !== event.pointerId) return;
      const engine = engineRef.current;
      const draggedId = engine?.dragPageId() ?? null;
      if (draggedId === null) {
        const moved = Math.hypot(
          event.clientX - pending.startX,
          event.clientY - pending.startY,
        );
        if (moved >= 4) {
          const pos = engine?.actorPos(pending.pageId);
          if (engine && pos) {
            engine.dragStart(
              pending.pageId,
              x,
              y,
              pending.startLocalX - pos.x,
              pending.startLocalY - pos.y,
            );
            hoveredRef.current = null;
            setHoverTip(null);
            setSelectedId(pending.pageId);
            if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
            paintDragTip(pending.pageId);
          }
        }
        return;
      }
      if (draggedId === pending.pageId) {
        engine?.dragMove(x, y);
        paintDragTip(pending.pageId);
      }
      return;
    }

    if (engineRef.current?.dragPageId() != null) return;

    const hit = engineRef.current?.hitTest(x, y) ?? null;
    if (hit === hoveredRef.current) return;
    hoveredRef.current = hit;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = hit !== null || zoom > ZOOM_MIN ? 'grab' : 'default';
    }
    if (hit === null) {
      setHoverTip(null);
      return;
    }
    const actor = actors.find((item) => item.pageId === hit);
    setHoverTip(actor ? { pageId: hit, name: actor.name, x, y } : null);
  };

  const clearHover = () => {
    if (engineRef.current?.dragPageId() != null || panRef.current) return;
    if (hoveredRef.current === null) return;
    hoveredRef.current = null;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = zoom > ZOOM_MIN ? 'grab' : 'default';
    }
    setHoverTip(null);
  };

  const finishCanvasDrag = (commit: boolean) => {
    const pending = pendingDragRef.current;
    pendingDragRef.current = null;
    if (pending) {
      try {
        canvasRef.current?.releasePointerCapture(pending.pointerId);
      } catch {
        // The browser may have released the pointer already.
      }
    }
    const engine = engineRef.current;
    if (!engine || engine.dragPageId() === null) return;
    const result = engine.dragEnd(commit);
    setDragTip(null);
    if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    hoveredRef.current = null;
    suppressClickUntilRef.current = performance.now() + 350;
    swallowClickUntilRef.current = performance.now() + 450;
    if (!result) return;
    setSelectedId(result.pageId);
    if (commit) onPlace(result.pageId, result.u, result.v);
  };

  // Escape cancels a canvas drag, the same way it cancels Move mode.
  useEffect(() => {
    if (dragTip === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (engineRef.current?.dragPageId() === null) return;
      event.preventDefault();
      finishCanvasDrag(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dragTip]);

  const finishPan = (pointerId?: number) => {
    const pan = panRef.current;
    if (!pan || (pointerId !== undefined && pan.pointerId !== pointerId)) return;
    panRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(pan.pointerId);
    } catch {
      // The browser may have released the pointer already.
    }
    if (pan.moved) suppressClickUntilRef.current = performance.now() + 300;
    if (canvasRef.current) canvasRef.current.style.cursor = zoom > ZOOM_MIN ? 'grab' : 'default';
    hoveredRef.current = null;
    setHoverTip(null);
    setPanning(false);
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) {
      finishPan(event.pointerId);
      return;
    }
    if (pendingDragRef.current?.pointerId !== event.pointerId) return;
    finishCanvasDrag(true);
  };

  const handleCanvasPointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) {
      finishPan(event.pointerId);
      return;
    }
    if (pendingDragRef.current && pendingDragRef.current.pointerId !== event.pointerId) return;
    finishCanvasDrag(false);
  };

  const handleLostCapture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) {
      finishPan(event.pointerId);
      return;
    }
    if (pendingDragRef.current?.pointerId === event.pointerId) finishCanvasDrag(false);
  };

  const handleCanvasClick = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (performance.now() < suppressClickUntilRef.current) return;
    if (movingId !== null) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const hit =
      engineRef.current?.hitTest(event.clientX - rect.left, event.clientY - rect.top) ?? null;
    if (hit === null) {
      setSelectedId(null);
      return;
    }
    setSelectedId(hit);
    engineRef.current?.jump(hit);
  };

  const commitOverlayMove = (fromPointer = false) => {
    overlayDragRef.current = null;
    const engine = engineRef.current;
    if (!engine) return;
    const result = engine.dragEnd(true);
    setDragTip(null);
    if (fromPointer) swallowClickUntilRef.current = performance.now() + 450;
    if (result) {
      setSelectedId(result.pageId);
      onPlace(result.pageId, result.u, result.v);
    }
    onEndMove();
  };

  const cancelOverlayMove = () => {
    overlayDragRef.current = null;
    engineRef.current?.dragEnd(false);
    setDragTip(null);
    onEndMove();
  };

  const handleOverlayPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (movingActor === null || overlayDragRef.current) return;
    event.preventDefault();
    const engine = engineRef.current;
    if (!engine) return;
    const { x, y } = pointInWrap(event.clientX, event.clientY);
    let grabDX = 0;
    let grabDY = 0;
    if (engine.hitTest(x, y) === movingActor.pageId) {
      const pos = engine.actorPos(movingActor.pageId);
      if (pos) {
        grabDX = x - pos.x;
        grabDY = y - pos.y;
      }
    }
    overlayDragRef.current = { pointerId: event.pointerId };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional; dragging still works inside the map.
    }
    if (engine.dragStart(movingActor.pageId, x, y, grabDX, grabDY)) {
      paintDragTip(movingActor.pageId);
    }
  };

  const handleOverlayPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (overlayDragRef.current?.pointerId !== event.pointerId || movingActor === null) return;
    const { x, y } = pointInWrap(event.clientX, event.clientY);
    engineRef.current?.dragMove(x, y);
    paintDragTip(movingActor.pageId);
  };

  const handleOverlayPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (overlayDragRef.current?.pointerId !== event.pointerId) return;
    commitOverlayMove(true);
  };

  const handleOverlayPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (overlayDragRef.current?.pointerId !== event.pointerId) return;
    swallowClickUntilRef.current = performance.now() + 450;
    cancelOverlayMove();
  };

  const handleOverlayLostCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (overlayDragRef.current?.pointerId !== event.pointerId) return;
    if (engineRef.current?.dragPageId() === null) return;
    swallowClickUntilRef.current = performance.now() + 450;
    cancelOverlayMove();
  };

  const handleOverlayKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (movingActor === null) return;
    const engine = engineRef.current;
    if (!engine) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelOverlayMove();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (engine.dragPageId() === null) {
        const pos = engine.actorPos(movingActor.pageId);
        if (!pos) return;
        engine.dragStart(movingActor.pageId, pos.x, pos.y, 0, 0);
      }
      commitOverlayMove();
      return;
    }
    const step = event.shiftKey ? 30 : 10;
    const deltas: Record<string, readonly [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    if (engine.dragPageId() === null) {
      const pos = engine.actorPos(movingActor.pageId);
      if (!pos) return;
      engine.dragStart(movingActor.pageId, pos.x, pos.y, 0, 0);
    }
    engine.dragNudge(delta[0], delta[1]);
    paintDragTip(movingActor.pageId);
  };

  const wrapWidth = wrapRef.current?.clientWidth ?? 420;
  const tipX = hoverTip ? Math.min(Math.max(hoverTip.x, 76), Math.max(76, wrapWidth - 76)) : 0;
  // Keep the hover label clear of the small sprite below the pointer.
  const tipY = hoverTip ? Math.max(36, hoverTip.y - 24) : 0;
  const dragTipX = dragTip
    ? Math.min(Math.max(dragTip.x, 80), Math.max(80, wrapWidth - 80))
    : 0;
  const dragTipY = dragTip ? Math.max(38, dragTip.y - dragTip.h - 22) : 0;
  // Keep a selected sprite visible: if it stands near the bottom of the map,
  // the card moves to the top instead of covering it.
  const wrapHeight = wrapRef.current?.clientHeight ?? 0;
  const selectedSpot = selectedActor
    ? engineRef.current?.actorPos(selectedActor.pageId) ?? null
    : null;
  const cardAtTop = Boolean(
    selectedSpot && wrapHeight > 0 && selectedSpot.y > wrapHeight * 0.68,
  );

  return (
    <div
      ref={wrapRef}
      data-panning={panning ? 'true' : 'false'}
      className="relative h-full w-full select-none overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Kanto world map with ${actors.length} Pokémon. Drag a Pokémon to place it, or click it for its card.`}
        data-world-zoom={zoom}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: zoom > ZOOM_MIN ? 'none' : 'manipulation' }}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerCancel}
        onLostPointerCapture={handleLostCapture}
        onPointerLeave={clearHover}
        onClick={handleCanvasClick}
      />

      <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-0.5 rounded-full border border-white/15 bg-[#0B1315]/85 p-1 text-ink shadow-lift backdrop-blur-md">
        <button
          type="button"
          onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}
          disabled={zoom <= ZOOM_MIN}
          aria-label="Zoom out"
          title="Zoom out"
          className="flex h-8 w-8 items-center justify-center rounded-full text-ink-soft transition hover:bg-white/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50"
        >
          <ZoomOut className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
        </button>
        <span
          data-zoom-label
          className="min-w-[38px] text-center text-[9.5px] font-extrabold tabular-nums tracking-[0.06em] text-ink-soft"
        >
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}
          disabled={zoom >= ZOOM_MAX}
          aria-label="Zoom in"
          title="Zoom in"
          className="flex h-8 w-8 items-center justify-center rounded-full text-ink-soft transition hover:bg-white/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50"
        >
          <ZoomIn className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
        </button>
        {zoom > ZOOM_MIN ? (
          <button
            type="button"
            onClick={() => setZoom(ZOOM_MIN)}
            aria-label="Fit whole map"
            title="Fit whole map"
            className="ml-0.5 h-8 rounded-full border border-gold/45 bg-gold/15 px-2.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-gold transition hover:bg-gold/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50"
          >
            Fit
          </button>
        ) : null}
      </div>

      {hoverTip ? (
        <div
          className="pointer-events-none absolute z-20 max-w-[148px] -translate-x-1/2 -translate-y-full rounded-[14px] border border-white/15 bg-[#0B1315]/92 px-3 py-1.5 text-center text-[11px] font-extrabold leading-[1.25] text-ink shadow-lift backdrop-blur-md"
          style={{ left: tipX, top: tipY }}
        >
          {formatPageNumber(hoverTip.pageId)} · {hoverTip.name}
        </div>
      ) : null}

      {dragTip ? (
        <div
          className="pointer-events-none absolute z-40 max-w-[160px] -translate-x-1/2 -translate-y-full rounded-[14px] border border-gold/45 bg-[#0B1315]/95 px-3 py-1.5 text-center text-[11px] font-extrabold leading-[1.25] text-gold shadow-lift backdrop-blur-md"
          style={{ left: dragTipX, top: dragTipY }}
        >
          Drop to place
        </div>
      ) : null}

      {selectedActor && movingActor === null ? (
        <div
          className={`absolute inset-x-2.5 z-20 mx-auto max-w-[430px] rounded-[20px] border border-white/10 bg-[#0B1315]/92 p-2.5 shadow-lift backdrop-blur-md ${
            cardAtTop ? 'top-14' : 'bottom-2.5'
          }`}
        >
          <div className="flex items-start gap-2.5 pl-1.5">
            <div className="min-w-0 flex-1 py-0.5">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-gold">
                {formatPageNumber(selectedActor.pageId)} ·{' '}
                {selectedPlaced ? 'placed on the map' : 'in Kanto'}
              </p>
              <p className="truncate font-display text-[21px] font-semibold leading-tight text-ink">
                {selectedActor.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Close selected Pokémon"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              <X className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 pl-1.5">
            <a
              href={pageHash(selectedActor.pageId)}
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-ink px-3.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[#142023] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50"
            >
              Open page
            </a>
            <button
              type="button"
              data-card-move={selectedActor.pageId}
              onClick={() => onStartMove(selectedActor.pageId)}
              aria-label={`Move ${selectedActor.name} on the map`}
              title="Drag the sprite, tap a spot, or use the arrow keys to place it"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-gold/50 bg-gold/15 px-3 text-[10px] font-extrabold uppercase tracking-[0.1em] text-gold transition hover:border-gold/80 hover:bg-gold/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              <Move className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              {selectedPlaced ? 'Move' : 'Place'}
            </button>
            <button
              type="button"
              data-card-edit={selectedActor.pageId}
              onClick={() => onEdit(selectedActor.pageId)}
              aria-label={`Edit ${selectedActor.name}`}
              title="Change sprite size and animation speed"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-steel/45 bg-mist/70 px-3 text-[10px] font-extrabold uppercase tracking-[0.1em] text-steel transition hover:border-steel/70 hover:bg-mist focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              Edit
            </button>
            <button
              type="button"
              data-card-remove={selectedActor.pageId}
              onClick={() => onRemove(selectedActor.pageId)}
              aria-label={`Remove ${selectedActor.name} from the world`}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-coral/50 bg-coral-soft/60 px-3 text-[10px] font-extrabold uppercase tracking-[0.1em] text-coral transition hover:border-coral/75 hover:bg-coral-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              Remove
            </button>
            <span className="ml-auto hidden text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-faint min-[430px]:inline">
              Drag to move
            </span>
          </div>
        </div>
      ) : null}

      {movingActor ? (
        <>
          <div
            ref={moveOverlayRef}
            role="application"
            tabIndex={0}
            aria-label={`Place ${movingActor.name} on the map. Drag or tap the map to set its spot. With a keyboard, use the arrow keys and press Enter to place, or Escape to cancel.`}
            className="absolute inset-0 z-30 cursor-crosshair touch-none outline-none ring-2 ring-inset ring-gold/60 focus-visible:ring-gold"
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            onPointerUp={handleOverlayPointerUp}
            onPointerCancel={handleOverlayPointerCancel}
            onLostPointerCapture={handleOverlayLostCapture}
            onKeyDown={handleOverlayKeyDown}
          />
          <div
            onPointerDown={(event) => event.preventDefault()}
            className="absolute inset-x-2.5 top-2.5 z-40 mx-auto flex max-w-[430px] select-none items-center gap-2.5 rounded-[18px] border border-gold/35 bg-[#0B1315]/95 py-2 pl-3.5 pr-2 shadow-lift backdrop-blur-md"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-gold">
                Place {movingActor.name}
              </p>
              <p className="mt-0.5 text-[10.5px] font-semibold leading-snug text-ink-soft">
                Drag or tap the map to set its spot.
                <span className="hidden sm:inline">
                  {' '}
                  Arrow keys also move it. Enter places, Esc cancels.
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={cancelOverlayMove}
              className="pointer-events-auto inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface/70 px-3 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              Cancel
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
