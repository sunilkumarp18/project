import { Image as ImageIcon, Trash2 } from 'lucide-react';
import { useHoloTilt } from '../hooks/useHoloTilt';
import {
  getCardHeading,
  getCardName,
  getCardNumber,
  getCardRarity,
} from '../lib/pages';
import {
  CARD_RARITY_OPTIONS,
  getCardRarityMeta,
  isCardRarityValue,
} from '../lib/rarity';
import type { CardEntry, CardRarity, MediaRef } from '../lib/types';
import { MediaSlot } from './MediaSlot';

interface CardSlotProps {
  card: CardEntry;
  index: number;
  readOnly?: boolean;
  /** Reserve a one-line heading row so cards in a row share a label baseline. */
  reserveHeadingSpace?: boolean;
  /** Reserve the 3:4 image stage for an image-less card in a mixed row. */
  reserveVisualSpace?: boolean;
  canRemoveSlot?: boolean;
  onRemoveSlot?: () => void;
  onImageChange?: (ref: MediaRef) => void;
  onImageRemove?: () => void;
  onHeadingChange?: (label: string) => void;
  onHeadingBlur?: () => void;
  onNameChange?: (name: string) => void;
  onNameBlur?: () => void;
  onRarityChange?: (rarity: CardRarity) => void;
}

const noop = () => undefined;

/**
 * One card highlight slot, shared by the edit and clean views. In the clean
 * view every card uses an even 3:4 stage so images and official names share a
 * baseline. Each card can tilt and shimmer under the pointer with a rarity
 * glow set by its saved rarity.
 */
export function CardSlot({
  card,
  index,
  readOnly = false,
  reserveHeadingSpace = false,
  reserveVisualSpace = false,
  canRemoveSlot = false,
  onRemoveSlot,
  onImageChange,
  onImageRemove,
  onHeadingChange,
  onHeadingBlur,
  onNameChange,
  onNameBlur,
  onRarityChange,
}: CardSlotProps) {
  const cardNumber = getCardNumber(index);
  const heading = getCardHeading(card);
  const officialName = getCardName(card, index);
  const rarity = getCardRarity(card);
  const rarityMeta = getCardRarityMeta(rarity);
  const hasImage = Boolean(card.image);
  const { stageRef, handlePointerMove, resetHolo } = useHoloTilt(readOnly && hasImage);

  return (
    <div className="card-slot-card flex flex-col rounded-[24px] border border-line-soft bg-surface/55 p-3.5 sm:p-4">
      {readOnly ? (
        heading || reserveHeadingSpace ? (
          <div className="mb-3 flex h-[16px] items-center">
            {heading ? (
              <p
                title={heading}
                className="card-heading w-full truncate text-[11px] font-extrabold uppercase leading-none tracking-[0.14em] text-ink-soft"
              >
                {heading}
              </p>
            ) : null}
          </div>
        ) : null
      ) : (
        <>
          <div className="mb-2.5 flex items-center gap-2">
            <label htmlFor={`card-label-${card.id}`} className="sr-only">
              Card heading {cardNumber}
            </label>
            <input
              id={`card-label-${card.id}`}
              type="text"
              value={card.label}
              onChange={(event) => onHeadingChange?.(event.target.value)}
              onBlur={onHeadingBlur}
              placeholder="e.g. Rare, Iconic"
              autoComplete="off"
              spellCheck={false}
              maxLength={60}
              className="vault-field min-w-0 flex-1 !py-2.5 text-[13px]"
            />
            {canRemoveSlot ? (
              <button
                type="button"
                onClick={onRemoveSlot}
                title={`Remove card slot ${cardNumber}`}
                aria-label={`Remove card slot ${cardNumber}`}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className="mb-3.5">
            <label
              htmlFor={`card-rarity-${card.id}`}
              className="mb-1.5 flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.13em] text-ink-muted"
            >
              <span
                className="h-2 w-2 rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,0.18)]"
                style={{ background: rarityMeta.dotBackground }}
                aria-hidden="true"
              />
              Rarity
            </label>
            <select
              id={`card-rarity-${card.id}`}
              value={rarity}
              onChange={(event) => {
                if (isCardRarityValue(event.target.value)) onRarityChange?.(event.target.value);
              }}
              aria-label={`Card rarity ${cardNumber}`}
              className="vault-field w-full !rounded-xl !py-2 !pl-3 !pr-2 text-[11px] font-semibold"
            >
              {CARD_RARITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label} · {option.glowLabel}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[10px] font-medium leading-snug text-ink-muted">
              {rarityMeta.description}
            </p>
          </div>
        </>
      )}

      {readOnly ? (
        hasImage ? (
          <div
            ref={stageRef}
            data-rarity={rarity}
            onPointerMove={handlePointerMove}
            onPointerLeave={resetHolo}
            onPointerCancel={resetHolo}
            className="holo-stage card-visual relative mx-auto w-full max-w-[288px]"
          >
            {rarity !== 'common' ? <span className="rarity-glow" aria-hidden="true" /> : null}
            <div className="holo-tilt relative w-full">
              <MediaSlot
                readOnly
                slotId={`card-${card.id}-view`}
                label={officialName}
                media={card.image}
                aspect="card"
                fit="frame"
                className="mx-auto"
                onChange={noop}
                onRemove={noop}
              />
              <span
                className="holo-shimmer pointer-events-none absolute inset-0 rounded-[20px]"
                aria-hidden="true"
              />
            </div>
          </div>
        ) : reserveVisualSpace ? (
          <div
            aria-hidden="true"
            className="card-visual-placeholder mx-auto flex aspect-[3/4] w-full max-w-[288px] flex-col items-center justify-center gap-2.5 overflow-hidden rounded-[20px] border border-dashed border-line-soft bg-[linear-gradient(155deg,rgba(34,50,55,0.5),rgba(13,22,25,0.72))] px-3 text-center"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-line-soft bg-surface-raised/50 text-ink-faint">
              <ImageIcon className="h-3.5 w-3.5" strokeWidth={2.1} />
            </span>
            <span className="text-[8.5px] font-extrabold uppercase tracking-[0.14em] text-ink-faint">
              No card image
            </span>
          </div>
        ) : null
      ) : (
        <div className="mx-auto w-full max-w-[288px]">
          <MediaSlot
            readOnly={false}
            slotId={`card-${card.id}`}
            label={officialName}
            media={card.image}
            aspect="card"
            fit="natural"
            className="mx-auto"
            emptyLabel="Add image"
            onChange={(ref) => onImageChange?.(ref)}
            onRemove={() => onImageRemove?.()}
          />
        </div>
      )}

      {readOnly ? (
        <div className="mt-3.5 flex min-h-[28px] items-start">
          <h3 className="card-official-name w-full break-words font-display text-[20px] font-semibold leading-snug tracking-[-0.01em] text-ink">
            {officialName}
          </h3>
        </div>
      ) : (
        <>
          <label htmlFor={`card-name-${card.id}`} className="sr-only">
            Official card name {cardNumber}
          </label>
          <input
            id={`card-name-${card.id}`}
            type="text"
            value={card.name}
            onChange={(event) => onNameChange?.(event.target.value)}
            onBlur={onNameBlur}
            placeholder="Official card name"
            autoComplete="off"
            spellCheck={false}
            maxLength={80}
            className="vault-field mt-3 !py-2.5 text-[13px]"
          />
        </>
      )}
    </div>
  );
}
