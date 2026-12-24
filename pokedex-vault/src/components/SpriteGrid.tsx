import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import { MAX_SPRITE_GROUPS, MAX_SPRITES_PER_GROUP } from '../lib/pages';
import type { MediaRef, SpriteGroup } from '../lib/types';
import { MediaSlot } from './MediaSlot';
import { SpriteGroupBadge } from './SpriteGroupBadge';

interface SpriteGridProps {
  groups: SpriteGroup[];
  onLabelChange: (groupId: string, label: string) => void;
  onAddGroup: () => void;
  onRemoveGroup: (groupId: string) => void;
  onAddSlot: (groupId: string) => void;
  onRemoveSlot: (groupId: string, slotId: string) => void;
  onSpriteChange: (groupId: string, slotId: string, ref: MediaRef) => void;
  onSpriteRemove: (groupId: string, slotId: string) => void;
}

/**
 * User-built sprite groups. Each group starts with one small unnamed image
 * box, and a small button adds more boxes. Any image can go in any box: still
 * files stay still and animated files play on their own.
 */
export function SpriteGrid({
  groups,
  onLabelChange,
  onAddGroup,
  onRemoveGroup,
  onAddSlot,
  onRemoveSlot,
  onSpriteChange,
  onSpriteRemove,
}: SpriteGridProps) {
  const atGroupLimit = groups.length >= MAX_SPRITE_GROUPS;

  return (
    <div>
      <div className="sprite-group-grid-wrap">
        <div className="sprite-group-grid">
          {groups.map((group, groupIndex) => {
            const filledCount = group.slots.filter((slot) => Boolean(slot.image)).length;
            const labelText = group.label.trim();
            const groupName = labelText || 'This sprite group';
            const atSlotLimit = group.slots.length >= MAX_SPRITES_PER_GROUP;

            return (
              <div
                key={group.id}
                style={{ '--sprite-span': Math.min(group.slots.length, 6) } as CSSProperties}
                className={cx(
                  'sprite-group-card rounded-[22px] border bg-surface/55 p-3 transition duration-200 sm:p-3.5',
                  group.slots.length > 1 && 'sprite-group-card-multi',
                  filledCount > 0
                    ? 'border-steel/30 shadow-[0_18px_36px_-30px_rgba(0,0,0,0.95)]'
                    : 'border-line-soft hover:border-line',
                )}
              >
                <div className="mb-3 flex items-center gap-1 sm:gap-1.5">
                  <SpriteGroupBadge label={group.label} />

                  <div className="relative min-w-0 flex-1">
                    <input
                      type="text"
                      size={1}
                      value={group.label}
                      onChange={(event) => onLabelChange(group.id, event.target.value)}
                      maxLength={32}
                      placeholder="Gen name"
                      aria-label={`Name for sprite group ${groupIndex + 1}`}
                      title="Name this sprite group"
                      autoComplete="off"
                      spellCheck={false}
                      className={cx(
                        'w-full rounded-md border-b border-transparent bg-transparent pb-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ink outline-none transition placeholder:normal-case placeholder:font-semibold placeholder:tracking-normal placeholder:text-ink-faint hover:border-line focus:border-steel-soft',
                        group.slots.length > 1 ? 'pr-4' : 'pr-0',
                      )}
                    />
                    {group.slots.length > 1 ? (
                      <Pencil
                        className="pointer-events-none absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-faint"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>

                  {groups.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => onRemoveGroup(group.id)}
                      title={`Remove ${groupName}`}
                      aria-label={`Remove sprite group ${labelText || groupIndex + 1}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  ) : null}

                  {group.slots.length > 1 && filledCount > 0 ? (
                    <span
                      className="hidden h-5 w-5 shrink-0 items-center justify-center rounded-full bg-moss-soft text-moss sm:flex"
                      title={`${groupName} has ${filledCount} ${filledCount === 1 ? 'image' : 'images'}`}
                    >
                      <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                      <span className="sr-only">{groupName} filled</span>
                    </span>
                  ) : null}
                  {group.slots.length > 1 && filledCount === 0 ? (
                    <span className="mr-1.5 hidden h-1.5 w-1.5 shrink-0 rounded-full bg-line sm:block" aria-hidden="true" />
                  ) : null}
                </div>

                <div className="sprite-slot-grid">
                  {group.slots.map((slot, slotIndex) => (
                    <div key={slot.id} className="sprite-slot-cell min-w-0">
                      <MediaSlot
                        slotId={`${group.id}-${slot.id}`}
                        label={`${groupName} sprite ${slotIndex + 1}`}
                        media={slot.image}
                        compact
                        variant="sprite"
                        aspect="square"
                        emptyLabel="Add"
                        onChange={(ref) => onSpriteChange(group.id, slot.id, ref)}
                        onRemove={() => onSpriteRemove(group.id, slot.id)}
                      />
                      {group.slots.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => onRemoveSlot(group.id, slot.id)}
                          title={`Remove box ${slotIndex + 1} from ${groupName}`}
                          aria-label={`Remove box ${slotIndex + 1} from ${groupName}`}
                          className="mt-1 inline-flex h-8 w-full items-center justify-center gap-1 rounded-full border border-dashed border-line/70 px-1 text-[8px] font-extrabold uppercase tracking-[0.04em] text-ink-muted transition hover:border-coral/50 hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                        >
                          <X className="h-2.5 w-2.5 shrink-0" strokeWidth={2.8} aria-hidden="true" />
                          Remove box
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onAddSlot(group.id)}
                  disabled={atSlotLimit}
                  className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-line bg-surface/40 px-3 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/40 disabled:hover:text-ink-faint"
                >
                  <Plus className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />
                  {atSlotLimit ? 'Box limit reached' : 'Add image'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={onAddGroup}
        disabled={atGroupLimit}
        className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-dashed border-line bg-surface/45 px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/30 disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/30 disabled:hover:text-ink-faint"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
        {atGroupLimit ? `Sprite group limit reached (${MAX_SPRITE_GROUPS})` : 'Add sprite group'}
      </button>
    </div>
  );
}
