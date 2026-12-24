import { TOTAL_POKEMON } from './pages';
import type {
  AnimationClip,
  BackgroundKey,
  MediaRef,
  SpriteAnimation,
  SpriteAnimationLibrary,
  SpriteAnimationMap,
  WalkDirection,
} from './types';

/* -------------------------------------------------------------------------- */
/* Storage keys and limits                                                    */
/* -------------------------------------------------------------------------- */

export const ANIMATIONS_META_KEY = 'worldAnimations';
export const PLACEMENTS_META_KEY = 'worldPlacements';
export const SPRITE_EDITS_META_KEY = 'worldSpriteEdits';
export const SPRITE_WORLDS_META_KEY = 'spriteWorlds';
export const WORLD_SEED_META_KEY = 'worldSeedVersion';
export const WORLD_SEED_VERSION = 1;
export const SAMPLE_SHEET_META_KEY = 'worldSampleSheet';
export const PENDING_SHEET_META_KEY = 'worldPendingSheet';

export const WALK_DIRECTIONS: WalkDirection[] = ['down', 'left', 'right', 'up'];
export const WALK_DIRECTION_LABELS: Record<WalkDirection, string> = {
  down: 'Down',
  left: 'Left',
  right: 'Right',
  up: 'Up',
};
export const WALK_DIRECTION_HINTS: Record<WalkDirection, string> = {
  down: 'Front view, walking toward you',
  up: 'Back view, walking away',
  left: 'Side view, facing left',
  right: 'Side view, facing right',
};

export const MAX_SHEET_COLUMNS = 12;
export const MAX_SHEET_ROWS = 12;
export const MIN_FPS = 1;
export const MAX_FPS = 24;
export const DEFAULT_WALK_FPS = 7;
export const DEFAULT_JUMP_FPS = 10;
const MAX_CLIP_FRAMES = 64;
/** Most saved animations one Pokémon page can hold. */
export const MAX_ANIMATIONS_PER_PAGE = 12;
export const MAX_ANIMATION_NAME_LENGTH = 40;
const MAX_ANIMATION_ID_LENGTH = 80;

/* -------------------------------------------------------------------------- */
/* Validation and normalization (shared by local storage and backups)          */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

export function normalizeBackgroundKey(raw: unknown): BackgroundKey | undefined {
  if (!isRecord(raw)) return undefined;
  if (!isHexColor(raw.color)) return undefined;
  const tolerance =
    typeof raw.tolerance === 'number' && Number.isFinite(raw.tolerance)
      ? clampInt(raw.tolerance, 0, 100)
      : 24;
  return { color: raw.color.toLowerCase(), tolerance };
}

export function mediaRefFromUnknown(raw: unknown): MediaRef | null {
  if (!isRecord(raw)) return null;
  const { id, mimeType, filename } = raw;
  if (typeof id !== 'string' || !id) return null;
  if (typeof mimeType !== 'string' || !mimeType) return null;
  if (typeof filename !== 'string') return null;
  return { id, mimeType, filename };
}

function normalizeClip(raw: unknown, cellCount: number): AnimationClip | null {
  if (!isRecord(raw) || !Array.isArray(raw.frames)) return null;
  const frames: number[] = [];
  for (const value of raw.frames) {
    if (typeof value !== 'number' || !Number.isInteger(value)) continue;
    if (value < 0 || value >= cellCount) continue;
    if (frames.length >= MAX_CLIP_FRAMES) break;
    frames.push(value);
  }
  if (frames.length === 0) return null;
  const fps =
    typeof raw.fps === 'number' && Number.isFinite(raw.fps)
      ? clampInt(raw.fps, MIN_FPS, MAX_FPS)
      : DEFAULT_WALK_FPS;
  return { frames, fps };
}

/**
 * Converts untrusted JSON (stored meta or a backup) into a safe animation.
 * Returns null when the entry cannot be used, so callers reject bad backups
 * and skip bad local entries instead of showing broken sprites.
 */
export function normalizeSpriteAnimation(raw: unknown): SpriteAnimation | null {
  if (!isRecord(raw)) return null;

  const pageId = raw.pageId;
  if (
    typeof pageId !== 'number' ||
    !Number.isInteger(pageId) ||
    pageId < 1 ||
    pageId > TOTAL_POKEMON
  ) {
    return null;
  }

  const sheet = mediaRefFromUnknown(raw.sheet);
  if (!sheet) return null;

  const columns =
    typeof raw.columns === 'number' && Number.isInteger(raw.columns)
      ? raw.columns
      : NaN;
  const rows =
    typeof raw.rows === 'number' && Number.isInteger(raw.rows) ? raw.rows : NaN;
  if (columns < 1 || columns > MAX_SHEET_COLUMNS) return null;
  if (rows < 1 || rows > MAX_SHEET_ROWS) return null;

  const cellCount = columns * rows;
  const walkRaw = isRecord(raw.walk) ? raw.walk : {};
  const walk: Partial<Record<WalkDirection, AnimationClip>> = {};
  for (const direction of WALK_DIRECTIONS) {
    const clip = normalizeClip(walkRaw[direction], cellCount);
    if (clip) walk[direction] = clip;
  }
  const jump = normalizeClip(raw.jump, cellCount) ?? undefined;
  if (Object.keys(walk).length === 0 && !jump) return null;

  const background = normalizeBackgroundKey(raw.background);
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? raw.updatedAt
      : 0;
  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const id = rawId && rawId.length <= MAX_ANIMATION_ID_LENGTH ? rawId : `anim-${pageId}`;
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const name = rawName.slice(0, MAX_ANIMATION_NAME_LENGTH);

  return {
    id,
    name,
    pageId,
    sheet,
    columns,
    rows,
    ...(background ? { background } : {}),
    walk,
    ...(jump ? { jump } : {}),
    updatedAt,
  };
}

/** Makes a new unique animation id for the studio. */
export function createAnimationId(): string {
  return `anim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Name shown in the studio and the Sprite World for a saved animation. */
export function animationLabel(animation: Pick<SpriteAnimation, 'name'>, index = 0): string {
  const name = animation.name.trim();
  return name || `Animation ${index + 1}`;
}

/**
 * Reads the stored animation library. Older saves hold one animation per
 * page (an object); newer saves hold an array per page. Bad entries are
 * dropped, ids stay unique per page, and a page keeps at most 12 animations.
 */
export function normalizeAnimationLibrary(raw: unknown): SpriteAnimationLibrary {
  if (!isRecord(raw)) return {};
  const library: SpriteAnimationLibrary = {};
  for (const [key, value] of Object.entries(raw)) {
    const keyPage = Number(key);
    if (!Number.isInteger(keyPage) || keyPage < 1 || keyPage > TOTAL_POKEMON) continue;
    const entries = Array.isArray(value) ? value : [value];
    const seenIds = new Set<string>();
    const list: SpriteAnimation[] = [];
    for (const entry of entries) {
      if (list.length >= MAX_ANIMATIONS_PER_PAGE) break;
      const animation = normalizeSpriteAnimation(entry);
      if (!animation || animation.pageId !== keyPage) continue;
      let id = animation.id;
      if (seenIds.has(id)) {
        let suffix = 2;
        while (seenIds.has(`${id}-${suffix}`)) suffix += 1;
        id = `${id}-${suffix}`;
        if (id.length > MAX_ANIMATION_ID_LENGTH) id = id.slice(0, MAX_ANIMATION_ID_LENGTH);
      }
      seenIds.add(id);
      list.push({ ...animation, id });
    }
    if (list.length > 0) library[key] = list;
  }
  return library;
}

/** Reads the main (first) animation of every page; bad entries are dropped. */
export function normalizeAnimationMap(raw: unknown): SpriteAnimationMap {
  const map: SpriteAnimationMap = {};
  for (const [pageKey, list] of Object.entries(normalizeAnimationLibrary(raw))) {
    if (list[0]) map[pageKey] = list[0];
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/* Frames and clips                                                           */
/* -------------------------------------------------------------------------- */

/** Zero-based frame indices of one grid row, left to right. */
export function framesInRow(columns: number, row: number): number[] {
  const safeColumns = clampInt(columns, 1, MAX_SHEET_COLUMNS);
  const safeRow = clampInt(row, 0, MAX_SHEET_ROWS - 1);
  return Array.from({ length: safeColumns }, (_, column) => safeRow * safeColumns + column);
}

export function getUsedFrameIndices(animation: SpriteAnimation): number[] {
  const used = new Set<number>();
  for (const direction of WALK_DIRECTIONS) {
    const clip = animation.walk[direction];
    if (clip) for (const frame of clip.frames) used.add(frame);
  }
  if (animation.jump) for (const frame of animation.jump.frames) used.add(frame);
  return Array.from(used).sort((a, b) => a - b);
}

export interface ResolvedClip {
  clip: AnimationClip;
  /** True when the opposite side view is drawn mirrored. */
  flip: boolean;
}

/**
 * Picks the walk clip for a direction. Left and Right stand in for each other
 * mirrored, and vertical directions fall back to the other vertical view, so
 * a sheet with fewer rows still walks in every direction.
 */
export function resolveWalkClip(
  animation: SpriteAnimation,
  direction: WalkDirection,
): ResolvedClip | null {
  const { walk } = animation;
  const direct = walk[direction];
  if (direct) return { clip: direct, flip: false };

  if (direction === 'left' && walk.right) return { clip: walk.right, flip: true };
  if (direction === 'right' && walk.left) return { clip: walk.left, flip: true };

  const fallback: WalkDirection[] =
    direction === 'down' || direction === 'up'
      ? [direction === 'down' ? 'up' : 'down', 'left', 'right']
      : ['down', 'up'];
  for (const candidate of fallback) {
    const clip = walk[candidate];
    if (clip) return { clip, flip: false };
  }
  return null;
}

export function resolveJumpClip(animation: SpriteAnimation): AnimationClip | null {
  return animation.jump ?? null;
}

/* -------------------------------------------------------------------------- */
/* Cutting the sheet (display only; the stored sheet is never changed)         */
/* -------------------------------------------------------------------------- */

export interface FrameCut {
  canvas: HTMLCanvasElement;
  /** Trimmed frame size in sheet pixels. */
  width: number;
  height: number;
}

export interface CutSheet {
  /** Cut, background-free, trimmed frames keyed by sheet cell index. */
  frames: Map<number, FrameCut>;
  /** Frames of the requested cells that had no visible pixels. */
  emptyFrames: number[];
  maxWidth: number;
  maxHeight: number;
  columns: number;
  rows: number;
}

export interface CutOptions {
  columns: number;
  rows: number;
  background?: BackgroundKey | null;
  /** Cut only these sheet cells; all cells when omitted. */
  onlyFrames?: number[];
}

type SheetSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function sourceSize(source: SheetSource): { width: number; height: number } {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return { width: source.width, height: source.height };
  }
  const sized = source as ImageBitmap;
  return { width: sized.width, height: sized.height };
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

const ALPHA_VISIBLE = 16;

/**
 * Slices a grid out of a sprite sheet. Each requested cell is drawn on a
 * scratch canvas, matte pixels joined to the cell edge are made clear when a
 * background key is set, and the remaining visible pixels are trimmed into
 * their own frame. The fill stops at the sprite outline, so colours inside
 * the sprite that happen to be close to the matte stay solid. Frames are
 * drawn from the sheet source; nothing is written back to storage.
 */
export function cutSpriteSheet(source: SheetSource, options: CutOptions): CutSheet {
  const { width: sourceWidth, height: sourceHeight } = sourceSize(source);
  const columns = clampInt(options.columns, 1, MAX_SHEET_COLUMNS);
  const rows = clampInt(options.rows, 1, MAX_SHEET_ROWS);
  const cellCount = columns * rows;
  const background = options.background ? normalizeBackgroundKey(options.background) : undefined;

  const frames = new Map<number, FrameCut>();
  const emptyFrames: number[] = [];
  let maxWidth = 0;
  let maxHeight = 0;

  if (sourceWidth < 1 || sourceHeight < 1) {
    return { frames, emptyFrames, maxWidth, maxHeight, columns, rows };
  }

  let indices: number[];
  if (options.onlyFrames) {
    indices = Array.from(
      new Set(
        options.onlyFrames.filter(
          (index) => Number.isInteger(index) && index >= 0 && index < cellCount,
        ),
      ),
    ).sort((a, b) => a - b);
  } else {
    indices = Array.from({ length: cellCount }, (_, index) => index);
  }

  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
  if (!scratchCtx) {
    return { frames, emptyFrames: indices, maxWidth, maxHeight, columns, rows };
  }
  scratchCtx.imageSmoothingEnabled = false;

  const keyRgb = background ? hexToRgb(background.color) : null;
  const keyThreshold = background ? (background.tolerance / 100) * 255 : 0;
  // Flat matte trapped inside a closed outline is cleared too, but only when
  // it is almost the exact key colour (matte noise is ±3) so sprite colours
  // are never touched.
  const islandThreshold = Math.min(keyThreshold, 8);

  for (const index of indices) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x0 = Math.round((column * sourceWidth) / columns);
    const x1 = Math.round(((column + 1) * sourceWidth) / columns);
    const y0 = Math.round((row * sourceHeight) / rows);
    const y1 = Math.round(((row + 1) * sourceHeight) / rows);
    const cellWidth = x1 - x0;
    const cellHeight = y1 - y0;
    if (cellWidth < 1 || cellHeight < 1) {
      emptyFrames.push(index);
      continue;
    }

    scratch.width = cellWidth;
    scratch.height = cellHeight;
    scratchCtx.imageSmoothingEnabled = false;
    scratchCtx.clearRect(0, 0, cellWidth, cellHeight);
    try {
      scratchCtx.drawImage(source, x0, y0, cellWidth, cellHeight, 0, 0, cellWidth, cellHeight);
    } catch {
      emptyFrames.push(index);
      continue;
    }

    let pixels: ImageData;
    try {
      pixels = scratchCtx.getImageData(0, 0, cellWidth, cellHeight);
    } catch {
      emptyFrames.push(index);
      continue;
    }

    if (keyRgb) {
      const [keyR, keyG, keyB] = keyRgb;
      const data = pixels.data;
      const visited = new Uint8Array(cellWidth * cellHeight);
      const stack: number[] = [];
      const matchesKey = (index: number) => {
        const offset = index * 4;
        if (data[offset + 3] <= ALPHA_VISIBLE) return true;
        return (
          Math.abs(data[offset] - keyR) <= keyThreshold &&
          Math.abs(data[offset + 1] - keyG) <= keyThreshold &&
          Math.abs(data[offset + 2] - keyB) <= keyThreshold
        );
      };
      const push = (index: number) => {
        if (visited[index] || !matchesKey(index)) return;
        visited[index] = 1;
        stack.push(index);
      };
      // Start only from the cell edge: matte pixels inside the sprite outline
      // are part of the sprite and stay opaque.
      for (let x = 0; x < cellWidth; x += 1) {
        push(x);
        push((cellHeight - 1) * cellWidth + x);
      }
      for (let y = 0; y < cellHeight; y += 1) {
        push(y * cellWidth);
        push(y * cellWidth + cellWidth - 1);
      }
      while (stack.length > 0) {
        const index = stack.pop()!
        const x = index % cellWidth;
        const y = (index - x) / cellWidth;
        data[index * 4 + 3] = 0;
        if (x > 0) push(index - 1);
        if (x < cellWidth - 1) push(index + 1);
        if (y > 0) push(index - cellWidth);
        if (y < cellHeight - 1) push(index + cellWidth);
      }
      // Clear flat matte pockets trapped inside a closed outline.
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset + 3] <= ALPHA_VISIBLE) continue;
        if (
          Math.abs(data[offset] - keyR) <= islandThreshold &&
          Math.abs(data[offset + 1] - keyG) <= islandThreshold &&
          Math.abs(data[offset + 2] - keyB) <= islandThreshold
        ) {
          data[offset + 3] = 0;
        }
      }
      scratchCtx.putImageData(pixels, 0, 0);
    }

    const data = pixels.data;
    let minX = cellWidth;
    let minY = cellHeight;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < cellHeight; y += 1) {
      const rowOffset = y * cellWidth * 4;
      for (let x = 0; x < cellWidth; x += 1) {
        if (data[rowOffset + x * 4 + 3] > ALPHA_VISIBLE) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      emptyFrames.push(index);
      continue;
    }

    const frameWidth = maxX - minX + 1;
    const frameHeight = maxY - minY + 1;
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = frameWidth;
    frameCanvas.height = frameHeight;
    const frameCtx = frameCanvas.getContext('2d');
    if (!frameCtx) {
      emptyFrames.push(index);
      continue;
    }
    frameCtx.imageSmoothingEnabled = false;
    frameCtx.drawImage(
      scratch,
      minX,
      minY,
      frameWidth,
      frameHeight,
      0,
      0,
      frameWidth,
      frameHeight,
    );

    frames.set(index, { canvas: frameCanvas, width: frameWidth, height: frameHeight });
    if (frameWidth > maxWidth) maxWidth = frameWidth;
    if (frameHeight > maxHeight) maxHeight = frameHeight;
  }

  return { frames, emptyFrames, maxWidth, maxHeight, columns, rows };
}
