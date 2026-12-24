import atlasMeta from '../data/spriteWorldAtlas.json';

/* -------------------------------------------------------------------------- */
/* Tile atlas and scene constants                                             */
/* -------------------------------------------------------------------------- */

export const WORLD_TILE = 32;
export const WORLD_COLS = 20;
export const WORLD_ROWS = 12;
export const WORLD_PIXEL_WIDTH = WORLD_COLS * WORLD_TILE;
export const WORLD_PIXEL_HEIGHT = WORLD_ROWS * WORLD_TILE;

interface AtlasMeta {
  frames: Record<string, [number, number, number, number]>;
}

const FRAMES = (atlasMeta as unknown as AtlasMeta).frames;

export type SpriteWorldSpotLike = { u: number; v: number };
export type LiquidKind = 'none' | 'water' | 'lava' | 'sky';

export interface SpriteWorldMapCell {
  /** Ground or water frame family, for example "grass" or "sea". */
  frame: string;
  /** Index into SpriteWorldPlan.zoneBiomes, or -1 for open liquid. */
  zone: number;
  /** True when a copy may stand on this cell. */
  walk: boolean;
  liquid: LiquidKind;
}

export interface SpriteWorldMapObject {
  frame: string;
  /** Centre X in scene pixels. */
  x: number;
  /** Base Y (feet) in scene pixels. */
  y: number;
  /** Clouds are drawn in the sky background pass. */
  back?: boolean;
}

export interface SpriteWorldMapDecal {
  frame: string;
  x: number;
  y: number;
}

export interface SpriteWorldPlan {
  seed: number;
  biomes: string[];
  zoneBiomes: string[];
  cells: SpriteWorldMapCell[];
  objects: SpriteWorldMapObject[];
  decals: SpriteWorldMapDecal[];
  spots: SpriteWorldSpotLike[];
}

/* -------------------------------------------------------------------------- */
/* Deterministic random numbers                                               */
/* -------------------------------------------------------------------------- */

export function hashWorldSeed(...parts: Array<string | number>): number {
  let hash = 2166136261;
  const text = parts.join('|');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function makeRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashUnit(x: number, y: number, seed: number): number {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function frameExists(frame: string): boolean {
  return Boolean(FRAMES[frame]);
}

function tileFrame(frame: string, variant: number): string {
  const name = `${frame}${variant & 3}`;
  return frameExists(name) ? name : frame;
}

function frameSize(frame: string): { w: number; h: number } {
  const entry = FRAMES[frame];
  if (!entry) return { w: WORLD_TILE, h: WORLD_TILE };
  return { w: entry[2], h: entry[3] };
}

/* -------------------------------------------------------------------------- */
/* Biome tables                                                               */
/* -------------------------------------------------------------------------- */

const WATER_BIOMES = new Set(['coast', 'harbor', 'lake', 'jungleRiver', 'swamp']);
const OVERLAY_BIOMES = new Set(['town', 'garden', 'graveyard', 'ruins', 'powerplant']);
const WILD_BIOMES = new Set([
  'meadow',
  'forest',
  'volcanic',
  'snow',
  'mountain',
  'desert',
  'sky',
]);

const GROUND_FRAME: Record<string, string> = {
  meadow: 'grass',
  forest: 'forest',
  volcanic: 'volcanic',
  lake: 'grass',
  coast: 'grass',
  snow: 'snow',
  mountain: 'mountain',
  cave: 'cave',
  desert: 'desert',
  garden: 'garden',
  swamp: 'swamp',
  graveyard: 'graveyard',
  ruins: 'ruins',
  town: 'town',
  harbor: 'cobble',
  jungleRiver: 'forest',
  sky: 'sky',
  powerplant: 'powerplant',
};

const PATCH_GROUND: Record<string, string> = {
  town: 'cobble',
  garden: 'garden',
  graveyard: 'graveyard',
  ruins: 'ruins',
  powerplant: 'powerplant',
};

const SHORE_FRAME: Record<string, string> = {
  meadow: 'beach',
  forest: 'beach',
  volcanic: 'volcanic',
  lake: 'beach',
  coast: 'beach',
  snow: 'snow',
  mountain: 'mountain',
  cave: 'cave',
  desert: 'desert',
  garden: 'path',
  swamp: 'swamp',
  graveyard: 'graveyard_stone',
  ruins: 'cobble',
  town: 'cobble',
  harbor: 'cobble',
  jungleRiver: 'beach',
  sky: 'cloud',
  powerplant: 'cobble',
};

/** Natural ground frames that turn into a shore tile next to water. */
const SHORE_CONVERTIBLE = new Set(
  Object.values(GROUND_FRAME).filter(
    (frame) => !['cobble', 'grass', 'forest', 'garden', 'cave', 'powerplant', 'ruins'].includes(frame),
  ),
);
// Grass/forest/garden are convertible too, but only when they are the zone ground.
const SHORE_GROUND_BY_BIOME = new Set(
  Object.entries(GROUND_FRAME)
    .filter(([, frame]) => !['cobble', 'path', 'wood'].includes(frame))
    .map(([, frame]) => frame),
);

const BIG_TREES: Record<string, string[]> = {
  meadow: ['round_tree_big', 'yellow_tree_big', 'round_tree_small'],
  forest: ['round_tree_big', 'pine', 'jungle_tree', 'yellow_tree_big', 'autumn_tree_big'],
  volcanic: ['char_tree_big', 'char_pine'],
  lake: ['round_tree_big', 'round_tree_small', 'yellow_tree_small', 'pine'],
  coast: ['round_tree_small', 'yellow_tree_small', 'round_tree_big'],
  snow: ['snow_tree_big', 'snow_pine'],
  mountain: ['pine', 'pine_small'],
  cave: [],
  desert: [],
  garden: ['round_tree_small', 'yellow_tree_small'],
  swamp: ['dead_tree_big', 'round_tree_big', 'jungle_tree', 'char_tree_big'],
  graveyard: ['dead_tree_big', 'dead_pine'],
  ruins: ['pine_small', 'round_tree_small'],
  town: ['round_tree_big', 'round_tree_small', 'yellow_tree_small'],
  harbor: ['round_tree_small'],
  jungleRiver: ['jungle_tree', 'jungle_tree2', 'round_tree_big'],
  sky: ['round_tree_small', 'pine', 'snow_pine_small'],
  powerplant: ['pine_small'],
};

const SMALL_TREES: Record<string, string[]> = {
  meadow: ['round_tree_small', 'yellow_tree_small', 'pine_small'],
  forest: ['round_tree_small', 'pine_small', 'autumn_tree_small', 'yellow_tree_small'],
  volcanic: ['char_tree_small', 'char_pine'],
  lake: ['round_tree_small', 'pine', 'yellow_tree_small'],
  coast: ['round_tree_small', 'yellow_tree_small'],
  snow: ['snow_tree_small', 'snow_pine_small', 'snow_tree_small'],
  mountain: ['pine_small', 'pine'],
  cave: [],
  desert: [],
  garden: ['round_tree_small', 'yellow_tree_small'],
  swamp: ['dead_tree_small', 'round_tree_small', 'char_tree_small'],
  graveyard: ['dead_tree_small', 'dead_pine'],
  ruins: ['round_tree_small', 'pine_small'],
  town: ['round_tree_small', 'yellow_tree_small'],
  harbor: ['round_tree_small'],
  jungleRiver: ['jungle_tree', 'round_tree_small'],
  sky: ['round_tree_small', 'pine_small', 'snow_pine_small'],
  powerplant: ['pine_small'],
};

const FLOWERS: Record<string, string[]> = {
  meadow: ['flowers_big', 'flowers_small'],
  forest: ['flowers_small', 'flowers_big'],
  lake: ['flowers_big', 'flowers_small'],
  coast: ['flowers_small'],
  garden: ['flowers_big', 'flowers_small'],
  town: ['flowers_big', 'flowers_small'],
  ruins: ['flowers_small'],
  jungleRiver: ['flowers_big', 'flowers_small'],
  sky: ['flowers_big', 'flowers_small'],
  swamp: ['flowers_small'],
};

const ROCKS: Record<string, string[]> = {
  meadow: ['boulder_moss_b', 'boulder_moss'],
  forest: ['boulder_moss_b', 'boulder_moss'],
  volcanic: ['boulder_dark_b', 'dark_rock_a', 'boulder_dark', 'dark_pile'],
  lake: ['boulder_moss_b', 'boulder_brown_b'],
  coast: ['boulder_brown_b', 'boulder_gray_b'],
  snow: ['boulder_snow_b', 'boulder_snow'],
  mountain: ['boulder_gray_b', 'boulder_gray', 'boulder_moss_b', 'boulder_pile'],
  cave: ['stalagmite', 'dark_rock_a', 'dark_pile', 'boulder_a'],
  desert: ['boulder_brown_b', 'boulder_brown', 'boulder_pile'],
  garden: ['boulder_moss_b'],
  swamp: ['boulder_dark_b', 'dark_rock_a'],
  graveyard: ['boulder_gray_b', 'boulder_moss_b'],
  ruins: ['boulder_gray_b', 'boulder_moss_b'],
  town: ['boulder_moss_b'],
  harbor: ['boulder_brown_b', 'boulder_gray_b'],
  jungleRiver: ['boulder_moss_b', 'boulder_moss'],
  sky: ['boulder_gray_b', 'boulder_moss_b'],
  powerplant: ['boulder_pile', 'boulder_gray_b'],
};

const HILLS: Record<string, string[]> = {
  snow: ['spire_snow', 'boulder_snow'],
  mountain: ['spire_gray', 'spire_moss', 'boulder_gray', 'spire_snow'],
  desert: ['spire_brown', 'boulder_brown'],
  volcanic: ['spire_dark', 'boulder_dark'],
  meadow: ['boulder_moss'],
  coast: ['boulder_brown'],
  sky: ['spire_gray', 'boulder_gray'],
};

/** Ground cover that makes meadows, forests and shores feel alive. */
const UNDERGROWTH: Record<string, string[]> = {
  meadow: ['tall_grass_a', 'tall_grass_b', 'grass_tuft', 'fern_a'],
  forest: ['tall_grass_a', 'tall_grass_b', 'tall_grass_c', 'fern_a', 'fern_b', 'grass_tuft', 'mushroom'],
  volcanic: [],
  lake: ['tall_grass_b', 'grass_tuft', 'fern_a'],
  coast: ['grass_tuft', 'tall_grass_b'],
  snow: [],
  mountain: ['tall_grass_b', 'grass_tuft', 'fern_a'],
  cave: [],
  desert: [],
  garden: ['grass_tuft', 'tall_grass_b'],
  swamp: ['fern_a', 'tall_grass_b', 'tall_grass_c'],
  graveyard: ['tall_grass_b', 'grass_tuft'],
  ruins: ['tall_grass_b', 'fern_a', 'grass_tuft'],
  town: ['grass_tuft', 'tall_grass_b'],
  harbor: ['grass_tuft'],
  jungleRiver: ['tall_grass_a', 'tall_grass_c', 'fern_a', 'fern_b'],
  sky: ['grass_tuft', 'tall_grass_b'],
  powerplant: ['grass_tuft'],
};

const UNDERWATER_NEIGHBORS: Array<[number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** Framed buildings and landmarks that must sit fully on dry land. */
const FULL_BBOX_FRAMES = new Set([
  'house_blue',
  'bld_green',
  'bld_blue',
  'bld_mart',
  'bld_dark',
  'bld_purple',
  'bld_orange',
  'bld_glass',
  'grave_mansion',
  'ruin_arch',
  'lighthouse',
  'fountain',
]);

/* -------------------------------------------------------------------------- */
/* Map builder                                                                */
/* -------------------------------------------------------------------------- */

interface CellRef {
  x: number;
  y: number;
  index: number;
}

interface PaintOptions {
  walk?: boolean;
  liquid?: LiquidKind;
  zone?: number;
  filter?: (cell: SpriteWorldMapCell, x: number, y: number) => boolean;
  wobble?: number;
  salt?: number;
}

interface ObjectPlacement {
  zone?: number;
  allowBaseOnWater?: boolean;
  maxOverlap?: number;
  footprintRows?: number;
  footprintFrac?: number;
  alignCenter?: boolean;
  block?: boolean;
  back?: boolean;
  noBlock?: boolean;
  /** Internal: scatter() can require the cell zone strictly. */
  requireZone?: boolean;
}

class MapBuilder {
  readonly cells: SpriteWorldMapCell[] = [];
  readonly objects: SpriteWorldMapObject[] = [];
  readonly decals: SpriteWorldMapDecal[] = [];
  readonly zoneBiomes: string[];
  readonly rng: () => number;
  private readonly blocked = new Uint8Array(WORLD_COLS * WORLD_ROWS);

  constructor(
    readonly seed: number,
    readonly biomes: string[],
    zoneBiomes: string[] = [],
  ) {
    this.zoneBiomes = zoneBiomes;
    this.rng = makeRng(seed);
    for (let index = 0; index < WORLD_COLS * WORLD_ROWS; index += 1) {
      this.cells.push({ frame: 'grass', zone: 0, walk: true, liquid: 'none' });
    }
  }

  index(x: number, y: number): number {
    return y * WORLD_COLS + x;
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < WORLD_COLS && y < WORLD_ROWS;
  }

  cell(x: number, y: number): SpriteWorldMapCell | null {
    if (!this.inside(x, y)) return null;
    return this.cells[this.index(x, y)];
  }

  setCell(x: number, y: number, frame: string, options: PaintOptions = {}): void {
    if (!this.inside(x, y)) return;
    const cell = this.cells[this.index(x, y)];
    if (options.filter && !options.filter(cell, x, y)) return;
    if (frame) cell.frame = frame;
    if (options.walk !== undefined) cell.walk = options.walk;
    if (options.liquid !== undefined) cell.liquid = options.liquid;
    if (options.zone !== undefined) cell.zone = options.zone;
  }

  fill(frame: string, options: PaintOptions = {}): void {
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        this.setCell(x, y, frame, options);
      }
    }
  }

  paintBlob(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    frame: string,
    options: PaintOptions = {},
  ): number {
    const phase = hashUnit(Math.round(cx * 31), Math.round(cy * 17), this.seed ^ (options.salt ?? 0));
    const p1 = phase * Math.PI * 2;
    const p2 = phase * Math.PI * 4.3 + 1.7;
    const wobble = options.wobble ?? 0.2;
    let painted = 0;
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const d = dx * dx + dy * dy;
        const angle = Math.atan2(dy, dx);
        const edge =
          1 +
          wobble * 0.55 * Math.sin(3 * angle + p1) +
          wobble * 0.32 * Math.sin(5 * angle + p2);
        if (d <= edge * edge) {
          const before = this.cell(x, y);
          if (options.filter && before && !options.filter(before, x, y)) continue;
          this.setCell(x, y, frame, options);
          painted += 1;
        }
      }
    }
    return painted;
  }

  paintRect(x0: number, y0: number, x1: number, y1: number, frame: string, options: PaintOptions = {}): void {
    for (let y = Math.max(0, y0); y <= Math.min(WORLD_ROWS - 1, y1); y += 1) {
      for (let x = Math.max(0, x0); x <= Math.min(WORLD_COLS - 1, x1); x += 1) {
        this.setCell(x, y, frame, options);
      }
    }
  }

  /** List of walkable cells matching the filter, ordered from the edge inward. */
  landCells(options: {
    zone?: number;
    requireZone?: boolean;
    includeWood?: boolean;
    edgeBias?: boolean;
  } = {}): CellRef[] {
    const list: CellRef[] = [];
    let cx = 0;
    let cy = 0;
    let count = 0;
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const index = this.index(x, y);
        const cell = this.cells[index];
        if (!cell.walk || cell.liquid !== 'none' || this.blocked[index]) continue;
        if (options.zone !== undefined && options.requireZone !== false && cell.zone !== options.zone) continue;
        if (cell.frame === 'wood' && options.includeWood === false) continue;
        list.push({ x, y, index });
        cx += x;
        cy += y;
        count += 1;
      }
    }
    if (options.edgeBias && count > 0) {
      cx /= count;
      cy /= count;
      const jitter = new Map<number, number>();
      for (const cell of list) jitter.set(cell.index, this.rng());
      list.sort((a, b) => {
        const da = Math.hypot(a.x - cx, a.y - cy) + (jitter.get(a.index) ?? 0) * 1.1;
        const db = Math.hypot(b.x - cx, b.y - cy) + (jitter.get(b.index) ?? 0) * 1.1;
        return db - da;
      });
    }
    return list;
  }

  /** True when the object's footprint fits at this cell. */
  private footprintFits(
    w: number,
    h: number,
    centerX: number,
    baseY: number,
    options: ObjectPlacement,
  ): boolean {
    const frac = options.footprintFrac ?? 0.55;
    const rows = options.footprintRows ?? (h > 120 ? 2 : 1);
    const half = (w * frac) / 2;
    const leftCol = Math.floor((centerX - half) / WORLD_TILE);
    const rightCol = Math.floor((centerX + half - 0.01) / WORLD_TILE);
    const baseRow = Math.floor((baseY - 2) / WORLD_TILE);
    let matchedZone = options.zone === undefined;
    for (let row = baseRow - rows + 1; row <= baseRow; row += 1) {
      for (let col = leftCol; col <= rightCol; col += 1) {
        if (!this.inside(col, row)) return false;
        const cell = this.cell(col, row)!;
        if (this.blocked[this.index(col, row)]) return false;
        const baseRowCell = row === baseRow;
        if (cell.liquid !== 'none') {
          if (!(baseRowCell && options.allowBaseOnWater)) return false;
        }
        if (baseRowCell && !cell.walk && !options.allowBaseOnWater) return false;
        if (options.zone !== undefined && cell.zone === options.zone) matchedZone = true;
      }
    }
    return matchedZone;
  }

  private objectsOverlap(rect: { x0: number; y0: number; x1: number; y1: number }, maxOverlap: number): boolean {
    const area = Math.max(1, (rect.x1 - rect.x0) * (rect.y1 - rect.y0));
    for (const obj of this.objects) {
      const size = frameSize(obj.frame);
      const other = {
        x0: obj.x - size.w / 2,
        y0: obj.y - size.h,
        x1: obj.x + size.w / 2,
        y1: obj.y,
      };
      const ix = Math.max(0, Math.min(rect.x1, other.x1) - Math.max(rect.x0, other.x0));
      const iy = Math.max(0, Math.min(rect.y1, other.y1) - Math.max(rect.y0, other.y0));
      if (ix > 0 && iy > 0) {
        const overlap = ix * iy;
        const otherArea = size.w * size.h;
        const ratio = overlap / Math.min(area, otherArea);
        if (ratio > maxOverlap) return true;
      }
    }
    return false;
  }

  /** Adds an object with its base centre at (centerX, baseY). */
  addObject(frame: string, centerX: number, baseY: number, options: ObjectPlacement = {}): boolean {
    if (!frameExists(frame)) return false;
    const { w, h } = frameSize(frame);
    // Every sprite keeps a clear margin on all four sides: no object or
    // landmark is ever cut off by the panel edge.
    const margin = w >= 112 ? 22 : 12;
    if (centerX - w / 2 < margin || centerX + w / 2 > WORLD_PIXEL_WIDTH - margin) return false;
    if (baseY - h < margin || baseY > WORLD_PIXEL_HEIGHT - margin) return false;
    if (!options.back) {
      if (!this.footprintFits(w, h, centerX, baseY, options)) return false;
      const rows = options.footprintRows ?? (h > 120 ? 2 : 1);
      const frac = options.footprintFrac ?? 0.55;
      // Framed buildings should sit fully on land (trees and volcanoes may overhang a shore).
      if (FULL_BBOX_FRAMES.has(frame)) {
        const x0 = Math.floor((centerX - w / 2) / WORLD_TILE);
        const x1 = Math.floor((centerX + w / 2 - 0.01) / WORLD_TILE);
        const y0 = Math.floor((baseY - h) / WORLD_TILE);
        const y1 = Math.floor((baseY - 2) / WORLD_TILE);
        for (let row = Math.max(0, y0); row <= Math.min(WORLD_ROWS - 1, y1); row += 1) {
          for (let col = Math.max(0, x0); col <= Math.min(WORLD_COLS - 1, x1); col += 1) {
            const cell = this.cell(col, row)!;
            if (cell.liquid !== 'none' && cell.liquid !== 'sky') return false;
          }
        }
      }
      const maxOverlap = options.maxOverlap ?? 0.16;
      const rect = { x0: centerX - w / 2, y0: baseY - h, x1: centerX + w / 2, y1: baseY };
      if (this.objectsOverlap(rect, maxOverlap)) return false;

      if (options.block !== false && !options.noBlock) {
        const half = (w * frac) / 2;
        const leftCol = Math.floor((centerX - half) / WORLD_TILE);
        const rightCol = Math.floor((centerX + half - 0.01) / WORLD_TILE);
        const baseRow = Math.floor((baseY - 2) / WORLD_TILE);
        for (let row = baseRow - rows + 1; row <= baseRow; row += 1) {
          for (let col = leftCol; col <= rightCol; col += 1) {
            if (this.inside(col, row)) this.blocked[this.index(col, row)] = 1;
          }
        }
      }
    }
    this.objects.push({
      frame,
      x: Math.round(centerX),
      y: Math.round(baseY),
      ...(options.back ? { back: true } : {}),
    });
    return true;
  }

  addDecal(frame: string, x: number, y: number): void {
    if (!frameExists(frame)) return;
    const { w, h } = frameSize(frame);
    const margin = 6;
    const cx = Math.max(w / 2 + margin, Math.min(WORLD_PIXEL_WIDTH - w / 2 - margin, x));
    const cy = Math.max(h + margin, Math.min(WORLD_PIXEL_HEIGHT - margin, y));
    this.decals.push({ frame, x: Math.round(cx), y: Math.round(cy) });
  }

  /** Try to place an object standing on a particular grid cell. */
  placeOnCell(frame: string, col: number, row: number, options: ObjectPlacement = {}): boolean {
    const { w } = frameSize(frame);
    const centerX =
      options.alignCenter === false
        ? (col + 0.5) * WORLD_TILE + (this.rng() - 0.5) * 10
        : (col + 0.5) * WORLD_TILE;
    const baseY = (row + 1) * WORLD_TILE - 2;
    // Keep wide buildings centred when a cell near an edge would cut them
    // or let a rounded panel corner clip their roof.
    const edgeMargin = w >= 112 ? 24 : 12;
    if (centerX - w / 2 < edgeMargin) return this.addObject(frame, w / 2 + edgeMargin, baseY, options);
    if (centerX + w / 2 > WORLD_PIXEL_WIDTH - edgeMargin) {
      return this.addObject(frame, WORLD_PIXEL_WIDTH - w / 2 - edgeMargin, baseY, options);
    }
    return this.addObject(frame, centerX, baseY, options);
  }

  /** Place an object on a random cell from the list, trying edge-first cells. */
  placeRandom(frame: string, cells: CellRef[], options: ObjectPlacement = {}): boolean {
    if (cells.length === 0) return false;
    const start = Math.floor(this.rng() * cells.length);
    const attempts = Math.min(cells.length, 90);
    for (let step = 0; step < attempts; step += 1) {
      const cell = cells[(start + step * 7) % cells.length];
      if (this.placeOnCell(frame, cell.x, cell.y, options)) return true;
    }
    return false;
  }

  /** Choose one frame and place it on an edge-biased cell of the zone. */
  scatter(
    frames: string[],
    zone: number,
    count: number,
    options: ObjectPlacement & { allowWater?: boolean } = {},
  ): number {
    if (frames.length === 0 || count <= 0) return 0;
    const targetZone = options.zone ?? zone;
    let placed = 0;
    for (let index = 0; index < count; index += 1) {
      const cells = this.landCells({
        zone: targetZone,
        requireZone: options.requireZone !== false,
        edgeBias: true,
      });
      if (cells.length === 0) break;
      const frame = frames[Math.floor(this.rng() * frames.length)];
      const opts: ObjectPlacement = {
        footprintFrac: 0.42,
        footprintRows: 1,
        maxOverlap: 0.3,
        noBlock: true,
        ...options,
      };
      if (this.placeRandom(frame, cells, opts)) placed += 1;
    }
    return placed;
  }

  /** Mark a cell as blocked for future placements and spots. */
  block(col: number, row: number): void {
    if (this.inside(col, row)) this.blocked[this.index(col, row)] = 1;
  }

  collectSpots(): SpriteWorldSpotLike[] {
    const candidates: Array<CellRef & { zone: number }> = [];
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const index = this.index(x, y);
        const cell = this.cells[index];
        if (!cell.walk || cell.liquid !== 'none' || this.blocked[index]) continue;
        if (cell.frame === 'cave_wall') continue;
        candidates.push({ x, y, index, zone: cell.zone });
      }
    }
    const jitter = new Map<number, number>();
    for (const c of candidates) jitter.set(c.index, this.rng());
    candidates.sort((a, b) => (jitter.get(a.index) ?? 0) - (jitter.get(b.index) ?? 0));

    const chosen: CellRef[] = [];
    const chosenByZone = new Map<number, number>();
    const maxSpots = 28;
    for (const minSpacing of [1.6, 1.15, 0.7]) {
      for (const cell of candidates) {
        if (chosen.length >= maxSpots) break;
        if (chosen.some((other) => other.index === cell.index)) continue;
        if (minSpacing > 0.7) {
          const tooClose = chosen.some(
            (other) => Math.hypot(other.x - cell.x, other.y - cell.y) < minSpacing,
          );
          if (tooClose) continue;
        }
        // Keep a few spots for the secondary land when it has open ground.
        const zoneCount = chosenByZone.get(cell.zone) ?? 0;
        if (chosen.length >= maxSpots - 4) {
          const hasSecondary = [...chosenByZone.keys()].some((zone) => zone !== 0);
          if (!hasSecondary && cell.zone !== 0 && zoneCount === 0) {
            // allow the secondary zone to grab a spot
          } else if (zoneCount >= 18) {
            continue;
          }
        }
        chosen.push(cell);
        chosenByZone.set(cell.zone, zoneCount + 1);
      }
      if (chosen.length >= 14) break;
    }
    if (chosen.length === 0 && candidates.length > 0) chosen.push(candidates[0]);
    chosen.sort((a, b) => b.y - a.y || a.x - b.x);
    return chosen.map((cell) => ({
      u: Math.round((((cell.x + 0.5) / WORLD_COLS) * 10000)) / 10000,
      v: Math.round((((cell.y + 0.86) / WORLD_ROWS) * 10000)) / 10000,
    }));
  }
}

/* -------------------------------------------------------------------------- */
/* Terrain helpers                                                            */
/* -------------------------------------------------------------------------- */

function isWaterBiome(biome: string): boolean {
  return WATER_BIOMES.has(biome);
}

function isOverlayBiome(biome: string): boolean {
  return OVERLAY_BIOMES.has(biome);
}

function isWildBiome(biome: string): boolean {
  return WILD_BIOMES.has(biome);
}

function groundFrame(biome: string): string {
  return GROUND_FRAME[biome] ?? 'grass';
}

function shoreFrame(biome: string): string {
  return SHORE_FRAME[biome] ?? 'beach';
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/** Paint a one-cell shore band on land cells that touch open liquid. */
function applyShores(builder: MapBuilder, cloudRim = false): void {
  const updates: Array<{ x: number; y: number; frame: string; zone: number }> = [];
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      const cell = builder.cell(x, y)!;
      if (!cell.walk || cell.liquid !== 'none') continue;
      if (!SHORE_GROUND_BY_BIOME.has(cell.frame) && !SHORE_CONVERTIBLE.has(cell.frame)) continue;
      let touchesLiquid = false;
      for (const [dx, dy] of UNDERWATER_NEIGHBORS) {
        const neighbor = builder.cell(x + dx, y + dy);
        if (neighbor && neighbor.liquid !== 'none' && !neighbor.walk) {
          touchesLiquid = true;
          break;
        }
      }
      if (!touchesLiquid) continue;
      const biome = builder.zoneBiomes[cell.zone] ?? builder.biomes[0];
      const shore = cloudRim ? 'cloud' : shoreFrame(biome);
      // Only replace the biome's own ground tile (not paths, docks or overlay paving).
      const ownGround = groundFrame(biome);
      const patchGround = PATCH_GROUND[biome];
      if (cell.frame !== ownGround && cell.frame !== patchGround) continue;
      updates.push({ x, y, frame: shore, zone: cell.zone });
    }
  }
  for (const update of updates) {
    builder.setCell(update.x, update.y, update.frame, { walk: true, liquid: 'none', zone: update.zone });
  }
}

/* -------------------------------------------------------------------------- */
/* Biome feature pieces                                                       */
/* -------------------------------------------------------------------------- */

function placeEdgeTrees(builder: MapBuilder, biome: string, zone: number, count: number): void {
  const frames = [...(BIG_TREES[biome] ?? []), ...(SMALL_TREES[biome] ?? []).slice(0, 1)];
  if (frames.length === 0) return;
  for (let index = 0; index < count; index += 1) {
    const cells = builder.landCells({ zone, edgeBias: true });
    if (cells.length === 0) break;
    const frame = frames[Math.floor(builder.rng() * frames.length)];
    const size = frameSize(frame);
    builder.placeRandom(frame, cells, {
      zone,
      footprintFrac: 0.38,
      footprintRows: size.h > 140 ? 2 : 1,
      maxOverlap: 0.22,
    });
  }
}

function placeSmallDecor(builder: MapBuilder, biome: string, zone: number, count = 4): void {
  const options: Array<{ frames: string[]; count: number }> = [
    { frames: BIG_TREES[biome] ?? [], count: Math.max(1, Math.round(count * 0.7)) },
    { frames: SMALL_TREES[biome] ?? [], count: Math.max(1, Math.round(count * 0.6)) },
    { frames: FLOWERS[biome] ?? [], count: Math.max(1, count) },
    { frames: ROCKS[biome] ?? [], count: Math.max(1, Math.round(count * 0.6)) },
    { frames: HILLS[biome] ?? [], count: count >= 4 ? 1 : 0 },
  ];
  for (const group of options) {
    if (group.frames.length === 0 || group.count <= 0) continue;
    for (let index = 0; index < group.count; index += 1) {
      const cells = builder.landCells({ zone, edgeBias: true });
      if (cells.length === 0) break;
      const frame = group.frames[Math.floor(builder.rng() * group.frames.length)];
      const isFlower = frame.startsWith('flowers') || frame === 'bush';
      builder.placeRandom(frame, cells, {
        zone,
        footprintFrac: isFlower ? 0.25 : 0.5,
        footprintRows: 1,
        maxOverlap: isFlower ? 0.45 : 0.3,
        block: !isFlower,
        noBlock: isFlower,
      });
    }
  }
}

function placeBushes(builder: MapBuilder, zone: number, count: number): void {
  if (count <= 0) return;
  for (let index = 0; index < count; index += 1) {
    const cells = builder.landCells({ zone, edgeBias: true });
    builder.placeRandom('bush', cells, {
      zone,
      footprintFrac: 0.3,
      footprintRows: 1,
      maxOverlap: 0.35,
      noBlock: true,
    });
  }
}

function scatterUndergrowth(builder: MapBuilder, biome: string, zone: number, count: number): void {
  const frames = UNDERGROWTH[biome] ?? [];
  if (frames.length === 0 || count <= 0) return;
  for (let index = 0; index < count; index += 1) {
    const cells = builder.landCells({ zone, edgeBias: false });
    if (cells.length === 0) break;
    const frame = frames[Math.floor(builder.rng() * frames.length)];
    builder.placeRandom(frame, cells, {
      zone,
      footprintFrac: 0.2,
      footprintRows: 1,
      maxOverlap: 0.42,
      noBlock: true,
    });
  }
}

/** Rocky mountain terrain: crags, outcrops, pines and alpine grass. */
function placeMountainTerrain(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  // Alpine grass shelves soften the rock floor.
  const patches = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < patches; i += 1) {
    const cells = builder.landCells({ zone, edgeBias: false });
    if (cells.length === 0) break;
    const anchor = cells[Math.floor(rng() * cells.length)];
    builder.paintBlob(anchor.x + 0.5, anchor.y + 0.5, 1.35 + rng() * 0.5, 0.95 + rng() * 0.3, 'grass', {
      walk: true,
      liquid: 'none',
      zone,
      wobble: 0.36,
      salt: 410 + i,
      filter: (cell) => cell.liquid === 'none' && cell.walk,
    });
  }
  // Big crags first, then boulders and pines around them.
  builder.scatter(['spire_gray', 'spire_moss', 'spire_snow'], zone, 3, {
    zone,
    footprintFrac: 0.52,
    footprintRows: 2,
    maxOverlap: 0.1,
  });
  builder.scatter(['boulder_gray', 'boulder_moss', 'boulder_snow'], zone, 2, {
    zone,
    footprintFrac: 0.5,
    footprintRows: 1,
    maxOverlap: 0.14,
  });
  placeEdgeTrees(builder, 'mountain', zone, 4);
  builder.scatter(ROCKS.mountain ?? [], zone, 4, {
    zone,
    footprintFrac: 0.45,
    maxOverlap: 0.22,
    noBlock: true,
  });
  scatterUndergrowth(builder, 'mountain', zone, 8);
  builder.scatter(FLOWERS.meadow ?? [], zone, 2, { zone, noBlock: true, maxOverlap: 0.4 });
}

/* ---- Water features on a land map --------------------------------------- */

function paintSeaInLandMap(
  builder: MapBuilder,
  options: { harbor?: boolean; coast?: boolean; salt?: number },
): { pierCells: CellRef[]; seaCells: CellRef[] } {
  const rng = builder.rng;
  const salt = options.salt ?? 5;
  const phase = hashUnit(salt, 17, builder.seed) * Math.PI * 2;
  const phase2 = hashUnit(salt, 53, builder.seed) * Math.PI * 2;
  const flip = rng() < 0.42;
  const seaCells: CellRef[] = [];
  if (options.harbor) {
    // Harbor: open sea in the lower part with a gently curved quay line.
    const baseRow = 6.0 + rng() * 0.7;
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const edge = baseRow + 0.55 * Math.sin(x * 0.55 + phase) + 0.2 * Math.sin(x * 1.3 + phase2);
        if (y + 0.5 > edge) {
          builder.setCell(x, y, 'sea', { walk: false, liquid: 'water', zone: -1 });
          seaCells.push({ x, y, index: builder.index(x, y) });
        }
      }
    }
  } else {
    // A rounded sea bay enters from one bottom corner, so the coast curves
    // naturally instead of cutting straight across the land.
    const bayRadius = 5.9 + rng() * 0.8;
    const cornerX = flip ? 0 : WORLD_COLS - 1;
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const dx = (x - cornerX) * 0.9;
        const dy = WORLD_ROWS - 1 - y;
        if (dy > bayRadius + 1.6) continue;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const edge =
          bayRadius +
          0.75 * Math.sin(3 * angle + phase) +
          0.4 * Math.sin(5 * angle + phase2);
        if (dist < edge) {
          builder.setCell(x, y, 'sea', { walk: false, liquid: 'water', zone: -1 });
          seaCells.push({ x, y, index: builder.index(x, y) });
        }
      }
    }
  }
  ensureSeaCells(builder, seaCells);
  return { pierCells: [], seaCells };
}

/** Paint a sandy beach on open ground near sea water. */
function paintBeachBand(builder: MapBuilder, radius = 2): void {
  // Distance-based sand band: every shore gets a clean, contiguous beach ring
  // instead of random single cells that read as checkerboard patches.
  const dist = new Int16Array(WORLD_COLS * WORLD_ROWS).fill(-1);
  const queue: CellRef[] = [];
  const skip = new Set(['cobble', 'wood', 'path', 'cave_wall', 'cave', 'ruins', 'garden', 'swamp_water']);
  const eligible = (x: number, y: number): boolean => {
    const cell = builder.cell(x, y);
    return Boolean(
      cell &&
        cell.walk &&
        cell.liquid === 'none' &&
        cell.zone === 0 &&
        !skip.has(cell.frame),
    );
  };
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      if (!eligible(x, y)) continue;
      for (const [dx, dy] of UNDERWATER_NEIGHBORS) {
        const n = builder.cell(x + dx, y + dy);
        if (n && n.liquid === 'water') {
          dist[builder.index(x, y)] = 1;
          queue.push({ x, y, index: builder.index(x, y) });
          break;
        }
      }
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    const d = dist[cur.index];
    if (d >= radius) continue;
    for (const [dx, dy] of UNDERWATER_NEIGHBORS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!builder.inside(nx, ny) || !eligible(nx, ny)) continue;
      const ni = builder.index(nx, ny);
      if (dist[ni] !== -1) continue;
      dist[ni] = d + 1;
      queue.push({ x: nx, y: ny, index: ni });
    }
  }
  for (const spot of queue) {
    builder.setCell(spot.x, spot.y, 'beach', { walk: true, liquid: 'none', zone: 0 });
  }
}

/** Make sure a sea feature always has at least a small visible bay. */
function ensureSeaCells(builder: MapBuilder, seaCells: CellRef[]): void {
  if (seaCells.length >= 8) return;
  for (let y = WORLD_ROWS - 3; y < WORLD_ROWS; y += 1) {
    for (let x = WORLD_COLS - 4; x < WORLD_COLS; x += 1) {
      const cell = builder.cell(x, y)!;
      if (cell.liquid === 'none') {
        builder.setCell(x, y, 'sea', { walk: false, liquid: 'water', zone: -1 });
        seaCells.push({ x, y, index: builder.index(x, y) });
      }
    }
  }
}

function paintPond(
  builder: MapBuilder,
  frame: string,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  options: PaintOptions = {},
): number {
  return builder.paintBlob(cx, cy, rx, ry, frame, {
    walk: false,
    liquid: 'water',
    zone: -1,
    wobble: 0.22,
    ...options,
    filter: (cell, x, y) => cell.liquid === 'none' && cell.walk && (!options.filter || options.filter(cell, x, y)),
  });
}

function paintRiver(builder: MapBuilder, frame = 'water'): { bridgeRows: number[] } {
  const phase = builder.rng() * Math.PI * 2;
  const horizontal = builder.rng() < 0.28;
  const width = 1.12 + builder.rng() * 0.1;
  if (horizontal) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      const cy = 6 + 2.4 * Math.sin(x * 0.55 + phase);
      for (let y = 0; y < WORLD_ROWS; y += 1) {
        if (Math.abs(y + 0.5 - cy) <= width) {
          builder.setCell(x, y, frame, { walk: false, liquid: 'water', zone: -1 });
        }
      }
    }
    return { bridgeRows: [] };
  }
  const bridgeRow = 5 + Math.floor(builder.rng() * 4);
  const curve: number[] = [];
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    const cx = 10 + 1.9 * Math.sin(y * 0.42 + phase) + (y - 5.5) * 0.12;
    curve.push(cx);
    for (let x = 0; x < WORLD_COLS; x += 1) {
      if (Math.abs(x + 0.5 - cx) <= width) {
        builder.setCell(x, y, frame, { walk: false, liquid: 'water', zone: -1 });
      }
    }
  }
  // Wooden bridge across the river.
  const cx = curve[bridgeRow];
  const left = Math.max(0, Math.floor(cx - width - 0.45));
  const right = Math.min(WORLD_COLS - 1, Math.ceil(cx + width + 0.45));
  for (let x = left; x <= right; x += 1) {
    builder.setCell(x, bridgeRow, 'wood', { walk: true, liquid: 'none', zone: 0 });
  }
  return { bridgeRows: [bridgeRow] };
}

function paintPier(builder: MapBuilder, width = 2): void {
  // Find a shore cell that has open water three cells away and lay planks.
  const cells = builder.landCells({ includeWood: false });
  const shuffled = shuffle(cells, builder.rng);
  for (const cell of shuffled) {
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ] as Array<[number, number]>) {
      const near = builder.cell(cell.x + dx, cell.y + dy);
      if (!near || near.liquid === 'none') continue;
      const length = 3 + Math.floor(builder.rng() * 2);
      let lengthOk = true;
      const path: Array<[number, number]> = [];
      for (let step = 1; step <= length; step += 1) {
        for (let w = 0; w < width; w += 1) {
          const px = cell.x + dx * step + (dx === 0 ? w - Math.floor(width / 2) : 0);
          const py = cell.y + dy * step + (dy === 0 ? w - Math.floor(width / 2) : 0);
          if (!builder.inside(px, py) || px <= 0 || px >= WORLD_COLS - 1 || py <= 0 || py >= WORLD_ROWS - 1) {
            lengthOk = false;
            break;
          }
          const target = builder.cell(px, py)!;
          if (target.liquid === 'lava' || target.liquid === 'sky') {
            lengthOk = false;
            break;
          }
          path.push([px, py]);
        }
        if (!lengthOk) break;
      }
      if (!lengthOk) continue;
      for (const [px, py] of path) {
        builder.setCell(px, py, 'wood', { walk: true, liquid: 'none', zone: 0 });
      }
      return;
    }
  }
}

function addBoat(builder: MapBuilder, seaCells: CellRef[]): void {
  if (seaCells.length === 0) return;
  const rng = builder.rng;
  const candidates = shuffle(seaCells, rng);
  for (const cell of candidates) {
    if (builder.objects.some((obj) => obj.frame === 'boat' && Math.abs(obj.x - (cell.x + 0.5) * WORLD_TILE) < 95)) {
      continue;
    }
    // A boat can sit on open water; its base is not a walkable footprint.
    const cx = (cell.x + 0.5) * WORLD_TILE;
    const cy = (cell.y + 0.55) * WORLD_TILE + 8;
    const { w, h } = frameSize('boat');
    if (cx - w / 2 < 12 || cx + w / 2 > WORLD_PIXEL_WIDTH - 12) continue;
    if (cy - h < 12 || cy > WORLD_PIXEL_HEIGHT - 12) continue;
    // Keep the boat from crowding an existing object.
    let clash = false;
    for (const obj of builder.objects) {
      if (Math.abs(obj.x - cx) < 58 && Math.abs(obj.y - cy) < 36) {
        clash = true;
        break;
      }
    }
    if (clash) continue;
    builder.objects.push({ frame: 'boat', x: Math.round(cx), y: Math.round(cy) });
    return;
  }
}

function addIceFloes(builder: MapBuilder, waterCells: CellRef[], count = 4): void {
  if (waterCells.length === 0) return;
  const rng = builder.rng;
  const candidates = shuffle(waterCells, rng);
  let placed = 0;
  for (const cell of candidates) {
    if (placed >= count) break;
    const cx = (cell.x + 0.5) * WORLD_TILE;
    const cy = (cell.y + 0.55) * WORLD_TILE;
    const w = 52;
    const h = 32;
    if (cx - w / 2 < 12 || cx + w / 2 > WORLD_PIXEL_WIDTH - 12) continue;
    if (cy - h < 12 || cy > WORLD_PIXEL_HEIGHT - 12) continue;
    if (builder.objects.some((obj) => Math.abs(obj.x - cx) < 46 && Math.abs(obj.y - cy) < 30)) continue;
    builder.objects.push({ frame: 'ice_floe', x: Math.round(cx), y: Math.round(cy) });
    placed += 1;
  }
}

/* ---- Settlements and special landmarks ---------------------------------- */

const TOWN_BUILDINGS = [
  'bld_green',
  'bld_blue',
  'bld_purple',
  'bld_orange',
  'bld_glass',
  'bld_mart',
  'house_blue',
  'bld_dark',
];

function placeTown(
  builder: MapBuilder,
  zone: number,
  options: { plaza?: boolean; buildings?: number } = {},
): void {
  const rng = builder.rng;
  let zoneCells = builder.cells
    .map((cell, index) => ({ cell, index }))
    .filter(({ cell }) => cell.zone === zone && cell.walk && cell.liquid === 'none');
  if (zoneCells.length === 0) return;

  // Make a cobblestone plaza at the land centre.
  let cx = 0;
  let cy = 0;
  for (const { index } of zoneCells) {
    cx += index % WORLD_COLS;
    cy += Math.floor(index / WORLD_COLS);
  }
  cx = cx / zoneCells.length + 0.5;
  cy = cy / zoneCells.length + 0.5;
  const plazaRadiusX = 1.75 + rng() * 0.35;
  const plazaRadiusY = 1.1 + rng() * 0.25;
  if (options.plaza !== false) {
    builder.paintBlob(cx, cy, plazaRadiusX, plazaRadiusY, 'cobble', {
      walk: true,
      liquid: 'none',
      zone,
      wobble: 0.2,
      filter: (cell) => cell.liquid === 'none' && cell.walk && (cell.zone === zone || cell.zone === 0),
    });
  }
  builder.zoneBiomes[zone] = builder.zoneBiomes[zone] ?? 'town';

  const desired = options.buildings ?? 3;
  const frames = shuffle(TOWN_BUILDINGS, rng);
  let placed = 0;
  for (const frame of frames) {
    if (placed >= desired) break;
    const cells = builder
      .landCells({ zone, edgeBias: true })
      .filter((c) => c.y >= 2 && c.y <= WORLD_ROWS - 2);
    const shuffledCells = shuffle(cells, rng);
    let ok = false;
    for (const cell of shuffledCells) {
      const optionsPlace: ObjectPlacement = {
        zone,
        footprintRows: 2,
        footprintFrac: 0.6,
        maxOverlap: 0.06,
      };
      // Try left of centre, centre, right of centre for a natural street.
      for (const offset of [0, -2, 2, -4, 4]) {
        const target = cells.find((c) => Math.abs(c.x - (cell.x + offset)) <= 0 && c.y === cell.y);
        if (target && builder.placeOnCell(frame, target.x, target.y, optionsPlace)) {
          ok = true;
          placed += 1;
          break;
        }
      }
      if (ok) break;
    }
  }
  // A small flower bed, grass tufts and trees blend the village into the host land.
  placeBushes(builder, zone, 3);
  builder.scatter(FLOWERS.town ?? [], zone, 4, { noBlock: true, maxOverlap: 0.45 });
  scatterUndergrowth(builder, 'town', zone, 8);
  placeEdgeTrees(builder, 'town', zone, 3);
}

function placeGarden(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: false });
  if (cells.length === 0) return;
  let cx = 0;
  let cy = 0;
  for (const c of cells) {
    cx += c.x;
    cy += c.y;
  }
  cx = cx / cells.length + 0.5;
  cy = cy / cells.length + 0.5;
  // Stone cross paths.
  const cxi = Math.round(cx);
  const cyi = Math.round(cy);
  for (let x = Math.max(0, cxi - 2); x <= Math.min(WORLD_COLS - 1, cxi + 2); x += 1) {
    for (let w = 0; w < 1; w += 1) {
      const cell = builder.cell(x, cyi + w);
      if (cell && cell.walk && cell.liquid === 'none') builder.setCell(x, cyi + w, 'cobble', { zone });
    }
  }
  for (let y = Math.max(0, cyi - 2); y <= Math.min(WORLD_ROWS - 1, cyi + 2); y += 1) {
    const cell = builder.cell(cxi, y);
    if (cell && cell.walk && cell.liquid === 'none') builder.setCell(cxi, y, 'cobble', { zone });
  }
  // Decorative garden pads.
  for (const c of shuffle(cells, rng).slice(0, 3)) {
    builder.addDecal('garden_pad', (c.x + 0.5) * WORLD_TILE, (c.y + 0.9) * WORLD_TILE);
  }
  builder.addObject('fountain', (cxi + 0.5) * WORLD_TILE, (cyi + 1) * WORLD_TILE - 4, {
    zone,
    footprintRows: 2,
    footprintFrac: 0.7,
    maxOverlap: 0.1,
  });
  for (let i = 0; i < 5; i += 1) {
    builder.scatter(FLOWERS.garden ?? [], zone, 1, { noBlock: true, maxOverlap: 0.45 });
  }
  placeBushes(builder, zone, 4);
  placeEdgeTrees(builder, 'garden', zone, 2);
}

function placeGraveyard(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: true });
  if (cells.length === 0) return;
  // Crypt / mansion at the back of the patch.
  const backCells = cells.filter((c) => c.y <= 5);
  const mansionPlaced = builder.placeRandom(
    'grave_mansion',
    shuffle(backCells.length > 0 ? backCells : cells, rng),
    { zone, footprintRows: 2, footprintFrac: 0.75, maxOverlap: 0.06 },
  );
  if (!mansionPlaced) {
    builder.placeRandom('grave_mansion', shuffle(cells, rng), {
      zone,
      footprintRows: 2,
      footprintFrac: 0.75,
      maxOverlap: 0.06,
    });
  }
  builder.scatter(['grave_statue'], zone, 1, { zone, footprintFrac: 0.5, maxOverlap: 0.15 });
  for (let i = 0; i < 6; i += 1) {
    builder.scatter(['grave_stone_a', 'grave_stone_b'], zone, 1, {
      zone,
      footprintFrac: 0.45,
      maxOverlap: 0.25,
    });
  }
  placeEdgeTrees(builder, 'graveyard', zone, 3);
}

function placeRuins(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: true });
  if (cells.length === 0) return;
  // Ruin floor decals.
  for (let i = 0; i < 4; i += 1) {
    const c = cells[Math.floor(rng() * cells.length)];
    builder.addDecal('ruin_floor', (c.x + 0.5) * WORLD_TILE, (c.y + 0.92) * WORLD_TILE);
  }
  builder.placeRandom('ruin_arch', shuffle(cells, rng), {
    zone,
    footprintRows: 2,
    footprintFrac: 0.8,
    maxOverlap: 0.08,
  });
  builder.scatter(['pillar_ruin'], zone, 2, {
    zone,
    footprintRows: 1,
    footprintFrac: 0.45,
    maxOverlap: 0.15,
  });
  builder.scatter(['pillar_base'], zone, 2, { zone, noBlock: true, maxOverlap: 0.35 });
  builder.scatter(['crystal'], zone, 3, { zone, noBlock: true, maxOverlap: 0.3 });
  builder.scatter(FLOWERS.ruins ?? [], zone, 2, { noBlock: true, maxOverlap: 0.45 });
  scatterUndergrowth(builder, 'ruins', zone, 8);
  placeEdgeTrees(builder, 'ruins', zone, 2);
}

function placePowerplant(builder: MapBuilder, zone: number): void {
  const cells = builder.landCells({ zone, edgeBias: false });
  if (cells.length === 0) return;
  let cx = 0;
  let cy = 0;
  for (const c of cells) {
    cx += c.x;
    cy += c.y;
  }
  cx = Math.round(cx / cells.length);
  cy = Math.round(cy / cells.length);
  // A rounded concrete yard, kept small so the host ground still shows around it.
  builder.paintBlob(cx + 0.5, cy + 0.5, 2.7, 1.65, 'cobble', {
    walk: true,
    liquid: 'none',
    zone,
    wobble: 0.18,
    salt: 421,
    filter: (cell) => cell.liquid === 'none' && cell.walk,
  });
  for (let i = 0; i < 3; i += 1) {
    builder.scatter(['pylon'], zone, 1, { zone, footprintFrac: 0.45, noBlock: false, maxOverlap: 0.2 });
  }
  builder.scatter(['bld_dark', 'bld_purple', 'bld_glass'], zone, 2, {
    zone,
    footprintRows: 2,
    footprintFrac: 0.82,
    maxOverlap: 0.06,
  });
  builder.scatter(['crate'], zone, 3, { zone, noBlock: true, maxOverlap: 0.35 });
  builder.scatter(ROCKS.powerplant ?? [], zone, 3, { zone, noBlock: true, maxOverlap: 0.35 });
  scatterUndergrowth(builder, 'powerplant', zone, 6);
  placeEdgeTrees(builder, 'powerplant', zone, 1);
}

function placeVolcanic(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: false });
  if (cells.length === 0) return;
  // Main volcano near the back, with full sprite and margins inside the panel.
  const tall = shuffle(cells.filter((c) => c.y >= 4 && c.y <= 6), rng);
  const candidates = tall.length > 0 ? tall : shuffle(cells, rng);
  const placedVolcano = builder.placeRandom('volcano', candidates, {
    zone,
    footprintRows: 2,
    footprintFrac: 0.68,
    maxOverlap: 0.08,
  });
  if (!placedVolcano) {
    builder.placeRandom('volcano', shuffle(cells, rng), {
      zone,
      footprintRows: 2,
      footprintFrac: 0.68,
      maxOverlap: 0.08,
    });
  }
  // Dark crags and boulders frame the cone.
  builder.scatter(['spire_dark', 'boulder_dark'], zone, 1, {
    zone,
    footprintFrac: 0.5,
    footprintRows: 2,
    maxOverlap: 0.16,
  });
  builder.scatter(ROCKS.volcanic ?? [], zone, 6, { zone, noBlock: true, footprintFrac: 0.5, maxOverlap: 0.3 });
  builder.scatter(BIG_TREES.volcanic ?? [], zone, 1, { zone, footprintFrac: 0.38, maxOverlap: 0.22 });
  builder.scatter(SMALL_TREES.volcanic ?? [], zone, 2, { zone, footprintFrac: 0.36, maxOverlap: 0.22 });
  // Glowing ground cracks make the ash plain read as volcanic.
  const crackCells = shuffle(cells, rng).slice(0, 4);
  for (const c of crackCells) {
    builder.addDecal(rng() < 0.5 ? 'lava_crack_a' : 'lava_crack_b', (c.x + 0.5) * WORLD_TILE, (c.y + 1) * WORLD_TILE - 4);
  }
}

function placeCaveDetails(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: false });
  if (cells.length === 0) return;
  // A smooth underground pool decal (never blocky liquid cells) when space allows.
  const interior = cells.filter((c) => c.x > 2 && c.x < WORLD_COLS - 3 && c.y > 1 && c.y < WORLD_ROWS - 3);
  if (interior.length > 10) {
    const anchor = interior[Math.floor(rng() * interior.length)];
    const px = Math.max(58, Math.min(WORLD_PIXEL_WIDTH - 58, (anchor.x + 0.5) * WORLD_TILE));
    const py = Math.min(WORLD_PIXEL_HEIGHT - 28, (anchor.y + 0.82) * WORLD_TILE);
    builder.addDecal('cave_pool', px, py);
  }
  builder.scatter(['crystal'], zone, 3, { zone, noBlock: true, footprintFrac: 0.25, maxOverlap: 0.3 });
  builder.scatter(ROCKS.cave ?? [], zone, 4, {
    zone,
    footprintFrac: 0.42,
    maxOverlap: 0.24,
  });
  builder.scatter(['stalagmite'], zone, 2, {
    zone,
    footprintFrac: 0.36,
    maxOverlap: 0.22,
  });
}

function placeSkyDetails(builder: MapBuilder, zone: number): void {
  builder.scatter(['spire_gray', 'boulder_gray', 'boulder_moss_b'], zone, 2, {
    zone,
    footprintFrac: 0.46,
    footprintRows: 2,
    maxOverlap: 0.12,
  });
  placeEdgeTrees(builder, 'sky', zone, 3);
  builder.scatter(FLOWERS.sky ?? [], zone, 4, { zone, noBlock: true, maxOverlap: 0.45 });
  scatterUndergrowth(builder, 'sky', zone, 6);
  placeEdgeClouds(builder);
}

function placeEdgeClouds(builder: MapBuilder): void {
  const rng = builder.rng;
  const skyCells: CellRef[] = [];
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      if (builder.cell(x, y)!.liquid === 'sky') skyCells.push({ x, y, index: builder.index(x, y) });
    }
  }
  if (skyCells.length === 0) return;
  const clouds = ['cloud_big', 'cloud_small', 'cloud_tiny'];
  let placed = 0;
  for (let attempt = 0; attempt < 160 && placed < 11; attempt += 1) {
    const cell = skyCells[Math.floor(rng() * skyCells.length)];
    const frame = placed < 3 ? clouds[placed % 2] : clouds[Math.floor(rng() * clouds.length)];
    const size = frameSize(frame);
    let cx = (cell.x + 0.5) * WORLD_TILE + (rng() - 0.5) * 24;
    const cy = (cell.y + 0.6) * WORLD_TILE + 10;
    cx = Math.max(size.w / 2 + 24, Math.min(WORLD_PIXEL_WIDTH - size.w / 2 - 24, cx));
    if (cy - size.h < 24 || cy > WORLD_PIXEL_HEIGHT - 24) continue;
    if (builder.objects.some((o) => Math.abs(o.x - cx) < 46 && Math.abs(o.y - cy) < 28)) continue;
    // Keep the cloud in the sky part, not over a floating island.
    let overLand = false;
    const x0 = Math.floor((cx - size.w / 2) / WORLD_TILE);
    const x1 = Math.floor((cx + size.w / 2) / WORLD_TILE);
    const y0 = Math.floor((cy - size.h) / WORLD_TILE);
    const y1 = Math.floor((cy - 2) / WORLD_TILE);
    for (let row = Math.max(0, y0); row <= Math.min(WORLD_ROWS - 1, y1); row += 1) {
      for (let col = Math.max(0, x0); col <= Math.min(WORLD_COLS - 1, x1); col += 1) {
        if (builder.cell(col, row)!.liquid !== 'sky') overLand = true;
      }
    }
    if (overLand) continue;
    builder.objects.push({ frame, x: Math.round(cx), y: Math.round(cy), back: true });
    placed += 1;
  }
}

/** Soft cloud wisps drawn in front of the lower edge, so islands float in cloud. */
function placeForegroundClouds(builder: MapBuilder): void {
  const rng = builder.rng;
  const frames = ['cloud_small', 'cloud_big', 'cloud_small', 'cloud_tiny'];
  let placed = 0;
  for (let attempt = 0; attempt < 120 && placed < 4; attempt += 1) {
    const frame = frames[placed % frames.length];
    const size = frameSize(frame);
    const col = Math.floor(rng() * WORLD_COLS);
    const row = 8 + Math.floor(rng() * 3);
    const cx = Math.max(size.w / 2 + 24, Math.min(WORLD_PIXEL_WIDTH - size.w / 2 - 24, (col + 0.5) * WORLD_TILE));
    const cy = Math.min(WORLD_PIXEL_HEIGHT - 24, (row + 1) * WORLD_TILE + 6);
    if (cy - size.h < 24) continue;
    // Only over open sky, with a one-cell buffer around the sprite.
    let overLand = false;
    const x0 = Math.floor((cx - size.w / 2) / WORLD_TILE) - 1;
    const x1 = Math.floor((cx + size.w / 2 - 0.01) / WORLD_TILE) + 1;
    const y0 = Math.floor((cy - size.h) / WORLD_TILE) - 1;
    const y1 = Math.floor((cy - 1) / WORLD_TILE) + 1;
    for (let yy = Math.max(0, y0); yy <= Math.min(WORLD_ROWS - 1, y1); yy += 1) {
      for (let xx = Math.max(0, x0); xx <= Math.min(WORLD_COLS - 1, x1); xx += 1) {
        if (builder.cell(xx, yy)!.liquid !== 'sky') overLand = true;
      }
    }
    if (overLand) continue;
    if (builder.objects.some((o) => Math.abs(o.x - cx) < 70 && Math.abs(o.y - cy) < 34)) continue;
    builder.objects.push({ frame, x: Math.round(cx), y: Math.round(cy) });
    placed += 1;
  }
}

/** Soft cloud puffs placed on sky cells that touch an island rim. */
function placeIslandRimClouds(builder: MapBuilder): void {
  const rng = builder.rng;
  const rim: CellRef[] = [];
  for (let y = 1; y < WORLD_ROWS; y += 1) {
    for (let x = 1; x < WORLD_COLS - 1; x += 1) {
      const cell = builder.cell(x, y)!;
      if (cell.liquid !== 'sky') continue;
      let touchesLand = false;
      for (let dy = -1; dy <= 1 && !touchesLand; dy += 1) {
        for (let dx = -1; dx <= 1 && !touchesLand; dx += 1) {
          const n = builder.cell(x + dx, y + dy);
          if (n && n.walk && n.liquid === 'none') touchesLand = true;
        }
      }
      if (touchesLand) rim.push({ x, y, index: builder.index(x, y) });
    }
  }
  const picked = shuffle(rim, rng).slice(0, 12);
  for (const cell of picked) {
    const frames = ['cloud_tiny', 'cloud_small', 'cloud_tiny', 'cloud_small'];
    const frame = frames[Math.floor(rng() * frames.length)];
    const size = frameSize(frame);
    const cx = (cell.x + 0.5) * WORLD_TILE + (rng() - 0.5) * 10;
    const cy = (cell.y + 0.82) * WORLD_TILE;
    if (cx - size.w / 2 < 12 || cx + size.w / 2 > WORLD_PIXEL_WIDTH - 12) continue;
    if (cy - size.h < 24 || cy > WORLD_PIXEL_HEIGHT - 24) continue;
    builder.objects.push({ frame, x: Math.round(cx), y: Math.round(cy), back: true });
  }
}

/* -------------------------------------------------------------------------- */
/* Single-biome and multi-biome scene planners                                */
/* -------------------------------------------------------------------------- */

function addBiomeDecor(
  builder: MapBuilder,
  biome: string,
  zone: number,
  count: number,
  options: { skipLandmarks?: boolean } = {},
): void {
  switch (biome) {
    case 'meadow':
      placeEdgeTrees(builder, 'meadow', zone, Math.max(4, count - 1));
      placeSmallDecor(builder, 'meadow', zone, 4);
      placeBushes(builder, zone, 2);
      scatterUndergrowth(builder, 'meadow', zone, 12);
      builder.scatter(FLOWERS.meadow ?? [], zone, 3, { noBlock: true, maxOverlap: 0.45 });
      break;
    case 'forest':
      // Deep forest: dense canopy, ferns, tall grass and mushrooms on the floor.
      placeEdgeTrees(builder, 'forest', zone, Math.max(7, count + 2));
      placeSmallDecor(builder, 'forest', zone, 5);
      placeBushes(builder, zone, 5);
      scatterUndergrowth(builder, 'forest', zone, 20);
      builder.scatter(FLOWERS.forest ?? [], zone, 2, { noBlock: true, maxOverlap: 0.45 });
      break;
    case 'volcanic':
      if (!options.skipLandmarks) placeVolcanic(builder, zone);
      break;
    case 'lake':
      placeEdgeTrees(builder, 'lake', zone, 4);
      placeSmallDecor(builder, 'lake', zone, 3);
      placeBushes(builder, zone, 2);
      scatterUndergrowth(builder, 'lake', zone, 9);
      break;
    case 'coast':
      placeEdgeTrees(builder, 'coast', zone, 4);
      placeSmallDecor(builder, 'coast', zone, 3);
      scatterUndergrowth(builder, 'coast', zone, 7);
      break;
    case 'snow':
      placeEdgeTrees(builder, 'snow', zone, Math.max(4, count));
      placeSmallDecor(builder, 'snow', zone, 3);
      builder.scatter(['boulder_snow', 'boulder_snow_b', 'spire_snow'], zone, 2, {
        zone,
        footprintRows: 1,
        footprintFrac: 0.45,
        maxOverlap: 0.2,
      });
      break;
    case 'mountain':
      placeMountainTerrain(builder, zone);
      break;
    case 'cave':
      if (!options.skipLandmarks) placeCaveDetails(builder, zone);
      break;
    case 'desert':
      builder.scatter(['cactus'], zone, Math.max(3, count - 1), {
        zone,
        footprintFrac: 0.36,
        maxOverlap: 0.22,
      });
      builder.scatter(HILLS.desert ?? [], zone, 2, {
        zone,
        footprintFrac: 0.5,
        footprintRows: 2,
        maxOverlap: 0.14,
      });
      builder.scatter(['boulder_brown_b', 'boulder_pile'], zone, 4, {
        zone,
        noBlock: true,
        footprintFrac: 0.42,
        maxOverlap: 0.25,
      });
      break;
    case 'garden':
      if (!options.skipLandmarks) placeGarden(builder, zone);
      else {
        placeSmallDecor(builder, 'garden', zone, 4);
        placeBushes(builder, zone, 2);
        scatterUndergrowth(builder, 'garden', zone, 6);
      }
      break;
    case 'swamp':
      placeEdgeTrees(builder, 'swamp', zone, 4);
      placeBushes(builder, zone, 4);
      builder.scatter(ROCKS.swamp ?? [], zone, 3, { zone, noBlock: true, maxOverlap: 0.28 });
      scatterUndergrowth(builder, 'swamp', zone, 9);
      break;
    case 'graveyard':
      if (!options.skipLandmarks) placeGraveyard(builder, zone);
      scatterUndergrowth(builder, 'graveyard', zone, 5);
      break;
    case 'ruins':
      if (!options.skipLandmarks) placeRuins(builder, zone);
      else scatterUndergrowth(builder, 'ruins', zone, 5);
      break;
    case 'town':
      if (!options.skipLandmarks) placeTown(builder, zone);
      break;
    case 'harbor':
      placeHarborLand(builder, zone);
      break;
    case 'jungleRiver':
      placeEdgeTrees(builder, 'jungleRiver', zone, 5);
      placeSmallDecor(builder, 'jungleRiver', zone, 4);
      placeBushes(builder, zone, 4);
      scatterUndergrowth(builder, 'jungleRiver', zone, 14);
      break;
    case 'sky':
      if (!options.skipLandmarks) placeSkyDetails(builder, zone);
      break;
    case 'powerplant':
      if (!options.skipLandmarks) placePowerplant(builder, zone);
      break;
    default:
      break;
  }
}

function placeHarborLand(builder: MapBuilder, zone: number): void {
  const rng = builder.rng;
  const cells = builder.landCells({ zone, edgeBias: true });
  if (cells.length === 0) return;
  // Red-roofed boathouse plus warehouses on the quay at the back.
  const back = cells.filter((c) => c.y <= 4);
  const candidates = shuffle(back.length > 0 ? back : cells, rng);
  const buildings = ['bld_mart', ...shuffle(['bld_dark', 'bld_green', 'bld_glass', 'bld_blue', 'bld_purple', 'house_blue'], rng)];
  let built = 0;
  for (const frame of buildings) {
    if (built >= 3) break;
    const place = (pool: CellRef[]) => {
      for (const cell of pool) {
        if (
          builder.placeOnCell(frame, cell.x, cell.y, {
            zone,
            footprintRows: 2,
            footprintFrac: 0.72,
            maxOverlap: 0.08,
          })
        ) {
          return true;
        }
      }
      return false;
    };
    if (place(candidates) || place(shuffle(cells, rng))) built += 1;
  }
  // Lighthouse near the quay edge.
  builder.scatter(['lighthouse'], zone, 1, {
    zone,
    footprintRows: 2,
    footprintFrac: 0.5,
    maxOverlap: 0.12,
  });
  builder.scatter(['crate'], zone, 5, { zone, noBlock: true, maxOverlap: 0.35 });
  builder.scatter(['boulder_brown_b', 'boulder_gray_b'], zone, 2, { zone, noBlock: true, footprintFrac: 0.36, maxOverlap: 0.3 });
  builder.scatter(FLOWERS.coast ?? [], zone, 3, { noBlock: true, maxOverlap: 0.45 });
  placeEdgeTrees(builder, 'coast', zone, 4);
}

function buildSingleBiome(builder: MapBuilder, biome: string): void {
  const rng = builder.rng;
  builder.zoneBiomes[0] = biome;

  switch (biome) {
    case 'lake': {
      builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
      const cx = 10 + (rng() - 0.5) * 3;
      const cy = 6.2 + (rng() - 0.5) * 1.2;
      paintPond(builder, 'water', cx, cy, 4.6 + rng() * 1.2, 3.0 + rng() * 0.7, { salt: 3 });
      applyShores(builder);
      addBiomeDecor(builder, 'lake', 0, 4);
      break;
    }
    case 'coast': {
      builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
      const sea = paintSeaInLandMap(builder, { coast: true, salt: 11 });
      // A clean sandy beach ring along the whole shoreline.
      paintBeachBand(builder, 2);
      applyShores(builder);
      paintPier(builder, 2);
      addBoat(builder, sea.seaCells);
      builder.scatter(FLOWERS.coast ?? [], 0, 3, { noBlock: true, maxOverlap: 0.45 });
      builder.scatter(ROCKS.coast ?? [], 0, 3, { noBlock: true, maxOverlap: 0.3 });
      placeEdgeTrees(builder, 'coast', 0, 4);
      break;
    }
    case 'harbor': {
      builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
      const sea = paintSeaInLandMap(builder, { harbor: true, salt: 23 });
      builder.paintBlob(10, 2.7, 6.4, 2.8, 'cobble', {
        walk: true,
        liquid: 'none',
        zone: 0,
        wobble: 0.22,
        salt: 311,
        filter: (cell) => cell.liquid === 'none' && cell.walk && cell.frame === 'grass',
      });
      paintPier(builder, 3);
      paintPier(builder, 2);
      paintBeachBand(builder, 1);
      applyShores(builder);
      addBoat(builder, sea.seaCells);
      addBoat(builder, sea.seaCells);
      placeHarborLand(builder, 0);
      break;
    }
    case 'swamp': {
      builder.fill('swamp', { zone: 0, walk: true, liquid: 'none' });
      paintPond(builder, 'swamp_water', 5.5 + rng() * 2, 4.8 + rng(), 3.3, 2.1, { salt: 31 });
      paintPond(builder, 'swamp_water', 14 + rng() * 2, 7.6 + rng(), 3.6, 2.2, { salt: 37 });
      paintPond(builder, 'swamp_water', 9 + rng() * 2, 9.5, 2.2, 1.4, { salt: 41 });
      applyShores(builder);
      addBiomeDecor(builder, 'swamp', 0, 5);
      break;
    }
    case 'jungleRiver': {
      builder.fill('forest', { zone: 0, walk: true, liquid: 'none' });
      paintRiver(builder, 'water');
      applyShores(builder);
      addBiomeDecor(builder, 'jungleRiver', 0, 5);
      break;
    }
    case 'sky': {
      builder.fill('sky', { zone: -1, walk: false, liquid: 'sky' });
      // A floating oval island in a soft cloud sea, with open sky above it.
      const shift = Math.round((rng() - 0.5) * 1.2);
      paintOvalIsland(builder, 10 + shift * 0.5, 3, [4, 6, 8, 10, 8, 6, 4], 'grass', 0);
      // A small second islet on some seeds.
      if (rng() < 0.75) {
        const side = rng() < 0.5 ? 3.5 : 16.5;
        paintOvalIsland(builder, side, 2, [2, 4, 2], 'grass', 0);
      }
      // A cloud-colored shore band and soft puffs make the island float in cloud.
      applyShores(builder, true);
      placeEdgeClouds(builder);
      placeIslandRimClouds(builder);
      placeSkyDetails(builder, 0);
      placeForegroundClouds(builder);
      break;
    }
    case 'cave': {
      builder.fill('cave', { zone: 0, walk: true, liquid: 'none' });
      // Rock walls frame the top and bottom of the cavern.
      for (let x = 0; x < WORLD_COLS; x += 1) {
        builder.setCell(x, 0, 'cave_wall', { zone: 0, walk: false, liquid: 'none' });
        builder.setCell(x, WORLD_ROWS - 1, 'cave_wall', { zone: 0, walk: false, liquid: 'none' });
        if (x < 2 || x > WORLD_COLS - 3) {
          builder.setCell(x, 1, 'cave_wall', { zone: 0, walk: false, liquid: 'none' });
          builder.setCell(x, WORLD_ROWS - 2, 'cave_wall', { zone: 0, walk: false, liquid: 'none' });
        }
      }
      applyShores(builder);
      placeCaveDetails(builder, 0);
      break;
    }
    case 'volcanic': {
      builder.fill('volcanic', { zone: 0, walk: true, liquid: 'none' });
      // Smooth lava pools (decal sprites with dark rock rims, not square liquid cells).
      const poolSpots = shuffle(
        builder.landCells({ zone: 0, edgeBias: false }).filter((c) => c.y >= 8 && c.x >= 3 && c.x <= 16),
        rng,
      ).slice(0, 3);
      poolSpots.forEach((cell, index) => {
        const frames = ['lava_pool_a', 'lava_pool_b', 'lava_pool_b'];
        const frame = frames[index % frames.length];
        const size = frameSize(frame);
        const px = Math.max(size.w / 2 + 10, Math.min(WORLD_PIXEL_WIDTH - size.w / 2 - 10, (cell.x + 0.5) * WORLD_TILE));
        const py = Math.min(WORLD_PIXEL_HEIGHT - 18, (cell.y + 0.88) * WORLD_TILE);
        builder.addDecal(frame, px, py);
      });
      applyShores(builder);
      placeVolcanic(builder, 0);
      break;
    }
    case 'snow': {
      builder.fill('snow', { zone: 0, walk: true, liquid: 'none' });
      // Frozen pond.
      if (rng() < 0.8) {
        builder.paintBlob(12.8 + rng() * 2.4, 8.8 + rng() * 0.8, 3.1, 1.7, 'ice', {
          walk: true,
          liquid: 'none',
          zone: 0,
          wobble: 0.2,
          salt: 71,
        });
      }
      addBiomeDecor(builder, 'snow', 0, 6);
      break;
    }
    case 'desert': {
      builder.fill('desert', { zone: 0, walk: true, liquid: 'none' });
      if (rng() < 0.45) {
        paintPond(builder, 'water', 15 + rng() * 2, 4.6 + rng(), 2.0, 1.4, { salt: 73 });
        applyShores(builder);
      }
      addBiomeDecor(builder, 'desert', 0, 5);
      break;
    }
    case 'mountain': {
      builder.fill('mountain', { zone: 0, walk: true, liquid: 'none' });
      addBiomeDecor(builder, 'mountain', 0, 6);
      break;
    }
    case 'meadow': {
      builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
      // A continuous winding dirt lane (vertical steps are filled so no gaps appear).
      const phase = rng() * Math.PI * 2;
      let prevY: number | null = null;
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const y = Math.round(6 + 2.0 * Math.sin(x * 0.42 + phase));
        if (prevY !== null && x > 1 && x < WORLD_COLS - 2) {
          const y0 = Math.min(prevY, y);
          const y1 = Math.max(prevY, y);
          for (let yy = y0; yy <= y1; yy += 1) {
            if (yy <= 0 || yy >= WORLD_ROWS - 1) continue;
            const cell = builder.cell(x, yy);
            if (cell && cell.walk) builder.setCell(x, yy, 'path', { walk: true, liquid: 'none', zone: 0 });
          }
        }
        prevY = y;
      }
      if (rng() < 0.5) {
        paintPond(builder, 'water', 5 + rng() * 10, 3.6 + rng() * 2, 2.2, 1.4, { salt: 83 });
        applyShores(builder);
      }
      addBiomeDecor(builder, 'meadow', 0, 4);
      break;
    }
    case 'forest': {
      builder.fill('forest', { zone: 0, walk: true, liquid: 'none' });
      if (rng() < 0.4) {
        paintPond(builder, 'water', 5 + rng() * 10, 4 + rng() * 5, 2.4, 1.5, { salt: 87 });
        applyShores(builder);
      }
      addBiomeDecor(builder, 'forest', 0, 6);
      break;
    }
    case 'garden': {
      builder.fill('garden', { zone: 0, walk: true, liquid: 'none' });
      placeGarden(builder, 0);
      break;
    }
    case 'graveyard': {
      builder.fill('graveyard', { zone: 0, walk: true, liquid: 'none' });
      // Stone path toward the crypt.
      const col = 9 + Math.floor(rng() * 3);
      for (let y = 3; y < WORLD_ROWS - 1; y += 1) {
        const cell = builder.cell(col, y);
        if (cell && cell.walk) builder.setCell(col, y, 'cobble', { zone: 0 });
      }
      placeGraveyard(builder, 0);
      break;
    }
    case 'ruins': {
      builder.fill('ruins', { zone: 0, walk: true, liquid: 'none' });
      placeRuins(builder, 0);
      break;
    }
    case 'town': {
      builder.fill('town', { zone: 0, walk: true, liquid: 'none' });
      placeTown(builder, 0, { buildings: 3 + (rng() < 0.5 ? 1 : 0) });
      break;
    }
    case 'powerplant': {
      builder.fill('powerplant', { zone: 0, walk: true, liquid: 'none' });
      placePowerplant(builder, 0);
      break;
    }
    default:
      builder.fill(groundFrame(biome), { zone: 0, walk: true, liquid: 'none' });
      addBiomeDecor(builder, biome, 0, 4);
      break;
  }
}

/* ---- Mixed biome scenes ------------------------------------------------- */

/** Paint a clean symmetric oval island from per-row widths (smooth tile outline). */
function paintOvalIsland(
  builder: MapBuilder,
  centerCol: number,
  startRow: number,
  widths: number[],
  frame: string,
  zone: number,
): void {
  widths.forEach((width, i) => {
    const y = startRow + i;
    if (y < 0 || y >= WORLD_ROWS) return;
    const left = Math.round(centerCol - width / 2);
    for (let x = left; x < left + width; x += 1) {
      if (builder.inside(x, y)) builder.setCell(x, y, frame, { walk: true, liquid: 'none', zone });
    }
  });
}

function buildSkyScene(builder: MapBuilder, biomes: string[]): void {
  const rng = builder.rng;
  builder.zoneBiomes.splice(0, builder.zoneBiomes.length);
  builder.fill('sky', { zone: -1, walk: false, liquid: 'sky' });
  // Floating islands: the main biome gets the big foreground island, the others get islets.
  const landBiomes = biomes.filter((biome) => biome !== 'sky');
  const primary = landBiomes[0] ?? 'sky';
  const secondary = landBiomes.slice(1).find((biome) => biome !== primary) ?? null;
  const addOvalIsland = (
    biome: string,
    centerCol: number,
    startRow: number,
    widths: number[],
  ): number => {
    const zone = builder.zoneBiomes.length;
    builder.zoneBiomes.push(biome);
    paintOvalIsland(
      builder,
      centerCol,
      startRow,
      widths,
      biome === 'sky' ? 'grass' : groundFrame(biome),
      zone,
    );
    return zone;
  };
  const shift = Math.round((rng() - 0.5) * 1.2);
  const mainZone = addOvalIsland(primary, 10 + shift * 0.5, 3, [4, 6, 8, 10, 8, 6, 4]);
  let secondZone: number | null = null;
  if (secondary) {
    secondZone = addOvalIsland(secondary, 16.5, 2, [2, 4, 2]);
  } else if (rng() < 0.7) {
    // A tiny cloud-side islet gives the sky depth even for single-biome families.
    secondZone = addOvalIsland(primary, rng() < 0.5 ? 3.5 : 16.5, 2, [2, 4, 2]);
  }
  // Cloud-colored rim around each island, then soft cloud puffs.
  applyShores(builder, true);
  placeIslandRimClouds(builder);
  if (primary === 'sky') {
    placeSkyDetails(builder, mainZone);
  } else {
    addBiomeDecor(builder, primary, mainZone, 4);
  }
  if (secondary && secondZone !== null) {
    addBiomeDecor(builder, secondary, secondZone, 2);
  }
  placeEdgeClouds(builder);
  placeForegroundClouds(builder);
}

function buildStraitScene(builder: MapBuilder, biomes: string[]): void {
  const rng = builder.rng;
  let foreground = biomes.find((biome) => isWildBiome(biome)) ?? biomes[0];
  let island = biomes.find((biome) => isWildBiome(biome) && biome !== foreground) ?? foreground;
  const overlays = biomes.filter((biome) => biome !== foreground && biome !== island && !isWaterBiome(biome));
  const waterBiomes = biomes.filter(isWaterBiome);
  // The classic snow shore + sea + volcano island scene.
  if (biomes.includes('snow') && biomes.includes('volcanic')) {
    foreground = 'snow';
    island = 'volcanic';
  }
  const remainingWild = biomes.filter(
    (biome) => isWildBiome(biome) && biome !== foreground && biome !== island,
  );
  const extraIsletBiome = remainingWild[0] ?? null;
  let isletPainted = false;

  builder.zoneBiomes.splice(0, builder.zoneBiomes.length, foreground, island);

  const phase = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;
  // Open sea everywhere first.
  builder.fill('sea', { zone: -1, walk: false, liquid: 'water' });

  const paintEllipse = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    wobble: number,
    seedPhase: number,
    seedPhase2: number,
    frame: string,
    zone: number,
  ) => {
    for (let y = 0; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < WORLD_COLS; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        const d = dx * dx + dy * dy;
        const angle = Math.atan2(dy, dx);
        const edge =
          1 +
          wobble * 0.5 * Math.sin(3 * angle + seedPhase) +
          wobble * 0.28 * Math.sin(5 * angle + seedPhase2);
        if (d <= edge * edge) builder.setCell(x, y, frame, { walk: true, liquid: 'none', zone });
      }
    }
  };

  // Foreground land: one smooth, broad snowy shore in the lower-left.
  const fgCx = 4.8 + rng() * 0.9;
  const fgCy = 9.15 + rng() * 0.35;
  const fgRx = 6.9 + rng() * 0.7;
  const fgRy = 4.15 + rng() * 0.35;
  paintEllipse(fgCx, fgCy, fgRx, fgRy, 0.24, phase, phase2, groundFrame(foreground), 0);

  // Far island across the water, upper-right: one smooth rounded volcanic island.
  // A clean oval island: [4,6,8,8,6,4] cells across six rows, comfortably
  // inside the panel and large enough for the complete volcano sprite.
  paintOvalIsland(builder, 14.5, 1, [4, 6, 8, 8, 6, 4], groundFrame(island), 1);

  // Safety net: both lands always exist.
  let zone0Count = 0;
  let zone1Count = 0;
  for (const cell of builder.cells) {
    if (cell.walk && cell.zone === 0) zone0Count += 1;
    if (cell.walk && cell.zone === 1) zone1Count += 1;
  }
  if (zone0Count < 12) {
    for (let y = 8; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < 6; x += 1) builder.setCell(x, y, groundFrame(foreground), { walk: true, liquid: 'none', zone: 0 });
    }
  }
  if (zone1Count < 6) {
    for (let y = 1; y <= 4; y += 1) {
      for (let x = 16; x < 20; x += 1) builder.setCell(x, y, groundFrame(island), { walk: true, liquid: 'none', zone: 1 });
    }
  }
  // Keep at least one cell of open water between the two lands.
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      const cell = builder.cell(x, y)!;
      if (!cell.walk || cell.zone !== 0) continue;
      for (const [dx, dy] of UNDERWATER_NEIGHBORS) {
        const n = builder.cell(x + dx, y + dy);
        if (n && n.zone === 1 && n.walk && n.liquid === 'none') {
          builder.setCell(x, y, 'sea', { walk: false, liquid: 'water', zone: -1 });
        }
      }
    }
  }

  // A small rock islet in the channel adds depth.
  const isletBiomeForPaint = extraIsletBiome ?? (rng() < 0.5 ? island : foreground);
  const isletZone = 2;
  if (rng() < 0.72) {
    builder.zoneBiomes[isletZone] = isletBiomeForPaint;
    const before = builder.landCells({ zone: isletZone }).length;
    paintOvalIsland(builder, 7.0, 1, [2, 4, 2], groundFrame(isletBiomeForPaint), isletZone);
    isletPainted = builder.landCells({ zone: isletZone }).length > before;
    if (!isletPainted) builder.zoneBiomes.splice(isletZone, 1);
  }

  // Apply shore bands (snow shore, ash shore, etc.) before placing objects.
  applyShores(builder);

  // Overlays like town or graveyard sit on the foreground land and blend into its ground.
  for (let index = 0; index < overlays.length; index += 1) {
    const overlayBiome = overlays[index];
    const patchZone = builder.zoneBiomes.length;
    builder.zoneBiomes.push(overlayBiome);
    const cells = builder.landCells({ zone: 0, edgeBias: false }).filter((c) => c.y >= 2 && c.y <= WORLD_ROWS - 3);
    if (cells.length === 0) continue;
    const anchor = cells[Math.floor(rng() * cells.length)];
    const patchFrame = PATCH_GROUND[overlayBiome] ?? groundFrame(overlayBiome);
    const keepGround = overlayBiome === 'town' || overlayBiome === 'powerplant';
    const overlayRx = keepGround ? 4.2 : isOverlayBiome(overlayBiome) ? 2.8 : 3.0;
    const overlayRy = keepGround ? 2.7 : isOverlayBiome(overlayBiome) ? 1.8 : 1.9;
    builder.paintBlob(anchor.x + 0.5, anchor.y + 0.5, overlayRx, overlayRy, keepGround ? '' : patchFrame, {
      walk: true,
      liquid: 'none',
      zone: patchZone,
      wobble: 0.22,
      salt: 150 + index,
      filter: (cell) =>
        cell.walk &&
        cell.liquid === 'none' &&
        cell.zone === 0 &&
        cell.frame !== 'wood' &&
        cell.frame !== 'cobble',
    });
    addBiomeDecor(builder, overlayBiome, patchZone, 2, { skipLandmarks: false });
    applyShores(builder);
  }

  // Foreground decor.
  if (foreground === 'snow') {
    placeEdgeTrees(builder, 'snow', 0, 4);
    placeSmallDecor(builder, 'snow', 0, 4);
    builder.scatter(['boulder_snow', 'boulder_snow_b', 'spire_snow'], 0, 3, {
      zone: 0,
      noBlock: true,
      footprintFrac: 0.5,
      footprintRows: 1,
      maxOverlap: 0.22,
    });
  } else {
    addBiomeDecor(builder, foreground, 0, 4);
  }

  // Volcanic island: explicit complete volcano, lava cracks, charred trees and dark rocks.
  if (island === 'volcanic') {
    const candidates = builder
      .landCells({ zone: 1 })
      .filter((c) => c.y >= 4 && c.y <= 6)
      .sort((a, b) => Math.abs(a.x - 14) + Math.abs(a.y - 5) - (Math.abs(b.x - 14) + Math.abs(b.y - 5)));
    let volcanoCell: CellRef | null = null;
    for (const cell of candidates) {
      if (
        builder.placeOnCell('volcano', cell.x, cell.y, {
          zone: 1,
          footprintRows: 2,
          footprintFrac: 0.58,
          maxOverlap: 0.04,
        })
      ) {
        volcanoCell = cell;
        break;
      }
    }
    if (!volcanoCell) {
      builder.placeRandom('volcano', builder.landCells({ zone: 1 }), {
        zone: 1,
        footprintRows: 2,
        footprintFrac: 0.58,
        maxOverlap: 0.06,
      });
    } else {
      const vx = (volcanoCell.x + 0.5) * WORLD_TILE;
      const vy = (volcanoCell.y + 1) * WORLD_TILE - 2;
      builder.addDecal('lava_crack_a', Math.max(22, Math.min(WORLD_PIXEL_WIDTH - 22, vx - 50)), vy + 4);
      builder.addDecal('lava_crack_b', Math.max(22, Math.min(WORLD_PIXEL_WIDTH - 22, vx + 52)), vy + 2);
    }
    builder.scatter(ROCKS.volcanic ?? [], 1, 4, {
      zone: 1,
      footprintFrac: 0.5,
      maxOverlap: 0.24,
      noBlock: true,
    });
    builder.scatter(BIG_TREES.volcanic ?? [], 1, 1, { zone: 1, footprintFrac: 0.34, maxOverlap: 0.2 });
    builder.scatter(SMALL_TREES.volcanic ?? [], 1, 2, { zone: 1, footprintFrac: 0.34, maxOverlap: 0.2 });
    builder.scatter(['spire_dark'], 1, 1, {
      zone: 1,
      footprintFrac: 0.42,
      footprintRows: 2,
      maxOverlap: 0.12,
    });
  } else {
    addBiomeDecor(builder, island, 1, 2);
  }

  // Islet decor.
  if (isletPainted) {
    builder.scatter(ROCKS[isletBiomeForPaint] ?? ['boulder_moss_b'], isletZone, 2, {
      zone: isletZone,
      noBlock: true,
      footprintFrac: 0.3,
      maxOverlap: 0.3,
    });
    placeEdgeTrees(builder, isletBiomeForPaint, isletZone, 1);
  }

  // Sea life, ice floes near snowy shores, docks and boats.
  const seaCells: CellRef[] = [];
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      if (builder.cell(x, y)!.liquid === 'water') seaCells.push({ x, y, index: builder.index(x, y) });
    }
  }
  if (foreground === 'snow' || island === 'snow') {
    addIceFloes(builder, seaCells, 5);
  }
  if (biomes.includes('coast') || biomes.includes('harbor') || waterBiomes.length > 0) {
    addBoat(builder, seaCells);
    addBoat(builder, seaCells);
  }
  if (biomes.includes('harbor')) {
    paintPier(builder, 2);
    builder.scatter(['lighthouse'], 0, 1, { zone: 0, footprintRows: 2, footprintFrac: 0.5, maxOverlap: 0.15 });
    builder.scatter(['crate'], 0, 3, { zone: 0, noBlock: true, maxOverlap: 0.35 });
  } else if (biomes.includes('coast')) {
    paintPier(builder, 2);
  }
}

function buildLandScene(builder: MapBuilder, biomes: string[]): void {
  const rng = builder.rng;
  const wilds = biomes.filter(isWildBiome);
  let host: string;
  if (wilds.length === 1) {
    host = wilds[0];
  } else {
    host = biomes.find((biome) => !isWaterBiome(biome)) ?? biomes[0];
  }
  const others = biomes.filter((biome) => biome !== host);
  builder.zoneBiomes.splice(0, builder.zoneBiomes.length, host);
  builder.fill(groundFrame(host), { zone: 0, walk: true, liquid: 'none' });

  // Host-specific base features.
  if (host === 'town') {
    builder.fill('town', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'garden') {
    builder.fill('garden', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'harbor') {
    builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'ruins') {
    builder.fill('ruins', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'graveyard') {
    builder.fill('graveyard', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'powerplant') {
    builder.fill('powerplant', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'volcanic') {
    builder.fill('volcanic', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'cave') {
    builder.fill('cave', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'snow') {
    builder.fill('snow', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'desert') {
    builder.fill('desert', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'mountain') {
    builder.fill('mountain', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'lake') {
    builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'coast') {
    builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'jungleRiver') {
    builder.fill('forest', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'swamp') {
    builder.fill('swamp', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'forest') {
    builder.fill('forest', { zone: 0, walk: true, liquid: 'none' });
  } else if (host === 'meadow') {
    builder.fill('grass', { zone: 0, walk: true, liquid: 'none' });
  }

  const seaBiome = biomes.includes('coast') || biomes.includes('harbor') || host === 'coast' || host === 'harbor';
  const riverBiome = biomes.includes('jungleRiver') || host === 'jungleRiver';
  const lakeBiome = biomes.includes('lake') || host === 'lake';
  const swampBiome = biomes.includes('swamp') || host === 'swamp';
  const hasHarbor = biomes.includes('harbor') || host === 'harbor';
  const hasCoast = biomes.includes('coast') || host === 'coast';

  const seaResult: { seaCells: CellRef[] } = { seaCells: [] };
  if (seaBiome) {
    const sea = paintSeaInLandMap(builder, { harbor: hasHarbor, coast: hasCoast, salt: 201 });
    seaResult.seaCells = sea.seaCells;
  }
  if (host === 'harbor') {
    builder.paintBlob(10, 2.7, 6.4, 2.8, 'cobble', {
      walk: true,
      liquid: 'none',
      zone: 0,
      wobble: 0.22,
      salt: 311,
      filter: (cell) => cell.liquid === 'none' && cell.walk && cell.frame === 'grass',
    });
    paintBeachBand(builder, 1);
  }

  if (riverBiome) {
    paintRiver(builder, 'water');
  }
  if (lakeBiome) {
    const lakeCx = 6.2 + rng() * 8.4;
    const lakeCy = 4.4 + rng() * 3.4;
    const rx = host === 'lake' || (seaBiome === false && riverBiome === false) ? 3.8 + rng() * 0.7 : 2.6 + rng() * 0.5;
    const ry = host === 'lake' || (seaBiome === false && riverBiome === false) ? 2.4 + rng() * 0.5 : 1.8 + rng() * 0.4;
    paintPond(builder, 'water', lakeCx, lakeCy, rx, ry, {
      salt: 211,
      filter: (cell) => cell.liquid === 'none' && cell.walk,
    });
  }
  if (swampBiome) {
    // Swamp pools: one big pool at a seeded spot plus a smaller side pool.
    const poolCount = host === 'swamp' && !seaBiome ? 3 : 2;
    for (let index = 0; index < poolCount; index += 1) {
      const candidates = builder.landCells({ zone: 0, edgeBias: false });
      if (candidates.length === 0) break;
      const anchor = candidates[Math.floor(rng() * candidates.length)];
      const frame = 'swamp_water';
      const poolRadiusX = 2.2 + rng() * 0.8;
      const poolRadiusY = 1.3 + rng() * 0.4;
      builder.paintBlob(anchor.x + 0.5, anchor.y + 0.5, poolRadiusX, poolRadiusY, frame, {
        walk: false,
        liquid: 'water',
        zone: -1,
        wobble: 0.22,
        salt: 220 + index,
        filter: (cell) => cell.liquid === 'none' && cell.walk,
      });
      // Murky ground around the pool on non-swamp hosts.
      if (host !== 'swamp') {
        builder.paintBlob(anchor.x + 0.5, anchor.y + 0.5, poolRadiusX + 1.3, poolRadiusY + 1.0, 'swamp', {
          walk: true,
          liquid: 'none',
          zone: 0,
          wobble: 0.22,
          salt: 226 + index,
          filter: (cell) => cell.liquid === 'none' && cell.walk && cell.frame !== 'cobble' && cell.frame !== 'wood',
        });
      }
    }
  }

  if (hasHarbor || hasCoast) {
    paintPier(builder, hasHarbor ? 3 : 2);
  }
  // A clean sandy beach band makes coastal scenes read as a real shore.
  if (hasCoast && !hasHarbor && !['graveyard', 'ruins', 'town', 'powerplant', 'garden'].includes(host)) {
    paintBeachBand(builder, 1);
  }

  applyShores(builder);

  // Overlay patches for every non-host land biome (settlements and extra wild lands).
  const overlayZones: Array<{ biome: string; zone: number; anchor: CellRef | null }> = [];
  for (let index = 0; index < others.length; index += 1) {
    const biome = others[index];
    if (biome === 'sky' || isWaterBiome(biome)) continue;
    const patchZone = builder.zoneBiomes.length;
    builder.zoneBiomes.push(biome);
    const land = builder.landCells({ zone: 0, edgeBias: false });
    if (land.length === 0) {
      overlayZones.push({ biome, zone: patchZone, anchor: null });
      continue;
    }
    const patchFrame = PATCH_GROUND[biome] ?? groundFrame(biome);
    const radiusX = biome === 'town' ? 5.6 + rng() * 0.6 : biome === 'powerplant' ? 4.2 + rng() * 0.5 : isOverlayBiome(biome) ? 3.4 + rng() * 0.6 : 3.6 + rng() * 0.6;
    const radiusY = biome === 'town' ? 3.3 + rng() * 0.4 : biome === 'powerplant' ? 2.7 + rng() * 0.4 : isOverlayBiome(biome) ? 2.2 + rng() * 0.5 : 2.4 + rng() * 0.5;
    // Choose a patch anchor that keeps the rounded clearing inside the map and,
    // when possible, away from the sea so beaches stay open.
    const minX = Math.min(Math.ceil(radiusX), 8);
    const minY = Math.min(Math.ceil(radiusY), 5);
    const inner = land.filter(
      (c) => c.x >= minX && c.x <= WORLD_COLS - 1 - minX && c.y >= minY && c.y <= WORLD_ROWS - 1 - minY,
    );
    const awayFromWater = (c: CellRef) => {
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const n = builder.cell(c.x + dx, c.y + dy);
          if (n && n.liquid !== 'none') return false;
        }
      }
      return true;
    };
    const open = inner.filter(awayFromWater);
    const fallback = land.filter((c) => c.x >= 3 && c.x <= WORLD_COLS - 4 && c.y >= 2 && c.y <= WORLD_ROWS - 3);
    const anchorPool = open.length > 0 ? open : inner.length > 0 ? inner : fallback.length > 0 ? fallback : land;
    const anchor = anchorPool[Math.floor(rng() * anchorPool.length)];
    const blendOnly = biome === 'town' || biome === 'powerplant';
    const patchRx = biome === 'town' ? 4.4 : biome === 'powerplant' ? 3.3 : isOverlayBiome(biome) ? radiusX * 0.82 : radiusX * 0.92;
    const patchRy = biome === 'town' ? 2.8 : biome === 'powerplant' ? 2.2 : isOverlayBiome(biome) ? radiusY * 0.84 : radiusY * 0.92;
    // Towns and power plants keep the host ground; only their small pads use stone.
    // Garden and wild overlays use a smaller rounded patch so the host still frames them.
    const painted = builder.paintBlob(
      anchor.x + 0.5,
      anchor.y + 0.5,
      patchRx,
      patchRy,
      blendOnly ? '' : patchFrame,
      {
        walk: true,
        liquid: 'none',
        zone: patchZone,
        wobble: 0.24,
        salt: 240 + index,
        filter: (cell) =>
          cell.liquid === 'none' && cell.walk && cell.zone === 0 && cell.frame !== 'wood' && cell.frame !== 'cobble',
      },
    );
    if (painted === 0) {
      // Fallback tiny patch on any open cell.
      for (const c of shuffle(land, rng).slice(0, 4)) {
        builder.setCell(c.x, c.y, patchFrame, { walk: true, liquid: 'none', zone: patchZone });
      }
    }
    overlayZones.push({ biome, zone: patchZone, anchor });
    // Recompute shores after patching.
    applyShores(builder);
  }

  // Overlay landmarks and buildings first, so trees and flowers fill around them.
  for (const entry of overlayZones) {
    const { biome, zone } = entry;
    let zoneCells = builder.landCells({ zone });
    if (zoneCells.length < 4) {
      // If the patch was tiny, place objects using the host zone cells.
      zoneCells = builder.landCells({ zone: 0 });
    }
    switch (biome) {
      case 'town':
        placeTown(builder, zone, { buildings: 2, plaza: true });
        break;
      case 'garden':
        placeGarden(builder, zone);
        break;
      case 'graveyard':
        placeGraveyard(builder, zone);
        break;
      case 'ruins':
        placeRuins(builder, zone);
        break;
      case 'powerplant':
        placePowerplant(builder, zone);
        break;
      case 'cave':
        placeCaveDetails(builder, zone);
        break;
      case 'snow':
        placeEdgeTrees(builder, 'snow', zone, 3);
        builder.scatter(['boulder_snow', 'boulder_snow_b', 'spire_snow'], zone, 3, { zone, noBlock: true, footprintFrac: 0.42, footprintRows: 1, maxOverlap: 0.22 });
        break;
      case 'volcanic':
        placeVolcanic(builder, zone);
        break;
      case 'desert':
        builder.scatter(['cactus'], zone, 2, { zone, noBlock: true, maxOverlap: 0.3 });
        break;
      case 'coast':
        builder.scatter(FLOWERS.coast ?? [], zone, 2, { noBlock: true, maxOverlap: 0.45 });
        break;
      case 'harbor':
        builder.scatter(['crate'], zone, 2, { zone, noBlock: true, maxOverlap: 0.35 });
        break;
      case 'swamp':
        placeEdgeTrees(builder, 'swamp', zone, 3);
        placeBushes(builder, zone, 3);
        builder.scatter(ROCKS.swamp ?? [], zone, 2, { zone, noBlock: true, maxOverlap: 0.3 });
        break;
      default:
        addBiomeDecor(builder, biome, zone, 2, { skipLandmarks: true });
        break;
    }
  }

  // Host objects fill the open ground around overlay landmarks.
  addBiomeDecor(builder, host, 0, 4);
  if (host === 'coast') {
    addBoat(builder, seaResult.seaCells);
    builder.scatter(FLOWERS.coast ?? [], 0, 3, { noBlock: true, maxOverlap: 0.45 });
    builder.scatter(ROCKS.coast ?? [], 0, 3, { noBlock: true, maxOverlap: 0.3 });
    placeEdgeTrees(builder, 'coast', 0, 3);
  }
  if (host === 'harbor') {
    addBoat(builder, seaResult.seaCells);
    addBoat(builder, seaResult.seaCells);
  }
  if (host === 'lake') {
    placeEdgeTrees(builder, 'lake', 0, 4);
    placeSmallDecor(builder, 'lake', 0, 4);
    placeBushes(builder, 0, 2);
  }
  if (host === 'cave') {
    // A couple of cave walls at the top for atmosphere.
    for (let x = 0; x < WORLD_COLS; x += 1) {
      if (rng() < 0.6) builder.setCell(x, 0, 'cave_wall', { zone: 0, walk: false, liquid: 'none' });
    }
  }
  if (swampBiome && host !== 'swamp') {
    placeEdgeTrees(builder, 'swamp', 0, 3);
    placeBushes(builder, 0, 3);
    builder.scatter(ROCKS.swamp ?? [], 0, 2, { noBlock: true, maxOverlap: 0.3 });
  }

  // Extra boats and docks for any water biome.
  if (seaBiome && !hasHarbor) {
    addBoat(builder, seaResult.seaCells);
  }
  if (biomes.includes('coast') || biomes.includes('harbor')) {
    addBoat(builder, seaResult.seaCells);
  }
  if (host === 'jungleRiver' || biomes.includes('jungleRiver')) {
    placeEdgeTrees(builder, 'jungleRiver', 0, 4);
    placeBushes(builder, 0, 3);
  }
}

/* -------------------------------------------------------------------------- */
/* Public scene planner and renderer                                          */
/* -------------------------------------------------------------------------- */

export function buildSpriteWorldPlan(biomes: string[], seed: number): SpriteWorldPlan {
  const cleanBiomes: string[] = [];
  for (const biome of biomes) {
    if (biome && !cleanBiomes.includes(biome)) cleanBiomes.push(biome);
  }
  const list = cleanBiomes.length > 0 ? cleanBiomes.slice(0, 3) : ['meadow'];
  const hasSky = list.includes('sky');
  const wildCount = list.filter(isWildBiome).length;

  // Zone descriptors are stored on the builder; each planner fills its own list.
  const builder = new MapBuilder(seed, list);

  if (hasSky && list.length > 1) {
    buildSkyScene(builder, list);
  } else if (list.length === 1) {
    buildSingleBiome(builder, list[0]);
  } else if (wildCount >= 2) {
    buildStraitScene(builder, list);
  } else {
    buildLandScene(builder, list);
  }
  // Extra guard: no unseeded grid can be all liquid.
  let walkable = 0;
  for (const cell of builder.cells) if (cell.walk && cell.liquid === 'none') walkable += 1;
  if (walkable < 8) {
    for (let y = 7; y < WORLD_ROWS; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        builder.setCell(x, y, 'grass', { walk: true, liquid: 'none', zone: 0 });
      }
    }
  }
  // Sort objects by base Y so lower objects draw in front; back clouds stay sorted too.
  builder.objects.sort((a, b) => a.y - b.y);
  const spots = builder.collectSpots();
  return {
    seed,
    biomes: list,
    zoneBiomes: [...builder.zoneBiomes],
    cells: builder.cells,
    objects: builder.objects,
    decals: builder.decals,
    spots,
  };
}

/* -------------------------------------------------------------------------- */
/* Canvas renderer                                                            */
/* -------------------------------------------------------------------------- */

export function renderSpriteWorldPlan(
  plan: SpriteWorldPlan,
  atlas: CanvasImageSource,
  target?: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = target ?? document.createElement('canvas');
  canvas.width = WORLD_PIXEL_WIDTH;
  canvas.height = WORLD_PIXEL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, WORLD_PIXEL_WIDTH, WORLD_PIXEL_HEIGHT);

  const drawTile = (frame: string, x: number, y: number): void => {
    const rect = FRAMES[frame];
    if (!rect) return;
    ctx.drawImage(atlas, rect[0], rect[1], rect[2], rect[3], x, y, WORLD_TILE, WORLD_TILE);
  };
  const drawSprite = (frame: string, centerX: number, baseY: number): void => {
    const rect = FRAMES[frame];
    if (!rect) return;
    ctx.drawImage(
      atlas,
      rect[0],
      rect[1],
      rect[2],
      rect[3],
      Math.round(centerX - rect[2] / 2),
      Math.round(baseY - rect[3]),
      rect[2],
      rect[3],
    );
  };

  // 1. Ground and liquid tiles.
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      const cell = plan.cells[y * WORLD_COLS + x];
      const variant = Math.floor(hashUnit(x, y, plan.seed) * 4);
      drawTile(tileFrame(cell.frame, variant), x * WORLD_TILE, y * WORLD_TILE);
    }
  }

  // 2. Decals (garden pads, ruined floors).
  for (const decal of plan.decals) {
    drawSprite(decal.frame, decal.x, decal.y);
  }

  // 3. Background cloud sprites.
  for (const obj of plan.objects) {
    if (obj.back) drawSprite(obj.frame, obj.x, obj.y);
  }

  // 4. Foam, lava and cloud rims on liquid cells next to land or docks.
  for (let y = 0; y < WORLD_ROWS; y += 1) {
    for (let x = 0; x < WORLD_COLS; x += 1) {
      const cell = plan.cells[y * WORLD_COLS + x];
      if (cell.liquid === 'none' || cell.walk) continue;
      const prefix =
        cell.liquid === 'lava' ? 'lava_edge' : cell.liquid === 'sky' ? 'cloud_edge' : 'foam';
      const px = x * WORLD_TILE;
      const py = y * WORLD_TILE;
      const isLandNeighbor = (nx: number, ny: number): boolean => {
        if (nx < 0 || ny < 0 || nx >= WORLD_COLS || ny >= WORLD_ROWS) return false;
        const n = plan.cells[ny * WORLD_COLS + nx];
        return n.liquid === 'none' && n.walk;
      };
      const alpha = cell.frame === 'swamp_water' && cell.liquid === 'water' ? 0.45 : 1;
      ctx.globalAlpha = alpha;
      if (isLandNeighbor(x, y - 1)) drawTile(`${prefix}_n`, px, py);
      if (isLandNeighbor(x + 1, y)) drawTile(`${prefix}_e`, px, py);
      if (isLandNeighbor(x, y + 1)) drawTile(`${prefix}_s`, px, py);
      if (isLandNeighbor(x - 1, y)) drawTile(`${prefix}_w`, px, py);
      ctx.globalAlpha = 1;
    }
  }

  // 5. Tileset objects, each with a soft contact shadow so it sits in the scene.
  const flatFrame = /^(cloud_|flowers|tall_grass|fern|mushroom|grass_tuft|lava_crack)/;
  for (const obj of plan.objects) {
    if (obj.back) continue;
    if (!flatFrame.test(obj.frame)) {
      const size = frameSize(obj.frame);
      ctx.fillStyle = 'rgba(16, 22, 24, 0.18)';
      ctx.beginPath();
      ctx.ellipse(
        obj.x,
        obj.y - 3,
        Math.max(6, size.w * 0.3),
        Math.min(8, Math.max(3, size.h * 0.06)),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    drawSprite(obj.frame, obj.x, obj.y);
  }
  return canvas;
}
