import Dexie, { type Table } from 'dexie';
import {
  cloneEditableFields,
  collectMediaIdsFromFields,
  createDefaultCards,
  createEmptyArt,
  createEmptyOtherSprite,
  createEmptyPage,
  createEmptySpriteGroup,
  createEmptyVariant,
  createEntryId,
  formatPageNumber,
  MAX_ART,
  MAX_CARDS,
  MAX_OTHER_SPRITES,
  MAX_SPRITE_GROUPS,
  MAX_SPRITES_PER_GROUP,
  MAX_VARIANTS,
  pickEditableFields,
  TOTAL_POKEMON,
} from './pages';
import { normalizePokemonTypes } from './pokemonTypes';
import { isCardRarityValue } from './rarity';
import { getCompletedWing, getRegionForPage, type CompletedWingInfo } from './regions';
import {
  ANIMATIONS_META_KEY,
  PENDING_SHEET_META_KEY,
  PLACEMENTS_META_KEY,
  SAMPLE_SHEET_META_KEY,
  SPRITE_EDITS_META_KEY,
  SPRITE_WORLDS_META_KEY,
  WORLD_SEED_META_KEY,
  WORLD_SEED_VERSION,
} from './spriteSheet';
import type {
  Anime,
  ArtEntry,
  CardEntry,
  EditablePageFields,
  MediaRecord,
  MediaRef,
  SpriteAnimationLibrary,
  SpriteGroup,
  SpriteWorldMap,
  WorldPlacementMap,
  WorldSpriteEditMap,
  SpriteSlot,
  StoredPageStatus,
  VariantEntry,
  VaultPage,
} from './types';

export interface MetaRecord {
  key: string;
  value: unknown;
}

const LEGACY_GEN_LABELS = [
  'Gen I',
  'Gen II',
  'Gen III',
  'Gen IV',
  'Gen V',
  'Gen VI',
  'Gen VII',
  'Gen VIII',
  'Gen IX',
];

const VAULT_STORES = {
  pages: 'id, status, updatedAt',
  media: 'id, createdAt',
  meta: 'key',
};

export class VaultDatabase extends Dexie {
  pages!: Table<VaultPage, number>;
  media!: Table<MediaRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super('pokedex-vault');
    this.version(1).stores(VAULT_STORES);

    // Version 2: user-named sprite groups, multiple card slots, an optional
    // name image, and no anime video fields. Stored pages are normalized to
    // the current shape so old databases upgrade in one clean pass.
    this.version(2)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 3: remove media records that no page references anymore (for
    // example old anime videos).
    this.version(3)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        const pagesTable = transaction.table('pages');
        const mediaTable = transaction.table('media');
        const rawPages = (await pagesTable.toArray()) as unknown[];
        const normalized = rawPages
          .map((raw) => normalizeImportedPage(raw))
          .filter((page): page is VaultPage => page !== null);

        if (normalized.length > 0) {
          await pagesTable.bulkPut(normalized);
        }
        if (normalized.length !== rawPages.length) return;

        const usedIds = referencedMediaIdsForPages(normalized);
        const mediaKeys = (await mediaTable.toCollection().primaryKeys()) as unknown[];
        const staleIds = mediaKeys.filter(
          (key): key is string => typeof key === 'string' && !usedIds.has(key),
        );
        if (staleIds.length > 0) {
          await mediaTable.bulkDelete(staleIds);
        }
      });

    // Version 4: each sprite group holds one or more unnamed image boxes,
    // the Art gallery is added, and anime keeps only its image.
    this.version(4)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 5: optional type chips beside the name (empty for old pages).
    this.version(5)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 6: optional Variants section below Name (one empty slot for old pages).
    this.version(6)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 7: cards get a separate heading above and official name below.
    this.version(7)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 8: Other Sprites holds flat side-game sprite boxes with no group names.
    this.version(8)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });

    // Version 9: Cards starts with the three preset slots (Expensive, Popular,
    // Creative). An untouched legacy blank slot becomes those three slots.
    this.version(9)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'), {
          convertLegacyCardPresets: true,
        });
      });

    // Version 10: each variant gets optional type chips (empty for old variants).
    this.version(10)
      .stores(VAULT_STORES)
      .upgrade(async (transaction) => {
        await normalizeStoredPages(transaction.table('pages'));
      });
  }
}

interface NormalizePageOptions {
  /** Old databases and old backups turn a lone blank card into the presets. */
  convertLegacyCardPresets?: boolean;
}

async function normalizeStoredPages(
  pagesTable: {
    toArray: () => Promise<unknown[]>;
    bulkPut: (items: unknown[]) => Promise<unknown>;
  },
  options: NormalizePageOptions = {},
): Promise<void> {
  const rawPages = await pagesTable.toArray();
  const migrated = rawPages
    .map((raw) => normalizeImportedPage(raw, options))
    .filter((page): page is VaultPage => page !== null);
  if (migrated.length > 0) {
    await pagesTable.bulkPut(migrated);
  }
}

export const db = new VaultDatabase();

let initPromise: Promise<void> | null = null;

async function initVault(): Promise<void> {
  await db.transaction('rw', db.pages, db.media, db.meta, async () => {
    const initialized = await db.meta.get('initialized');
    const pageCount = await db.pages.count();

    if (pageCount === 0) {
      // First launch (or an empty database): only Page #001 exists.
      await db.pages.add(createEmptyPage(1));
    }

    if (!initialized) {
      await db.meta.put({ key: 'initialized', value: true });
    }
  });
}

/** Seeds Page #001 exactly once, before the app renders any vault data. */
export function ensureVaultInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = initVault().catch((error: unknown) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/**
 * Builds a complete stored page from the editable fields. A full put (not a
 * partial update) is important: removed images and optional properties must
 * really disappear from the stored record, not linger after a reload.
 */
function pageFromEditableFields(
  existing: VaultPage,
  fields: EditablePageFields,
  now: number,
): VaultPage {
  return {
    id: existing.id,
    status: existing.status,
    ...cloneEditableFields(fields),
    createdAt: existing.createdAt,
    updatedAt: now,
    completedAt: existing.completedAt,
  };
}

export async function savePageFields(pageId: number, fields: EditablePageFields): Promise<void> {
  await db.transaction('rw', db.pages, async () => {
    const existing = await db.pages.get(pageId);
    if (!existing) {
      throw new Error(`Page ${formatPageNumber(pageId)} no longer exists.`);
    }
    await db.pages.put(pageFromEditableFields(existing, fields, Date.now()));
  });
}

export interface CompletePageResult {
  page: VaultPage;
  nextPageId: number;
  createdNext: boolean;
  /** Set when this completion finishes the page's whole region wing. */
  wing: CompletedWingInfo | null;
}

/**
 * Marks a page complete and creates the next blank page when it does not
 * exist yet. Completed pages can be completed again after reopening without
 * overwriting pages that were already unlocked.
 */
export async function completeStoredPage(
  pageId: number,
  fields: EditablePageFields,
): Promise<CompletePageResult> {
  return db.transaction('rw', db.pages, async () => {
    const existing = await db.pages.get(pageId);
    if (!existing) {
      throw new Error(`Page ${formatPageNumber(pageId)} no longer exists.`);
    }

    const now = Date.now();
    const updatedPage: VaultPage = {
      ...pageFromEditableFields(existing, fields, now),
      status: 'complete',
      completedAt: existing.completedAt ?? now,
    };
    await db.pages.put(updatedPage);

    const nextPageId = pageId + 1;
    let createdNext = false;

    // The album stops at #1025; completing the last page adds no #1026 page.
    if (pageId < TOTAL_POKEMON) {
      const nextExisting = await db.pages.get(nextPageId);
      if (!nextExisting) {
        await db.pages.add(createEmptyPage(nextPageId, now));
        createdNext = true;
      }
    }

    // Check the whole region inside the same transaction so the wing seal and
    // page completion can never disagree, even with two tabs open.
    const region = getRegionForPage(pageId);
    const regionPages = await db.pages
      .where('id')
      .between(region.start, region.end, true, true)
      .toArray();
    const wing = getCompletedWing(region, regionPages, updatedPage.completedAt ?? now);

    return { page: updatedPage, nextPageId, createdNext, wing };
  });
}

export async function reopenStoredPage(pageId: number): Promise<VaultPage> {
  return db.transaction('rw', db.pages, async () => {
    const existing = await db.pages.get(pageId);
    if (!existing) {
      throw new Error(`Page ${formatPageNumber(pageId)} no longer exists.`);
    }

    const updatedPage: VaultPage = {
      ...existing,
      status: 'in_progress',
      completedAt: null,
      updatedAt: Date.now(),
    };
    await db.pages.put(updatedPage);
    return updatedPage;
  });
}

export async function deleteMediaRecords(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.media.bulkDelete(ids);
}

/**
 * Replaces the whole vault during a backup import. The animation library
 * comes from the backup, or an empty map for backups made before version 11;
 * saved placements, Sprite World copies, and sprite edits come from the
 * backup, or empty maps for older backups. The seed marker keeps the built-in
 * sample from reappearing after an import.
 */
export async function replaceVaultWithBackup(
  pages: VaultPage[],
  media: MediaRecord[],
  animations: SpriteAnimationLibrary,
  placements: WorldPlacementMap,
  spriteWorlds: SpriteWorldMap,
  spriteEdits: WorldSpriteEditMap,
): Promise<void> {
  await db.transaction('rw', db.pages, db.media, db.meta, async () => {
    await db.pages.clear();
    await db.media.clear();
    await db.pages.bulkPut(pages);
    if (media.length > 0) {
      await db.media.bulkPut(media);
    }
    await db.meta.put({ key: 'initialized', value: true });
    await db.meta.put({ key: ANIMATIONS_META_KEY, value: animations });
    await db.meta.put({ key: PLACEMENTS_META_KEY, value: placements });
    await db.meta.put({ key: SPRITE_WORLDS_META_KEY, value: spriteWorlds });
    await db.meta.put({ key: SPRITE_EDITS_META_KEY, value: spriteEdits });
    await db.meta.put({ key: WORLD_SEED_META_KEY, value: WORLD_SEED_VERSION });
    // The old vault's sample and draft sheet markers point at cleared media.
    await db.meta.delete(SAMPLE_SHEET_META_KEY);
    await db.meta.delete(PENDING_SHEET_META_KEY);
  });
}

/* -------------------------------------------------------------------------- */
/* Validation helpers shared with backup import and database upgrades          */
/* -------------------------------------------------------------------------- */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function parseMediaRef(value: unknown): MediaRef | undefined {
  if (!isRecord(value)) return undefined;
  const { id, mimeType, filename } = value;
  if (typeof id !== 'string' || !id || typeof mimeType !== 'string' || typeof filename !== 'string') {
    return undefined;
  }
  return { id, mimeType, filename };
}

function takeUniqueId(rawId: unknown, prefix: string, seen: Set<string>): string {
  if (typeof rawId === 'string' && rawId.trim() && !seen.has(rawId)) {
    seen.add(rawId);
    return rawId;
  }
  let id = createEntryId(prefix);
  while (seen.has(id)) id = createEntryId(prefix);
  seen.add(id);
  return id;
}

/** Converts the old Normal/Animated pair into plain image boxes. */
function legacySpriteSlots(
  groupId: string,
  normal: MediaRef | undefined,
  animated: MediaRef | undefined,
  animatedEnabled: boolean,
): SpriteSlot[] {
  const slots: SpriteSlot[] = [];
  const add = (image?: MediaRef) => {
    slots.push({
      id: `${groupId}-box-${slots.length + 1}`,
      ...(image ? { image } : {}),
    });
  };

  if (normal) add(normal);
  if (animated) add(animated);
  if (animatedEnabled && !animated) add();
  if (slots.length === 0) add();
  return slots;
}

function parseSpriteGroups(raw: Record<string, unknown>): SpriteGroup[] | null {
  const groups: SpriteGroup[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(raw.spriteGroups)) {
    if (raw.spriteGroups.length > MAX_SPRITE_GROUPS) return null;
    for (const entry of raw.spriteGroups) {
      if (!isRecord(entry)) continue;
      const groupId = takeUniqueId(entry.id, 'sprite', seenIds);
      let slots: SpriteSlot[];

      if (Array.isArray(entry.slots)) {
        if (entry.slots.length > MAX_SPRITES_PER_GROUP) return null;
        slots = [];
        const seenSlotIds = new Set<string>();
        for (const rawSlot of entry.slots) {
          if (!isRecord(rawSlot)) continue;
          const image = parseMediaRef(rawSlot.image);
          slots.push({
            id: takeUniqueId(rawSlot.id, 'sprite-box', seenSlotIds),
            ...(image ? { image } : {}),
          });
        }
        if (slots.length === 0) {
          slots.push({ id: createEntryId('sprite-box') });
        }
      } else {
        const normal = parseMediaRef(entry.normal);
        const animated = parseMediaRef(entry.animated);
        const animatedEnabled = entry.animatedEnabled === true || Boolean(animated);
        slots = legacySpriteSlots(groupId, normal, animated, animatedEnabled);
      }

      groups.push({
        id: groupId,
        label: asString(entry.label),
        slots,
      });
    }
  } else if (isRecord(raw.sprites)) {
    // Version 1 stored nine fixed generation entries in a numeric map.
    for (let generation = 1; generation <= LEGACY_GEN_LABELS.length; generation += 1) {
      const pair = raw.sprites[String(generation)];
      if (!isRecord(pair)) continue;
      const normal = parseMediaRef(pair.normal);
      const animated = parseMediaRef(pair.animated);
      if (!normal && !animated) continue;
      const groupId = takeUniqueId(undefined, 'sprite', seenIds);
      groups.push({
        id: groupId,
        label: LEGACY_GEN_LABELS[generation - 1],
        slots: legacySpriteSlots(groupId, normal, animated, Boolean(animated)),
      });
    }
  }

  if (groups.length === 0) {
    groups.push(createEmptySpriteGroup());
  }
  return groups;
}

function isLegacyBlankCard(card: CardEntry): boolean {
  return (
    card.preset !== true &&
    !card.image &&
    (card.label ?? '').trim().length === 0 &&
    (card.name ?? '').trim().length === 0
  );
}

function parseCards(
  raw: Record<string, unknown>,
  options: NormalizePageOptions = {},
): CardEntry[] | null {
  const cards: CardEntry[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(raw.cards)) {
    if (raw.cards.length > MAX_CARDS) return null;
    for (const entry of raw.cards) {
      if (!isRecord(entry)) continue;
      const image = parseMediaRef(entry.image);
      cards.push({
        id: takeUniqueId(entry.id, 'card', seenIds),
        label: asString(entry.label),
        name: asString(entry.name),
        ...(isCardRarityValue(entry.rarity) ? { rarity: entry.rarity } : {}),
        ...(entry.preset === true ? { preset: true } : {}),
        ...(image ? { image } : {}),
      });
    }
  } else if (isRecord(raw.famousCard)) {
    // Version 1 had one "Most Famous Card" slot.
    const image = parseMediaRef(raw.famousCard.image);
    cards.push({
      id: takeUniqueId(undefined, 'card', seenIds),
      label: asString(raw.famousCard.label),
      name: asString(raw.famousCard.name),
      ...(image ? { image } : {}),
    });
  }

  // Empty pages and new pages get the three preset slots. A lone blank card
  // is converted only for old databases and old backups; a current backup
  // keeps a single blank card if the user chose to keep only one slot.
  if (cards.length === 0) {
    return createDefaultCards();
  }
  if (options.convertLegacyCardPresets && cards.length === 1 && isLegacyBlankCard(cards[0])) {
    return createDefaultCards();
  }
  return cards;
}

function parseArt(raw: Record<string, unknown>): ArtEntry[] | null {
  if (!Array.isArray(raw.art)) return [createEmptyArt()];
  if (raw.art.length > MAX_ART) return null;

  const entries: ArtEntry[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw.art) {
    if (!isRecord(entry)) continue;
    const image = parseMediaRef(entry.image);
    entries.push({
      id: takeUniqueId(entry.id, 'art', seenIds),
      ...(image ? { image } : {}),
    });
  }
  if (entries.length === 0) entries.push(createEmptyArt());
  return entries;
}

function parseOtherSprites(raw: Record<string, unknown>): SpriteSlot[] | null {
  if (!Array.isArray(raw.otherSprites)) return [createEmptyOtherSprite()];
  if (raw.otherSprites.length > MAX_OTHER_SPRITES) return null;

  const slots: SpriteSlot[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw.otherSprites) {
    if (!isRecord(entry)) continue;
    const image = parseMediaRef(entry.image);
    slots.push({
      id: takeUniqueId(entry.id, 'other-sprite', seenIds),
      ...(image ? { image } : {}),
    });
  }
  if (slots.length === 0) slots.push(createEmptyOtherSprite());
  return slots;
}

function parseVariants(raw: Record<string, unknown>): VariantEntry[] | null {
  if (!Array.isArray(raw.variants)) return [createEmptyVariant()];
  if (raw.variants.length > MAX_VARIANTS) return null;

  const entries: VariantEntry[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw.variants) {
    if (!isRecord(entry)) continue;
    const image = parseMediaRef(entry.image);
    entries.push({
      id: takeUniqueId(entry.id, 'variant', seenIds),
      label: asString(entry.label),
      types: normalizePokemonTypes(entry.types),
      ...(image ? { image } : {}),
    });
  }
  if (entries.length === 0) entries.push(createEmptyVariant());
  return entries;
}

function parseAnime(raw: Record<string, unknown>): Anime {
  // Old pages and backups used firstAnime and stored episode fields. Only
  // the image is kept now; legacy video and episode fields are dropped.
  const source = isRecord(raw.anime)
    ? raw.anime
    : isRecord(raw.firstAnime)
      ? raw.firstAnime
      : {};
  const image = parseMediaRef(source.image);
  return image ? { image } : {};
}

/**
 * Converts untrusted page JSON (or an old stored page) into a safe VaultPage.
 * Accepts both the version 1 layout and the current layout.
 */
export function normalizeImportedPage(
  raw: unknown,
  options: NormalizePageOptions = {},
): VaultPage | null {
  if (!isRecord(raw)) return null;

  const id = raw.id;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) return null;
  if (id > TOTAL_POKEMON) return null;

  const rawStatus = raw.status;
  let status: StoredPageStatus;
  if (rawStatus === 'complete') {
    status = 'complete';
  } else if (rawStatus === 'in_progress' || rawStatus === 'locked') {
    // Locked pages are virtual slots; every stored page is unlocked.
    status = 'in_progress';
  } else {
    return null;
  }

  const spriteGroups = parseSpriteGroups(raw);
  if (!spriteGroups) return null;
  const otherSprites = parseOtherSprites(raw);
  if (!otherSprites) return null;
  const cards = parseCards(raw, options);
  if (!cards) return null;
  const art = parseArt(raw);
  if (!art) return null;
  const variants = parseVariants(raw);
  if (!variants) return null;

  const now = Date.now();
  const createdAt = asTimestamp(raw.createdAt, now);
  const updatedAt = asTimestamp(raw.updatedAt, createdAt);
  const nameImage = parseMediaRef(raw.nameImage);

  const completedAtRaw = raw.completedAt;
  const completedAt =
    status === 'complete'
      ? typeof completedAtRaw === 'number' && Number.isFinite(completedAtRaw)
        ? completedAtRaw
        : updatedAt
      : null;

  return {
    id,
    status,
    name: asString(raw.name),
    types: normalizePokemonTypes(raw.types),
    description: asString(raw.description),
    ...(nameImage ? { nameImage } : {}),
    variants,
    spriteGroups,
    otherSprites,
    cards,
    art,
    anime: parseAnime(raw),
    notes: asString(raw.notes),
    createdAt,
    updatedAt,
    completedAt,
  };
}

/** Removes references to media that is not present in a backup. */
export function stripMissingMediaRefs(page: VaultPage, availableIds: Set<string>): VaultPage {
  const fields = pickEditableFields(page);
  const keep = (ref: MediaRef | undefined): MediaRef | undefined =>
    ref && availableIds.has(ref.id) ? ref : undefined;

  const keptFields = cloneEditableFields({
    ...fields,
    nameImage: keep(fields.nameImage),
    spriteGroups: fields.spriteGroups.map((group) => ({
      ...group,
      slots: group.slots.map((slot) => ({
        ...slot,
        image: keep(slot.image),
      })),
    })),
    otherSprites: fields.otherSprites.map((slot) => ({
      ...slot,
      image: keep(slot.image),
    })),
    cards: fields.cards.map((card) => ({
      ...card,
      image: keep(card.image),
    })),
    art: fields.art.map((entry) => ({
      ...entry,
      image: keep(entry.image),
    })),
    variants: fields.variants.map((variant) => ({
      ...variant,
      image: keep(variant.image),
    })),
    anime: {
      ...fields.anime,
      image: keep(fields.anime.image),
    },
  });

  const { nameImage: _droppedNameImage, ...pageWithoutNameImage } = page;
  return {
    ...pageWithoutNameImage,
    ...keptFields,
  };
}

export function referencedMediaIdsForPages(pages: VaultPage[]): Set<string> {
  const ids = new Set<string>();
  for (const page of pages) {
    for (const id of collectMediaIdsFromFields(pickEditableFields(page))) {
      ids.add(id);
    }
  }
  return ids;
}
