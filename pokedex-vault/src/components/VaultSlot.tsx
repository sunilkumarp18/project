import { motion } from 'framer-motion';
import { ArrowUpRight, Bookmark, Image as ImageIcon, Lock, Plus } from 'lucide-react';
import { useMediaUrl } from '../hooks/useMediaUrl';
import { cx } from '../lib/cx';
import { formatPageNumber, getGridPreview } from '../lib/pages';
import { formatStampDate, getRegionForPage } from '../lib/regions';
import type { VaultPage } from '../lib/types';
import { RegionSealMark } from './PassportStamp';
import { StatusBadge } from './StatusBadge';

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface VaultSlotProps {
  slotNumber: number;
  page?: VaultPage;
  index: number;
  bookmarked?: boolean;
  onOpen: (pageId: number) => void;
}

/** One album pocket: an unlocked page card or a sealed locked slot. */
export function VaultSlot({ slotNumber, page, index, bookmarked = false, onOpen }: VaultSlotProps) {
  if (!page) {
    return <LockedSlot slotNumber={slotNumber} index={index} />;
  }
  return <UnlockedSlot page={page} index={index} bookmarked={bookmarked} onOpen={onOpen} />;
}

function UnlockedSlot({
  page,
  index,
  bookmarked,
  onOpen,
}: {
  page: VaultPage;
  index: number;
  bookmarked: boolean;
  onOpen: (pageId: number) => void;
}) {
  const preview = getGridPreview(page);
  const coverRef = preview.ref;
  const silhouette = preview.silhouette;
  const { url, loading } = useMediaUrl(coverRef, 'thumb');
  const name = page.name.trim();
  const statusLabel = page.status === 'complete' ? 'Complete' : 'In Progress';
  const numberLabel = formatPageNumber(page.id);
  const region = getRegionForPage(page.id);
  const isComplete = page.status === 'complete';
  const completedAt = page.completedAt;

  return (
    <motion.button
      type="button"
      onClick={() => onOpen(page.id)}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.36,
        delay: Math.min(index, 10) * 0.025,
        ease: EASE_OUT,
      }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.985 }}
      aria-label={`Open page ${numberLabel}${name ? `, ${name}` : ', untitled'}, ${statusLabel}${bookmarked ? ', where you stopped' : ''}${silhouette ? ', silhouette preview' : ''}`}
      className="group relative flex w-full flex-col rounded-[22px] border border-line/80 bg-[#182528] p-3 text-left shadow-card transition-[border-color,box-shadow,background-color] duration-300 hover:border-steel-soft/70 hover:bg-[#1A292D] hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper sm:p-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="font-display text-[18px] font-semibold leading-none text-ink">
          {numberLabel}
        </span>
        <StatusBadge status={page.status} size="sm" />
      </div>

      <div
        className={cx(
          'relative aspect-[4/5] w-full overflow-hidden rounded-[16px] border',
          coverRef
            ? 'border-[#8FA3AD]/50 bg-[radial-gradient(circle_at_50%_28%,#F7F9FA_0%,#E1E8EB_70%,#CCD8DD_100%)] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.35)]'
            : 'border-line-soft bg-[linear-gradient(155deg,#202C30_0%,#131B1E_100%)]',
        )}
      >
        {coverRef ? (
          loading ? (
            <div className="absolute inset-0 animate-shimmer bg-[linear-gradient(110deg,#DDE6EA_8%,#F5F8F9_18%,#DDE6EA_33%)] bg-[length:200%_100%] [filter:brightness(0.35)]" />
          ) : url ? (
            <img
              src={url}
              alt=""
              draggable={false}
              data-preview-id={coverRef.id}
              data-silhouette={silhouette ? 'true' : 'false'}
              className={cx(
                'h-full w-full object-contain p-2.5 transition duration-500 ease-out',
                silhouette ? 'pokemon-silhouette' : 'group-hover:scale-[1.035]',
              )}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 px-3 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#A9BAC3] bg-white/90 text-[#344249] shadow-sm">
                <ImageIcon className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <span className="text-[10px] font-extrabold uppercase tracking-[0.13em] text-[#445258]">
                Preview unavailable
              </span>
            </div>
          )
        ) : (
          <>
            <span
              className="pointer-events-none absolute inset-0 flex items-center justify-center font-display text-[84px] font-semibold leading-none text-ink/[0.035]"
              aria-hidden="true"
            >
              {String(page.id).padStart(2, '0')}
            </span>
            <div className="relative flex h-full w-full flex-col items-center justify-center gap-2.5 px-3 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#465860] bg-surface-raised text-ink shadow-sm transition duration-300 group-hover:scale-105 group-hover:border-steel-soft">
                <Plus className="h-[18px] w-[18px]" strokeWidth={2.6} aria-hidden="true" />
              </span>
              <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-ink-soft">
                Blank page
              </span>
              <span className="text-[10.5px] font-medium text-ink-muted">
                Open to start filling
              </span>
            </div>
          </>
        )}

        {silhouette ? (
          <>
            <span
              className="pointer-events-none absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#10191C]/80 font-display text-[15px] font-semibold leading-none text-ink shadow-sm ring-1 ring-white/15"
              aria-hidden="true"
            >
              ?
            </span>
            <span
              className="pointer-events-none absolute inset-x-0 bottom-2.5 flex justify-center"
              aria-hidden="true"
            >
              <span className="rounded-full border border-white/10 bg-[#10191C]/82 px-2.5 py-1 text-[8.5px] font-extrabold uppercase tracking-[0.13em] text-ink-soft shadow-sm backdrop-blur-sm">
                Who&rsquo;s that?
              </span>
            </span>
          </>
        ) : null}

        {bookmarked ? (
          <span className="vault-ribbon" aria-hidden="true">
            <Bookmark className="h-2.5 w-2.5" strokeWidth={2.8} fill="currentColor" />
          </span>
        ) : null}

        {isComplete ? (
          <span
            title={
              completedAt
                ? `${region.name} stamp · Completed ${formatStampDate(completedAt)}`
                : `${region.name} stamp · Complete`
            }
            className="pointer-events-none absolute bottom-2 right-2 drop-shadow-[0_5px_8px_rgba(0,0,0,0.45)]"
          >
            <RegionSealMark region={region} size={36} />
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex min-h-[32px] items-center justify-between gap-2 px-0.5">
        {name ? (
          <h3 className="min-w-0 truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.01em] text-ink">
            {name}
          </h3>
        ) : (
          <h3 className="min-w-0 truncate font-display text-[18px] font-medium italic leading-tight text-ink-muted">
            Untitled page
          </h3>
        )}
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-soft transition duration-200 group-hover:border-ink group-hover:bg-ink group-hover:text-[#142023]"
          aria-hidden="true"
        >
          <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.4} />
        </span>
      </div>
    </motion.button>
  );
}

function LockedSlot({ slotNumber, index }: { slotNumber: number; index: number }) {
  const numberLabel = formatPageNumber(slotNumber);
  const previousLabel = formatPageNumber(Math.max(1, slotNumber - 1));

  return (
    <motion.div
      role="img"
      aria-label={`Page ${numberLabel}, locked. Complete page ${previousLabel} to unlock.`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.32,
        delay: Math.min(index, 8) * 0.02,
        ease: EASE_OUT,
      }}
      className="sealed-pocket relative flex w-full select-none items-center gap-2.5 rounded-[18px] border border-dashed border-line/70 bg-[#10191C]/55 px-3 py-2.5 sm:flex-col sm:items-stretch sm:gap-0 sm:rounded-[22px] sm:p-3.5"
    >
      <div className="flex shrink-0 items-center gap-2 sm:justify-between">
        <span className="font-display text-[15px] font-semibold leading-none text-ink-faint sm:text-[16px]">
          {numberLabel}
        </span>
        <StatusBadge status="locked" size="sm" className="hidden sm:inline-flex" />
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:mt-2 sm:flex-col sm:justify-center sm:gap-2 sm:rounded-[16px] sm:border sm:border-dashed sm:border-line-soft/80 sm:bg-surface/35 sm:px-2 sm:py-5 sm:text-center">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-faint shadow-sm sm:h-10 sm:w-10">
          <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.3} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold leading-snug text-ink-muted">
            Complete{' '}
            <span className="font-extrabold tracking-[0.03em] text-ink-soft">
              {previousLabel}
            </span>{' '}
            to unseal
          </p>
          <p className="mt-0.5 hidden text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-faint sm:block">
            Sealed page
          </p>
        </div>
      </div>
    </motion.div>
  );
}

export function vaultGridColumnClass(): string {
  return cx(
    'grid grid-cols-1 items-start gap-3 min-[400px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 lg:gap-3.5 xl:grid-cols-6',
  );
}
