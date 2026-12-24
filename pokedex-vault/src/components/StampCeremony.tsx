import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialog';
import { formatPageNumber } from '../lib/pages';
import {
  formatStampDate,
  getRegionForPage,
  type CompletedWingInfo,
} from '../lib/regions';
import { stampPressWaitMs } from '../lib/stampPress';
import { WingSeal } from './PassportStamp';

interface StampCeremonyProps {
  open: boolean;
  pageId: number;
  completedAt: number;
  wing: CompletedWingInfo | null;
  /** True when the Complete dialog was open, so the press waits for it to fade. */
  waitedForModal: boolean;
  onDone: () => void;
}

/**
 * Completion timing: the page's own stamp press animation plays in place at
 * the top-right stamp spot (PageReader). For a normal page, the unlock overlay
 * may open after that press. If this page finishes a whole region, a large
 * Wing-complete seal dialog takes the stage before continuing.
 */
export function StampCeremony({
  open,
  pageId,
  completedAt,
  wing,
  waitedForModal,
  onDone,
}: StampCeremonyProps) {
  const [phase, setPhase] = useState<'press' | 'wing'>('press');
  const finishedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const continueRef = useRef<HTMLButtonElement>(null);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onDoneRef.current();
  };

  const wingOpen = open && phase === 'wing' && wing !== null;
  const dialogRef = useDialogFocus<HTMLDivElement>(wingOpen, finish);
  const region = getRegionForPage(pageId);
  const pageLabel = formatPageNumber(pageId);

  useEffect(() => {
    finishedRef.current = false;
    if (!open) {
      setPhase('press');
      return;
    }
    setPhase('press');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const waitMs = stampPressWaitMs(waitedForModal, reducedMotion);
    const timer = window.setTimeout(() => {
      if (wing) {
        setPhase('wing');
      } else {
        finish();
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
    // The ceremony runs once each time it opens for a completed page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pageId, completedAt, wing, waitedForModal]);

  useEffect(() => {
    if (wingOpen) {
      continueRef.current?.focus({ preventScroll: true });
    }
  }, [wingOpen]);

  if (typeof document === 'undefined') return null;

  const dateLabel = formatStampDate(completedAt);

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {open && phase === 'press'
          ? `Page ${pageLabel} stamped in ${region.name} on ${dateLabel}.`
          : ''}
      </span>
      {createPortal(
        <AnimatePresence>
          {wingOpen && wing ? (
            <div className="fixed inset-0 z-[73] overflow-y-auto">
              <motion.div
                className="fixed inset-0 bg-[#070C0E]/78 backdrop-blur-[5px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22 }}
                aria-hidden="true"
              />
              <div className="relative flex min-h-full items-center justify-center p-4 sm:p-6">
                <motion.div
                  ref={dialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={`${wing.region.name} Wing complete`}
                  tabIndex={-1}
                  initial={{ opacity: 0, scale: 0.88, y: 26 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10, transition: { duration: 0.18 } }}
                  transition={{ type: 'spring', stiffness: 240, damping: 23 }}
                  className="relative z-10 w-full max-w-[540px] overflow-hidden rounded-[34px] border border-white/10 px-5 pb-7 pt-7 text-center shadow-[0_40px_100px_-30px_rgba(0,0,0,0.92)] outline-none sm:px-9 sm:pb-9 sm:pt-9"
                  style={{
                    background: `radial-gradient(115% 75% at 50% 0%, ${wing.region.ink}33 0%, rgba(27,40,47,0) 60%), linear-gradient(160deg, #1D2D31 0%, #10191C 100%)`,
                  }}
                >
                  <div
                    className="pointer-events-none absolute inset-2.5 rounded-[27px] border border-dashed border-white/10"
                    aria-hidden="true"
                  />
                  <div className="relative">
                    <p
                      className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.28em]"
                      style={{ color: wing.region.ink }}
                    >
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                      Wing complete
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    </p>
                    <h2 className="mt-2 font-display text-[34px] font-semibold leading-none tracking-[-0.02em] text-ink sm:text-[40px]">
                      {wing.region.name} Wing
                    </h2>

                    <div className="relative mx-auto my-4 flex h-[268px] w-[268px] items-center justify-center sm:my-5">
                      <motion.div
                        className="absolute inset-0 rounded-full border border-dashed"
                        style={{ borderColor: `${wing.region.ink}55` }}
                        animate={{ rotate: 360 }}
                        transition={{ duration: 36, repeat: Infinity, ease: 'linear' }}
                        aria-hidden="true"
                      />
                      <motion.div
                        className="absolute inset-4 rounded-full"
                        style={{
                          background: `radial-gradient(circle, ${wing.region.ink}2e 0%, transparent 70%)`,
                        }}
                        animate={{ scale: [0.92, 1.07, 0.92], opacity: [0.65, 1, 0.65] }}
                        transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
                        aria-hidden="true"
                      />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.6, rotate: -10 }}
                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                        transition={{
                          type: 'spring',
                          stiffness: 210,
                          damping: 18,
                          delay: 0.12,
                        }}
                      >
                        <WingSeal
                          region={wing.region}
                          completedAt={wing.completedAt}
                          pageCount={wing.pageCount}
                          size={244}
                        />
                      </motion.div>
                    </div>

                    <p
                      className="mx-auto max-w-[340px] text-[13.5px] font-medium leading-relaxed text-ink-soft"
                      aria-live="polite"
                    >
                      All {wing.pageCount} pages in {wing.region.name} are stamped. The large{' '}
                      {wing.region.name} seal is now part of your vault record.
                    </p>
                    {wing.startedAt ? (
                      <p className="mt-2.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">
                        First stamp {formatStampDate(wing.startedAt)} · Last stamp{' '}
                        {formatStampDate(wing.completedAt)}
                      </p>
                    ) : null}

                    <button
                      ref={continueRef}
                      type="button"
                      onClick={finish}
                      data-autofocus
                      className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#F6E8D2] px-6 text-[12px] font-extrabold uppercase tracking-[0.13em] text-[#1F2A30] shadow-[0_18px_36px_-20px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F6E8D2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#132024] sm:w-auto sm:min-w-[220px]"
                    >
                      Continue
                      <ArrowRight className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  </div>
                </motion.div>
              </div>
            </div>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
