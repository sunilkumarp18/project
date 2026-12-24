import sampleSheetUrl from '../assets/bulbasaur-walk.png';
import { db } from './db';
import { storeImage } from './media';
import { clearSpriteWorldPage, reassignSpriteWorldAnimation } from './spriteWorld';
import {
  ANIMATIONS_META_KEY,
  DEFAULT_JUMP_FPS,
  DEFAULT_WALK_FPS,
  MAX_ANIMATIONS_PER_PAGE,
  MAX_FPS,
  MIN_FPS,
  PENDING_SHEET_META_KEY,
  PLACEMENTS_META_KEY,
  SAMPLE_SHEET_META_KEY,
  SPRITE_EDITS_META_KEY,
  WORLD_SEED_META_KEY,
  WORLD_SEED_VERSION,
  framesInRow,
  mediaRefFromUnknown,
  normalizeAnimationLibrary,
  normalizeSpriteAnimation,
  resolveWalkClip,
} from './spriteSheet';
import type {
  MediaRef,
  SpriteAnimation,
  SpriteAnimationLibrary,
  SpriteAnimationMap,
  WorldPlacement,
  WorldPlacementMap,
  WorldSpriteEdit,
  WorldSpriteEditMap,
} from './types';

/** The Kanto world holds pages #001–#151. */
export const KANTO_WORLD_PAGE_START = 1;
export const KANTO_WORLD_PAGE_END = 151;
export const KANTO_WORLD_PAGE_COUNT = KANTO_WORLD_PAGE_END - KANTO_WORLD_PAGE_START + 1;
/** The Bulbasaur walk sheet that ships with the app (frames 2 × 4). */
export const SAMPLE_ANIMATION_PAGE_ID = 1;
export const SAMPLE_BACKGROUND = { color: '#a0b080', tolerance: 26 } as const;

/* -------------------------------------------------------------------------- */
/* Saved world animations (meta store)                                        */
/* -------------------------------------------------------------------------- */

/** Reads every saved animation for every page, in display order. */
export async function loadAnimationLibrary(): Promise<SpriteAnimationLibrary> {
  const record = await db.meta.get(ANIMATIONS_META_KEY);
  return normalizeAnimationLibrary(record?.value);
}

function primariesFromLibrary(library: SpriteAnimationLibrary): SpriteAnimationMap {
  const map: SpriteAnimationMap = {};
  for (const [pageKey, list] of Object.entries(library)) {
    if (list[0]) map[pageKey] = list[0];
  }
  return map;
}

/** Reads the main (first) animation of each page. Bad or missing entries are skipped. */
export async function loadAnimations(): Promise<SpriteAnimationMap> {
  return primariesFromLibrary(await loadAnimationLibrary());
}

function readStoredMediaRef(value: unknown): MediaRef | null {
  return mediaRefFromUnknown(value);
}

async function getStoredSampleSheetId(): Promise<string | null> {
  const record = await db.meta.get(SAMPLE_SHEET_META_KEY);
  return readStoredMediaRef(record?.value)?.id ?? null;
}

async function deleteSheetIfUnused(sheetId: string): Promise<void> {
  if (!sheetId) return;
  try {
    if ((await getStoredSampleSheetId()) === sheetId) return;
    const library = await loadAnimationLibrary();
    if (
      Object.values(library).some((list) =>
        list.some((animation) => animation.sheet.id === sheetId),
      )
    ) {
      return;
    }
    await db.media.delete(sheetId);
  } catch {
    // A leftover unused sheet is harmless; it is never shown anywhere.
  }
}

async function getPendingSheetId(): Promise<string | null> {
  const record = await db.meta.get(PENDING_SHEET_META_KEY);
  return typeof record?.value === 'string' && record.value ? record.value : null;
}

/** Remembers an uploaded studio sheet until it is saved or discarded. */
export async function markPendingSheet(sheetId: string): Promise<void> {
  await db.meta.put({ key: PENDING_SHEET_META_KEY, value: sheetId });
}

/** Clears the pending marker only when it still points at this sheet. */
async function clearPendingSheet(sheetId: string): Promise<void> {
  if ((await getPendingSheetId()) === sheetId) {
    await db.meta.delete(PENDING_SHEET_META_KEY);
  }
}

/**
 * Deletes an uploaded sheet that was never saved because the tab closed or
 * reloaded while the draft was open. Runs once when the app starts.
 */
export async function sweepPendingSheet(): Promise<void> {
  try {
    const pending = await getPendingSheetId();
    if (!pending) return;
    await db.meta.delete(PENDING_SHEET_META_KEY);
    await deleteSheetIfUnused(pending);
  } catch {
    // A leftover draft sheet is harmless; try again on the next load.
  }
}

/** Removes an uploaded sheet that no saved animation uses (studio drafts). */
export async function discardUnusedSheet(sheetId: string): Promise<void> {
  try {
    await clearPendingSheet(sheetId);
  } catch {
    // If the marker cannot be cleared now, the next start sweeps it.
  }
  await deleteSheetIfUnused(sheetId);
}

/**
 * Saves one animation for a page. An existing animation with the same id is
 * updated in place; a new id is added to the page's animation list. The first
 * animation of a page is its main animation for Kanto.
 */
export async function saveSpriteAnimation(
  candidate: SpriteAnimation,
): Promise<SpriteAnimationMap> {
  const normalized = normalizeSpriteAnimation({ ...candidate, updatedAt: Date.now() });
  if (!normalized) {
    throw new Error('This animation is not valid.');
  }
  const library = await loadAnimationLibrary();
  const key = String(normalized.pageId);
  const list = library[key] ?? [];
  const index = list.findIndex((animation) => animation.id === normalized.id);
  let previous: SpriteAnimation | undefined;
  let nextList: SpriteAnimation[];
  if (index >= 0) {
    previous = list[index];
    nextList = list.map((animation, position) => (position === index ? normalized : animation));
  } else {
    if (list.length >= MAX_ANIMATIONS_PER_PAGE) {
      throw new Error('This page already has the most saved animations.');
    }
    nextList = [...list, normalized];
  }
  const next: SpriteAnimationLibrary = { ...library, [key]: nextList };
  await db.meta.put({ key: ANIMATIONS_META_KEY, value: next });
  try {
    await clearPendingSheet(normalized.sheet.id);
  } catch {
    // A saved sheet is never deleted by the sweep, so a stale marker is safe.
  }
  if (previous && previous.sheet.id !== normalized.sheet.id) {
    await deleteSheetIfUnused(previous.sheet.id);
  }
  return primariesFromLibrary(next);
}

/**
 * Removes every animation of one Pokémon, its saved Kanto spot, its Sprite
 * World copies, its sprite edit, and its unused sheet files. It leaves Kanto.
 */
export async function removeSpriteAnimation(pageId: number): Promise<SpriteAnimationMap> {
  const library = await loadAnimationLibrary();
  const key = String(pageId);
  const previous = library[key] ?? [];
  if (previous.length === 0) {
    await clearSpriteWorldPage(pageId);
    await clearSpriteEdit(pageId);
    return primariesFromLibrary(library);
  }
  const next: SpriteAnimationLibrary = { ...library };
  delete next[key];
  await db.meta.put({ key: ANIMATIONS_META_KEY, value: next });
  await clearPlacement(pageId);
  await clearSpriteEdit(pageId);
  await clearSpriteWorldPage(pageId);
  for (const animation of previous) {
    await deleteSheetIfUnused(animation.sheet.id);
  }
  return primariesFromLibrary(next);
}

/**
 * Removes one saved animation from a page. If other animations remain, the
 * first remaining one becomes the page's main animation. If it was the last
 * one, the Pokémon leaves Kanto and its Sprite World copies are cleared.
 */
export async function removeSpriteAnimationById(
  pageId: number,
  animationId: string,
): Promise<SpriteAnimationMap> {
  const library = await loadAnimationLibrary();
  const key = String(pageId);
  const list = library[key] ?? [];
  const removed = list.find((animation) => animation.id === animationId);
  if (!removed) return primariesFromLibrary(library);
  const rest = list.filter((animation) => animation.id !== animationId);
  if (rest.length === 0) {
    return removeSpriteAnimation(pageId);
  }
  const next: SpriteAnimationLibrary = { ...library, [key]: rest };
  await db.meta.put({ key: ANIMATIONS_META_KEY, value: next });
  await reassignSpriteWorldAnimation(pageId, animationId, rest[0].id);
  if (list[0]?.id === animationId) {
    const edits = await loadSpriteEdits();
    const edit = edits[key];
    if (edit) {
      try {
        await saveSpriteEdit(pageId, { scale: edit.scale, fps: spriteWalkFps(rest[0]) });
      } catch {
        // The Kanto size stays; the new main clip speed applies if no edit loads.
      }
    }
  }
  await deleteSheetIfUnused(removed.sheet.id);
  return primariesFromLibrary(next);
}

/* -------------------------------------------------------------------------- */
/* Saved sprite placements (meta store)                                       */
/* -------------------------------------------------------------------------- */

function clampMapUnit(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
}

/** Reads saved placements. Bad entries are skipped; values are kept on the map. */
export function normalizePlacementMap(raw: unknown): WorldPlacementMap {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const result: WorldPlacementMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < KANTO_WORLD_PAGE_START || id > KANTO_WORLD_PAGE_END) {
      continue;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    const u = clampMapUnit(record.u);
    const v = clampMapUnit(record.v);
    if (u === null || v === null) continue;
    result[String(id)] = { u, v };
  }
  return result;
}

/** Reads every saved sprite placement. */
export async function loadPlacements(): Promise<WorldPlacementMap> {
  const record = await db.meta.get(PLACEMENTS_META_KEY);
  return normalizePlacementMap(record?.value);
}

/** Saves the spot where the collector dropped a Pokémon. */
export async function savePlacement(
  pageId: number,
  u: number,
  v: number,
): Promise<WorldPlacementMap> {
  const current = await loadPlacements();
  const safeId = Math.max(
    KANTO_WORLD_PAGE_START,
    Math.min(KANTO_WORLD_PAGE_END, Math.floor(pageId)),
  );
  const placement: WorldPlacement = { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) };
  const next: WorldPlacementMap = { ...current, [String(safeId)]: placement };
  await db.meta.put({ key: PLACEMENTS_META_KEY, value: next });
  return next;
}

/** Removes the saved spot, so the Pokémon stands on its home spot again. */
export async function clearPlacement(pageId: number): Promise<WorldPlacementMap> {
  const current = await loadPlacements();
  const key = String(pageId);
  if (!current[key]) return current;
  const next: WorldPlacementMap = { ...current };
  delete next[key];
  await db.meta.put({ key: PLACEMENTS_META_KEY, value: next });
  return next;
}

/* -------------------------------------------------------------------------- */
/* Saved sprite edits: size and walk speed (meta store)                       */
/* -------------------------------------------------------------------------- */

export const WORLD_EDIT_MIN_SCALE = 0.5;
export const WORLD_EDIT_MAX_SCALE = 2.5;
export const WORLD_EDIT_MIN_FPS = MIN_FPS;
export const WORLD_EDIT_MAX_FPS = MAX_FPS;
const SPRITE_SIZE_STEP = 5;

function clampEditScale(value: number): number {
  const clamped = Math.min(WORLD_EDIT_MAX_SCALE, Math.max(WORLD_EDIT_MIN_SCALE, value));
  const steps = Math.round((clamped * 100) / SPRITE_SIZE_STEP);
  return (steps * SPRITE_SIZE_STEP) / 100;
}

function clampEditFps(value: number): number {
  return Math.min(WORLD_EDIT_MAX_FPS, Math.max(WORLD_EDIT_MIN_FPS, Math.round(value)));
}

/** Reads saved sprite edits. Bad entries are skipped; values stay in range. */
export function normalizeSpriteEditMap(raw: unknown): WorldSpriteEditMap {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const result: WorldSpriteEditMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < KANTO_WORLD_PAGE_START || id > KANTO_WORLD_PAGE_END) {
      continue;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    if (typeof record.scale !== 'number' || !Number.isFinite(record.scale)) continue;
    if (typeof record.fps !== 'number' || !Number.isFinite(record.fps)) continue;
    result[String(id)] = {
      scale: clampEditScale(record.scale),
      fps: clampEditFps(record.fps),
    };
  }
  return result;
}

/** Reads every saved sprite edit (size and walk speed in Kanto). */
export async function loadSpriteEdits(): Promise<WorldSpriteEditMap> {
  const record = await db.meta.get(SPRITE_EDITS_META_KEY);
  return normalizeSpriteEditMap(record?.value);
}

/** Saves the size and walk speed chosen in the edit window for one Pokémon. */
export async function saveSpriteEdit(
  pageId: number,
  edit: WorldSpriteEdit,
): Promise<WorldSpriteEditMap> {
  if (!Number.isFinite(edit.scale) || !Number.isFinite(edit.fps)) {
    throw new Error('These sprite edits are not valid.');
  }
  const current = await loadSpriteEdits();
  const safeId = Math.max(
    KANTO_WORLD_PAGE_START,
    Math.min(KANTO_WORLD_PAGE_END, Math.floor(pageId)),
  );
  const next: WorldSpriteEditMap = {
    ...current,
    [String(safeId)]: { scale: clampEditScale(edit.scale), fps: clampEditFps(edit.fps) },
  };
  await db.meta.put({ key: SPRITE_EDITS_META_KEY, value: next });
  return next;
}

/** Removes one Pokémon's saved edit, so it uses the default size and speed. */
export async function clearSpriteEdit(pageId: number): Promise<WorldSpriteEditMap> {
  const current = await loadSpriteEdits();
  const key = String(pageId);
  if (!current[key]) return current;
  const next: WorldSpriteEditMap = { ...current };
  delete next[key];
  await db.meta.put({ key: SPRITE_EDITS_META_KEY, value: next });
  return next;
}

/** Walk frames per second for a sprite: its edit, or its saved walk clip. */
export function spriteWalkFps(animation: SpriteAnimation, edit?: WorldSpriteEdit | null): number {
  if (edit && Number.isFinite(edit.fps)) return clampEditFps(edit.fps);
  const walk = resolveWalkClip(animation, 'down');
  return walk ? walk.clip.fps : DEFAULT_WALK_FPS;
}

/* -------------------------------------------------------------------------- */
/* Built-in Bulbasaur sample sheet                                            */
/* -------------------------------------------------------------------------- */

/** Returns the stored sample sheet reference, or null if it is not there. */
export async function getSampleSheetIfExists(): Promise<MediaRef | null> {
  const record = await db.meta.get(SAMPLE_SHEET_META_KEY);
  const ref = readStoredMediaRef(record?.value);
  if (!ref) return null;
  const media = await db.media.get(ref.id);
  return media ? ref : null;
}

/** Stores the bundled Bulbasaur sample sheet once and returns its reference. */
export async function getOrCreateSampleSheet(): Promise<MediaRef> {
  const existing = await getSampleSheetIfExists();
  if (existing) return existing;

  const response = await fetch(sampleSheetUrl);
  if (!response.ok) {
    throw new Error('The sample sheet could not be loaded.');
  }
  const blob = await response.blob();
  const ref = await storeImage(blob, 'bulbasaur-walk.png');
  await db.meta.put({ key: SAMPLE_SHEET_META_KEY, value: ref });
  return ref;
}

/** The shipped Bulbasaur walk cycle: rows Up, Down, Left, Right, two frames each. */
export function createSampleBulbasaurAnimation(sheet: MediaRef): SpriteAnimation {
  return {
    id: 'anim-sample-bulbasaur',
    name: 'Walk',
    pageId: SAMPLE_ANIMATION_PAGE_ID,
    sheet,
    columns: 2,
    rows: 4,
    background: { ...SAMPLE_BACKGROUND },
    walk: {
      up: { frames: framesInRow(2, 0), fps: DEFAULT_WALK_FPS },
      down: { frames: framesInRow(2, 1), fps: DEFAULT_WALK_FPS },
      left: { frames: framesInRow(2, 2), fps: DEFAULT_WALK_FPS },
      right: { frames: framesInRow(2, 3), fps: DEFAULT_WALK_FPS },
    },
    updatedAt: 0,
  };
}

/**
 * Seeds the built-in Bulbasaur animation on first launch so a completed page
 * #001 can walk into Kanto with no extra steps. This only touches the world
 * animation store, never the pages themselves. A vault that already has world
 * data (including an imported backup) is left as it is.
 */
let seedPromise: Promise<void> | null = null;

/** Runs the world seed once per page load, even when React mounts twice. */
export function ensureWorldSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runWorldSeed().catch(() => undefined);
  }
  return seedPromise;
}

function isCurrentSeed(record: { value: unknown } | undefined): boolean {
  if (!record) return false;
  return typeof record.value !== 'number' || record.value >= WORLD_SEED_VERSION;
}

async function runWorldSeed(): Promise<void> {
  try {
    await sweepPendingSheet();
    const [animationsRecord, seedRecord] = await Promise.all([
      db.meta.get(ANIMATIONS_META_KEY),
      db.meta.get(WORLD_SEED_META_KEY),
    ]);
    const seeded = isCurrentSeed(seedRecord);
    if (animationsRecord) {
      if (!seeded) {
        await db.meta.put({ key: WORLD_SEED_META_KEY, value: WORLD_SEED_VERSION });
      }
      return;
    }
    if (seeded) {
      await db.meta.put({ key: ANIMATIONS_META_KEY, value: {} });
      return;
    }

    const sheet = await getOrCreateSampleSheet();
    const sample = createSampleBulbasaurAnimation(sheet);
    await db.transaction('rw', db.meta, async () => {
      const [againAnimations, againSeed] = await Promise.all([
        db.meta.get(ANIMATIONS_META_KEY),
        db.meta.get(WORLD_SEED_META_KEY),
      ]);
      if (!againAnimations) {
        await db.meta.put({
          key: ANIMATIONS_META_KEY,
          value: isCurrentSeed(againSeed)
            ? {}
            : { [String(SAMPLE_ANIMATION_PAGE_ID)]: [sample] },
        });
      }
      if (!isCurrentSeed(againSeed)) {
        await db.meta.put({ key: WORLD_SEED_META_KEY, value: WORLD_SEED_VERSION });
      }
    });
  } catch {
    // The world can seed on a later load; the vault must still open.
  }
}

/* -------------------------------------------------------------------------- */
/* Kanto walk network (map coordinates as fractions of the map image)          */
/* -------------------------------------------------------------------------- */

export interface WorldWaypoint {
  /** 0–1 across the map image. */
  u: number;
  /** 0–1 down the map image. */
  v: number;
}

/**
 * Waypoints sit on the village roads, paths, and beach of the Kanto map, so
 * wandering Pokémon stay on walkable ground. The main loop circles the red
 * house and pond; branches lead north, east, south, and down to the beach.
 */
export const KANTO_WAYPOINTS: Record<string, WorldWaypoint> = {
  A: { u: 0.3, v: 0.455 },
  B: { u: 0.4, v: 0.458 },
  C: { u: 0.5, v: 0.456 },
  D: { u: 0.562, v: 0.448 },
  E: { u: 0.66, v: 0.452 },
  F: { u: 0.752, v: 0.462 },
  G: { u: 0.754, v: 0.53 },
  H: { u: 0.752, v: 0.6 },
  I: { u: 0.655, v: 0.608 },
  J: { u: 0.48, v: 0.613 },
  K: { u: 0.3, v: 0.612 },
  L: { u: 0.288, v: 0.53 },
  M: { u: 0.575, v: 0.395 },
  N: { u: 0.575, v: 0.345 },
  N2: { u: 0.58, v: 0.3 },
  E2: { u: 0.842, v: 0.605 },
  Q: { u: 0.652, v: 0.655 },
  R: { u: 0.652, v: 0.7 },
  T: { u: 0.652, v: 0.735 },
  S: { u: 0.8, v: 0.735 },
  U: { u: 0.262, v: 0.545 },
  V: { u: 0.205, v: 0.57 },
  W: { u: 0.185, v: 0.655 },
  X: { u: 0.215, v: 0.735 },
};

export const KANTO_WALK_EDGES: ReadonlyArray<readonly [string, string]> = [
  ['A', 'B'],
  ['B', 'C'],
  ['C', 'D'],
  ['D', 'E'],
  ['E', 'F'],
  ['F', 'G'],
  ['G', 'H'],
  ['H', 'I'],
  ['I', 'J'],
  ['J', 'K'],
  ['K', 'L'],
  ['L', 'A'],
  ['D', 'M'],
  ['M', 'N'],
  ['N', 'N2'],
  ['H', 'E2'],
  ['I', 'Q'],
  ['Q', 'R'],
  ['R', 'T'],
  ['T', 'S'],
  ['L', 'U'],
  ['U', 'V'],
  ['V', 'W'],
  ['W', 'X'],
];

/* -------------------------------------------------------------------------- */
/* Home spots: each Pokémon stands on its own spot of the map                 */
/* -------------------------------------------------------------------------- */

export interface WorldHomeSpot {
  /** Centre of the home spot, 0–1 across the map. */
  u: number;
  v: number;
  /** Side axis as a unit vector in map pixels (900 × 1600 space), used to set neighbours beside a shared spot. */
  tx: number;
  ty: number;
}

/** Map pixel space shared by the home spots and the world stage. */
export const KANTO_MAP_WIDTH = 900;
export const KANTO_MAP_HEIGHT = 1600;
/** Drawn sprite height as a share of the map width: about one map tile tall. */
export const WORLD_SPRITE_HEIGHT_RATIO = 0.048;
/** About one map tile between home spots. */
export const HOME_SPOT_SPACING = 42;

/**
 * Hand-checked clear spots on grass and sand (in map pixels), with the axis
 * each one can pace along. They keep the map lively away from the roads only.
 */
const HOME_GROUND_SPOTS: ReadonlyArray<readonly [number, number, 'h' | 'v']> = [
  [529, 483, 'v'],
  [575, 529, 'h'],
  [575, 575, 'h'],
  [299, 621, 'h'],
  [483, 667, 'h'],
  [529, 759, 'h'],
  [575, 759, 'h'],
  [713, 759, 'h'],
  [299, 805, 'h'],
  [299, 851, 'h'],
  [299, 897, 'v'],
  [299, 943, 'h'],
  [483, 1035, 'h'],
  [529, 1127, 'h'],
  [437, 1173, 'h'],
  [483, 1173, 'h'],
  [529, 1173, 'h'],
  [161, 1219, 'h'],
  [207, 1219, 'h'],
  [253, 1219, 'h'],
  [299, 1219, 'h'],
  [345, 1219, 'h'],
  [437, 1219, 'h'],
  [529, 1219, 'h'],
  [575, 1219, 'h'],
  [207, 1265, 'h'],
  [253, 1265, 'h'],
  [299, 1265, 'h'],
  [345, 1265, 'h'],
  [391, 1265, 'h'],
  [437, 1265, 'h'],
  [483, 1265, 'h'],
  [529, 1265, 'h'],
  [391, 1311, 'h'],
  [437, 1311, 'h'],
  [483, 1311, 'h'],
  [437, 1357, 'h'],
  [483, 1357, 'h'],
  [529, 1357, 'h'],
  [529, 1403, 'h'],
  [575, 1403, 'h'],
];

function buildHomeSpots(): WorldHomeSpot[] {
  const spots: Array<WorldHomeSpot & { x: number; y: number }> = [];
  const addSpot = (x: number, y: number, tx: number, ty: number) => {
    // 0.8 spacing keeps spots at a road fork from stacking on each other.
    if (spots.some((spot) => Math.hypot(spot.x - x, spot.y - y) < HOME_SPOT_SPACING * 0.8)) {
      return;
    }
    spots.push({ x, y, u: x / KANTO_MAP_WIDTH, v: y / KANTO_MAP_HEIGHT, tx, ty });
  };

  // Spots along the walking paths, evenly spaced about one tile apart.
  for (const [a, b] of KANTO_WALK_EDGES) {
    const from = KANTO_WAYPOINTS[a];
    const to = KANTO_WAYPOINTS[b];
    if (!from || !to) continue;
    const ax = from.u * KANTO_MAP_WIDTH;
    const ay = from.v * KANTO_MAP_HEIGHT;
    const dx = to.u * KANTO_MAP_WIDTH - ax;
    const dy = to.v * KANTO_MAP_HEIGHT - ay;
    const length = Math.hypot(dx, dy);
    if (length < 1) continue;
    const count = Math.max(1, Math.floor(length / HOME_SPOT_SPACING));
    for (let index = 0; index < count; index += 1) {
      const t = (index + 0.5) / count;
      addSpot(ax + dx * t, ay + dy * t, dx / length, dy / length);
    }
  }

  // Clear spots on grass and sand, skipping any that sit too near a path spot.
  for (const [x, y, axis] of HOME_GROUND_SPOTS) {
    addSpot(x, y, axis === 'h' ? 1 : 0, axis === 'h' ? 0 : 1);
  }

  return spots.map(({ u, v, tx, ty }) => ({ u, v, tx, ty }));
}

/** Every home spot on the Kanto map, in page order. */
export const KANTO_HOME_SPOTS: readonly WorldHomeSpot[] = buildHomeSpots();

export interface HomeAssignment {
  spot: WorldHomeSpot;
  /** 0 for a first resident, 1+ when more than one Pokémon shares the spot. */
  wave: number;
  /** Sideways offset in map pixels for an extra resident on the same spot. */
  lane: number;
}

/** Gives each page a home spot. Extra Pokémon share a spot, with a small lane offset. */
export function homeForPage(pageId: number): HomeAssignment {
  const count = Math.max(1, KANTO_HOME_SPOTS.length);
  const safeId = Math.max(1, Math.floor(pageId));
  const index = (safeId - 1) % count;
  const wave = Math.floor((safeId - 1) / count);
  const ring = wave === 0 ? 0 : Math.ceil(wave / 2);
  const lane = wave === 0 ? 0 : (wave % 2 === 1 ? 1 : -1) * ring * 12;
  return { spot: KANTO_HOME_SPOTS[index], wave, lane };
}

/** True for pages that can enter the Kanto world. */
export function isKantoPage(pageId: number): boolean {
  return pageId >= KANTO_WORLD_PAGE_START && pageId <= KANTO_WORLD_PAGE_END;
}

/** Row mappings offered by the studio's "Row order" shortcut. */
export const ROW_ORDER_PRESETS: Array<{
  id: string;
  label: string;
  rows: Array<'down' | 'left' | 'right' | 'up'>;
}> = [
  { id: 'dlru', label: 'Down, Left, Right, Up', rows: ['down', 'left', 'right', 'up'] },
  { id: 'udlr', label: 'Up, Down, Left, Right', rows: ['up', 'down', 'left', 'right'] },
  { id: 'durl', label: 'Down, Up, Left, Right', rows: ['down', 'up', 'left', 'right'] },
  { id: 'du', label: 'Down, Up', rows: ['down', 'up'] },
];

export { DEFAULT_JUMP_FPS, DEFAULT_WALK_FPS };
