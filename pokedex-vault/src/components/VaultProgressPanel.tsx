import { motion } from 'framer-motion';
import { BookOpen, Sparkles } from 'lucide-react';
import { useState } from 'react';
import {
  formatCount,
  TOTAL_POKEMON,
  TOTAL_POKEMON_LABEL,
  type VaultProgress,
} from '../lib/pages';
import { formatStampDate } from '../lib/regions';
import { BatchStrip } from './BatchStrip';
import { Modal } from './Modal';
import { RegionSealMark, WingSeal } from './PassportStamp';

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Home progress panel: overall completion, current batch shelf, and ledger. */
export function VaultProgressPanel({ progress }: { progress: VaultProgress }) {
  const [selectedWingId, setSelectedWingId] = useState<string | null>(null);
  const {
    completedCount,
    inProgressCount,
    sealedCount,
    remainingCount,
    rawPercent,
    percentLabel,
    completedLabel,
    batchCount,
    hallName,
    nextHallName,
    completedWings,
    batchSize,
    batchCompletedCount,
    batchInProgressCount,
    batchSealedCount,
    batchCells,
    isFinalBatch,
    finalBatchComplete,
    nextBatchRoomCount,
  } = progress;

  const ledgerRows = [
    { label: 'Completed', dotClass: 'bg-moss', value: completedCount },
    { label: 'In progress', dotClass: 'bg-gold', value: inProgressCount },
    { label: 'Sealed', dotClass: 'bg-ink-faint', value: sealedCount },
  ];
  const selectedWing = selectedWingId
    ? completedWings.find((wing) => wing.region.id === selectedWingId) ?? null
    : null;

  return (
    <>
    <section
      aria-label="Vault progress"
      className="relative overflow-hidden rounded-[32px] border border-line/80 bg-[linear-gradient(145deg,rgba(29,43,47,0.98),rgba(17,27,30,0.96))] p-5 shadow-card sm:p-7 lg:p-8"
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-coral/70 to-transparent"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full bg-[radial-gradient(circle,rgba(240,127,94,0.14),rgba(240,127,94,0)_68%)]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-24 left-1/3 h-52 w-52 rounded-full bg-[radial-gradient(circle,rgba(143,183,201,0.12),rgba(143,183,201,0)_68%)]"
        aria-hidden="true"
      />

      <div className="relative grid gap-7 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-stretch lg:gap-10">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-[10px] bg-ink text-[#142023]">
                <BookOpen className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
              </span>
              <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-ink-soft">
                Vault progress
              </p>
            </div>
            <span className="inline-flex shrink-0 items-baseline rounded-full border border-coral/25 bg-coral-soft/55 px-3 py-1.5 font-display text-[20px] font-semibold leading-none text-coral sm:text-[24px]">
              {percentLabel}%
            </span>
          </div>

          <h2 className="mt-4 text-balance font-display text-[30px] font-semibold leading-[1.02] tracking-[-0.02em] text-ink sm:text-[40px] lg:text-[44px]">
            {completedLabel}
          </h2>

          <div
            className="mt-5 h-2.5 w-full overflow-hidden rounded-full bg-[#243338] shadow-inset"
            role="progressbar"
            aria-label={`Completed Pokémon pages out of ${TOTAL_POKEMON}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Number(rawPercent.toFixed(2))}
            aria-valuetext={`${completedCount} of ${TOTAL_POKEMON} pages complete`}
          >
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[#E9795C] via-[#EFA66C] to-[#EAC181]"
              initial={{ width: 0 }}
              animate={{ width: `${rawPercent}%` }}
              transition={{ duration: 0.8, ease: EASE_OUT }}
              style={{ minWidth: completedCount > 0 ? 12 : 0 }}
            />
          </div>

          <p className="mt-3 text-[12px] font-semibold leading-relaxed text-ink-muted">
            {percentLabel}% of all {TOTAL_POKEMON_LABEL} Pokémon pages are complete.{' '}
            {sealedCount > 0
              ? `${formatCount(sealedCount)} ${sealedCount === 1 ? 'page is' : 'pages are'} still sealed.`
              : remainingCount > 0
                ? `${formatCount(remainingCount)} ${remainingCount === 1 ? 'page is' : 'pages are'} still in progress.`
                : 'The whole album is complete.'}
          </p>

          <BatchStrip
            batchCount={batchCount}
            hallName={hallName}
            nextHallName={nextHallName}
            batchSize={batchSize}
            batchCompletedCount={batchCompletedCount}
            batchInProgressCount={batchInProgressCount}
            batchSealedCount={batchSealedCount}
            batchCells={batchCells}
            isFinalBatch={isFinalBatch}
            finalBatchComplete={finalBatchComplete}
            nextBatchRoomCount={nextBatchRoomCount}
          />
        </div>

        <aside className="flex flex-col rounded-[24px] border border-line-soft bg-surface/55 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-ink-soft">
              Album ledger
            </p>
            <span className="text-[10px] font-semibold text-ink-faint">
              All {TOTAL_POKEMON_LABEL} pages
            </span>
          </div>
          <dl className="mt-2 flex flex-1 flex-col justify-center">
            {ledgerRows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-4 border-b border-dashed border-line-soft/80 py-3 first:pt-1 last:border-0 last:pb-0"
              >
                <dt className="flex items-center gap-2 text-[11px] font-bold text-ink-soft">
                  <span className={`h-2 w-2 rounded-full ${row.dotClass}`} aria-hidden="true" />
                  {row.label}
                </dt>
                <dd className="font-display text-[26px] font-semibold leading-none text-ink">
                  {formatCount(row.value)}
                </dd>
              </div>
            ))}
          </dl>
          {completedWings.length > 0 ? (
            <div className="mt-4 border-t border-dashed border-line-soft/80 pt-3.5">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.17em] text-ink-faint">
                Wings sealed
              </p>
              <ul className="mt-2.5 flex flex-wrap gap-1.5">
                {completedWings.map((wing) => (
                  <li key={wing.region.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedWingId(wing.region.id)}
                      aria-label={`Open ${wing.region.name} Wing seal`}
                      title={
                        wing.completedAt
                          ? `${wing.region.name} Wing complete · ${formatStampDate(wing.completedAt)}`
                          : `${wing.region.name} Wing complete`
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-surface/60 py-1 pl-1.5 pr-2.5 transition hover:border-steel-soft hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45"
                    >
                      <RegionSealMark region={wing.region} size={24} />
                      <span className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink-soft">
                        {wing.region.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>
    </section>

    <Modal
      open={selectedWing !== null}
      onClose={() => setSelectedWingId(null)}
      labelledBy="wing-seal-dialog-title"
      maxWidthClass="max-w-[460px]"
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-center"
    >
      {selectedWing ? (
        <>
          <div className="relative mx-auto flex h-[276px] w-[276px] items-center justify-center">
            <motion.span
              className="absolute inset-0 rounded-full border border-dashed"
              style={{ borderColor: `${selectedWing.region.ink}55` }}
              animate={{ rotate: 360 }}
              transition={{ duration: 36, repeat: Infinity, ease: 'linear' }}
              aria-hidden="true"
            />
            <span
              className="absolute inset-4 rounded-full"
              style={{
                background: `radial-gradient(circle, ${selectedWing.region.ink}2e 0%, transparent 70%)`,
              }}
              aria-hidden="true"
            />
            <WingSeal
              region={selectedWing.region}
              completedAt={selectedWing.completedAt ?? Date.now()}
              pageCount={selectedWing.totalPages}
              size={248}
            />
          </div>
          <p
            className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.24em]"
            style={{ color: selectedWing.region.ink }}
          >
            <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
            Wing complete
            <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
          </p>
          <h2
            id="wing-seal-dialog-title"
            className="mt-1.5 font-display text-[32px] font-semibold leading-none tracking-[-0.02em] text-ink"
          >
            {selectedWing.region.name} Wing
          </h2>
          <p className="mx-auto mt-3 max-w-[320px] text-[13px] font-medium leading-relaxed text-ink-soft">
            All {selectedWing.totalPages} pages in {selectedWing.region.name} are stamped.
            This wing is sealed in your vault record.
          </p>
          {selectedWing.startedAt && selectedWing.completedAt ? (
            <p className="mt-2.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">
              First stamp {formatStampDate(selectedWing.startedAt)} · Last stamp{' '}
              {formatStampDate(selectedWing.completedAt)}
            </p>
          ) : null}
          <button
            type="button"
            data-autofocus
            onClick={() => setSelectedWingId(null)}
            className="mt-6 inline-flex h-11 items-center justify-center rounded-full border border-line bg-surface-raised/70 px-6 text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
          >
            Close
          </button>
        </>
      ) : null}
    </Modal>
    </>
  );
}
