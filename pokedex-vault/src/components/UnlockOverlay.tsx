import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Lock, LockOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialog';
import { formatPageNumber, getBatchRoomCount } from '../lib/pages';
import { getHallInfo, getHallNumberForPage } from '../lib/regions';

interface UnlockOverlayProps {
  /** The page that was just created; null keeps the overlay closed. */
  nextPageId: number | null;
  currentPageId: number;
  onOpenNext: () => void;
  onStay: () => void;
}

const SPARK_COLORS = ['#F2C078', '#E88562', '#F7EEDF', '#9DBBD0'];
const SPARKS = Array.from({ length: 14 }, (_, index) => {
  const angle = (Math.PI * 2 * index) / 14 - Math.PI / 2;
  const radius = 78 + (index % 3) * 14;
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    color: SPARK_COLORS[index % SPARK_COLORS.length],
    delay: 0.48 + (index % 5) * 0.045,
    size: index % 4 === 0 ? 7 : 4.5,
  };
});

/**
 * Celebratory overlay shown when a completed page creates and unlocks the
 * next blank page. The user can open the new page or stay where they are.
 */
export function UnlockOverlay({
  nextPageId,
  currentPageId,
  onOpenNext,
  onStay,
}: UnlockOverlayProps) {
  const open = nextPageId !== null;
  const dialogRef = useDialogFocus<HTMLDivElement>(open, onStay);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    if (!open) {
      setUnlocked(false);
      return;
    }
    setUnlocked(false);
    const timer = window.setTimeout(() => setUnlocked(true), 500);
    return () => window.clearTimeout(timer);
  }, [open, nextPageId]);

  if (typeof document === 'undefined') return null;

  const nextLabel = nextPageId !== null ? formatPageNumber(nextPageId) : '';
  const currentLabel = formatPageNumber(currentPageId);
  const openedHall =
    nextPageId !== null &&
    nextPageId > 1 &&
    getHallNumberForPage(nextPageId) !== getHallNumberForPage(nextPageId - 1)
      ? getHallInfo(getHallNumberForPage(nextPageId))
      : null;
  const addedPages = nextPageId !== null ? getBatchRoomCount(nextPageId) : 0;

  return createPortal(
    <AnimatePresence>
      {open && nextPageId !== null ? (
        <div className="fixed inset-0 z-[75] overflow-y-auto">
          <motion.div
            className="fixed inset-0 bg-[#111B21]/85 backdrop-blur-md"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={onStay}
            aria-hidden="true"
          />

          <div className="relative flex min-h-full items-center justify-center p-4 sm:p-6">
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="unlock-title"
              aria-describedby="unlock-description"
              tabIndex={-1}
              initial={{ opacity: 0, y: 30, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 290, damping: 25 }}
              className="relative z-10 w-full max-w-[430px] overflow-hidden rounded-[34px] border border-[#FFF5E5]/20 bg-[#1B282F] px-6 pb-7 pt-9 text-center text-[#FBF6EB] shadow-[0_40px_100px_-30px_rgba(0,0,0,0.85)] outline-none sm:px-9 sm:pb-9 sm:pt-11"
            >
              <div
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
                style={{
                  background:
                    'radial-gradient(120% 80% at 50% 0%, rgba(232, 133, 98, 0.32) 0%, rgba(27, 40, 47, 0) 58%), radial-gradient(80% 60% at 50% 100%, rgba(107, 149, 176, 0.18) 0%, rgba(27, 40, 47, 0) 65%)',
                }}
              />
              <div
                className="pointer-events-none absolute inset-2 rounded-[27px] border border-dashed border-white/10"
                aria-hidden="true"
              />

              <div className="relative">
                <motion.p
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15, duration: 0.35 }}
                  className="text-[10px] font-extrabold uppercase tracking-[0.3em] text-[#EBC992]"
                >
                  Seal broken
                </motion.p>

                <motion.h2
                  id="unlock-title"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2, duration: 0.4 }}
                  className="mt-2 font-display text-[38px] font-semibold leading-none tracking-[-0.02em] text-[#FFF9EE] sm:text-[44px]"
                >
                  Page {nextLabel}
                </motion.h2>
                <motion.p
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.42, duration: 0.35 }}
                  className="mt-2 text-[9.5px] font-extrabold uppercase tracking-[0.25em] text-white/70"
                >
                  {openedHall ? `${openedHall.name} unlocked` : 'New page unlocked'}
                </motion.p>

                <div className="relative mx-auto my-8 flex h-36 w-36 items-center justify-center sm:my-9">
                  <motion.div
                    className="absolute inset-0 rounded-full border border-dashed border-[#E8C58F]/35"
                    animate={{ rotate: 360 }}
                    transition={{ duration: 24, repeat: Infinity, ease: 'linear' }}
                    aria-hidden="true"
                  />
                  <motion.span
                    className="absolute inset-3 rounded-full border border-[#E8C58F]/35"
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: [1, 1.36], opacity: [0.55, 0] }}
                    transition={{ duration: 2.4, repeat: Infinity, ease: 'easeOut', delay: 0.65 }}
                    aria-hidden="true"
                  />
                  <motion.span
                    className="absolute inset-3 rounded-full border border-[#E88562]/30"
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: [1, 1.36], opacity: [0.45, 0] }}
                    transition={{ duration: 2.4, repeat: Infinity, ease: 'easeOut', delay: 1.45 }}
                    aria-hidden="true"
                  />

                  {SPARKS.map((spark, index) => (
                    <motion.span
                      key={index}
                      className="absolute left-1/2 top-1/2 rounded-full"
                      style={{
                        width: spark.size,
                        height: spark.size,
                        marginLeft: -spark.size / 2,
                        marginTop: -spark.size / 2,
                        backgroundColor: spark.color,
                      }}
                      initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
                      animate={{
                        x: spark.x,
                        y: spark.y,
                        scale: [0, 1.15, 0],
                        opacity: [0, 0.95, 0],
                      }}
                      transition={{
                        duration: 1.25,
                        delay: spark.delay,
                        ease: 'easeOut',
                      }}
                      aria-hidden="true"
                    />
                  ))}

                  <motion.div
                    className="relative flex h-[84px] w-[84px] items-center justify-center rounded-full bg-gradient-to-br from-[#E8A360] via-[#D86B4A] to-[#B64735] shadow-[0_20px_44px_-12px_rgba(216,107,74,0.85),inset_0_1px_0_rgba(255,255,255,0.35)]"
                    initial={{ scale: 0.35, rotate: -25, opacity: 0 }}
                    animate={{ scale: 1, rotate: 0, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 250, damping: 15, delay: 0.08 }}
                  >
                    <AnimatePresence initial={false}>
                      {!unlocked ? (
                        <motion.span
                          key="locked"
                          initial={{ scale: 0.6, rotate: 0 }}
                          animate={{ scale: 1, rotate: [0, -10, 10, -7, 6, 0] }}
                          exit={{ scale: 0.3, opacity: 0, transition: { duration: 0.12, ease: 'easeIn' } }}
                          transition={{
                            rotate: { duration: 0.44, delay: 0.16, ease: 'easeInOut' },
                            scale: { duration: 0.18 },
                          }}
                          className="absolute inset-0 flex items-center justify-center"
                        >
                          <Lock className="h-9 w-9 text-[#FFF7E8]" strokeWidth={2.1} aria-hidden="true" />
                        </motion.span>
                      ) : (
                        <motion.span
                          key="unlocked"
                          initial={{ scale: 0.35, rotate: -18, opacity: 0 }}
                          animate={{ scale: 1, rotate: 0, opacity: 1 }}
                          transition={{ type: 'spring', stiffness: 430, damping: 15, opacity: { duration: 0.12 } }}
                          className="absolute inset-0 flex items-center justify-center"
                        >
                          <LockOpen
                            className="h-9 w-9 text-[#FFF7E8]"
                            strokeWidth={2.1}
                            aria-hidden="true"
                          />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </motion.div>
                </div>

                <motion.p
                  id="unlock-description"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4, duration: 0.4 }}
                  className="mx-auto max-w-[310px] text-[13.5px] font-medium leading-relaxed text-white/70"
                >
                  Page {currentLabel} is sealed. Your next blank page,{' '}
                  <span className="font-bold text-[#F5D5A6]">{nextLabel}</span>, is ready
                  for its first entry.
                </motion.p>

                {openedHall ? (
                  <motion.p
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.48, duration: 0.35 }}
                    className="mx-auto mt-3 w-fit max-w-full rounded-full border border-[#F5D5A6]/30 bg-[#F5D5A6]/10 px-3.5 py-1.5 text-[10px] font-extrabold uppercase leading-relaxed tracking-[0.13em] text-[#F5D5A6]"
                  >
                    {addedPages} new {addedPages === 1 ? 'page' : 'pages'} opened
                  </motion.p>
                ) : null}

                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.5, duration: 0.4 }}
                  className="mt-7 flex flex-col gap-2.5"
                >
                  <button
                    type="button"
                    data-autofocus
                    onClick={onOpenNext}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#F6E8D2] px-5 text-[12px] font-extrabold uppercase tracking-[0.13em] text-[#1F2A30] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F6E8D2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1B282F]"
                  >
                    Open Page {nextLabel}
                    <ArrowRight className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={onStay}
                    className="inline-flex h-11 w-full items-center justify-center rounded-full px-5 text-[11px] font-extrabold uppercase tracking-[0.13em] text-white/60 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                  >
                    Stay on Page {currentLabel}
                  </button>
                </motion.div>
              </div>
            </motion.div>
          </div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
