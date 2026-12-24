import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { SaveStatus } from '../hooks/useAutosave';
import type { StoredPageStatus } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface CompleteBarProps {
  status: StoredPageStatus;
  saveStatus: SaveStatus;
  canComplete: boolean;
  busy: boolean;
  onComplete: () => void;
  onReopen: () => void;
  onRetrySave: () => void;
}

/** Sticky bottom action bar with save state and completion actions. */
export function CompleteBar({
  status,
  saveStatus,
  canComplete,
  busy,
  onComplete,
  onReopen,
  onRetrySave,
}: CompleteBarProps) {
  const isComplete = status === 'complete';

  return (
    <div className="sticky bottom-0 z-30 mt-8 border-t border-line/70 bg-[#101A1D]/92 shadow-bar backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5" aria-live="polite">
          {saveStatus === 'saved' ? (
            <span className="inline-flex items-center gap-2 text-[12px] font-bold text-moss">
              <span className="h-1.5 w-1.5 rounded-full bg-moss" aria-hidden="true" />
              Saved ✓
            </span>
          ) : null}

          {saveStatus === 'saving' ? (
            <span className="inline-flex items-center gap-2 text-[12px] font-bold text-ink-soft">
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.4} aria-hidden="true" />
              Saving…
            </span>
          ) : null}

          {saveStatus === 'error' ? (
            <span
              role="alert"
              className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-bold text-coral"
            >
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
              Save failed
              <button
                type="button"
                onClick={onRetrySave}
                className="rounded-full border border-coral/40 bg-coral-soft px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-coral transition hover:border-coral/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral/35"
              >
                Retry
              </button>
            </span>
          ) : null}

          <span className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />
          <StatusBadge status={status} size="sm" />
        </div>

        {isComplete ? (
          <div className="flex w-full items-center justify-end gap-2.5 sm:w-auto">
            <span className="hidden items-center gap-1.5 text-[12px] font-bold text-moss md:inline-flex">
              <CheckCircle2 className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
              Page complete
            </span>
            <button
              type="button"
              onClick={onReopen}
              disabled={busy}
              title="Reopen this page and mark it as incomplete"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line bg-surface-raised/70 px-4 text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-wait disabled:opacity-55"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} aria-hidden="true" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
              )}
              Reopen / mark incomplete
            </button>
          </div>
        ) : (
          <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
            {!canComplete ? (
              <span className="hidden text-[11px] font-semibold text-ink-muted lg:inline">
                Add a name to finish this page
              </span>
            ) : null}
            <button
              type="button"
              onClick={onComplete}
              disabled={!canComplete || busy}
              title={
                canComplete
                  ? 'Mark this page as complete'
                  : 'Add a name first to complete this page'
              }
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink px-5 text-[12px] font-extrabold uppercase tracking-[0.12em] text-[#142023] shadow-[0_14px_28px_-16px_rgba(0,0,0,0.9)] transition hover:-translate-y-0.5 hover:bg-white active:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#334247] disabled:text-[#8E9892] disabled:shadow-none disabled:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:w-auto"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" strokeWidth={2.8} aria-hidden="true" />
              )}
              Mark as Complete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
