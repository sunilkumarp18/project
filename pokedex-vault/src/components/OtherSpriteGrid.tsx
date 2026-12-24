import { Plus, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import { MAX_OTHER_SPRITES } from '../lib/pages';
import type { MediaRef, SpriteSlot } from '../lib/types';
import { MediaSlot } from './MediaSlot';

interface OtherSpriteGridProps {
  slots: SpriteSlot[];
  readOnly?: boolean;
  canRemoveSlot?: boolean;
  onAdd?: () => void;
  onRemoveSlot?: (slotId: string) => void;
  onImageChange?: (slotId: string, ref: MediaRef) => void;
  onImageRemove?: (slotId: string) => void;
}

/**
 * Flat sprite boxes for side-game images, shared by the edit and clean views.
 * Unlike SpriteGrid, these boxes have no group names or headings.
 */
export function OtherSpriteGrid({
  slots,
  readOnly = false,
  canRemoveSlot = false,
  onAdd,
  onRemoveSlot,
  onImageChange,
  onImageRemove,
}: OtherSpriteGridProps) {
  if (readOnly && slots.length === 0) return null;
  const atLimit = slots.length >= MAX_OTHER_SPRITES;

  return (
    <div>
      <div className="sprite-group-grid-wrap">
        <div className="sprite-group-grid">
          <div
            style={{ '--sprite-span': Math.min(slots.length, 6) } as CSSProperties}
            className={cx(
              'sprite-group-card rounded-[22px] border border-line-soft bg-surface/55 p-3 transition duration-200 sm:p-3.5',
              slots.length > 1 && 'sprite-group-card-multi',
            )}
          >
            <div className="sprite-slot-grid">
              {slots.map((slot, index) => (
                <div key={slot.id} className="sprite-slot-cell min-w-0">
                  <MediaSlot
                    readOnly={readOnly}
                    slotId={
                      readOnly ? `other-sprite-${slot.id}-view` : `other-sprite-${slot.id}`
                    }
                    label={`Other sprite ${index + 1}`}
                    media={slot.image}
                    compact
                    variant="sprite"
                    aspect="square"
                    emptyLabel="Add"
                    onChange={(ref) => onImageChange?.(slot.id, ref)}
                    onRemove={() => onImageRemove?.(slot.id)}
                  />
                  {!readOnly && canRemoveSlot ? (
                    <button
                      type="button"
                      onClick={() => onRemoveSlot?.(slot.id)}
                      title={`Remove other sprite box ${index + 1}`}
                      aria-label={`Remove other sprite box ${index + 1}`}
                      className="mt-1 inline-flex h-8 w-full items-center justify-center gap-1 rounded-full border border-dashed border-line/70 px-1 text-[8px] font-extrabold uppercase tracking-[0.04em] text-ink-muted transition hover:border-coral/50 hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                    >
                      <X className="h-2.5 w-2.5 shrink-0" strokeWidth={2.8} aria-hidden="true" />
                      Remove box
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {readOnly ? null : (
        <button
          type="button"
          onClick={onAdd}
          disabled={atLimit}
          className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-dashed border-line bg-surface/45 px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/30 disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/30 disabled:hover:text-ink-faint"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
          {atLimit ? `Other sprite limit reached (${MAX_OTHER_SPRITES})` : 'Add image'}
        </button>
      )}
    </div>
  );
}
