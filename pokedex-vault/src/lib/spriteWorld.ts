import habitatModel from '../data/habitatModel.json';
import speciesLandscapes from '../data/speciesLandscapes.json';
import { db } from './db';
import { TOTAL_POKEMON } from './pages';
import type { PokemonType } from './pokemonTypes';
import { SPRITE_WORLDS_META_KEY } from './spriteSheet';
import {
  buildSpriteWorldPlan,
  hashWorldSeed,
  type SpriteWorldPlan,
} from './spriteWorldTiles';
import type { SpriteWorldInstance, SpriteWorldMap } from './types';

export { SPRITE_WORLDS_META_KEY };

/* -------------------------------------------------------------------------- */
/* Biomes: tile scenes matched to each Pokémon's Pokédex home                  */
/* -------------------------------------------------------------------------- */

export type SpriteWorldBiomeId =
  | 'meadow'
  | 'forest'
  | 'volcanic'
  | 'lake'
  | 'coast'
  | 'snow'
  | 'mountain'
  | 'cave'
  | 'desert'
  | 'garden'
  | 'swamp'
  | 'graveyard'
  | 'ruins'
  | 'town'
  | 'harbor'
  | 'jungleRiver'
  | 'sky'
  | 'powerplant';

export interface SpriteWorldSpot {
  /** 0–1 across the scene. */
  u: number;
  /** 0–1 down the scene, at the sprite's feet. */
  v: number;
}

export interface SpriteWorldBiome {
  id: SpriteWorldBiomeId;
  /** Short name shown above the scene. */
  label: string;
  /** One-line mood description. */
  tagline: string;
}

/** One land inside a scene: the base home, or a regional form's home. */
export interface SpriteWorldRegion {
  biome: SpriteWorldBiome;
  /** Name shown on the region chip, for example "Alolan Vulpix". */
  label: string;
}

/** The complete landscape chosen for a page: one biome or a blend of forms. */
export interface SpriteWorldScene {
  /** Biome id, or joined ids such as "volcanic+snow" for a blended scene. */
  id: string;
  primary: SpriteWorldBiome;
  /** One region for a normal scene; two or three when regional forms differ. */
  regions: SpriteWorldRegion[];
  label: string;
  tagline: string;
  /** Deterministic seed for this family's tileset layout. */
  seed: number;
  /** Evolution family key (or custom page key) shared along the family line. */
  familyKey: string;
  /** Pre-built tile layout for this family and its regional lands. */
  plan: SpriteWorldPlan;
  /** Suggested standing spots for new sprites. */
  spots: SpriteWorldSpot[];
  /** True when two or more regional lands share the scene. */
  mixed: boolean;
}

/** Scene pictures are 20 × 12 tiles of 32 px. */
export const SPRITE_WORLD_SCENE_WIDTH = 640;
export const SPRITE_WORLD_SCENE_HEIGHT = 384;
/** Most copies one page's Sprite World holds at once. */
export const MAX_SPRITE_WORLD_INSTANCES = 24;
/** Copy size range: 50% to 250% of the normal scene size. */
export const SPRITE_WORLD_MIN_SCALE = 0.5;
export const SPRITE_WORLD_MAX_SCALE = 2.5;
export const SPRITE_WORLD_SCALE_STEP = 0.05;

const spots = (...pairs: Array<[number, number]>): SpriteWorldSpot[] =>
  pairs.map(([u, v]) => ({ u, v }));

const BIOME_SPOTS: Record<SpriteWorldBiomeId, SpriteWorldSpot[]> = {
  meadow: spots(
    [0.35, 0.45], [0.5, 0.38], [0.64, 0.52], [0.78, 0.62], [0.3, 0.66], [0.47, 0.64],
    [0.62, 0.72], [0.78, 0.8], [0.24, 0.82], [0.4, 0.86], [0.56, 0.92], [0.72, 0.92],
    [0.86, 0.86], [0.42, 0.55], [0.55, 0.58], [0.68, 0.62],
  ),
  forest: spots(
    [0.35, 0.5], [0.5, 0.45], [0.64, 0.5], [0.42, 0.62], [0.56, 0.62], [0.68, 0.68],
    [0.32, 0.72], [0.48, 0.78], [0.62, 0.8], [0.72, 0.88], [0.38, 0.9], [0.52, 0.92],
    [0.44, 0.35], [0.58, 0.36], [0.3, 0.6], [0.75, 0.58],
  ),
  volcanic: spots(
    [0.15, 0.55], [0.25, 0.72], [0.12, 0.82], [0.3, 0.9], [0.45, 0.86], [0.6, 0.92],
    [0.78, 0.86], [0.88, 0.72], [0.9, 0.55], [0.74, 0.15], [0.55, 0.12], [0.38, 0.15],
    [0.22, 0.2], [0.46, 0.35], [0.65, 0.3], [0.8, 0.35],
  ),
  lake: spots(
    [0.5, 0.55], [0.42, 0.6], [0.58, 0.62], [0.46, 0.48], [0.56, 0.5], [0.36, 0.52],
    [0.64, 0.55], [0.48, 0.68], [0.6, 0.7], [0.25, 0.3], [0.75, 0.32], [0.2, 0.8],
    [0.8, 0.82], [0.35, 0.85], [0.65, 0.88], [0.5, 0.9],
  ),
  coast: spots(
    [0.2, 0.62], [0.38, 0.66], [0.55, 0.64], [0.72, 0.68], [0.86, 0.62], [0.3, 0.78],
    [0.48, 0.8], [0.64, 0.82], [0.8, 0.8], [0.4, 0.92], [0.58, 0.92], [0.74, 0.94],
    [0.2, 0.86], [0.52, 0.5], [0.64, 0.5], [0.34, 0.52],
  ),
  snow: spots(
    [0.25, 0.4], [0.4, 0.45], [0.55, 0.35], [0.72, 0.4], [0.3, 0.62], [0.45, 0.7],
    [0.6, 0.62], [0.75, 0.68], [0.2, 0.82], [0.4, 0.86], [0.58, 0.88], [0.75, 0.88],
    [0.88, 0.8], [0.5, 0.55], [0.36, 0.3], [0.66, 0.5],
  ),
  mountain: spots(
    [0.44, 0.45], [0.52, 0.52], [0.48, 0.62], [0.55, 0.7], [0.46, 0.78], [0.58, 0.84],
    [0.42, 0.9], [0.66, 0.76], [0.7, 0.6], [0.34, 0.7], [0.3, 0.82], [0.62, 0.56],
    [0.52, 0.38], [0.4, 0.55], [0.68, 0.92], [0.36, 0.92],
  ),
  cave: spots(
    [0.35, 0.55], [0.5, 0.5], [0.65, 0.6], [0.4, 0.72], [0.55, 0.8], [0.7, 0.82],
    [0.3, 0.8], [0.5, 0.68], [0.62, 0.7], [0.25, 0.68], [0.78, 0.7], [0.4, 0.4],
    [0.55, 0.4], [0.7, 0.4], [0.45, 0.9], [0.6, 0.9],
  ),
  desert: spots(
    [0.3, 0.5], [0.45, 0.45], [0.6, 0.52], [0.72, 0.6], [0.25, 0.68], [0.4, 0.68],
    [0.55, 0.7], [0.7, 0.74], [0.82, 0.7], [0.3, 0.84], [0.45, 0.86], [0.6, 0.88],
    [0.75, 0.88], [0.5, 0.58], [0.38, 0.58], [0.66, 0.5],
  ),
  garden: spots(
    [0.5, 0.55], [0.42, 0.65], [0.58, 0.65], [0.35, 0.75], [0.5, 0.8], [0.65, 0.75],
    [0.4, 0.88], [0.55, 0.9], [0.7, 0.88], [0.25, 0.6], [0.75, 0.55], [0.3, 0.9],
    [0.82, 0.85], [0.5, 0.42], [0.36, 0.45], [0.66, 0.45],
  ),
  swamp: spots(
    [0.2, 0.55], [0.5, 0.5], [0.8, 0.55], [0.3, 0.72], [0.5, 0.72], [0.7, 0.72],
    [0.2, 0.86], [0.4, 0.88], [0.6, 0.88], [0.8, 0.86], [0.35, 0.62], [0.65, 0.62],
    [0.45, 0.4], [0.55, 0.4], [0.25, 0.42], [0.75, 0.42],
  ),
  graveyard: spots(
    [0.2, 0.6], [0.35, 0.55], [0.5, 0.62], [0.65, 0.55], [0.8, 0.62], [0.25, 0.72],
    [0.4, 0.75], [0.55, 0.7], [0.7, 0.75], [0.85, 0.75], [0.3, 0.86], [0.45, 0.88],
    [0.6, 0.86], [0.75, 0.88], [0.5, 0.48], [0.35, 0.68],
  ),
  ruins: spots(
    [0.45, 0.55], [0.55, 0.6], [0.4, 0.68], [0.6, 0.72], [0.5, 0.78], [0.35, 0.82],
    [0.65, 0.85], [0.25, 0.88], [0.75, 0.9], [0.3, 0.6], [0.7, 0.62], [0.5, 0.45],
    [0.38, 0.48], [0.62, 0.5], [0.45, 0.9], [0.56, 0.9],
  ),
  town: spots(
    [0.5, 0.6], [0.42, 0.68], [0.58, 0.68], [0.35, 0.76], [0.5, 0.78], [0.65, 0.76],
    [0.35, 0.88], [0.5, 0.9], [0.65, 0.88], [0.25, 0.68], [0.75, 0.68], [0.5, 0.5],
    [0.4, 0.55], [0.6, 0.55], [0.2, 0.88], [0.8, 0.88],
  ),
  harbor: spots(
    [0.55, 0.55], [0.65, 0.48], [0.72, 0.62], [0.62, 0.7], [0.5, 0.68], [0.42, 0.75],
    [0.74, 0.42], [0.82, 0.3], [0.3, 0.5], [0.22, 0.62], [0.35, 0.66], [0.28, 0.72],
    [0.38, 0.42], [0.48, 0.55], [0.68, 0.82], [0.55, 0.88],
  ),
  jungleRiver: spots(
    [0.25, 0.62], [0.38, 0.66], [0.5, 0.72], [0.6, 0.66], [0.72, 0.7], [0.82, 0.6],
    [0.3, 0.8], [0.45, 0.82], [0.58, 0.86], [0.72, 0.86], [0.4, 0.55], [0.52, 0.6],
    [0.66, 0.55], [0.6, 0.5], [0.45, 0.72], [0.78, 0.76],
  ),
  sky: spots(
    [0.5, 0.65], [0.38, 0.6], [0.62, 0.62], [0.45, 0.75], [0.58, 0.75], [0.3, 0.7],
    [0.7, 0.72], [0.34, 0.84], [0.48, 0.86], [0.62, 0.86], [0.76, 0.84], [0.5, 0.52],
    [0.4, 0.48], [0.6, 0.5], [0.22, 0.78], [0.8, 0.78],
  ),
  powerplant: spots(
    [0.45, 0.72], [0.55, 0.76], [0.35, 0.8], [0.65, 0.82], [0.72, 0.72], [0.42, 0.62],
    [0.56, 0.6], [0.62, 0.68], [0.3, 0.7], [0.78, 0.84], [0.48, 0.88], [0.36, 0.9],
    [0.64, 0.9], [0.72, 0.5], [0.6, 0.46], [0.42, 0.5],
  ),
};

function biome(id: SpriteWorldBiomeId, label: string, tagline: string): SpriteWorldBiome {
  return { id, label, tagline };
}

/** Every biome. Index order follows the old tie-break list; new lands sit after it. */
export const SPRITE_WORLD_BIOMES: SpriteWorldBiome[] = [
  biome('meadow', 'Sunny Meadow', 'Soft grass, full round trees and wildflowers.'),
  biome('forest', 'Deep Forest', 'Tall trees, ferns and a quiet mossy clearing.'),
  biome('volcanic', 'Volcanic Ridge', 'Lava pools, dark ash rock and a smoking cone.'),
  biome('lake', 'Quiet Lake', 'A clear pond with lily pads and reeds.'),
  biome('coast', 'Sunny Coast', 'Turquoise waves, warm sand and palm trees.'),
  biome('snow', 'Frozen Tundra', 'Snowfields, an icy pond and frosted pines.'),
  biome('mountain', 'Rocky Mountain', 'Grey cliffs, a stone path and alpine grass.'),
  biome('cave', 'Crystal Cavern', 'Dark rock, glowing crystals and an underground pool.'),
  biome('desert', 'Dry Desert', 'Golden dunes, cacti and sandstone arches.'),
  biome('garden', 'Mystic Garden', 'Flower beds, a stone fountain and a flower arch.'),
  biome('swamp', 'Murky Swamp', 'Dark moss, purple pools and twisted trees.'),
  biome('graveyard', 'Old Graveyard', 'Grey headstones, bare trees and a stone crypt.'),
  biome('ruins', 'Ancient Ruins', 'Mossy paving, old pillars and a glowing obelisk.'),
  biome('town', 'Bustling Town', 'Cobblestone square, cozy houses and a stone well.'),
  biome('harbor', 'Seaside Harbor', 'A busy pier, fishing boats and a red-roofed boathouse.'),
  biome('jungleRiver', 'Jungle River', 'A bright river, a rope bridge and a small waterfall.'),
  biome('sky', 'Cloudy Heights', 'A grassy cliff ledge high above the clouds.'),
  biome('powerplant', 'Power Plant Yard', 'Transformers, turbines and crackling coils.'),
];

const BIOME_BY_ID = new Map(SPRITE_WORLD_BIOMES.map((entry) => [entry.id, entry]));

function isBiomeId(value: unknown): value is SpriteWorldBiomeId {
  return typeof value === 'string' && BIOME_BY_ID.has(value as SpriteWorldBiomeId);
}

export function getSpriteWorldBiome(id: SpriteWorldBiomeId): SpriteWorldBiome {
  return BIOME_BY_ID.get(id) ?? SPRITE_WORLD_BIOMES[0];
}

/* -------------------------------------------------------------------------- */
/* Landscape model: 1025-species habitat table plus live text fallback        */
/* -------------------------------------------------------------------------- */

interface SpeciesFormEntry {
  name: string;
  biome: SpriteWorldBiomeId;
}

interface SpeciesEntry {
  id: number;
  name: string;
  /** PokeAPI evolution chain id: every family shares one scene seed. */
  family?: number;
  biome: SpriteWorldBiomeId;
  region?: string;
  forms?: SpeciesFormEntry[];
}

const SPECIES_ENTRIES = (speciesLandscapes.species as SpeciesEntry[]).filter(
  (entry) => Number.isInteger(entry.id) && entry.id >= 1 && entry.id <= TOTAL_POKEMON && isBiomeId(entry.biome),
);

function normalizeSpeciesName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/♀/g, 'f')
    .replace(/♂/g, 'm')
    .replace(/[^a-z0-9]/g, '');
}

const SPECIES_BY_NAME = new Map<string, SpeciesEntry>();
const SPECIES_BY_ID = new Map<number, SpeciesEntry>();
for (const entry of SPECIES_ENTRIES) {
  SPECIES_BY_ID.set(entry.id, entry);
  SPECIES_BY_NAME.set(normalizeSpeciesName(entry.name), entry);
}

interface HabitatModelData {
  classes: string[];
  priors: Record<string, number>;
  features: Record<string, Array<[string, number]>>;
}

const MODEL = habitatModel as unknown as HabitatModelData;
const MODEL_WORD_WEIGHTS = new Map<string, Array<[SpriteWorldBiomeId, number]>>();
for (const biomeId of MODEL.classes) {
  if (!isBiomeId(biomeId)) continue;
  for (const [word, weight] of MODEL.features[biomeId] ?? []) {
    const key = word.toLowerCase();
    const list = MODEL_WORD_WEIGHTS.get(key) ?? [];
    list.push([biomeId, weight]);
    MODEL_WORD_WEIGHTS.set(key, list);
  }
}

/** Small type hints for live text predictions. A type alone never decides the scene. */
const TYPE_HINTS: Partial<Record<PokemonType, Partial<Record<SpriteWorldBiomeId, number>>>> = {
  Fire: { volcanic: 0.9 },
  Water: { lake: 0.3, coast: 0.25, harbor: 0.25, jungleRiver: 0.25 },
  Ice: { snow: 1.0 },
  Electric: { powerplant: 0.8 },
  Ghost: { graveyard: 0.9 },
  Fairy: { garden: 0.7 },
  Psychic: { garden: 0.5 },
  Poison: { swamp: 0.7 },
  Bug: { forest: 0.8 },
  Rock: { mountain: 0.5, desert: 0.3, cave: 0.25 },
  Ground: { desert: 0.6, mountain: 0.25 },
  Steel: { powerplant: 0.6, town: 0.2 },
  Dark: { cave: 0.35, graveyard: 0.35 },
  Dragon: { ruins: 0.3, mountain: 0.25, sky: 0.25 },
  Grass: { meadow: 0.4, forest: 0.4 },
  Flying: { sky: 0.45 },
  Fighting: { mountain: 0.3 },
  Normal: { meadow: 0.25 },
};

/** Type-based biome for a regional form when no named form data is at hand. */
const FORM_TYPE_BIOMES: Partial<Record<PokemonType, SpriteWorldBiomeId>> = {
  Ice: 'snow',
  Fire: 'volcanic',
  Water: 'lake',
  Electric: 'powerplant',
  Grass: 'forest',
  Fairy: 'garden',
  Psychic: 'garden',
  Ghost: 'graveyard',
  Dark: 'cave',
  Steel: 'powerplant',
  Rock: 'mountain',
  Ground: 'desert',
  Flying: 'sky',
  Dragon: 'ruins',
  Fighting: 'mountain',
  Poison: 'swamp',
  Bug: 'forest',
  Normal: 'meadow',
};

const TOKEN_RE = /[a-z][a-z'-]{2,}/g;

/** Runs the trained habitat model on page text (used for new or renamed pages). */
export function classifyLandscapeText(
  text: string,
  types: PokemonType[] = [],
): SpriteWorldBiomeId {
  const scores = new Map<SpriteWorldBiomeId, number>();
  for (const biomeId of MODEL.classes) {
    if (isBiomeId(biomeId)) scores.set(biomeId, MODEL.priors[biomeId] ?? 0);
  }
  const lower = text.toLowerCase();
  const tokens = lower.match(TOKEN_RE) ?? [];
  for (const token of tokens) {
    const clean = token.replace(/^['-]+|['-]+$/g, '');
    const weights = MODEL_WORD_WEIGHTS.get(clean);
    if (!weights) continue;
    for (const [biomeId, weight] of weights) {
      scores.set(biomeId, (scores.get(biomeId) ?? 0) + weight * 0.45);
    }
  }
  types.forEach((type, index) => {
    const hints = TYPE_HINTS[type];
    if (!hints) return;
    const scale = index === 0 ? 1 : 0.6;
    for (const [biomeId, points] of Object.entries(hints) as Array<[SpriteWorldBiomeId, number]>) {
      scores.set(biomeId, (scores.get(biomeId) ?? 0) + points * scale);
    }
  });
  let best: SpriteWorldBiomeId = 'meadow';
  let bestScore = -Infinity;
  for (const biomeId of MODEL.classes) {
    if (!isBiomeId(biomeId)) continue;
    const score = scores.get(biomeId) ?? 0;
    if (score > bestScore) {
      best = biomeId;
      bestScore = score;
    }
  }
  return best;
}

export interface LandscapeInput {
  pageId?: number;
  name?: string;
  types?: PokemonType[];
  description?: string;
  variants?: Array<{ label?: string; types?: PokemonType[] }>;
}

const REGIONAL_PREFIX_RE = /\b(Alolan|Galarian|Hisuian|Paldean)\b/i;

function formBiomeFromTypes(types: PokemonType[] | undefined): SpriteWorldBiomeId | null {
  if (!types || types.length === 0) return null;
  for (const type of types) {
    const biomeId = FORM_TYPE_BIOMES[type];
    if (biomeId && biomeId !== 'meadow') return biomeId;
  }
  return FORM_TYPE_BIOMES[types[0]] ?? null;
}

function clampSpot(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildScene(
  regions: SpriteWorldRegion[],
  mixed: boolean,
  familyKey: string,
): SpriteWorldScene {
  const primary = regions[0].biome;
  const label = regions.length === 1
    ? primary.label
    : regions.map((region) => region.biome.label).join(' · ');
  const tagline = regions.map((region) => region.biome.tagline).join(' ');
  const biomes = [...new Set(regions.map((region) => region.biome.id))].sort();
  // The seed only uses the family and the set of lands, so pages in one family
  // line (including differently ordered regional forms) share the same layout.
  const seed = hashWorldSeed(familyKey, biomes.join('+'));
  const plan = buildSpriteWorldPlan(biomes, seed);
  return {
    id: regions.map((region) => region.biome.id).join('+'),
    primary,
    regions,
    label,
    tagline,
    seed,
    familyKey,
    plan,
    spots:
      plan.spots.length > 0
        ? plan.spots
        : BIOME_SPOTS[primary.id] ?? [{ u: 0.5, v: 0.7 }],
    mixed: mixed && regions.length > 1,
  };
}

/**
 * Picks the Sprite World landscape for a page. A page named like a known
 * Pokémon uses the habitat predicted by the trained 1025-species model,
 * including a blended scene when regional forms live in another biome. Other
 * pages run the same model on their own name, types, and description.
 */
export function resolveSpriteWorld(input: LandscapeInput): SpriteWorldScene {
  const rawName = (input.name ?? '').trim();
  const types = input.types ?? [];
  const nameKey = normalizeSpeciesName(rawName);
  let species = nameKey ? SPECIES_BY_NAME.get(nameKey) ?? null : null;
  if (!species && !rawName && input.pageId) {
    species = SPECIES_BY_ID.get(input.pageId) ?? null;
  }
  // A page named "Alolan Vulpix" still finds Vulpix, with the form shown.
  if (!species && rawName) {
    const stripped = normalizeSpeciesName(rawName.replace(REGIONAL_PREFIX_RE, ''));
    if (stripped) species = SPECIES_BY_NAME.get(stripped) ?? null;
  }

  const regions: SpriteWorldRegion[] = [];
  if (species) {
    const baseLabel = species.forms && species.forms.length > 0 && species.region
      ? `${species.region} ${species.name}`
      : rawName || species.name;
    // A page named "Alolan Vulpix" starts with the snow land, then Kanto.
    const namedForm =
      (species.forms ?? []).find(
        (form) => normalizeSpeciesName(form.name) === nameKey,
      ) ?? null;
    const seenBiomes = new Set<SpriteWorldBiomeId>();
    const addRegion = (biomeId: string, label: string) => {
      if (regions.length >= 3 || !isBiomeId(biomeId) || seenBiomes.has(biomeId)) return;
      seenBiomes.add(biomeId);
      regions.push({ biome: getSpriteWorldBiome(biomeId), label });
    };
    if (namedForm) {
      addRegion(namedForm.biome, namedForm.name);
      addRegion(species.biome, baseLabel);
      for (const form of species.forms ?? []) {
        if (form.name === namedForm.name) continue;
        addRegion(form.biome, form.name);
      }
    } else {
      addRegion(species.biome, baseLabel);
      for (const form of species.forms ?? []) addRegion(form.biome, form.name);
    }
  } else {
    const text = `${rawName} ${input.description ?? ''}`.trim();
    const baseBiome = getSpriteWorldBiome(classifyLandscapeText(text, types));
    regions.push({ biome: baseBiome, label: rawName || 'Wild Pokémon' });
  }

  // Page variants can add regional lands not in the species table yet.
  const seenLabels = new Set(regions.map((region) => normalizeSpeciesName(region.label)));
  const seenBiomes = new Set(regions.map((region) => region.biome.id));
  for (const variant of input.variants ?? []) {
    const label = (variant.label ?? '').trim();
    if (!label || regions.length >= 3) continue;
    let biomeId: SpriteWorldBiomeId | null = null;
    if (species) {
      const knownForm = (species.forms ?? []).find(
        (form) => normalizeSpeciesName(form.name) === normalizeSpeciesName(label),
      );
      if (knownForm) biomeId = knownForm.biome;
    }
    if (!biomeId && REGIONAL_PREFIX_RE.test(label)) {
      biomeId = formBiomeFromTypes(variant.types) ?? classifyLandscapeText(label, variant.types ?? []);
    }
    if (!biomeId || seenBiomes.has(biomeId)) continue;
    if (seenLabels.has(normalizeSpeciesName(label))) continue;
    seenBiomes.add(biomeId);
    seenLabels.add(normalizeSpeciesName(label));
    regions.push({ biome: getSpriteWorldBiome(biomeId), label });
  }

  const familyKey = species
    ? `family-${species.family ?? species.id}`
    : `page-${rawName ? normalizeSpeciesName(rawName) : `wild-${input.pageId ?? 0}`}`;
  return buildScene(regions, regions.length > 1, familyKey);
}

/* -------------------------------------------------------------------------- */
/* Placement in the scene                                                     */
/* -------------------------------------------------------------------------- */

function spotKey(spot: SpriteWorldSpot): string {
  return `${Math.round(spot.u * 100)}:${Math.round(spot.v * 100)}`;
}

function overflowSpriteWorldSpot(scene: Pick<SpriteWorldScene, 'spots'>, ordinal: number): SpriteWorldSpot {
  const list = scene.spots;
  const base = list[ordinal % list.length];
  const jitterU = (((ordinal * 37) % 11) - 5) * 0.011;
  const jitterV = (((ordinal * 53) % 9) - 4) * 0.01;
  return { u: clampSpot(base.u + jitterU, 0.06, 0.94), v: clampSpot(base.v + jitterV, 0.2, 0.94) };
}

/** Next suggested ground spot that no saved copy is standing on. */
export function nextSpriteWorldSpot(
  scene: Pick<SpriteWorldScene, 'spots'>,
  existing: SpriteWorldInstance[],
): SpriteWorldSpot {
  const taken = new Set(existing.map((instance) => spotKey(instance)));
  for (const spot of scene.spots) {
    if (!taken.has(spotKey(spot))) return { u: spot.u, v: spot.v };
  }
  return overflowSpriteWorldSpot(scene, existing.length);
}

/**
 * Copies keep the exact spot the collector dragged them to. This helper only
 * keeps a saved list as-is; it exists so callers can share one code path.
 */
export function seatSpriteWorldInstances(
  _scene: SpriteWorldScene,
  instances: SpriteWorldInstance[],
): SpriteWorldInstance[] {
  return instances;
}

export function createSpriteWorldInstanceId(): string {
  return `sw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* -------------------------------------------------------------------------- */
/* Saved Sprite World copies (meta store)                                     */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampCopyScale(value: number): number {
  const clamped = Math.min(SPRITE_WORLD_MAX_SCALE, Math.max(SPRITE_WORLD_MIN_SCALE, value));
  const steps = Math.round(clamped / SPRITE_WORLD_SCALE_STEP);
  return Math.round(steps * SPRITE_WORLD_SCALE_STEP * 100) / 100;
}

function parseInstance(raw: unknown, strict: boolean): SpriteWorldInstance | null {
  if (!isRecord(raw)) return null;
  const { id, u, v, scale, animationId } = raw;
  if (typeof id !== 'string' || !id.trim() || id.length > 80) return null;
  if (typeof u !== 'number' || !Number.isFinite(u)) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (strict && (u < 0 || u > 1 || v < 0 || v > 1)) return null;
  let nextScale = 1;
  if (scale !== undefined) {
    if (typeof scale !== 'number' || !Number.isFinite(scale)) return null;
    if (strict) {
      if (
        scale < SPRITE_WORLD_MIN_SCALE ||
        scale > SPRITE_WORLD_MAX_SCALE ||
        Math.abs(scale * 20 - Math.round(scale * 20)) > 1e-9
      ) {
        return null;
      }
      nextScale = scale;
    } else {
      nextScale = clampCopyScale(scale);
    }
  }
  let nextAnimationId: string | undefined;
  if (animationId !== undefined) {
    if (typeof animationId !== 'string' || !animationId.trim() || animationId.length > 80) {
      return null;
    }
    nextAnimationId = animationId.trim();
  }
  return {
    id: id.trim(),
    u: clampSpot(u, 0, 1),
    v: clampSpot(v, 0, 1),
    scale: nextScale,
    ...(nextAnimationId ? { animationId: nextAnimationId } : {}),
  };
}

/**
 * Strict reader for backups: returns null when the list is damaged (not an
 * array, too long, bad numbers, or repeated ids). An empty array is valid.
 * Older backups without a size or animation id load with size 1 and the
 * page's main animation.
 */
export function strictSpriteWorldInstances(raw: unknown): SpriteWorldInstance[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_SPRITE_WORLD_INSTANCES) return null;
  const result: SpriteWorldInstance[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const instance = parseInstance(entry, true);
    if (!instance || seen.has(instance.id)) return null;
    seen.add(instance.id);
    result.push(instance);
  }
  return result;
}

/** Lenient reader for local storage: bad copies are skipped, never thrown. */
export function normalizeSpriteWorldMap(raw: unknown): SpriteWorldMap {
  if (!isRecord(raw)) return {};
  const result: SpriteWorldMap = {};
  for (const [key, value] of Object.entries(raw)) {
    const pageId = Number(key);
    if (!Number.isInteger(pageId) || pageId < 1 || pageId > TOTAL_POKEMON) continue;
    if (!Array.isArray(value)) continue;
    const seen = new Set<string>();
    const instances: SpriteWorldInstance[] = [];
    for (const entry of value) {
      if (instances.length >= MAX_SPRITE_WORLD_INSTANCES) break;
      const instance = parseInstance(entry, false);
      if (!instance || seen.has(instance.id)) continue;
      seen.add(instance.id);
      instances.push(instance);
    }
    if (instances.length > 0) result[String(pageId)] = instances;
  }
  return result;
}

/** Reads every saved Sprite World copy list. */
export async function loadSpriteWorlds(): Promise<SpriteWorldMap> {
  const record = await db.meta.get(SPRITE_WORLDS_META_KEY);
  return normalizeSpriteWorldMap(record?.value);
}

function safePageKey(pageId: number): string {
  return String(Math.min(TOTAL_POKEMON, Math.max(1, Math.floor(pageId))));
}

/** Writes one page's copy list. An empty list removes the page's entry. */
export async function saveSpriteWorldInstances(
  pageId: number,
  instances: SpriteWorldInstance[],
): Promise<SpriteWorldMap> {
  const map = await loadSpriteWorlds();
  const key = safePageKey(pageId);
  const clean = normalizeSpriteWorldMap({ [key]: instances })[key] ?? [];
  if (clean.length === 0) {
    delete map[key];
  } else {
    map[key] = clean;
  }
  await db.meta.put({ key: SPRITE_WORLDS_META_KEY, value: map });
  return map;
}

/** Adds one animated copy on the next open spot of the page's landscape. */
export async function addSpriteWorldInstance(
  pageId: number,
  scene: Pick<SpriteWorldScene, 'spots'>,
  animationId?: string,
): Promise<{ map: SpriteWorldMap; instance: SpriteWorldInstance | null }> {
  const map = await loadSpriteWorlds();
  const current = map[safePageKey(pageId)] ?? [];
  if (current.length >= MAX_SPRITE_WORLD_INSTANCES) return { map, instance: null };
  const spot = nextSpriteWorldSpot(scene, current);
  const instance: SpriteWorldInstance = {
    id: createSpriteWorldInstanceId(),
    u: spot.u,
    v: spot.v,
    scale: 1,
    ...(animationId ? { animationId } : {}),
  };
  const next = await saveSpriteWorldInstances(pageId, [...current, instance]);
  return { map: next, instance };
}

/** Moves or resizes one saved copy. Bad values are clamped to the scene. */
export async function updateSpriteWorldInstance(
  pageId: number,
  instanceId: string,
  patch: { u?: number; v?: number; scale?: number },
): Promise<{ map: SpriteWorldMap; instance: SpriteWorldInstance | null }> {
  const map = await loadSpriteWorlds();
  const key = safePageKey(pageId);
  const current = map[key] ?? [];
  const index = current.findIndex((instance) => instance.id === instanceId);
  if (index < 0) return { map, instance: null };
  const previous = current[index];
  const nextInstance: SpriteWorldInstance = {
    ...previous,
    u: patch.u !== undefined && Number.isFinite(patch.u) ? clampSpot(patch.u, 0.04, 0.96) : previous.u,
    v: patch.v !== undefined && Number.isFinite(patch.v) ? clampSpot(patch.v, 0.08, 0.96) : previous.v,
    scale: patch.scale !== undefined && Number.isFinite(patch.scale)
      ? clampCopyScale(patch.scale)
      : previous.scale,
  };
  const nextList = current.map((instance, position) => (position === index ? nextInstance : instance));
  const next = await saveSpriteWorldInstances(pageId, nextList);
  return { map: next, instance: nextInstance };
}

/** Removes one copy from the page's world. */
export async function removeSpriteWorldInstance(
  pageId: number,
  instanceId: string,
): Promise<SpriteWorldMap> {
  const map = await loadSpriteWorlds();
  const current = map[safePageKey(pageId)] ?? [];
  if (!current.some((instance) => instance.id === instanceId)) return map;
  return saveSpriteWorldInstances(
    pageId,
    current.filter((instance) => instance.id !== instanceId),
  );
}

/**
 * Points copies that played a removed animation at the page's new main
 * animation, so they keep working.
 */
export async function reassignSpriteWorldAnimation(
  pageId: number,
  fromAnimationId: string,
  toAnimationId: string,
): Promise<SpriteWorldMap> {
  const map = await loadSpriteWorlds();
  const key = safePageKey(pageId);
  const current = map[key] ?? [];
  let changed = false;
  const nextList = current.map((instance) => {
    if (instance.animationId !== fromAnimationId) return instance;
    changed = true;
    return { ...instance, animationId: toAnimationId };
  });
  if (!changed) return map;
  return saveSpriteWorldInstances(pageId, nextList);
}

/** Drops every copy for one page (used when its animation is removed). */
export async function clearSpriteWorldPage(pageId: number): Promise<SpriteWorldMap> {
  const map = await loadSpriteWorlds();
  const key = safePageKey(pageId);
  if (!map[key]) return map;
  delete map[key];
  await db.meta.put({ key: SPRITE_WORLDS_META_KEY, value: map });
  return map;
}
