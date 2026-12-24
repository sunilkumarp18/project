import type { CSSProperties } from 'react';
import {
  formatCount,
  formatPageNumber,
  TOTAL_HALLS,
  TOTAL_POKEMON_LABEL,
  type BatchCell,
  type BatchCellState,
} from '../lib/pages';

interface BatchStripProps {
  batchCount: number;
  hallName: string;
  nextHallName: string | null;
  batchSize: number;
  batchCompletedCount: number;
  batchInProgressCount: number;
  batchSealedCount: number;
  batchCells: BatchCell[];
  isFinalBatch: boolean;
  finalBatchComplete: boolean;
  nextBatchRoomCount: number;
}

const CELL_CLASS: Record<BatchCellState, string> = {
  complete: 'h-2.5 rounded-full bg-moss shadow-[0_0_10px_rgba(127,196,154,0.35)] sm:h-3',
  in_progress: 'h-2.5 rounded-full bg-gold sm:h-3',
  sealed: 'h-2.5 rounded-full border border-line-soft bg-[#243338] sm:h-3',
};

const STATE_LABEL: Record<BatchCellState, string> = {
  complete: 'complete',
  in_progress: 'in progress',
  sealed: 'sealed',
};

/** One cell per page in the current hall, so progress reads as a shelf. */
export function BatchStrip({
  batchCount,
  hallName,
  nextHallName,
  batchSize,
  batchCompletedCount,
  batchInProgressCount,
  batchSealedCount,
  batchCells,
  isFinalBatch,
  finalBatchComplete,
  nextBatchRoomCount,
}: BatchStripProps) {
  return (
    <div className="mt-6 rounded-[22px] border border-line-soft bg-surface/45 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <p className="font-display text-[19px] font-semibold leading-none tracking-[-0.01em] text-ink">
            {hallName}
          </p>
          <p className="text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-ink-faint">
            Hall {batchCount} of {TOTAL_HALLS}
          </p>
        </div>
        <p className="text-[11px] font-semibold text-ink-muted">
          {batchCompletedCount} of {batchSize} complete
        </p>
      </div>
      <div
        className="batch-ledger mt-3"
        role="img"
        aria-label={`${hallName}: ${batchCompletedCount} complete, ${batchInProgressCount} in progress, ${batchSealedCount} sealed`}
        style={
          {
            '--batch-cols': Math.min(batchSize, 15),
            '--batch-cols-wide': batchSize,
          } as CSSProperties
        }
      >
        {batchCells.map((cell) => (
          <span
            key={cell.id}
            title={`Page ${formatPageNumber(cell.id)}: ${STATE_LABEL[cell.state]}`}
            className={CELL_CLASS[cell.state]}
          />
        ))}
      </div>
      <p className="mt-3 text-[11px] font-medium leading-relaxed text-ink-muted">
        {isFinalBatch
          ? finalBatchComplete
            ? `All ${TOTAL_POKEMON_LABEL} pages are unlocked.`
            : `Finish ${hallName} to complete the album.`
          : `Finish this hall to open ${nextHallName ?? 'the next hall'} with ${formatCount(nextBatchRoomCount)} new ${nextBatchRoomCount === 1 ? 'page' : 'pages'}.`}
      </p>
    </div>
  );
}
