import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Check, ImageUp, Loader2, Play, Plus, Scissors, Trash2, Upload } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { useToast } from '../context/ToastContext';
import { useMediaUrl } from '../hooks/useMediaUrl';
import { pageHash, worldHash } from '../hooks/useHashRoute';
import { cx } from '../lib/cx';
import { db } from '../lib/db';
import { errorMessage, isImageFileLike, storeImage } from '../lib/media';
import { formatPageNumber } from '../lib/pages';
import {
  DEFAULT_JUMP_FPS,
  DEFAULT_WALK_FPS,
  MAX_ANIMATIONS_PER_PAGE,
  MAX_ANIMATION_NAME_LENGTH,
  MAX_FPS,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  MIN_FPS,
  WALK_DIRECTIONS,
  WALK_DIRECTION_HINTS,
  WALK_DIRECTION_LABELS,
  animationLabel,
  createAnimationId,
  cutSpriteSheet,
  framesInRow,
  getUsedFrameIndices,
  type CutSheet,
} from '../lib/spriteSheet';
import type {
  AnimationClip,
  MediaRef,
  SpriteAnimation,
  SpriteAnimationMap,
  VaultPage,
  WalkDirection,
} from '../lib/types';
import {
  ROW_ORDER_PRESETS,
  WORLD_EDIT_MAX_SCALE,
  WORLD_EDIT_MIN_SCALE,
  discardUnusedSheet,
  getOrCreateSampleSheet,
  isKantoPage,
  loadAnimationLibrary,
  loadSpriteEdits,
  markPendingSheet,
  removeSpriteAnimationById,
  saveSpriteAnimation,
  saveSpriteEdit,
} from '../lib/world';
import { AnimationPreview } from './AnimationPreview';
import { AppTabs } from './AppTabs';
import { BrandLockup } from './BrandLockup';

interface SpriteStudioProps {
  pages: VaultPage[];
  animations: SpriteAnimationMap;
  /** Optional page from the #/studio/<pageId> link (for example from the roster). */
  initialPageId?: number;
}

type LoadedSheet = {
  id: string;
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
};

const CARD = 'rounded-[26px] border border-line/80 bg-card/70 p-5 shadow-card sm:p-6';
const PRIMARY_BUTTON =
  'inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-[#142023] shadow-[0_14px_26px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-50';
const SOFT_BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-line bg-surface/60 px-3.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:opacity-50';
const FIELD_LABEL = 'block text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted';
const SMALL_SELECT = 'vault-field mt-2 !py-2 text-[12px] font-semibold';

function pageTitle(page: VaultPage): string {
  return page.name.trim() || 'Untitled page';
}

function animationSignature(animation: SpriteAnimation): string {
  return JSON.stringify({
    sheet: animation.sheet.id,
    columns: animation.columns,
    rows: animation.rows,
    background: animation.background ?? null,
    walk: animation.walk,
    jump: animation.jump ?? null,
  });
}

function collectClips(animation: SpriteAnimation): AnimationClip[] {
  const clips: AnimationClip[] = [];
  for (const direction of WALK_DIRECTIONS) {
    const clip = animation.walk[direction];
    if (clip) clips.push(clip);
  }
  if (animation.jump) clips.push(animation.jump);
  return clips;
}

function findRowForClip(
  clip: AnimationClip | undefined,
  columns: number,
  rowCount: number,
): number | null {
  if (!clip) return null;
  for (let row = 0; row < rowCount; row += 1) {
    const frames = framesInRow(columns, row);
    if (
      frames.length === clip.frames.length &&
      frames.every((value, index) => value === clip.frames[index])
    ) {
      return row + 1;
    }
  }
  return null;
}

function rowOptionLabel(row: number, columns: number): string {
  const first = (row - 1) * columns + 1;
  const last = row * columns;
  return columns === 1 ? `Row ${row} · frame ${first}` : `Row ${row} · frames ${first}–${last}`;
}

function defaultWalkRows(rowCount: number, presetId: string): Record<WalkDirection, number | null> {
  const next: Record<WalkDirection, number | null> = { down: null, left: null, right: null, up: null };
  const preset = ROW_ORDER_PRESETS.find((item) => item.id === presetId);
  if (!preset) return next;
  preset.rows.forEach((direction, index) => {
    if (index + 1 <= rowCount) next[direction] = index + 1;
  });
  return next;
}

function closeDecoded(source: ImageBitmap | HTMLImageElement): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

async function decodeSheet(
  blob: Blob,
): Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // Fall through to the image element decoder.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reads the sheet size and the colour of its top-left pixel (the matte colour). */
async function readSheetDefaults(
  blob: Blob,
): Promise<{ width: number; height: number; cornerHex: string | null }> {
  const decoded = await decodeSheet(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let cornerHex: string | null = null;
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(decoded.source, 0, 0, 1, 1, 0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      if (a >= 160) {
        const toHex = (value: number) => value.toString(16).padStart(2, '0');
        cornerHex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
      }
    }
    return { width: decoded.width, height: decoded.height, cornerHex };
  } finally {
    closeDecoded(decoded.source);
  }
}

/* -------------------------------------------------------------------------- */
/* Small presentational helpers                                               */
/* -------------------------------------------------------------------------- */

function StepTitle({ step, title, hint }: { step: number; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[11px] bg-mist font-display text-[16px] font-semibold text-steel">
        {step}
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-[24px] font-semibold leading-none tracking-[-0.01em] text-ink">
          {title}
        </h2>
        <p className="mt-1.5 text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-faint">
          {hint}
        </p>
      </div>
    </div>
  );
}

function SheetPreview({
  url,
  width,
  height,
  columns,
  rows,
}: {
  url: string;
  width: number;
  height: number;
  columns: number;
  rows: number;
}) {
  const display = useMemo(() => {
    const scale = Math.min(240 / width, 250 / height, 4);
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }, [width, height]);
  const cells = columns * rows;
  const showLabels = display.width / columns >= 22 && display.height / rows >= 18;

  return (
    <div className="flex justify-center">
      <div
        className="relative overflow-hidden rounded-[12px] border border-line-soft bg-[#10191c]"
        style={{ width: display.width, height: display.height }}
      >
        <img
          src={url}
          alt="Sprite sheet with a frame grid over it"
          draggable={false}
          className="block h-full w-full select-none"
          style={{ imageRendering: width <= 512 && height <= 512 ? 'pixelated' : 'auto' }}
        />
        <div
          className="pointer-events-none absolute inset-0 grid"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: cells }, (_, index) => (
            <div key={index} className="relative border border-coral/70">
              {showLabels ? (
                <span className="absolute left-0.5 top-0.5 rounded-sm bg-[#0B1315]/85 px-1 text-[8px] font-extrabold leading-[14px] text-ink">
                  {index + 1}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function FrameChips({ cut }: { cut: CutSheet }) {
  const items = useMemo(
    () =>
      Array.from(cut.frames.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([index, frame]) => ({ index, url: frame.canvas.toDataURL(), width: frame.width, height: frame.height })),
    [cut],
  );
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item.index} className="flex flex-col items-center gap-1">
          <span
            className="sprite-checker flex h-[54px] w-[54px] items-center justify-center overflow-hidden rounded-[12px] border border-line-soft"
            title={`Frame ${item.index + 1} · ${item.width} × ${item.height} px`}
          >
            <img
              src={item.url}
              alt={`Cut frame ${item.index + 1}`}
              draggable={false}
              className="max-h-full max-w-full"
              style={{ imageRendering: 'pixelated' }}
            />
          </span>
          <span className="text-[9px] font-extrabold leading-none text-ink-faint">
            {item.index + 1}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* The studio                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Internal tool for cutting a sprite sheet into frames and saving a walk /
 * jump animation for any page. Kanto pages use it in the Kanto world; every
 * page uses it for its Sprite World. Everything happens on canvases in this
 * browser; the stored sheet and the page itself are never changed here.
 */
export function SpriteStudio({ pages, animations, initialPageId }: SpriteStudioProps) {
  const toast = useToast();
  const studioPages = useMemo(() => [...pages].sort((a, b) => a.id - b.id), [pages]);

  const [targetId, setTargetId] = useState<number | null>(() => {
    if (initialPageId && studioPages.some((page) => page.id === initialPageId)) return initialPageId;
    const waitingPage = studioPages.find(
      (page) => page.status === 'complete' && !animations[String(page.id)],
    );
    if (waitingPage) return waitingPage.id;
    const completePage = studioPages.find((page) => page.status === 'complete');
    return completePage?.id ?? studioPages[0]?.id ?? null;
  });

  useEffect(() => {
    if (initialPageId && studioPages.some((page) => page.id === initialPageId)) {
      setTargetId(initialPageId);
    }
  }, [initialPageId, studioPages]);

  const targetPage = targetId !== null ? studioPages.find((page) => page.id === targetId) ?? null : null;
  const storedLibrary = useLiveQuery(() => loadAnimationLibrary(), []);
  const storedEdits = useLiveQuery(() => loadSpriteEdits(), []);
  const targetAnimations = useMemo(
    () =>
      targetId !== null && storedLibrary ? storedLibrary[String(targetId)] ?? [] : [],
    [storedLibrary, targetId],
  );
  const savedEdit = targetId !== null ? storedEdits?.[String(targetId)] ?? null : null;
  const [activeAnimationId, setActiveAnimationId] = useState('');
  const [isNewDraft, setIsNewDraft] = useState(false);
  const savedAnimation = !isNewDraft
    ? targetAnimations.find((animation) => animation.id === activeAnimationId) ?? null
    : null;
  const activeAnimationIndex = savedAnimation
    ? targetAnimations.findIndex((animation) => animation.id === savedAnimation.id)
    : -1;
  const primaryAnimation = targetAnimations[0] ?? null;

  // Keep a real saved animation selected once the page list loads or changes.
  useEffect(() => {
    if (targetId === null || isNewDraft || savedAnimation) return;
    setActiveAnimationId(targetAnimations[0]?.id ?? '');
  }, [targetId, targetAnimations, savedAnimation, isNewDraft]);

  /* ------------------------------- draft state ------------------------------ */

  const [sheet, setSheet] = useState<MediaRef | null>(null);
  const [sourceNote, setSourceNote] = useState('');
  const [columns, setColumns] = useState(2);
  const [rows, setRows] = useState(4);
  const [bgEnabled, setBgEnabled] = useState(false);
  const [bgColor, setBgColor] = useState('#a0b080');
  const [bgTolerance, setBgTolerance] = useState(26);
  const [walkRows, setWalkRows] = useState<Record<WalkDirection, number | null>>({
    down: null,
    left: null,
    right: null,
    up: null,
  });
  const [jumpRow, setJumpRow] = useState<number | null>(null);
  const [animationName, setAnimationName] = useState('');
  const [walkFps, setWalkFps] = useState(DEFAULT_WALK_FPS);
  const [jumpFps, setJumpFps] = useState(DEFAULT_JUMP_FPS);
  const [worldScale, setWorldScale] = useState(1);
  const [saveBusy, setSaveBusy] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [jumpSignal, setJumpSignal] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingSheetIdRef = useRef<string | null>(null);

  const discardPendingUpload = useCallback(() => {
    const pending = pendingSheetIdRef.current;
    pendingSheetIdRef.current = null;
    if (pending) void discardUnusedSheet(pending).catch(() => undefined);
  }, []);

  useEffect(
    () => () => {
      const pending = pendingSheetIdRef.current;
      pendingSheetIdRef.current = null;
      if (pending) void discardUnusedSheet(pending).catch(() => undefined);
    },
    [],
  );

  const applySavedAnimation = (animation: SpriteAnimation) => {
    setAnimationName(animation.name);
    setSheet(animation.sheet);
    setSourceNote(animation.sheet.filename || 'Saved sheet');
    setColumns(animation.columns);
    setRows(animation.rows);
    setBgEnabled(Boolean(animation.background));
    setBgColor(animation.background?.color ?? '#a0b080');
    setBgTolerance(animation.background?.tolerance ?? 26);
    setWalkRows({
      down: findRowForClip(animation.walk.down, animation.columns, animation.rows),
      left: findRowForClip(animation.walk.left, animation.columns, animation.rows),
      right: findRowForClip(animation.walk.right, animation.columns, animation.rows),
      up: findRowForClip(animation.walk.up, animation.columns, animation.rows),
    });
    setJumpRow(findRowForClip(animation.jump, animation.columns, animation.rows));
    const savedWalkFps =
      animation.walk.down?.fps ??
      animation.walk.left?.fps ??
      animation.walk.right?.fps ??
      animation.walk.up?.fps ??
      DEFAULT_WALK_FPS;
    setWalkFps(Math.min(MAX_FPS, Math.max(MIN_FPS, savedWalkFps)));
    setJumpFps(Math.min(18, Math.max(3, animation.jump?.fps ?? DEFAULT_JUMP_FPS)));
  };

  const resetDraft = () => {
    setAnimationName('');
    setSheet(null);
    setSourceNote('');
    setColumns(2);
    setRows(4);
    setBgEnabled(false);
    setBgColor('#a0b080');
    setBgTolerance(26);
    setWalkRows({ down: null, left: null, right: null, up: null });
    setJumpRow(null);
    setWalkFps(DEFAULT_WALK_FPS);
    setJumpFps(DEFAULT_JUMP_FPS);
  };

  const savedLoadKey = savedAnimation
    ? `${savedAnimation.id}:${savedAnimation.updatedAt}:${animationSignature(savedAnimation)}:${savedAnimation.name}`
    : isNewDraft
      ? `new:${activeAnimationId}`
      : 'none';

  // Switching page or animation (or a saved animation change) loads that
  // saved cut, or keeps a fresh draft. Unsaved edits are dropped, and
  // unsaved uploads removed.
  useEffect(() => {
    discardPendingUpload();
    if (savedAnimation) {
      applySavedAnimation(savedAnimation);
    } else if (!isNewDraft) {
      resetDraft();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, savedLoadKey]);

  // The Kanto size belongs to the page. The old world speed override feeds
  // the main animation's walk speed, so both are edited here now.
  useEffect(() => {
    setWorldScale(savedEdit?.scale ?? 1);
  }, [targetId, savedEdit?.scale]);

  useEffect(() => {
    if (!savedAnimation || targetAnimations[0]?.id !== savedAnimation.id) return;
    if (savedEdit && Number.isFinite(savedEdit.fps)) {
      setWalkFps(Math.min(MAX_FPS, Math.max(MIN_FPS, savedEdit.fps)));
    }
  }, [targetId, savedAnimation, targetAnimations, savedEdit]);

  /* ------------------------------ sheet decoding ----------------------------- */

  const { url: sheetUrl } = useMediaUrl(sheet);
  const [loadedSheet, setLoadedSheet] = useState<LoadedSheet | null>(null);
  const sheetId = sheet?.id ?? '';

  useEffect(() => {
    let cancelled = false;
    let decoded: { source: ImageBitmap | HTMLImageElement; width: number; height: number } | null =
      null;
    setSheetError(null);
    if (!sheetId || !sheetUrl) {
      setLoadedSheet(null);
      return;
    }
    (async () => {
      try {
        const response = await fetch(sheetUrl);
        const blob = await response.blob();
        decoded = await decodeSheet(blob);
        if (cancelled) {
          closeDecoded(decoded.source);
          return;
        }
        setLoadedSheet({ id: sheetId, ...decoded });
      } catch {
        if (!cancelled) {
          setLoadedSheet(null);
          setSheetError('This sheet image could not be read. Try another file.');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (decoded) closeDecoded(decoded.source);
    };
  }, [sheetId, sheetUrl]);

  const activeSheet = sheet && loadedSheet && loadedSheet.id === sheet.id ? loadedSheet : null;

  /* ------------------------------- draft model ------------------------------ */

  const draftAnimation = useMemo<SpriteAnimation | null>(() => {
    if (!sheet || targetId === null) return null;
    const walk: Partial<Record<WalkDirection, AnimationClip>> = {};
    for (const direction of WALK_DIRECTIONS) {
      const row = walkRows[direction];
      if (row && row >= 1 && row <= rows) {
        walk[direction] = { frames: framesInRow(columns, row - 1), fps: walkFps };
      }
    }
    let jump: AnimationClip | undefined;
    if (jumpRow && jumpRow >= 1 && jumpRow <= rows) {
      jump = { frames: framesInRow(columns, jumpRow - 1), fps: jumpFps };
    }
    if (Object.keys(walk).length === 0 && !jump) return null;
    return {
      id: savedAnimation?.id ?? activeAnimationId,
      name: animationName.trim(),
      pageId: targetId,
      sheet,
      columns,
      rows,
      ...(bgEnabled ? { background: { color: bgColor, tolerance: bgTolerance } } : {}),
      walk,
      ...(jump ? { jump } : {}),
      updatedAt: savedAnimation?.updatedAt ?? 1,
    };
  }, [
    sheet,
    targetId,
    activeAnimationId,
    animationName,
    columns,
    rows,
    walkRows,
    jumpRow,
    walkFps,
    jumpFps,
    bgEnabled,
    bgColor,
    bgTolerance,
    savedAnimation,
  ]);

  const usedFramesKey = draftAnimation ? getUsedFrameIndices(draftAnimation).join(',') : '';
  const [cut, setCut] = useState<CutSheet | null>(null);

  useEffect(() => {
    if (!activeSheet || !draftAnimation || !usedFramesKey) {
      setCut(null);
      return;
    }
    const source = activeSheet.source;
    const used = usedFramesKey.split(',').map(Number);
    const timer = window.setTimeout(() => {
      try {
        setCut(
          cutSpriteSheet(source, {
            columns,
            rows,
            background: bgEnabled ? { color: bgColor, tolerance: bgTolerance } : null,
            onlyFrames: used,
          }),
        );
      } catch {
        setCut(null);
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [activeSheet, draftAnimation, usedFramesKey, columns, rows, bgEnabled, bgColor, bgTolerance]);

  const cutProblem = useMemo(() => {
    if (!sheet) return 'Load a sprite sheet to start.';
    if (sheetError) return sheetError;
    if (!activeSheet) return 'Reading the sheet…';
    if (!draftAnimation) return 'Map at least one row to a walk direction or jump.';
    if (!cut) return 'Cutting the sheet…';
    if (cut.frames.size === 0) {
      return 'No visible frames were found. Check the grid and the background colour.';
    }
    if (collectClips(draftAnimation).some((clip) => clip.frames.every((index) => !cut.frames.has(index)))) {
      return 'A mapped row came out empty. Check the grid or the background removal colour.';
    }
    return null;
  }, [sheet, sheetError, activeSheet, draftAnimation, cut]);

  const canSave = cutProblem === null && !saveBusy;

  const draftSignature = draftAnimation ? animationSignature(draftAnimation) : '';
  const savedSignature = savedAnimation ? animationSignature(savedAnimation) : '';
  const savedWorldScale = savedEdit?.scale ?? 1;
  const isDirty = draftAnimation
    ? draftSignature !== savedSignature ||
      animationName.trim() !== (savedAnimation?.name.trim() ?? '') ||
      (targetId !== null && isKantoPage(targetId) && Math.abs(worldScale - savedWorldScale) > 1e-6)
    : savedAnimation
      ? targetId !== null && isKantoPage(targetId) && Math.abs(worldScale - savedWorldScale) > 1e-6
      : false;

  const activePreset = useMemo(() => {
    for (const preset of ROW_ORDER_PRESETS) {
      if (preset.rows.length > rows) continue;
      const matches = WALK_DIRECTIONS.every((direction) => {
        const orderIndex = preset.rows.indexOf(direction);
        const expected = orderIndex >= 0 && orderIndex < rows ? orderIndex + 1 : null;
        return walkRows[direction] === expected;
      });
      if (matches) return preset.id;
    }
    return 'custom';
  }, [walkRows, rows]);

  /* --------------------------------- actions -------------------------------- */

  const computeFreshCut = (): CutSheet | null => {
    if (!activeSheet || !draftAnimation) return null;
    try {
      return cutSpriteSheet(activeSheet.source, {
        columns,
        rows,
        background: bgEnabled ? { color: bgColor, tolerance: bgTolerance } : null,
        onlyFrames: getUsedFrameIndices(draftAnimation),
      });
    } catch {
      return null;
    }
  };

  const handleSheetFile = async (file: File | null | undefined) => {
    if (!file || sheetBusy) return;
    if (!isImageFileLike(file)) {
      toast.error('Use an image file (PNG, WebP, GIF, or JPG) for the sprite sheet.');
      return;
    }
    setSheetBusy(true);
    let createdRef: MediaRef | null = null;
    let adopted = false;
    try {
      createdRef = await storeImage(file, file.name);
      const record = await db.media.get(createdRef.id);
      if (!record) throw new Error('The sheet could not be read.');
      const defaults = await readSheetDefaults(record.blob);

      const ref = createdRef;
      const previousPending = pendingSheetIdRef.current;
      pendingSheetIdRef.current = ref.id;
      adopted = true;
      try {
        await markPendingSheet(ref.id);
      } catch {
        // The in-session cleanup still removes the sheet if it is not saved.
      }
      if (previousPending && previousPending !== ref.id) {
        void discardUnusedSheet(previousPending).catch(() => undefined);
      }

      const tall = defaults.height > defaults.width * 1.2;
      const nextColumns = tall ? 2 : 4;
      const nextRows = 4;
      setSheet(ref);
      setSourceNote(ref.filename);
      setColumns(nextColumns);
      setRows(nextRows);
      setBgEnabled(defaults.cornerHex !== null);
      setBgColor(defaults.cornerHex ?? '#a0b080');
      setBgTolerance(24);
      setWalkRows(defaultWalkRows(nextRows, 'dlru'));
      setJumpRow(null);
      setWalkFps(DEFAULT_WALK_FPS);
      setJumpFps(DEFAULT_JUMP_FPS);
      } catch (error) {
      if (createdRef && !adopted) {
        void discardUnusedSheet(createdRef.id).catch(() => undefined);
      }
      toast.error(errorMessage(error, 'That sprite sheet could not be read. Try another image.'));
    } finally {
      setSheetBusy(false);
    }
  };

  const handleUseSample = async () => {
    if (sheetBusy) return;
    setSheetBusy(true);
    try {
      const ref = await getOrCreateSampleSheet();
      const record = await db.media.get(ref.id);
      if (!record) throw new Error('The sample sheet could not be read.');
      const defaults = await readSheetDefaults(record.blob);
      discardPendingUpload();
      setSheet(ref);
      setSourceNote('Bulbasaur sample sheet');
      setColumns(2);
      setRows(4);
      setBgEnabled(defaults.cornerHex !== null);
      setBgColor(defaults.cornerHex ?? '#a0b080');
      setBgTolerance(26);
      setWalkRows({ up: 1, down: 2, left: 3, right: 4 });
      setJumpRow(null);
      setWalkFps(DEFAULT_WALK_FPS);
      setJumpFps(DEFAULT_JUMP_FPS);
      } catch (error) {
      toast.error(errorMessage(error, 'The sample sheet could not be loaded.'));
    } finally {
      setSheetBusy(false);
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void handleSheetFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    void handleSheetFile(event.dataTransfer.files?.[0]);
  };

  const setGridColumns = (value: number) => {
    if (!Number.isFinite(value)) return;
    setColumns(Math.min(MAX_SHEET_COLUMNS, Math.max(1, Math.round(value))));
  };

  const setGridRows = (value: number) => {
    if (!Number.isFinite(value)) return;
    const next = Math.min(MAX_SHEET_ROWS, Math.max(1, Math.round(value)));
    setRows(next);
    setWalkRows((previous) => {
      let changed = false;
      const copy = { ...previous };
      for (const direction of WALK_DIRECTIONS) {
        if (copy[direction] && copy[direction]! > next) {
          copy[direction] = null;
          changed = true;
        }
      }
      return changed ? copy : previous;
    });
    setJumpRow((previous) => (previous && previous > next ? null : previous));
  };

  const applyRowPreset = (presetId: string) => {
    const preset = ROW_ORDER_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setWalkRows(defaultWalkRows(rows, preset.id));
  };

  const chooseTarget = (next: number) => {
    if (next === targetId) return;
    discardPendingUpload();
    setTargetId(next);
    setActiveAnimationId('');
    setIsNewDraft(false);
    resetDraft();
  };

  const selectSavedAnimation = (id: string) => {
    if (!isNewDraft && activeAnimationId === id) return;
    discardPendingUpload();
    setIsNewDraft(false);
    setActiveAnimationId(id);
  };

  const startNewAnimation = () => {
    if (targetAnimations.length >= MAX_ANIMATIONS_PER_PAGE) return;
    discardPendingUpload();
    const nextId = createAnimationId();
    setIsNewDraft(true);
    setActiveAnimationId(nextId);
    resetDraft();
    setAnimationName(`Animation ${targetAnimations.length + 1}`);
  };

  const handleSave = async () => {
    if (saveBusy || !draftAnimation || targetId === null) return;
    const freshCut = computeFreshCut();
    if (!freshCut || freshCut.frames.size === 0) {
      toast.error('No visible frames were cut. Check the grid and the background colour.');
      return;
    }
    if (
      collectClips(draftAnimation).some((clip) =>
        clip.frames.every((index) => !freshCut.frames.has(index)),
      )
    ) {
      toast.error('A mapped row came out empty. Check the grid or the background removal colour.');
      return;
    }
    setSaveBusy(true);
    try {
      const index = savedAnimation ? activeAnimationIndex : -1;
      const finalName =
        animationName.trim() ||
        (savedAnimation && index >= 0
          ? animationLabel(savedAnimation, index)
          : `Animation ${targetAnimations.length + 1}`);
      const finalId = draftAnimation.id || `anim-${targetId}`;
      const animationToSave: SpriteAnimation = { ...draftAnimation, id: finalId, name: finalName };
      const editingMain =
        targetAnimations.length === 0 ||
        (savedAnimation !== null && targetAnimations[0]?.id === savedAnimation.id);
      await saveSpriteAnimation(animationToSave);
      if (isKantoPage(targetId)) {
        const mainFps =
          primaryAnimation?.walk.down?.fps ??
          primaryAnimation?.walk.left?.fps ??
          primaryAnimation?.walk.right?.fps ??
          primaryAnimation?.walk.up?.fps ??
          DEFAULT_WALK_FPS;
        const kantoFps = editingMain ? walkFps : savedEdit?.fps ?? mainFps;
        await saveSpriteEdit(targetId, { scale: worldScale, fps: kantoFps });
      }
      pendingSheetIdRef.current = null;
      const name = targetPage ? pageTitle(targetPage) : formatPageNumber(targetId);
      const kanto = isKantoPage(targetId);
      if (targetPage?.status === 'complete') {
        toast.success(
          kanto
            ? `${name} is ready. Open Kanto World to watch it walk in.`
            : `${name} is ready. Add it in the Sprite World on its page.`,
        );
      } else {
        toast.success(
          kanto
            ? `Animation saved. ${name} enters Kanto when page ${formatPageNumber(targetId)} is complete.`
            : `Animation saved. Add ${name} in its Sprite World now, or when the page is complete.`,
        );
      }
      // Go back to The world tab so the saved Pokémon is on the map at once.
      window.location.hash = worldHash();
    } catch (error) {
      toast.error(
        errorMessage(error, 'Could not save the animation. Check browser storage, then try again.'),
      );
    } finally {
      setSaveBusy(false);
    }
  };

  const handleRemove = async () => {
    if (targetId === null || !savedAnimation) return;
    const name = targetPage ? pageTitle(targetPage) : formatPageNumber(targetId);
    const removedLabel = animationLabel(savedAnimation, Math.max(0, activeAnimationIndex));
    const lastOne = targetAnimations.length <= 1;
    try {
      await removeSpriteAnimationById(targetId, savedAnimation.id);
      if (lastOne) {
        toast.info(
          isKantoPage(targetId)
            ? `${name} left Kanto. Its animation and Sprite World copies were removed.`
            : `${name}'s animation and Sprite World copies were removed.`,
        );
        setIsNewDraft(false);
        setActiveAnimationId('');
        resetDraft();
      } else {
        const remaining = targetAnimations.filter(
          (animation) => animation.id !== savedAnimation.id,
        );
        toast.info(`${removedLabel} removed from ${name}.`);
        setIsNewDraft(false);
        setActiveAnimationId(remaining[0]?.id ?? '');
      }
    } catch {
      toast.error('Could not remove the animation. Try again.');
    }
  };

  /* ---------------------------------- render -------------------------------- */

  return (
    <div className="min-h-screen pb-12">
      <header className="mx-auto flex w-full max-w-[1240px] items-center justify-between gap-2 px-2.5 pb-3 pt-5 min-[360px]:gap-3 min-[360px]:px-4 sm:px-6 sm:pt-7 lg:px-8">
        <BrandLockup />
        <div className="flex shrink-0 items-center gap-1.5">
          {initialPageId && pages.some((page) => page.id === initialPageId) ? (
            <a
              href={pageHash(initialPageId)}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-card/80 px-3 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 sm:px-4"
            >
              Page {formatPageNumber(initialPageId)}
            </a>
          ) : null}
          <a
            href={worldHash()}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-card/80 px-3 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 sm:px-4"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
            Kanto World
          </a>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1240px] px-4 pt-3 sm:px-6 lg:px-8">
        <AppTabs active="world" />
      </div>

      <main className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-8">
        <div className="mb-6 mt-4 flex flex-col gap-4 sm:mb-7 sm:mt-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="max-w-2xl">
            <p className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.24em] text-coral">
              <Scissors className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              Internal tool · sprite sheets
            </p>
            <h1 className="mt-3 text-balance font-display text-[44px] font-semibold leading-[0.92] tracking-[-0.03em] text-ink sm:text-[58px] lg:text-[64px]">
              Sprite Studio
            </h1>
            <p className="mt-4 max-w-xl text-[13.5px] font-medium leading-relaxed text-ink-soft/90">
              Load a sprite sheet, cut it into frames, map the rows to walk directions and a
              jump, then save. The cut runs on screen only: the sheet file stays untouched.
            </p>
          </div>
          <p className="max-w-xs text-[11px] font-semibold leading-relaxed text-ink-muted lg:pb-1 lg:text-right">
            Cut walk sheets for Kanto (#001–#151) and for every page's Sprite World. Everything
            stays in this browser.
          </p>
        </div>

        {!targetPage ? (
          <div className="rounded-[28px] border border-dashed border-line bg-card/60 px-6 py-14 text-center">
            <p className="font-display text-[28px] font-semibold text-ink">
              No page to animate yet
            </p>
            <p className="mx-auto mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink-muted">
              Open the Vault and add a page first. Then come back here to cut its sprite sheet.
            </p>
            <a href={worldHash()} className={`${SOFT_BUTTON} mt-5 h-11 px-5`}>
              Back to Kanto World
            </a>
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
            {/* -------------------------------- left column ------------------------------- */}
            <div className="space-y-5">
              <section className={CARD}>
                <StepTitle step={1} title="Pokémon" hint="Any page in your vault" />
                <label htmlFor="studio-target" className={`${FIELD_LABEL} mt-4`}>
                  Page to animate
                </label>
                <select
                  id="studio-target"
                  value={targetId ?? ''}
                  disabled={saveBusy}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isInteger(next) && studioPages.some((page) => page.id === next)) {
                      chooseTarget(next);
                    }
                  }}
                  className="vault-field mt-1.5 text-[13.5px] font-semibold"
                >
                  {studioPages.map((page) => (
                    <option key={page.id} value={page.id}>
                      {formatPageNumber(page.id)} · {pageTitle(page)} ·{' '}
                      {page.status === 'complete' ? 'complete' : 'in progress'}
                    </option>
                  ))}
                </select>
                <p className="mt-3 text-[12px] font-medium leading-relaxed text-ink-muted">
                  {isKantoPage(targetPage.id) ? (
                    targetPage.status === 'complete' ? (
                      <>
                        This page is complete. Save its animation and{' '}
                        <span className="font-bold text-ink-soft">{pageTitle(targetPage)}</span>{' '}
                        enters Kanto right away. Every saved animation can also be added in its
                        Sprite World.
                      </>
                    ) : (
                      <>
                        This page is still in progress. You can save the animation now; it enters
                        Kanto when page {formatPageNumber(targetPage.id)} is marked complete, and
                        it works in its Sprite World right away.
                      </>
                    )
                  ) : targetPage.status === 'complete' ? (
                    <>
                      This page is complete. Save its animation and add{' '}
                      <span className="font-bold text-ink-soft">{pageTitle(targetPage)}</span> in
                      the Sprite World on its page.
                    </>
                  ) : (
                    <>
                      This page is still in progress. You can save the animation now and add{' '}
                      <span className="font-bold text-ink-soft">{pageTitle(targetPage)}</span> in
                      the Sprite World on its page.
                    </>
                  )}
                </p>
                <p className="mt-2 text-[11px] font-medium leading-relaxed text-ink-faint">
                  Kanto pages (#001–#151) walk in The world. Every page uses its saved
                  animations in its own Sprite World. Save several animations to add different
                  poses of the same Pokémon.
                </p>
              </section>

              <section className={CARD} data-studio-animations>
                <div className="flex items-center justify-between gap-3">
                  <StepTitle
                    step={2}
                    title="Saved animations"
                    hint="Same page, different animations"
                  />
                  <span className="shrink-0 rounded-full border border-line-soft bg-surface/60 px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-faint">
                    {targetAnimations.length} / {MAX_ANIMATIONS_PER_PAGE}
                  </span>
                </div>
                {targetAnimations.length > 0 ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {targetAnimations.map((animation, index) => {
                      const active = !isNewDraft && activeAnimationId === animation.id;
                      return (
                        <button
                          key={animation.id}
                          type="button"
                          data-studio-animation={animation.id}
                          aria-pressed={active}
                          onClick={() => selectSavedAnimation(animation.id)}
                          className={cx(
                            'inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.08em] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40',
                            active
                              ? 'border-ink/60 bg-ink text-[#142023]'
                              : 'border-line bg-surface/60 text-ink-soft hover:border-steel-soft hover:bg-surface-raised hover:text-ink',
                          )}
                        >
                          {animationLabel(animation, index)}
                          {index === 0 ? (
                            <span
                              className={cx(
                                'rounded-full px-1.5 py-0.5 text-[8px] tracking-[0.08em]',
                                active ? 'bg-black/15 text-[#142023]' : 'bg-gold/20 text-gold',
                              )}
                            >
                              Main · Kanto
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-3 text-[12px] font-medium leading-relaxed text-ink-muted">
                    No animations saved for this page yet.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={startNewAnimation}
                    disabled={saveBusy || targetAnimations.length >= MAX_ANIMATIONS_PER_PAGE}
                    data-studio-new-animation
                    className={SOFT_BUTTON}
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                    New animation
                  </button>
                  {isNewDraft ? (
                    <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-gold">
                      New animation · not saved
                    </span>
                  ) : null}
                </div>
                <p className="mt-2.5 text-[11px] font-medium leading-relaxed text-ink-faint">
                  Each animation keeps its own sheet, frames, name and speed. The first one is the
                  main animation for Kanto; add any of them in the Sprite World on the page.
                </p>
              </section>

              <section className={CARD}>
                <StepTitle step={3} title="Sprite sheet" hint="The source image to cut" />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={handleFileInput}
                />
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={cx(
                    'mt-4 rounded-[20px] border border-dashed p-3 transition',
                    dragActive ? 'border-coral bg-coral-soft/40' : 'border-line bg-surface/40',
                  )}
                >
                  {sheet && sheetUrl && activeSheet ? (
                    <>
                      <SheetPreview
                        url={sheetUrl}
                        width={activeSheet.width}
                        height={activeSheet.height}
                        columns={columns}
                        rows={rows}
                      />
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10.5px] font-bold text-ink-muted">
                        <span className="min-w-0 truncate">
                          {sourceNote || 'Sprite sheet'} · {activeSheet.width} ×{' '}
                          {activeSheet.height} px
                        </span>
                        <span className="shrink-0">
                          {columns} × {rows} = {columns * rows} frames
                        </span>
                      </div>
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={sheetBusy}
                          className={SOFT_BUTTON}
                        >
                          <Upload className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                          Replace sheet
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUseSample()}
                          disabled={sheetBusy}
                          className={SOFT_BUTTON}
                        >
                          Use Bulbasaur sample
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center px-3 py-6 text-center">
                      <span className="flex h-12 w-12 items-center justify-center rounded-full border border-coral/25 bg-coral-soft/60 text-coral">
                        {sheetBusy ? (
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                        ) : (
                          <ImageUp className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                        )}
                      </span>
                      <p className="mt-3 font-display text-[22px] font-semibold leading-tight text-ink">
                        {sheet && !sheetError ? 'Reading your sheet…' : 'Drop a sprite sheet here'}
                      </p>
                      <p className="mt-1.5 max-w-[290px] text-[12px] font-medium leading-relaxed text-ink-muted">
                        A grid of pose frames, like the 2 × 4 Bulbasaur walk sheet. PNG, WebP,
                        GIF, or JPG; the sheet stays in this browser.
                      </p>
                      <div className="mt-4 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={sheetBusy}
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-ink px-4 text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-[#142023] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-wait disabled:opacity-60"
                        >
                          {sheetBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Upload className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                          )}
                          Upload sheet
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUseSample()}
                          disabled={sheetBusy}
                          className={SOFT_BUTTON}
                        >
                          Use Bulbasaur sample
                        </button>
                      </div>
                      {sheetError ? (
                        <p className="mt-3 text-[11.5px] font-semibold text-coral">{sheetError}</p>
                      ) : null}
                    </div>
                  )}
                </div>
                <p className="mt-3 text-[11px] font-medium leading-relaxed text-ink-faint">
                  Tip: the numbers on the grid are the frame numbers used by the row selectors.
                  You can also drag an image file onto this box.
                </p>
              </section>

              <section className={CARD}>
                <StepTitle step={4} title="Cut & background" hint="Set the grid and remove the matte colour" />
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className={FIELD_LABEL}>Columns</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_SHEET_COLUMNS}
                      value={columns}
                      disabled={!sheet}
                      onChange={(event) => setGridColumns(Number(event.target.value))}
                      aria-label="Sheet columns"
                      className="vault-field mt-1.5 !py-2.5 text-[14px] font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className={FIELD_LABEL}>Rows</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_SHEET_ROWS}
                      value={rows}
                      disabled={!sheet}
                      onChange={(event) => setGridRows(Number(event.target.value))}
                      aria-label="Sheet rows"
                      className="vault-field mt-1.5 !py-2.5 text-[14px] font-bold"
                    />
                  </label>
                </div>

                <label className="mt-4 flex items-start gap-3 rounded-[16px] border border-line-soft/80 bg-surface/45 p-3.5">
                  <input
                    type="checkbox"
                    checked={bgEnabled}
                    disabled={!sheet}
                    onChange={(event) => setBgEnabled(event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-coral"
                  />
                  <span className="min-w-0">
                    <span className="block text-[12px] font-extrabold text-ink">
                      Remove the sheet background colour
                    </span>
                    <span className="mt-0.5 block text-[11px] font-medium leading-relaxed text-ink-muted">
                      Pixels close to the chosen colour that touch the frame edge become clear,
                      like a cut-out. Similar colours inside the sprite stay solid. The stored
                      sheet is not changed.
                    </span>
                  </span>
                </label>

                {bgEnabled ? (
                  <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-[16px] border border-line-soft/80 bg-surface/45 p-3.5">
                    <label className="flex items-center gap-2">
                      <span className="sr-only">Background colour to remove</span>
                      <input
                        type="color"
                        value={bgColor}
                        disabled={!sheet}
                        onChange={(event) => setBgColor(event.target.value)}
                        aria-label="Background colour to remove"
                        className="h-10 w-12 cursor-pointer rounded-[10px] border border-line bg-transparent p-0.5"
                      />
                      <span className="font-mono text-[11px] font-bold uppercase text-ink-soft">
                        {bgColor}
                      </span>
                    </label>
                    <label className="min-w-0">
                      <span className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-muted">
                        <span>Tolerance</span>
                        <span>{bgTolerance}</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={80}
                        value={bgTolerance}
                        disabled={!sheet}
                        onChange={(event) => setBgTolerance(Number(event.target.value))}
                        aria-label="Background colour tolerance"
                        className="mt-1 w-full accent-coral"
                      />
                    </label>
                  </div>
                ) : null}

                <p className="mt-3 text-[11px] font-medium leading-relaxed text-ink-faint">
                  The sheet&rsquo;s top-left corner picks the starting colour. Raise the tolerance
                  to remove more of the soft matte edge; lower it if a matte patch stays behind.
                  Colours inside the sprite are kept.
                </p>
              </section>
            </div>

            {/* -------------------------------- right column ------------------------------ */}
            <div className="space-y-5">
              <section className={CARD}>
                <StepTitle step={5} title="Walk & jump rows" hint="Say what each sheet row shows" />
                <p className="mt-3 text-[12px] font-medium leading-relaxed text-ink-muted">
                  Pick the row that shows each walking direction. Left and Right can stand in for
                  each other mirrored, and Up and Down fill in for each other. Jump is optional
                  and plays once when the Pokémon is clicked in Kanto.
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="studio-row-order"
                    className="text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted"
                  >
                    Row order shortcut
                  </label>
                  <select
                    id="studio-row-order"
                    value={activePreset}
                    disabled={!sheet}
                    onChange={(event) => applyRowPreset(event.target.value)}
                    className="vault-field !w-auto !py-2 text-[12px] font-semibold"
                  >
                    {activePreset === 'custom' ? <option value="custom">Custom order</option> : null}
                    {ROW_ORDER_PRESETS.map((preset) => (
                      <option
                        key={preset.id}
                        value={preset.id}
                        disabled={preset.rows.length > rows}
                      >
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  {WALK_DIRECTIONS.map((direction) => (
                    <label
                      key={direction}
                      className="block rounded-[16px] border border-line-soft/80 bg-surface/45 p-3"
                    >
                      <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="text-[12px] font-extrabold text-ink">
                          {WALK_DIRECTION_LABELS[direction]}
                        </span>
                        <span className="text-[9.5px] font-semibold text-ink-faint">
                          {WALK_DIRECTION_HINTS[direction]}
                        </span>
                      </span>
                      <select
                        value={walkRows[direction] ?? 0}
                        disabled={!sheet}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          setWalkRows((previous) => ({
                            ...previous,
                            [direction]: value >= 1 ? value : null,
                          }));
                        }}
                        aria-label={`${WALK_DIRECTION_LABELS[direction]} walk row`}
                        className={SMALL_SELECT}
                      >
                        <option value={0}>Not mapped</option>
                        {Array.from({ length: rows }, (_, index) => (
                          <option key={index} value={index + 1}>
                            {rowOptionLabel(index + 1, columns)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}

                  <label className="block rounded-[16px] border border-line-soft/80 bg-surface/45 p-3 sm:col-span-2">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="text-[12px] font-extrabold text-ink">
                        Jump{' '}
                        <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-faint">
                          optional
                        </span>
                      </span>
                      <span className="text-[9.5px] font-semibold text-ink-faint">
                        One row, played once on click
                      </span>
                    </span>
                    <select
                      value={jumpRow ?? 0}
                      disabled={!sheet}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        setJumpRow(value >= 1 ? value : null);
                      }}
                      aria-label="Jump row"
                      className={SMALL_SELECT}
                    >
                      <option value={0}>No jump</option>
                      {Array.from({ length: rows }, (_, index) => (
                        <option key={index} value={index + 1}>
                          {rowOptionLabel(index + 1, columns)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="block rounded-[16px] border border-line-soft/80 bg-surface/45 p-3">
                    <span className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-muted">
                      <span>Walk speed</span>
                      <span>{walkFps} fps</span>
                    </span>
                    <input
                      type="range"
                      min={MIN_FPS}
                      max={MAX_FPS}
                      step={1}
                      value={walkFps}
                      disabled={!sheet || WALK_DIRECTIONS.every((direction) => walkRows[direction] === null)}
                      onChange={(event) => setWalkFps(Number(event.target.value))}
                      aria-label="Walk frames per second"
                      className="mt-2 w-full accent-coral"
                    />
                  </label>
                  <label
                    className={cx(
                      'block rounded-[16px] border border-line-soft/80 bg-surface/45 p-3',
                      !jumpRow && 'opacity-60',
                    )}
                  >
                    <span className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-muted">
                      <span>Jump speed</span>
                      <span>{jumpFps} fps</span>
                    </span>
                    <input
                      type="range"
                      min={3}
                      max={18}
                      step={1}
                      value={jumpFps}
                      disabled={!sheet || !jumpRow}
                      onChange={(event) => setJumpFps(Number(event.target.value))}
                      aria-label="Jump frames per second"
                      className="mt-2 w-full accent-coral"
                    />
                  </label>
                </div>
              </section>

              <section className={CARD}>
                <StepTitle step={6} title="Preview & save" hint="The same cut each world uses" />
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className={FIELD_LABEL}>Animation name</span>
                    <input
                      id="studio-animation-name"
                      type="text"
                      maxLength={MAX_ANIMATION_NAME_LENGTH}
                      value={animationName}
                      placeholder={`Animation ${Math.max(1, targetAnimations.length + (savedAnimation ? 0 : 1))}`}
                      onChange={(event) => setAnimationName(event.target.value)}
                      className="vault-field mt-1.5 text-[13.5px] font-semibold"
                    />
                  </label>
                  {isKantoPage(targetPage.id) ? (
                    <div className="rounded-[16px] border border-line-soft/80 bg-surface/45 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="studio-world-scale" className={FIELD_LABEL}>
                          Kanto sprite size
                        </label>
                        <span
                          className="text-[11px] font-extrabold text-ink"
                          data-studio-world-scale-value
                        >
                          {Math.round(worldScale * 100)}%
                        </span>
                      </div>
                      <input
                        id="studio-world-scale"
                        type="range"
                        min={Math.round(WORLD_EDIT_MIN_SCALE * 100)}
                        max={Math.round(WORLD_EDIT_MAX_SCALE * 100)}
                        step={5}
                        value={Math.round(worldScale * 100)}
                        onChange={(event) => {
                          const steps = Math.round(Number(event.target.value) / 5) * 5;
                          const clamped = Math.min(
                            Math.round(WORLD_EDIT_MAX_SCALE * 100),
                            Math.max(Math.round(WORLD_EDIT_MIN_SCALE * 100), steps),
                          );
                          setWorldScale(clamped / 100);
                        }}
                        aria-label="Kanto sprite size percent"
                        className="mt-2 w-full accent-coral"
                      />
                      <p className="mt-1 text-[10.5px] font-medium leading-relaxed text-ink-faint">
                        Sets {pageTitle(targetPage)} size on the Kanto map. Each Sprite World copy
                        has its own size slider on the page.
                      </p>
                    </div>
                  ) : null}
                </div>
                <div className="mt-4">
                  <AnimationPreview animation={draftAnimation} cut={cut} jumpSignal={jumpSignal} />
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <button
                    type="button"
                    onClick={() => setJumpSignal((value) => value + 1)}
                    disabled={!draftAnimation || !cut || cut.frames.size === 0}
                    className={SOFT_BUTTON}
                  >
                    <Play className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                    Test jump
                  </button>
                  {cut && cut.frames.size > 0 ? (
                    <span className="text-[10.5px] font-bold text-ink-faint">
                      {cut.frames.size} visible {cut.frames.size === 1 ? 'frame' : 'frames'} cut
                      {cut.emptyFrames.length > 0 ? ` · ${cut.emptyFrames.length} empty` : ''}
                    </span>
                  ) : null}
                </div>

                {cut && cut.frames.size > 0 ? (
                  <div className="mt-4 rounded-[18px] border border-line-soft/80 bg-surface/40 p-3.5">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted">
                      Cut frames
                    </p>
                    <div className="mt-2.5 max-h-[190px] overflow-y-auto pr-0.5">
                      <FrameChips cut={cut} />
                    </div>
                  </div>
                ) : null}

                <div className="mt-5 border-t border-dashed border-line-soft/80 pt-4">
                  {cutProblem && (sheet || draftAnimation) ? (
                    <p className="mb-3 rounded-[12px] border border-line-soft bg-surface/50 px-3 py-2 text-[11.5px] font-semibold leading-relaxed text-ink-soft">
                      {cutProblem}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      disabled={!canSave}
                      className={PRIMARY_BUTTON}
                    >
                      {saveBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                      )}
                      Save animation
                    </button>

                    {savedAnimation ? (
                      <button
                        type="button"
                        onClick={() => void handleRemove()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-coral/45 bg-coral-soft/55 px-3.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-coral transition hover:border-coral/75 hover:bg-coral-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
                        Remove animation
                      </button>
                    ) : null}

                    <span className="ml-auto inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.1em]">
                      {isDirty ? (
                        <span className="text-gold">
                          {savedAnimation ? 'Unsaved changes' : 'Not saved yet'}
                        </span>
                      ) : savedAnimation ? (
                        <span className="text-moss">Saved</span>
                      ) : null}
                    </span>
                  </div>

                  {savedAnimation && !isDirty ? (
                    <div className="mt-3 rounded-[14px] border border-moss/25 bg-moss-soft/50 px-3.5 py-3 text-[12px] font-medium leading-relaxed text-ink-soft">
                      {isKantoPage(targetPage.id) ? (
                        targetPage.status === 'complete' ? (
                          <>
                            {pageTitle(targetPage)} is in Kanto.{' '}
                            <a
                              href={worldHash()}
                              className="font-extrabold text-moss underline decoration-moss/40 underline-offset-2 transition hover:text-ink"
                            >
                              Open Kanto World
                            </a>
                          </>
                        ) : (
                          <>
                            {pageTitle(targetPage)} enters Kanto when page{' '}
                            {formatPageNumber(targetPage.id)} is complete. It already works in its
                            Sprite World.{' '}
                            <a
                              href={pageHash(targetPage.id)}
                              className="font-extrabold text-moss underline decoration-moss/40 underline-offset-2 transition hover:text-ink"
                            >
                              Open page {formatPageNumber(targetPage.id)}
                            </a>
                          </>
                        )
                      ) : (
                        <>
                          {pageTitle(targetPage)} is ready for its Sprite World.{' '}
                          <a
                            href={pageHash(targetPage.id)}
                            className="font-extrabold text-moss underline decoration-moss/40 underline-offset-2 transition hover:text-ink"
                          >
                            Open page {formatPageNumber(targetPage.id)}
                          </a>
                        </>
                      )}
                    </div>
                  ) : null}

                  {savedAnimation && isDirty ? (
                    <p className="mt-3 text-[11px] font-medium leading-relaxed text-ink-faint">
                      Save to update what Kanto and the page's Sprite World show. The saved
                      version stays in place until then.
                    </p>
                  ) : null}
                </div>
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
