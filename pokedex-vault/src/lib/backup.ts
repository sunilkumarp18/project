import JSZip from 'jszip';
import {
  db,
  isRecord,
  normalizeImportedPage,
  referencedMediaIdsForPages,
  replaceVaultWithBackup,
  stripMissingMediaRefs,
} from './db';
import { extensionForMime } from './media';
import { TOTAL_POKEMON } from './pages';
import {
  ANIMATIONS_META_KEY,
  MAX_ANIMATIONS_PER_PAGE,
  PLACEMENTS_META_KEY,
  SPRITE_EDITS_META_KEY,
  SPRITE_WORLDS_META_KEY,
  normalizeAnimationLibrary,
  normalizeSpriteAnimation,
} from './spriteSheet';
import {
  normalizeSpriteWorldMap,
  strictSpriteWorldInstances,
} from './spriteWorld';
import type {
  MediaKind,
  MediaRecord,
  SpriteAnimation,
  SpriteAnimationLibrary,
  SpriteAnimationMap,
  SpriteWorldInstance,
  SpriteWorldMap,
  VaultPage,
  WorldPlacementMap,
  WorldSpriteEditMap,
} from './types';
import {
  WORLD_EDIT_MAX_FPS,
  WORLD_EDIT_MAX_SCALE,
  WORLD_EDIT_MIN_FPS,
  WORLD_EDIT_MIN_SCALE,
  normalizePlacementMap,
  normalizeSpriteEditMap,
} from './world';

export const BACKUP_FORMAT = 'pokedex-vault-backup';
/** Version 15 adds several animations per page and movable/resizable Sprite World copies. */
export const BACKUP_VERSION = 15;
/** Version 11 added world animations. */
const WORLD_BACKUP_VERSION = 11;
/** Version 12 added saved sprite placements. */
const PLACEMENT_BACKUP_VERSION = 12;
/** Version 13 added saved Sprite World copies. */
const SPRITE_WORLD_BACKUP_VERSION = 13;
/** Version 14 added saved world sprite edits (size and walk speed). */
const SPRITE_EDIT_BACKUP_VERSION = 14;
/** Version 15 allows several saved animations per page and per-copy size/animation links. */
const ANIMATION_LIBRARY_BACKUP_VERSION = 15;
/** Version 8 added preset card flags; older backups may hold one unmarked blank card. */
const PRESET_CARD_BACKUP_VERSION = 8;

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface BackupManifest {
  format: string;
  version: number;
  app: string;
  exportedAt: string;
  pageCount: number;
  completedCount: number;
  mediaCount: number;
}

export interface BackupMediaEntry {
  id: string;
  kind: MediaKind;
  mimeType: string;
  filename: string;
  file: string;
  thumbFile?: string;
  width?: number;
  height?: number;
  createdAt: number;
}

interface BackupPlacementEntry {
  pageId: number;
  u: number;
  v: number;
}

interface BackupSpriteWorldEntry {
  pageId: number;
  instances: SpriteWorldInstance[];
}

interface BackupSpriteEditEntry {
  pageId: number;
  scale: number;
  fps: number;
}

interface BackupVaultJson {
  version: number;
  pages: VaultPage[];
  media: BackupMediaEntry[];
  animations: SpriteAnimation[];
  placements: BackupPlacementEntry[];
  spriteWorlds: BackupSpriteWorldEntry[];
  spriteEdits: BackupSpriteEditEntry[];
}

export interface BackupPreview {
  zip: JSZip;
  manifest: BackupManifest;
  pages: VaultPage[];
  media: BackupMediaEntry[];
  /** Main animation of each page; empty for backups made before version 11. */
  animations: SpriteAnimationMap;
  /** Every saved animation for each page (version 15+; older backups hold one per page). */
  animationLibrary: SpriteAnimationLibrary;
  /** Saved sprite placements; empty for backups made before version 12. */
  placements: WorldPlacementMap;
  /** Saved Sprite World copies; empty for backups made before version 13. */
  spriteWorlds: SpriteWorldMap;
  /** Saved world sprite edits; empty for backups made before version 14. */
  spriteEdits: WorldSpriteEditMap;
  referencedMediaCount: number;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  pageCount: number;
  completedCount: number;
  mediaCount: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function fileStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function thumbExtension(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/jpeg') return 'jpg';
  return 'webp';
}

/**
 * Packs every unlocked page, the media index, and all referenced original
 * files (plus generated thumbnails) into one .zip.
 */
export async function exportVaultBackup(): Promise<ExportResult> {
  let allPages: VaultPage[];
  let allMedia: MediaRecord[];
  let animationsRecord: { key: string; value: unknown } | undefined;
  let placementsRecord: { key: string; value: unknown } | undefined;
  let spriteWorldsRecord: { key: string; value: unknown } | undefined;
  let spriteEditsRecord: { key: string; value: unknown } | undefined;
  try {
    [allPages, allMedia, animationsRecord, placementsRecord, spriteWorldsRecord, spriteEditsRecord] =
      await Promise.all([
        db.pages.orderBy('id').toArray(),
        db.media.toArray(),
        db.meta.get(ANIMATIONS_META_KEY),
        db.meta.get(PLACEMENTS_META_KEY),
        db.meta.get(SPRITE_WORLDS_META_KEY),
        db.meta.get(SPRITE_EDITS_META_KEY),
    ]);
  } catch {
    throw new BackupError('Could not read the vault from browser storage.');
  }

  if (allPages.length === 0) {
    throw new BackupError('The vault has no pages to export.');
  }

  const mediaById = new Map(allMedia.map((record) => [record.id, record]));
  const availableIds = new Set(mediaById.keys());
  // Drop stale references (if any) so a backup is always importable.
  const pages = allPages
    .map((page) => stripMissingMediaRefs(page, availableIds))
    .sort((a, b) => a.id - b.id);

  // World animations travel with their sprite sheets. An animation whose
  // sheet file is gone is dropped rather than making the backup unreadable.
  const animationLibrary: SpriteAnimationLibrary = {};
  const animations: SpriteAnimation[] = [];
  for (const key of Object.keys(normalizeAnimationLibrary(animationsRecord?.value)).sort(
    (a, b) => Number(a) - Number(b),
  )) {
    const list = normalizeAnimationLibrary(animationsRecord?.value)[key].filter((animation) =>
      mediaById.has(animation.sheet.id),
    );
    if (list.length === 0) continue;
    animationLibrary[key] = list;
    animations.push(...list);
  }

  // Placements only mean something for pages that have a saved animation.
  const animatedIds = new Set(animations.map((animation) => animation.pageId));
  const placements: BackupPlacementEntry[] = Object.entries(
    normalizePlacementMap(placementsRecord?.value),
  )
    .filter(([id]) => animatedIds.has(Number(id)))
    .map(([id, placement]) => ({ pageId: Number(id), u: placement.u, v: placement.v }))
    .sort((a, b) => a.pageId - b.pageId);

  // Sprite World copies also need a saved animation for their page.
  const spriteWorlds: BackupSpriteWorldEntry[] = Object.entries(
    normalizeSpriteWorldMap(spriteWorldsRecord?.value),
  )
    .filter(([id, list]) => animatedIds.has(Number(id)) && list.length > 0)
    .map(([id, list]) => ({ pageId: Number(id), instances: list }))
    .sort((a, b) => a.pageId - b.pageId);

  // Sprite edits (size and speed) also need a saved animation for their page.
  const spriteEdits: BackupSpriteEditEntry[] = Object.entries(
    normalizeSpriteEditMap(spriteEditsRecord?.value),
  )
    .filter(([id]) => animatedIds.has(Number(id)))
    .map(([id, edit]) => ({ pageId: Number(id), scale: edit.scale, fps: edit.fps }))
    .sort((a, b) => a.pageId - b.pageId);

  const usedIds = referencedMediaIdsForPages(pages);
  for (const animation of animations) usedIds.add(animation.sheet.id);

  const zip = new JSZip();
  const mediaEntries: BackupMediaEntry[] = [];

  for (const id of usedIds) {
    const record = mediaById.get(id);
    if (!record) continue;

    const extension = extensionForMime(record.mimeType);
    const filePath = `media/${record.id}.${extension}`;
    zip.file(filePath, record.blob, { binary: true, compression: 'STORE' });

    let thumbFile: string | undefined;
    if (record.thumbBlob) {
      thumbFile = `thumbs/${record.id}.${thumbExtension(record.thumbBlob.type)}`;
      zip.file(thumbFile, record.thumbBlob, { binary: true, compression: 'STORE' });
    }

    mediaEntries.push({
      id: record.id,
      kind: record.kind,
      mimeType: record.mimeType,
      filename: record.filename,
      file: filePath,
      ...(thumbFile ? { thumbFile } : {}),
      ...(typeof record.width === 'number' ? { width: record.width } : {}),
      ...(typeof record.height === 'number' ? { height: record.height } : {}),
      createdAt: record.createdAt,
    });
  }

  mediaEntries.sort((a, b) => a.id.localeCompare(b.id));

  const now = new Date();
  const completedCount = pages.filter((page) => page.status === 'complete').length;
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    app: 'Pokédex Vault',
    exportedAt: now.toISOString(),
    pageCount: pages.length,
    completedCount,
    mediaCount: mediaEntries.length,
  };
  const vault: BackupVaultJson = {
    version: BACKUP_VERSION,
    pages,
    media: mediaEntries,
    animations,
    placements,
    spriteWorlds,
    spriteEdits,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('vault.json', JSON.stringify(vault, null, 2));

  let blob: Blob;
  try {
    blob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  } catch {
    throw new BackupError('Could not build the backup file. Try again.');
  }

  return {
    blob,
    filename: `pokedex-vault-backup-${fileStamp(now)}.zip`,
    pageCount: pages.length,
    completedCount,
    mediaCount: mediaEntries.length,
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function readMediaEntry(raw: unknown, zip: JSZip, fallbackTime: number): BackupMediaEntry {
  if (!isRecord(raw)) throw new BackupError('The backup media list is damaged.');

  const { id, mimeType, filename, file, thumbFile, kind, width, height, createdAt } = raw;
  if (typeof id !== 'string' || !id || typeof file !== 'string' || !file) {
    throw new BackupError('The backup media list is damaged.');
  }
  if (typeof mimeType !== 'string' || !/^(?:image|video)\//i.test(mimeType)) {
    throw new BackupError('The backup contains a media file with an unsupported type.');
  }
  if (!zip.file(file)) {
    throw new BackupError(`The backup is missing a media file (${file}).`);
  }

  const normalizedKind: MediaKind =
    kind === 'video' || /^video\//i.test(mimeType) ? 'video' : 'image';

  const entry: BackupMediaEntry = {
    id,
    kind: normalizedKind,
    mimeType,
    filename: typeof filename === 'string' && filename ? filename : `${id}.${extensionForMime(mimeType)}`,
    file,
    createdAt:
      typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0
        ? createdAt
        : fallbackTime,
  };

  if (typeof thumbFile === 'string' && thumbFile && zip.file(thumbFile)) {
    entry.thumbFile = thumbFile;
  }
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) entry.width = width;
  if (typeof height === 'number' && Number.isFinite(height) && height > 0) entry.height = height;
  return entry;
}

/**
 * Reads and validates a backup .zip without touching the current vault.
 * The returned preview is shown in the confirmation dialog first.
 */
export async function readBackupFile(file: File): Promise<BackupPreview> {
  if (!file || file.size === 0) {
    throw new BackupError('That backup file is empty.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new BackupError('That file is not a readable .zip backup.');
  }

  const manifestEntry = zip.file('manifest.json');
  const vaultEntry = zip.file('vault.json');
  if (!manifestEntry || !vaultEntry) {
    throw new BackupError(
      'This .zip is not a Pokédex Vault backup. manifest.json or vault.json is missing.',
    );
  }

  let manifestRaw: unknown;
  let vaultRaw: unknown;
  try {
    manifestRaw = JSON.parse(await manifestEntry.async('string'));
    vaultRaw = JSON.parse(await vaultEntry.async('string'));
  } catch {
    throw new BackupError('The backup data is damaged and cannot be read.');
  }

  if (!isRecord(manifestRaw) || manifestRaw.format !== BACKUP_FORMAT) {
    throw new BackupError('This .zip was not created by Pokédex Vault.');
  }
  if (typeof manifestRaw.version !== 'number' || !Number.isInteger(manifestRaw.version)) {
    throw new BackupError('The backup version is not valid.');
  }
  if (manifestRaw.version > BACKUP_VERSION) {
    throw new BackupError('This backup was made with a newer version of Pokédex Vault.');
  }
  if (manifestRaw.version < 1) {
    throw new BackupError('The backup version is not supported.');
  }

  if (!isRecord(vaultRaw) || !Array.isArray(vaultRaw.pages) || !Array.isArray(vaultRaw.media)) {
    throw new BackupError('The backup vault data is damaged.');
  }

  const fallbackTime = Date.now();
  if (vaultRaw.pages.length === 0) {
    throw new BackupError('The backup contains no pages.');
  }
  if (vaultRaw.pages.length > TOTAL_POKEMON) {
    throw new BackupError(`The backup contains more than ${TOTAL_POKEMON} pages.`);
  }

  const mediaEntries: BackupMediaEntry[] = [];
  const mediaIds = new Set<string>();
  for (const rawMedia of vaultRaw.media) {
    const entry = readMediaEntry(rawMedia, zip, fallbackTime);
    if (mediaIds.has(entry.id)) {
      throw new BackupError('The backup contains duplicate media entries.');
    }
    mediaIds.add(entry.id);
    mediaEntries.push(entry);
  }

  const pages: VaultPage[] = [];
  const convertLegacyCardPresets = manifestRaw.version < PRESET_CARD_BACKUP_VERSION;
  for (const rawPage of vaultRaw.pages) {
    const page = normalizeImportedPage(rawPage, { convertLegacyCardPresets });
    if (!page) throw new BackupError('The backup contains a page that cannot be read.');
    pages.push(page);
  }
  pages.sort((a, b) => a.id - b.id);

  for (let index = 0; index < pages.length; index += 1) {
    if (pages[index].id !== index + 1) {
      throw new BackupError('The backup pages are not in sequential order.');
    }
  }

  const missingIds = new Set<string>();
  for (const page of pages) {
    for (const id of referencedMediaIdsForPages([page])) {
      if (!mediaIds.has(id)) missingIds.add(id);
    }
  }
  if (missingIds.size > 0) {
    throw new BackupError('The backup is missing media that its pages need.');
  }

  // World animations (version 11+). Bad entries reject the backup before
  // anything is changed; animations for pages not in the backup are ignored.
  // Version 15+ may hold several animations per page with unique ids.
  const animationLibrary: SpriteAnimationLibrary = {};
  const animations: SpriteAnimationMap = {};
  if (manifestRaw.version >= WORLD_BACKUP_VERSION) {
    const rawAnimations = vaultRaw.animations;
    if (rawAnimations !== undefined && !Array.isArray(rawAnimations)) {
      throw new BackupError('The backup world animation data is damaged.');
    }
    const pageIds = new Set(pages.map((page) => page.id));
    const multi = manifestRaw.version >= ANIMATION_LIBRARY_BACKUP_VERSION;
    for (const rawAnimation of Array.isArray(rawAnimations) ? rawAnimations : []) {
      const animation = normalizeSpriteAnimation(rawAnimation);
      if (!animation) {
        throw new BackupError('The backup contains a world animation that cannot be read.');
      }
      if (!pageIds.has(animation.pageId)) continue;
      const key = String(animation.pageId);
      const existing = animationLibrary[key] ?? [];
      if (!multi && existing.length > 0) {
        throw new BackupError('The backup contains duplicate world animations.');
      }
      if (existing.some((entry) => entry.id === animation.id)) {
        throw new BackupError('The backup contains duplicate world animations.');
      }
      if (multi && existing.length >= MAX_ANIMATIONS_PER_PAGE) {
        throw new BackupError('The backup contains too many world animations for one page.');
      }
      if (!mediaIds.has(animation.sheet.id)) {
        throw new BackupError('The backup is missing a sprite sheet for one of its world animations.');
      }
      animationLibrary[key] = [...existing, animation];
      if (!animations[key]) animations[key] = animation;
    }
  }
  // Saved sprite placements (version 12+). Only placements for animated pages
  // are kept; a damaged entry rejects the backup before anything changes.
  const placements: WorldPlacementMap = {};
  if (manifestRaw.version >= PLACEMENT_BACKUP_VERSION) {
    const rawPlacements = vaultRaw.placements;
    if (rawPlacements !== undefined && !Array.isArray(rawPlacements)) {
      throw new BackupError('The backup world placement data is damaged.');
    }
    for (const rawPlacement of Array.isArray(rawPlacements) ? rawPlacements : []) {
      if (!isRecord(rawPlacement)) {
        throw new BackupError('The backup contains a world placement that cannot be read.');
      }
      const { pageId, u, v } = rawPlacement;
      if (
        typeof pageId !== 'number' ||
        !Number.isInteger(pageId) ||
        typeof u !== 'number' ||
        !Number.isFinite(u) ||
        u < 0 ||
        u > 1 ||
        typeof v !== 'number' ||
        !Number.isFinite(v) ||
        v < 0 ||
        v > 1
      ) {
        throw new BackupError('The backup contains a world placement that cannot be read.');
      }
      const key = String(pageId);
      if (placements[key]) {
        throw new BackupError('The backup contains duplicate world placements.');
      }
      if (!animations[key]) continue;
      placements[key] = { u, v };
    }
  }
  // Saved Sprite World copies (version 13+). Only lists for animated pages
  // are kept; a damaged entry rejects the backup before anything changes.
  const spriteWorlds: SpriteWorldMap = {};
  if (manifestRaw.version >= SPRITE_WORLD_BACKUP_VERSION) {
    const rawSpriteWorlds = vaultRaw.spriteWorlds;
    if (rawSpriteWorlds !== undefined && !Array.isArray(rawSpriteWorlds)) {
      throw new BackupError('The backup Sprite World data is damaged.');
    }
    for (const rawEntry of Array.isArray(rawSpriteWorlds) ? rawSpriteWorlds : []) {
      if (!isRecord(rawEntry)) {
        throw new BackupError('The backup contains Sprite World data that cannot be read.');
      }
      const { pageId, instances: rawInstances } = rawEntry;
      if (typeof pageId !== 'number' || !Number.isInteger(pageId)) {
        throw new BackupError('The backup contains Sprite World data that cannot be read.');
      }
      const instances = strictSpriteWorldInstances(rawInstances);
      if (!instances) {
        throw new BackupError('The backup contains Sprite World data that cannot be read.');
      }
      const key = String(pageId);
      if (spriteWorlds[key]) {
        throw new BackupError('The backup contains duplicate Sprite World lists.');
      }
      if (!animations[key] || instances.length === 0) continue;
      spriteWorlds[key] = instances;
    }
  }
  // Saved world sprite edits (version 14+). Only edits for animated pages are
  // kept; a damaged entry rejects the backup before anything changes.
  const spriteEdits: WorldSpriteEditMap = {};
  if (manifestRaw.version >= SPRITE_EDIT_BACKUP_VERSION) {
    const rawSpriteEdits = vaultRaw.spriteEdits;
    if (rawSpriteEdits !== undefined && !Array.isArray(rawSpriteEdits)) {
      throw new BackupError('The backup sprite edit data is damaged.');
    }
    for (const rawEdit of Array.isArray(rawSpriteEdits) ? rawSpriteEdits : []) {
      if (!isRecord(rawEdit)) {
        throw new BackupError('The backup contains a sprite edit that cannot be read.');
      }
      const { pageId, scale, fps } = rawEdit;
      if (
        typeof pageId !== 'number' ||
        !Number.isInteger(pageId) ||
        typeof scale !== 'number' ||
        !Number.isFinite(scale) ||
        scale < WORLD_EDIT_MIN_SCALE ||
        scale > WORLD_EDIT_MAX_SCALE ||
        Math.abs(scale * 20 - Math.round(scale * 20)) > 1e-9 ||
        typeof fps !== 'number' ||
        !Number.isInteger(fps) ||
        fps < WORLD_EDIT_MIN_FPS ||
        fps > WORLD_EDIT_MAX_FPS
      ) {
        throw new BackupError('The backup contains a sprite edit that cannot be read.');
      }
      const key = String(pageId);
      if (spriteEdits[key]) {
        throw new BackupError('The backup contains duplicate sprite edits.');
      }
      if (!animations[key]) continue;
      spriteEdits[key] = { scale, fps };
    }
  }

  const referencedIds = referencedMediaIdsForPages(pages);
  for (const list of Object.values(animationLibrary)) {
    for (const animation of list) referencedIds.add(animation.sheet.id);
  }
  const completedCount = pages.filter((page) => page.status === 'complete').length;
  const exportedAtRaw = manifestRaw.exportedAt;
  const exportedAt =
    typeof exportedAtRaw === 'string' && !Number.isNaN(Date.parse(exportedAtRaw))
      ? exportedAtRaw
      : new Date().toISOString();

  return {
    zip,
    pages,
    media: mediaEntries,
    animations,
    animationLibrary,
    placements,
    spriteWorlds,
    spriteEdits,
    referencedMediaCount: referencedIds.size,
    manifest: {
      format: BACKUP_FORMAT,
      version: manifestRaw.version,
      app: 'Pokédex Vault',
      exportedAt,
      pageCount: pages.length,
      completedCount,
      mediaCount: referencedIds.size,
    },
  };
}

/**
 * Extracts the media blobs for a validated preview and replaces the vault in
 * one IndexedDB transaction. The current vault is not touched before every
 * media file has been read successfully.
 */
export async function importBackup(
  preview: BackupPreview,
): Promise<{ pageCount: number; completedCount: number; mediaCount: number }> {
  const usedIds = referencedMediaIdsForPages(preview.pages);
  for (const list of Object.values(preview.animationLibrary)) {
    for (const animation of list) usedIds.add(animation.sheet.id);
  }
  const media: MediaRecord[] = [];

  for (const entry of preview.media) {
    if (!usedIds.has(entry.id)) continue;

    const fileEntry = preview.zip.file(entry.file);
    if (!fileEntry) {
      throw new BackupError(`The backup is missing a media file (${entry.file}).`);
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await fileEntry.async('arraybuffer');
    } catch {
      throw new BackupError('A media file in the backup could not be read.');
    }
    if (buffer.byteLength === 0) {
      throw new BackupError('A media file in the backup is empty.');
    }

    const record: MediaRecord = {
      id: entry.id,
      kind: entry.kind,
      mimeType: entry.mimeType,
      filename: entry.filename,
      blob: new Blob([buffer], { type: entry.mimeType }),
      createdAt: entry.createdAt,
      ...(entry.width ? { width: entry.width } : {}),
      ...(entry.height ? { height: entry.height } : {}),
    };

    if (entry.thumbFile) {
      const thumbEntry = preview.zip.file(entry.thumbFile);
      if (thumbEntry) {
        try {
          const thumbBuffer = await thumbEntry.async('arraybuffer');
          if (thumbBuffer.byteLength > 0) {
            const lower = entry.thumbFile.toLowerCase();
            const thumbMime = lower.endsWith('.png')
              ? 'image/png'
              : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
                ? 'image/jpeg'
                : 'image/webp';
            record.thumbBlob = new Blob([thumbBuffer], { type: thumbMime });
          }
        } catch {
          // A missing thumbnail is harmless; the grid falls back to the original blob.
        }
      }
    }

    media.push(record);
  }

  try {
    await replaceVaultWithBackup(
      preview.pages,
      media,
      preview.animationLibrary,
      preview.placements,
      preview.spriteWorlds,
      preview.spriteEdits,
    );
  } catch (error) {
    const name = (error as { name?: string; inner?: { name?: string } })?.name;
    const innerName = (error as { inner?: { name?: string } })?.inner?.name;
    if (name === 'QuotaExceededError' || innerName === 'QuotaExceededError') {
      throw new BackupError('Browser storage is full. Free some space, then import the backup again.');
    }
    throw new BackupError('Could not write the backup into browser storage. Your current vault was not changed.');
  }

  return {
    pageCount: preview.pages.length,
    completedCount: preview.pages.filter((page) => page.status === 'complete').length,
    mediaCount: media.length,
  };
}
