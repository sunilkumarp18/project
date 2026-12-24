import { FileArchive, Loader2, Upload, X } from 'lucide-react';
import { useRef } from 'react';
import type { BackupPreview } from '../lib/backup';
import { Modal } from './Modal';

interface BackupDialogProps {
  preview: BackupPreview | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function formatBackupDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unknown date';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

/** Confirmation shown after a backup .zip has been validated. */
export function BackupDialog({ preview, busy, onCancel, onConfirm }: BackupDialogProps) {
  const lastPreviewRef = useRef<BackupPreview | null>(null);
  if (preview) lastPreviewRef.current = preview;
  const shown = preview ?? lastPreviewRef.current;

  const close = () => {
    if (!busy) onCancel();
  };

  return (
    <Modal
      open={preview !== null}
      onClose={close}
      labelledBy="import-dialog-title"
      closeOnBackdrop={!busy}
      maxWidthClass="max-w-[500px]"
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
    >
      {shown ? (
        <>
          <div className="flex items-start justify-between gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-mist text-steel">
              <FileArchive className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
            </span>
            <button
              type="button"
              onClick={close}
              disabled={busy}
              aria-label="Close import dialog"
              className="-mr-1 -mt-1 flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-40"
            >
              <X className="h-4 w-4" strokeWidth={2.4} />
            </button>
          </div>

          <p className="mt-4 text-[10px] font-extrabold uppercase tracking-[0.22em] text-steel">
            Restore backup
          </p>
          <h2
            id="import-dialog-title"
            className="mt-1.5 font-display text-[32px] font-semibold leading-none tracking-[-0.02em] text-ink sm:text-[36px]"
          >
            Import this backup?
          </h2>
          <p className="mt-3 text-[13.5px] font-medium leading-relaxed text-ink-soft">
            This backup from{' '}
            <span className="font-bold text-ink">
              {formatBackupDate(shown.manifest.exportedAt)}
            </span>{' '}
            will replace your current vault. Pages, media, and progress already in this
            browser will be overwritten.
          </p>

          <dl className="mt-5 grid grid-cols-3 gap-2.5">
            <div className="flex flex-col-reverse rounded-2xl border border-dashed border-line bg-surface/70 px-3 py-3 text-center">
              <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                Unlocked pages
              </dt>
              <dd className="mb-1.5 font-display text-[26px] font-semibold leading-none text-ink">
                {shown.manifest.pageCount}
              </dd>
            </div>
            <div className="flex flex-col-reverse rounded-2xl border border-dashed border-line bg-surface/70 px-3 py-3 text-center">
              <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                Completed
              </dt>
              <dd className="mb-1.5 font-display text-[26px] font-semibold leading-none text-moss">
                {shown.manifest.completedCount}
              </dd>
            </div>
            <div className="flex flex-col-reverse rounded-2xl border border-dashed border-line bg-surface/70 px-3 py-3 text-center">
              <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                Media files
              </dt>
              <dd className="mb-1.5 font-display text-[26px] font-semibold leading-none text-steel">
                {shown.manifest.mediaCount}
              </dd>
            </div>
          </dl>

          <p className="mt-4 rounded-2xl border border-gold/20 bg-gold-soft/70 px-3.5 py-2.5 text-[11.5px] font-medium leading-relaxed text-gold">
            Export your current vault first if you want to keep a copy of it.
          </p>

          <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={close}
              disabled={busy}
              data-autofocus
              className="inline-flex h-11 items-center justify-center rounded-full border border-line bg-surface-raised/70 px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-[#142023] shadow-[0_14px_28px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
              )}
              Replace vault
            </button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}
