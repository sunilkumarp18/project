import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import { useMediaTasks } from '../context/MediaTaskContext';
import { usePasteTarget } from '../context/PasteContext';
import { useToast } from '../context/ToastContext';
import { useMediaUrl } from '../hooks/useMediaUrl';
import {
  clipboardFilename,
  extractImageSrcFromHtml,
  extractUrlFromText,
  getClipboardFile,
  getClipboardUrl,
  getClipboardText,
} from '../lib/clipboard';
import { cx } from '../lib/cx';
import { deleteMediaRecords } from '../lib/db';
import {
  errorMessage,
  isImageFileLike,
  storeImage,
  storeImageFromUrl,
} from '../lib/media';
import type { MediaRef } from '../lib/types';
import { SpriteImage } from './SpriteImage';

const IMAGE_ACCEPT =
  'image/gif,image/webp,image/apng,image/png,image/jpeg,image/svg+xml,image/avif,image/bmp,image/*';

const ASPECT_CLASSES = {
  square: 'aspect-square',
  card: 'aspect-[3/4]',
  photo: 'aspect-video',
  art: 'aspect-[4/3]',
} as const;

type MediaSlotAspect = keyof typeof ASPECT_CLASSES;

interface MediaSlotProps {
  slotId: string;
  /** Accessible name, for example "Gen I sprite 1". */
  label: string;
  media?: MediaRef;
  aspect?: MediaSlotAspect;
  /** Compact mode is used for the small sprite boxes. */
  compact?: boolean;
  /** "sprite" trims transparent padding and uses crisp pixel scaling. */
  variant?: 'default' | 'sprite';
  /** "natural" fits the frame to the image's own proportions (no bars). */
  fit?: 'frame' | 'natural';
  /** Tallest share of the screen height a natural frame may use. */
  naturalMaxVh?: number;
  /** Read mode shows only the image: no upload, replace, or remove tools. */
  readOnly?: boolean;
  emptyLabel?: string;
  onChange: (ref: MediaRef) => void;
  onRemove: () => void;
  className?: string;
}

const NATURAL_FRAME_MAX_VH = 78;

/**
 * One image slot. Accepts click-to-upload, drag and drop, and Ctrl/Cmd+V
 * (image data or an image URL) while hovered or focused. Originals are stored
 * untouched; animated files play on their own and still images stay still.
 */
export function MediaSlot({
  slotId,
  label,
  media,
  aspect = 'square',
  compact = false,
  variant = 'default',
  fit = 'frame',
  naturalMaxVh = NATURAL_FRAME_MAX_VH,
  readOnly = false,
  emptyLabel,
  onChange,
  onRemove,
  className,
}: MediaSlotProps) {
  const toast = useToast();
  const mediaTasks = useMediaTasks();
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [loadedSize, setLoadedSize] = useState<{
    id: string;
    width: number;
    height: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const { url, loading, width: recordWidth, height: recordHeight } = useMediaUrl(
    media,
    'original',
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const openPicker = () => {
    if (busyRef.current) return;
    inputRef.current?.click();
  };

  const applyNewRef = (ref: MediaRef) => {
    if (mountedRef.current) {
      onChangeRef.current(ref);
    } else {
      void deleteMediaRecords([ref.id]).catch(() => undefined);
    }
  };

  const runTask = async (task: () => Promise<MediaRef>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const finishTask = mediaTasks?.begin();
    try {
      const ref = await task();
      applyNewRef(ref);
    } catch (error) {
      if (mountedRef.current) {
        toast.error(errorMessage(error, 'Could not add that image.'));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
      finishTask?.();
    }
  };

  const processFile = (file: File) => {
    if (!isImageFileLike(file)) {
      toast.error('That file is not an image. Use PNG, JPG, GIF, WebP, APNG, or SVG.');
      return;
    }
    const name = clipboardFilename(file, 'pasted-image');
    void runTask(() => storeImage(file, name));
  };

  const processUrl = (urlToLoad: string) => {
    void runTask(() => storeImageFromUrl(urlToLoad));
  };

  const handleClipboard = (data: DataTransfer) => {
    if (busyRef.current) return;

    const file = getClipboardFile(data, isImageFileLike);
    if (file) {
      processFile(file);
      return;
    }

    const explicitUrl = extractUrlFromText(getClipboardText(data));
    const htmlUrl = explicitUrl ? null : getClipboardUrl(data);
    const urlToLoad = explicitUrl ?? htmlUrl;

    if (urlToLoad) {
      processUrl(urlToLoad);
      return;
    }

    toast.error('The clipboard has no image or image link.');
  };

  const pasteProps = usePasteTarget(slotId, handleClipboard);

  if (readOnly && !media) return null;

  const handleFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) processFile(file);
  };

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    setDragActive(true);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    event.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragActive(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (busyRef.current) return;

    const file = event.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
      return;
    }

    const text =
      event.dataTransfer.getData('text/uri-list') ||
      event.dataTransfer.getData('text/plain');
    const urlToLoad = extractUrlFromText(text);
    if (urlToLoad) {
      processUrl(urlToLoad);
      return;
    }

    const htmlUrl = extractImageSrcFromHtml(event.dataTransfer.getData('text/html'));
    if (htmlUrl) {
      processUrl(htmlUrl);
      return;
    }

    toast.error('Drop an image file or image link here.');
  };

  const aspectClass = ASPECT_CLASSES[aspect];
  const plusSize = compact ? 'h-8 w-8' : 'h-12 w-12';
  const boxRadius = compact ? 'rounded-[16px]' : 'rounded-[20px]';

  const measuredSize =
    media && loadedSize?.id === media.id ? loadedSize : null;
  const naturalWidth = measuredSize?.width ?? recordWidth;
  const naturalHeight = measuredSize?.height ?? recordHeight;
  const naturalActive =
    fit === 'natural' &&
    Boolean(media) &&
    Boolean(naturalWidth && naturalHeight && naturalWidth > 0 && naturalHeight > 0);
  const naturalRatio = naturalActive ? naturalWidth! / naturalHeight! : 0;
  const naturalRootStyle = naturalActive
    ? {
        maxWidth: `min(100%, ${(naturalMaxVh * naturalRatio).toFixed(2)}vh)`,
      }
    : undefined;
  const naturalFrameStyle = naturalActive
    ? { aspectRatio: `${naturalWidth} / ${naturalHeight}` }
    : undefined;

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    if (!media) return;
    const image = event.currentTarget;
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      setLoadedSize({
        id: media.id,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    }
  };

  const interactionProps = readOnly
    ? {}
    : {
        ...pasteProps,
        onDragEnter: handleDragEnter,
        onDragOver: handleDragOver,
        onDragLeave: handleDragLeave,
        onDrop: handleDrop,
      };

  const frameToneClass =
    variant === 'sprite'
      ? 'border-[#9BAEB7]/60 bg-[radial-gradient(circle_at_50%_28%,#F7F9FA_0%,#DFE7EA_68%,#C9D5DB_100%)]'
      : 'border-line/80 bg-[#0B1114]';

  return (
    <div
      {...interactionProps}
      style={naturalRootStyle}
      className={cx('relative min-w-0', className)}
    >
      {!readOnly ? (
        <input
          ref={inputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFileInput}
        />
      ) : null}

      {!media ? (
        <button
          type="button"
          onClick={openPicker}
          disabled={busy}
          aria-busy={busy}
          aria-label={`${label}. Click to upload, drop a file, or paste an image.`}
          className={cx(
            'group/empty relative flex w-full flex-col items-center justify-center overflow-hidden border-[1.5px] border-dashed border-[#465860] bg-surface-raised/70 text-center transition duration-200 hover:border-steel-soft hover:bg-[#2A383E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-wait',
            boxRadius,
            aspectClass,
            dragActive && 'border-coral bg-coral-soft ring-4 ring-coral/15',
            compact ? 'p-1.5' : 'p-4',
          )}
        >
          <span
            className={cx(
              'flex items-center justify-center rounded-full border border-[#50626A] bg-[#2F3D43] text-ink shadow-sm transition duration-200 group-hover/empty:scale-105 group-hover/empty:border-steel-soft',
              plusSize,
              busy && 'animate-pulse',
            )}
          >
            {busy ? (
              <Loader2
                className={compact ? 'h-3.5 w-3.5 animate-spin' : 'h-5 w-5 animate-spin'}
                strokeWidth={2.4}
              />
            ) : (
              <Plus
                className={compact ? 'h-3.5 w-3.5' : 'h-5 w-5'}
                strokeWidth={2.6}
                aria-hidden="true"
              />
            )}
          </span>

          <span
            className={cx(
              'font-extrabold uppercase leading-tight text-ink',
              compact ? 'mt-1.5 text-[8.5px] tracking-[0.1em]' : 'mt-3 text-[11px] tracking-[0.13em] sm:text-xs',
            )}
          >
            {busy ? 'Adding…' : (emptyLabel ?? 'Add image')}
          </span>

          {dragActive ? (
            <span
              className={cx(
                'pointer-events-none absolute inset-0 flex items-center justify-center bg-coral/10 font-extrabold uppercase text-coral',
                compact ? 'text-[8.5px] tracking-[0.08em]' : 'text-[10px] tracking-[0.12em]',
              )}
            >
              Drop
            </span>
          ) : null}
        </button>
      ) : (
        <div>
          <div
            style={naturalFrameStyle}
            className={cx(
              'relative w-full overflow-hidden border transition',
              boxRadius,
              frameToneClass,
              naturalActive ? '' : aspectClass,
              dragActive && 'border-coral ring-4 ring-coral/25',
            )}
          >
            {loading ? (
              <div
                className={cx(
                  'absolute inset-0 animate-shimmer bg-[length:200%_100%]',
                  variant === 'sprite'
                    ? 'bg-[linear-gradient(110deg,#DDE6EA_8%,#F5F8F9_18%,#DDE6EA_33%)]'
                    : 'bg-[linear-gradient(110deg,#10191D_8%,#1B282E_18%,#10191D_33%)]',
                )}
              />
            ) : url ? (
              variant === 'sprite' && media ? (
                <SpriteImage media={media} url={url} alt={label} />
              ) : (
                <img
                  src={url}
                  alt={label}
                  draggable={false}
                  onLoad={handleImageLoad}
                  className="h-full w-full object-contain"
                />
              )
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-[10px] font-semibold text-[#9BAEB7]">
                <span>Preview unavailable</span>
                <span className="font-medium text-[#6F8087]">Try replacing this file</span>
              </div>
            )}

            {busy ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[#101719]/55 backdrop-blur-[2px]">
                <span className="flex items-center gap-1.5 rounded-full bg-[#F4EFE5] px-2.5 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-[#1C2629] shadow-card">
                  <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.5} />
                  Adding
                </span>
              </div>
            ) : null}

            {dragActive ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#101719]/35">
                <span className="rounded-full bg-[#F4EFE5] px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-coral shadow-sm">
                  Drop to replace
                </span>
              </div>
            ) : null}
          </div>

          {readOnly ? null : compact ? (
            <div className="mt-1.5 flex items-center justify-center gap-1">
              <button
                type="button"
                onClick={openPicker}
                disabled={busy}
                title={`Replace ${label}`}
                aria-label={`Replace ${label}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-soft transition hover:border-ink/25 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onRemove}
                disabled={busy}
                title={`Remove ${label}`}
                aria-label={`Remove ${label}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-muted transition hover:border-coral/50 hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={openPicker}
                disabled={busy}
                title={`Replace ${label}`}
                aria-label={`Replace ${label}`}
                className="inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-line bg-surface-raised/70 px-2.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink-soft transition hover:border-ink/25 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                <span className="truncate">Replace</span>
              </button>
              <button
                type="button"
                onClick={onRemove}
                disabled={busy}
                title={`Remove ${label}`}
                aria-label={`Remove ${label}`}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-muted transition hover:border-coral/50 hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
