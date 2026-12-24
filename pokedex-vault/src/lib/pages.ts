import { normalizePokemonTypes } from './pokemonTypes';
import { isCardRarityValue } from './rarity';
import {
  getHallInfo,
  getHallName,
  getHallNumberForPage,
  getWingStatuses,
  TOTAL_HALLS,
  VAULT_BATCH_SIZE,
  type WingStatus,
} from './regions';
import type {
  ArtEntry,
  CardEntry,
  CardRarity,
  EditablePageFields,
  MediaRef,
  SpriteGroup,
  SpriteSlot,
  VariantEntry,
  VaultPage,
} from './types';

/** The album tracks every Pokémon through Generation IX. */
export const TOTAL_POKEMON = 1025;
export const TOTAL_POKEMON_LABEL = TOTAL_POKEMON.toLocaleString('en-US');
export { TOTAL_HALLS, VAULT_BATCH_SIZE };
export const MAX_SPRITE_GROUPS = 100;
export const MAX_SPRITES_PER_GROUP = 50;
export const MAX_OTHER_SPRITES = 50;
export const MAX_CARDS = 100;
export const DEFAULT_CARD_LABELS = ['Expensive', 'Popular', 'Creative'] as const;
const DEFAULT_CARD_RARITIES: Record<(typeof DEFAULT_CARD_LABELS)[number], CardRarity> = {
  Expensive: 'rare',
  Popular: 'uncommon',
  Creative: 'common',
};
export const MAX_ART = 50;
export const MAX_VARIANTS = 30;

export function formatPageNumber(id: number): string {
  return `#${String(id).padStart(3, '0')}`;
}

export function createEntryId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A new sprite group starts with one empty image box. */
export function createEmptySpriteSlot(): SpriteSlot {
  return { id: createEntryId('sprite-box') };
}

/** New groups start unnamed; the user types the gen name they want. */
export function createEmptySpriteGroup(): SpriteGroup {
  return { id: createEntryId('sprite'), label: '', slots: [createEmptySpriteSlot()] };
}

/** A new Other Sprites box starts empty and has no group name. */
export function createEmptyOtherSprite(): SpriteSlot {
  return { id: createEntryId('other-sprite') };
}

export function createEmptyCard(label = '', rarity: CardRarity = 'common'): CardEntry {
  return { id: createEntryId('card'), label, name: '', rarity };
}

/** New pages start with three named preset card highlight slots. */
export function createDefaultCards(): CardEntry[] {
  return DEFAULT_CARD_LABELS.map((label): CardEntry => ({
    ...createEmptyCard(label, DEFAULT_CARD_RARITIES[label]),
    preset: true,
  }));
}

export function getCardNumber(index: number): string {
  return String(index + 1).padStart(2, '0');
}

/** Heading above the card, for example "Expensive". Empty hides the heading. */
export function getCardHeading(card: CardEntry): string {
  return (card.label ?? '').trim();
}

/** Official card name below the card, or its default "Card 01" name when blank. */
export function getCardName(card: CardEntry, index: number): string {
  return (card.name ?? '').trim() || `Card ${getCardNumber(index)}`;
}

const PROMO_HEADING_WORDS = ['promo', 'promos', 'trophy', 'trophies', 'contest', 'contests'];
const SECRET_HEADING_WORDS = [
  'secret',
  'sir',
  'sirs',
  'shining',
  'hyper',
  'prismatic',
  'rainbow',
  'alternate',
];
const ULTRA_HEADING_WORDS = [
  'ultra',
  'illustration',
  'fullart',
  'ir',
  'ex',
  'gx',
  'v',
  'vmax',
  'vstar',
  'vunion',
];
const RARE_HEADING_WORDS = [
  'expensive',
  'rare',
  'iconic',
  'grail',
  'holo',
  'chase',
  'gold',
  'legendary',
  'gem',
];
const UNCOMMON_HEADING_WORDS = [
  'popular',
  'uncommon',
  'silver',
  'classic',
  'favorite',
  'favourite',
  'featured',
];

/**
 * Older cards saved before the rarity option had no rarity field. Their
 * heading words still pick a starting group until the card gets an explicit
 * rarity (the editor does this when the page is opened and saved).
 */
function getHeadingRarity(card: CardEntry): CardRarity {
  const heading = getCardHeading(card).toLowerCase();
  if (!heading) return 'common';
  const words = heading.split(/[^a-z0-9]+/).filter(Boolean);
  const hasWord = (list: string[]) =>
    list.some((word) =>
      words.some(
        (token) =>
          token === word ||
          (token.length > 2 && token.endsWith('s') && token.slice(0, -1) === word),
      ),
    );
  const hasPhrase = (list: string[]) => list.some((phrase) => heading.includes(phrase));

  if (hasPhrase(['black star', 'special set']) || hasWord(PROMO_HEADING_WORDS)) return 'promo';
  if (
    hasPhrase(['special illustration', 'alternate art', 'alt art', 'gold star']) ||
    hasWord(SECRET_HEADING_WORDS)
  ) {
    return 'secret-rare';
  }
  if (
    hasPhrase(['full art', 'illustration rare']) ||
    hasWord(ULTRA_HEADING_WORDS)
  ) {
    return 'ultra-rare';
  }
  if (hasWord(RARE_HEADING_WORDS)) return 'rare';
  if (hasWord(UNCOMMON_HEADING_WORDS)) return 'uncommon';
  return 'common';
}

/** The rarity group comes from the card's saved setting. */
export function getCardRarity(card: CardEntry): CardRarity {
  return isCardRarityValue(card.rarity) ? card.rarity : getHeadingRarity(card);
}

export function createEmptyArt(): ArtEntry {
  return { id: createEntryId('art') };
}

export function createEmptyVariant(): VariantEntry {
  return { id: createEntryId('variant'), label: '', types: [] };
}

export function createEmptyPage(id: number, now = Date.now()): VaultPage {
  return {
    id,
    status: 'in_progress',
    name: '',
    types: [],
    description: '',
    variants: [createEmptyVariant()],
    spriteGroups: [createEmptySpriteGroup()],
    otherSprites: [createEmptyOtherSprite()],
    cards: createDefaultCards(),
    art: [createEmptyArt()],
    anime: {},
    notes: '',
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
}

function copyMediaRef(ref: MediaRef): MediaRef {
  return { ...ref };
}

/**
 * Single owner for the editable page shape. Returns a clean copy with only
 * known properties, so removed images and empty slots never linger in state
 * or in IndexedDB after a save.
 */
export function cloneEditableFields(source: EditablePageFields): EditablePageFields {
  const nameImage = source.nameImage ? copyMediaRef(source.nameImage) : undefined;

  return {
    name: source.name,
    types: normalizePokemonTypes(source.types),
    ...(nameImage ? { nameImage } : {}),
    description: source.description,
    variants: Array.isArray(source.variants) && source.variants.length > 0
      ? source.variants.map((variant) => {
          const image = variant.image ? copyMediaRef(variant.image) : undefined;
          return {
            id: variant.id,
            label: variant.label ?? '',
            types: normalizePokemonTypes(variant.types),
            ...(image ? { image } : {}),
          };
        })
      : [createEmptyVariant()],
    spriteGroups: source.spriteGroups.map((group) => ({
      id: group.id,
      label: group.label,
      slots: group.slots.map((slot) => {
        const image = slot.image ? copyMediaRef(slot.image) : undefined;
        return {
          id: slot.id,
          ...(image ? { image } : {}),
        };
      }),
    })),
    otherSprites:
      Array.isArray(source.otherSprites) && source.otherSprites.length > 0
        ? source.otherSprites.map((slot) => {
            const image = slot.image ? copyMediaRef(slot.image) : undefined;
            return {
              id: slot.id,
              ...(image ? { image } : {}),
            };
          })
        : [createEmptyOtherSprite()],
    cards: source.cards.map((card): CardEntry => {
      const image = card.image ? copyMediaRef(card.image) : undefined;
      return {
        id: card.id,
        label: card.label ?? '',
        name: card.name ?? '',
        rarity: getCardRarity(card),
        ...(card.preset === true ? { preset: true } : {}),
        ...(image ? { image } : {}),
      };
    }),
    art: source.art.map((entry) => {
      const image = entry.image ? copyMediaRef(entry.image) : undefined;
      return {
        id: entry.id,
        ...(image ? { image } : {}),
      };
    }),
    anime: source.anime.image ? { image: copyMediaRef(source.anime.image) } : {},
    notes: source.notes,
  };
}

export function pickEditableFields(page: VaultPage): EditablePageFields {
  return cloneEditableFields(page);
}

export interface MissingSection {
  key: 'description' | 'sprites' | 'cards' | 'art' | 'anime';
  label: string;
  hint: string;
}

export function countFilledSpriteSlots(groups: SpriteGroup[]): number {
  let count = 0;
  for (const group of groups) {
    for (const slot of group.slots) {
      if (slot.image) count += 1;
    }
  }
  return count;
}

function hasAnySprites(groups: SpriteGroup[]): boolean {
  return countFilledSpriteSlots(groups) > 0;
}

/** True when a label matches one of the three preset card headings. */
function isDefaultCardLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  return DEFAULT_CARD_LABELS.some((preset) => preset.toLowerCase() === normalized);
}

/**
 * An untouched preset has only its preset heading. It counts as empty, while a
 * card with an image, an official name, a custom heading, or an old unmarked
 * heading still counts as filled.
 */
export function isCardFilled(card: CardEntry): boolean {
  if (card.image) return true;
  if ((card.name ?? '').trim().length > 0) return true;
  const label = getCardHeading(card);
  if (label.length === 0) return false;
  return !(card.preset === true && isDefaultCardLabel(label));
}

export function countFilledCards(cards: CardEntry[]): number {
  return cards.filter(isCardFilled).length;
}

/** One card in the whole-vault Binder tab, with the page it came from. */
export interface BinderCard {
  key: string;
  card: CardEntry;
  /** Original slot index on the page, used for the default name and number. */
  cardIndex: number;
  pageId: number;
  pageName: string;
}

/** Collects every filled card from every unlocked page, ordered by page then card. */
export function collectBinderCards(pages: VaultPage[]): BinderCard[] {
  const sorted = [...pages].sort((a, b) => a.id - b.id);
  const entries: BinderCard[] = [];
  for (const page of sorted) {
    page.cards.forEach((card, cardIndex) => {
      if (!isCardFilled(card)) return;
      entries.push({
        key: `${page.id}-${card.id}`,
        card,
        cardIndex,
        pageId: page.id,
        pageName: page.name.trim(),
      });
    });
  }
  return entries;
}

export function countFilledArt(art: ArtEntry[]): number {
  return art.filter((entry) => Boolean(entry.image)).length;
}

/** A variant shows in the clean view when it has an image, a label, or a type. */
export function isVariantFilled(variant: VariantEntry): boolean {
  return (
    Boolean(variant.image) ||
    (variant.label ?? '').trim().length > 0 ||
    normalizePokemonTypes(variant.types).length > 0
  );
}

export function getMissingSections(fields: EditablePageFields): MissingSection[] {
  const missing: MissingSection[] = [];

  if (!fields.description.trim()) {
    missing.push({
      key: 'description',
      label: 'Description',
      hint: 'No description added yet.',
    });
  }

  if (!hasAnySprites(fields.spriteGroups)) {
    missing.push({
      key: 'sprites',
      label: 'Sprites',
      hint: 'No sprite images added yet.',
    });
  }

  if (countFilledCards(fields.cards) === 0) {
    missing.push({
      key: 'cards',
      label: 'Cards',
      hint: 'No card image, heading, or name added yet.',
    });
  }

  if (!fields.anime.image) {
    missing.push({
      key: 'anime',
      label: 'Anime',
      hint: 'No anime image added yet.',
    });
  }

  if (countFilledArt(fields.art) === 0) {
    missing.push({
      key: 'art',
      label: 'Art',
      hint: 'No artwork added yet.',
    });
  }

  return missing;
}

function collectMediaRefsFromFields(fields: EditablePageFields): MediaRef[] {
  const refs: MediaRef[] = [];
  const push = (ref: MediaRef | undefined) => {
    if (ref) refs.push(ref);
  };

  push(fields.nameImage);
  for (const group of fields.spriteGroups) {
    for (const slot of group.slots) {
      push(slot.image);
    }
  }
  for (const slot of fields.otherSprites) {
    push(slot.image);
  }
  for (const card of fields.cards) {
    push(card.image);
  }
  for (const variant of fields.variants) {
    push(variant.image);
  }
  for (const entry of fields.art) {
    push(entry.image);
  }
  push(fields.anime.image);
  return refs;
}

export function collectMediaIdsFromFields(fields: EditablePageFields): Set<string> {
  return new Set(collectMediaRefsFromFields(fields).map((ref) => ref.id));
}

/**
 * The Vault grid shows the image beside the name first. Fallbacks are the
 * first art image, the first card image, the first sprite, the first other
 * sprite, then the anime image, then the first variant image.
 */
export function getCoverRef(page: VaultPage): MediaRef | undefined {
  if (page.nameImage) return page.nameImage;

  for (const entry of page.art) {
    if (entry.image) return entry.image;
  }

  for (const card of page.cards) {
    if (card.image) return card.image;
  }

  for (const group of page.spriteGroups) {
    for (const slot of group.slots) {
      if (slot.image) return slot.image;
    }
  }

  for (const slot of page.otherSprites ?? []) {
    if (slot.image) return slot.image;
  }

  if (page.anime.image) return page.anime.image;

  for (const variant of page.variants) {
    if (variant.image) return variant.image;
  }

  return undefined;
}

/**
 * The subject shown in a Vault grid pocket. The main image is the image beside
 * the name; if it is missing, the normal cover order applies (art, card,
 * sprite, other sprite, anime, then variant image). While the page is in
 * progress, any preview image shows as a dark silhouette; completing the page
 * reveals the same main image in colour.
 */
export function getGridPreview(page: VaultPage): {
  ref: MediaRef | undefined;
  silhouette: boolean;
} {
  const ref = getCoverRef(page);
  return { ref, silhouette: Boolean(ref) && page.status !== 'complete' };
}

/**
 * The Vault always shows full halls of 30 pages. Completing all 30 pages in
 * the current hall adds 30 new pages (30 -> 60 -> 90 ...). A hall that is
 * already open stays open when an earlier page is reopened.
 */
export function computeVaultSlotCount(highestPageId: number, completedPages: number): number {
  const safeHighest = Math.max(1, Math.floor(highestPageId));
  const safeCompleted = Math.max(0, Math.floor(completedPages));
  const batchesByUnlocked = Math.ceil(safeHighest / VAULT_BATCH_SIZE);
  const batchesByCompleted = Math.floor(safeCompleted / VAULT_BATCH_SIZE) + 1;
  const slots = Math.max(1, batchesByUnlocked, batchesByCompleted) * VAULT_BATCH_SIZE;
  return Math.min(TOTAL_POKEMON, slots);
}

/** Pages in a hall that starts at the given page number (the last hall has 5). */
export function getBatchRoomCount(batchStart: number): number {
  const start = Math.floor(batchStart);
  if (!Number.isFinite(start) || start < 1 || start > TOTAL_POKEMON) return 0;
  return Math.min(VAULT_BATCH_SIZE, TOTAL_POKEMON - start + 1);
}

export function formatCount(value: number): string {
  return Math.max(0, Math.floor(value)).toLocaleString('en-US');
}

/** One decimal for small progress, whole numbers later, and never 100 before the end. */
export function formatVaultPercent(percent: number, completedCount: number): string {
  if (completedCount <= 0 || percent <= 0) return '0';
  if (completedCount >= TOTAL_POKEMON) return '100';
  if (percent < 10) return String(Math.round(percent * 10) / 10);
  const whole = Math.round(percent);
  if (whole >= 100) return String(Math.floor(percent * 10) / 10);
  return String(whole);
}

export type BatchCellState = 'complete' | 'in_progress' | 'sealed';

export interface BatchCell {
  id: number;
  state: BatchCellState;
}

export interface VaultProgress {
  unlockedCount: number;
  completedCount: number;
  inProgressCount: number;
  sealedCount: number;
  remainingCount: number;
  rawPercent: number;
  percentLabel: string;
  completedLabel: string;
  totalSlots: number;
  highestId: number;
  batchCount: number;
  /** Named hall for the current batch, for example "Kanto Hall". */
  hallName: string;
  /** Named hall that opens after this one, or null for the final hall. */
  nextHallName: string | null;
  /** Regions whose pages are all complete. */
  completedWings: WingStatus[];
  batchStart: number;
  batchEnd: number;
  batchSize: number;
  batchCompletedCount: number;
  batchInProgressCount: number;
  batchSealedCount: number;
  batchCells: BatchCell[];
  isFinalBatch: boolean;
  finalBatchComplete: boolean;
  nextBatchRoomCount: number;
  nextSealedId: number | null;
}

/** Single source for the Vault progress panel, batch hint, and footer. */
export function computeVaultProgress(pages: VaultPage[]): VaultProgress {
  const sortedPages = [...pages].sort((a, b) => a.id - b.id);
  const unlockedCount = sortedPages.length;
  const completedCount = sortedPages.filter((page) => page.status === 'complete').length;
  const inProgressCount = Math.max(0, unlockedCount - completedCount);
  const sealedCount = Math.max(0, TOTAL_POKEMON - unlockedCount);
  const remainingCount = Math.max(0, TOTAL_POKEMON - completedCount);
  const highestId = sortedPages.length > 0 ? sortedPages[sortedPages.length - 1].id : 1;
  const totalSlots = Math.max(computeVaultSlotCount(highestId, completedCount), highestId);
  const batchCount = getHallNumberForPage(totalSlots);
  const hallInfo = getHallInfo(batchCount);
  const completedWings = getWingStatuses(sortedPages).filter((wing) => wing.isComplete);
  const batchStart = (batchCount - 1) * VAULT_BATCH_SIZE + 1;
  const batchEnd = Math.min(TOTAL_POKEMON, batchCount * VAULT_BATCH_SIZE);
  const batchSize = getBatchRoomCount(batchStart);
  const pageById = new Map(sortedPages.map((page) => [page.id, page]));
  const batchCells: BatchCell[] = Array.from({ length: batchSize }, (_, index) => {
    const id = batchStart + index;
    const page = pageById.get(id);
    const state: BatchCellState = page
      ? page.status === 'complete'
        ? 'complete'
        : 'in_progress'
      : 'sealed';
    return { id, state };
  });
  const batchCompletedCount = batchCells.filter((cell) => cell.state === 'complete').length;
  const batchInProgressCount = batchCells.filter((cell) => cell.state === 'in_progress').length;
  const batchSealedCount = batchCells.filter((cell) => cell.state === 'sealed').length;
  const isFinalBatch = batchEnd >= TOTAL_POKEMON;
  const finalBatchComplete = isFinalBatch && batchCompletedCount >= batchSize;
  const nextBatchRoomCount = batchEnd < TOTAL_POKEMON ? getBatchRoomCount(batchEnd + 1) : 0;
  const nextHallName = batchEnd < TOTAL_POKEMON ? getHallName(batchCount + 1) : null;
  const nextSealedId = unlockedCount < totalSlots ? highestId + 1 : null;
  const rawPercent = (completedCount / TOTAL_POKEMON) * 100;

  return {
    unlockedCount,
    completedCount,
    inProgressCount,
    sealedCount,
    remainingCount,
    rawPercent,
    percentLabel: formatVaultPercent(rawPercent, completedCount),
    completedLabel: `${formatCount(completedCount)} of ${TOTAL_POKEMON_LABEL} Pokémon completed`,
    totalSlots,
    highestId,
    batchCount,
    hallName: hallInfo.name,
    nextHallName,
    completedWings,
    batchStart,
    batchEnd,
    batchSize,
    batchCompletedCount,
    batchInProgressCount,
    batchSealedCount,
    batchCells,
    isFinalBatch,
    finalBatchComplete,
    nextBatchRoomCount,
    nextSealedId,
  };
}
