import { motion } from 'framer-motion';
import { ArrowLeft, Lock } from 'lucide-react';
import { formatPageNumber } from '../lib/pages';

interface LockedScreenProps {
  pageId: number;
  highestUnlockedId: number;
  onBack: () => void;
}

/** Shown if someone opens a page URL whose page is still sealed or missing. */
export function LockedScreen({ pageId, highestUnlockedId, onBack }: LockedScreenProps) {
  const unlockedUpTo = formatPageNumber(Math.max(1, highestUnlockedId));

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-[470px] overflow-hidden rounded-[32px] border-[1.5px] border-dashed border-line bg-card/95 p-7 text-center shadow-card sm:p-10"
      >
        <span
          className="pointer-events-none absolute inset-x-0 top-0 flex justify-center font-display text-[170px] font-semibold leading-[0.7] text-ink/[0.04]"
          aria-hidden="true"
        >
          {String(pageId).padStart(2, '0')}
        </span>

        <div className="relative">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-line bg-surface-raised text-ink-soft shadow-sm">
            <Lock className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <p className="mt-5 text-[10px] font-extrabold uppercase tracking-[0.24em] text-ink-muted">
            Sealed page
          </p>
          <h1 className="mt-2 font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.02em] text-ink sm:text-[36px]">
            Page {formatPageNumber(pageId)} is still locked.
          </h1>
          <p className="mx-auto mt-3 max-w-sm text-[13.5px] font-medium leading-relaxed text-ink-soft">
            Pages unseal in order. Complete your open pages first, and this page will open
            when its turn comes.
          </p>
          <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
            Currently unlocked up to {unlockedUpTo}
          </p>

          <button
            type="button"
            onClick={onBack}
            data-autofocus
            autoFocus
            className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-[#142023] shadow-[0_14px_28px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
            Return to the Vault
          </button>
        </div>
      </motion.div>
    </div>
  );
}
