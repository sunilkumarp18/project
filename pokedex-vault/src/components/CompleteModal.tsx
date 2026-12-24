import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { cx } from '../lib/cx';
import { formatPageNumber, type MissingSection } from '../lib/pages';
import { Modal } from './Modal';

interface CompleteModalProps {
  open: boolean;
  pageId: number;
  missing: MissingSection[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Gentle confirmation shown when optional sections are still empty. */
export function CompleteModal({
  open,
  pageId,
  missing,
  busy,
  onCancel,
  onConfirm,
}: CompleteModalProps) {
  const close = () => {
    if (!busy) onCancel();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      labelledBy="complete-dialog-title"
      closeOnBackdrop={!busy}
      maxWidthClass="max-w-[500px]"
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gold-soft text-gold">
          <Sparkles className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
        </span>
        <button
          type="button"
          onClick={close}
          disabled={busy}
          aria-label="Close dialog"
          className="-mr-1 -mt-1 flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-40"
        >
          <X className="h-4 w-4" strokeWidth={2.4} />
        </button>
      </div>

      <p className="mt-4 text-[10px] font-extrabold uppercase tracking-[0.22em] text-gold">
        A few optional sections are empty
      </p>
      <h2
        id="complete-dialog-title"
        className="mt-1.5 font-display text-[32px] font-semibold leading-none tracking-[-0.02em] text-ink sm:text-[36px]"
      >
        Complete anyway?
      </h2>
      <p className="mt-3 text-[13.5px] font-medium leading-relaxed text-ink-soft">
        Page {formatPageNumber(pageId)} has a name and is ready to seal. These sections
        have no content yet:
      </p>

      <ul className="mt-4 space-y-2">
        {missing.map((section) => (
          <li
            key={section.key}
            className="flex items-start gap-3 rounded-2xl border border-dashed border-line bg-surface/70 px-3.5 py-2.5"
          >
            <span
              className="mt-1.5 h-2 w-2 shrink-0 rounded-full border border-[#5D6E75] bg-surface-raised"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.1em] text-ink">
                {section.label}
              </p>
              <p className="mt-0.5 text-[11.5px] font-medium leading-snug text-ink-muted">
                {section.hint}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <p className="mt-4 text-[12px] font-medium leading-relaxed text-ink-muted">
        You can reopen this page later and add anything you missed.
      </p>

      <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={close}
          disabled={busy}
          data-autofocus
          className="inline-flex h-11 items-center justify-center rounded-full border border-line bg-surface-raised/70 px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
        >
          Keep editing
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={cx(
            'inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-[#142023] shadow-[0_14px_28px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-wait disabled:opacity-60',
          )}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" strokeWidth={2.8} aria-hidden="true" />
          )}
          Complete anyway
        </button>
      </div>
    </Modal>
  );
}
