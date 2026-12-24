import type { PokemonType } from './pokemonTypes';

export type PageStatus = 'locked' | 'in_progress' | 'complete';
export type StoredPageStatus = Exclude<PageStatus, 'locked'>;

export interface MediaRef {
  id: string;
  mimeType: string;
  filename: string;
}

/**
 * New uploads are always images. The video kind remains so backups made
 * before the anime video slot was removed can still be validated.
 */
export type MediaKind = 'image' | 'video';

export interface MediaRecord extends MediaRef {
  blob: Blob;
  thumbBlob?: Blob;
  kind: MediaKind;
  width?: number;
  height?: number;
  createdAt: number;
}

/**
 * One image box inside a sprite group. Still images stay still and animated
 * files (GIF, WebP, APNG) play on their own; there is no separate slot type.
 */
export interface SpriteSlot {
  id: string;
  image?: MediaRef;
}

/** One user-named sprite group. It always holds at least one image box. */
export interface SpriteGroup {
  id: string;
  label: string;
  slots: SpriteSlot[];
}

export type CardRarity =
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'ultra-rare'
  | 'secret-rare'
  | 'promo';

/**
 * One card highlight slot with a heading above the card and an official name below.
 * New pages start with three presets: Expensive, Popular, and Creative.
 */
export interface CardEntry {
  id: string;
  /** Heading above the card, for example "Expensive" or "Popular". */
  label: string;
  /** Official card name below the card; blank shows "Card 01", etc. */
  name: string;
  /** Rarity group set by the collector; older cards without it use heading words. */
  rarity?: CardRarity;
  /** True only on the untouched preset slots a new page starts with. */
  preset?: true;
  image?: MediaRef;
}

/** One optional alternate form of the same Pokémon (regional, Mega, etc.). */
export interface VariantEntry {
  id: string;
  label: string;
  /** Up to two types for this form; Mega and regional forms can differ from the base form. */
  types: PokemonType[];
  image?: MediaRef;
}

/** One image box in the Art gallery. */
export interface ArtEntry {
  id: string;
  image?: MediaRef;
}

export interface Anime {
  image?: MediaRef;
}

export interface VaultPage {
  id: number;
  status: StoredPageStatus;
  name: string;
  /** Up to two Pokémon types, shown as colored chips beside the name. */
  types: PokemonType[];
  nameImage?: MediaRef;
  description: string;
  /** Optional alternate forms, shown side by side right below Name. */
  variants: VariantEntry[];
  spriteGroups: SpriteGroup[];
  /** Flat side-game sprite boxes shown in Other Sprites; these have no group names. */
  otherSprites: SpriteSlot[];
  cards: CardEntry[];
  art: ArtEntry[];
  anime: Anime;
  /** Kept in storage for old pages and backups; the notes field is hidden for now. */
  notes: string;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

/** A clipped loop from a sprite sheet, played in order at its own frame rate. */
export interface AnimationClip {
  /** Zero-based frame cells in the sheet grid, in row-major order. */
  frames: number[];
  /** Frames per second for the loop. */
  fps: number;
}

export type WalkDirection = 'down' | 'left' | 'right' | 'up';

/** Matte colour removed from every cut frame so only the sprite stays. */
export interface BackgroundKey {
  /** Hex colour such as #a0b080. */
  color: string;
  /** Per-channel match distance, 0 to 100. Only matte pixels joined to the frame edge are cleared. */
  tolerance: number;
}

/**
 * One Pokémon's cut sprite sheet, saved in the vault's meta store. The sheet
 * file stays untouched in the media store; cutting happens on screen only.
 */
export interface SpriteAnimation {
  /** Stable id for this animation, so one page can keep several animations. */
  id: string;
  /** User-facing name such as "Walk" or "Sleep". Empty on older saves. */
  name: string;
  pageId: number;
  sheet: MediaRef;
  columns: number;
  rows: number;
  /** Optional matte removal, for sheets whose background is not transparent. */
  background?: BackgroundKey;
  /** Linked walk cycles; a missing direction falls back to another row. */
  walk: Partial<Record<WalkDirection, AnimationClip>>;
  /** Optional one-shot jump clip played when a Pokémon is chosen in the world. */
  jump?: AnimationClip;
  updatedAt: number;
}

/** Saved animations keyed by page number as a string. */
export type SpriteAnimationMap = Record<string, SpriteAnimation>;

/** Every saved animation for each page, in display order (the first is the page's main animation). */
export type SpriteAnimationLibrary = Record<string, SpriteAnimation[]>;

/** A manual spot where the collector placed a Pokémon, as 0–1 shares of the map. */
export interface WorldPlacement {
  /** 0–1 across the map. */
  u: number;
  /** 0–1 down the map. */
  v: number;
}

/** Saved placements keyed by page number as a string. */
export type WorldPlacementMap = Record<string, WorldPlacement>;

/** Size and walk speed for one Pokémon, set in the World edit window. */
export interface WorldSpriteEdit {
  /** Sprite size multiplier: 0.5 to 2.5, where 1 is the normal map size. */
  scale: number;
  /** Walk animation frames per second: 1 to 24. */
  fps: number;
}

/** Saved sprite edits keyed by page number as a string. */
export type WorldSpriteEditMap = Record<string, WorldSpriteEdit>;

/** One animated copy of a page's Pokémon placed in that page's Sprite World. */
export interface SpriteWorldInstance {
  id: string;
  /** 0–1 across the Sprite World scene. */
  u: number;
  /** 0–1 down the scene, at the sprite's feet. */
  v: number;
  /** Size multiplier: 0.5 to 2.5, where 1 is the normal scene size. */
  scale: number;
  /** The saved animation this copy plays; missing means the page's main animation. */
  animationId?: string;
}

/** Saved Sprite World copies keyed by page number as a string. */
export type SpriteWorldMap = Record<string, SpriteWorldInstance[]>;

export type EditablePageFields = Pick<
  VaultPage,
  | 'name'
  | 'types'
  | 'nameImage'
  | 'description'
  | 'variants'
  | 'spriteGroups'
  | 'otherSprites'
  | 'cards'
  | 'art'
  | 'anime'
  | 'notes'
>;
