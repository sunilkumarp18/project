import { Trash2 } from 'lucide-react';
import type { PokemonType } from '../lib/pokemonTypes';
import type { MediaRef, VariantEntry } from '../lib/types';
import { MediaSlot } from './MediaSlot';
import { TypeChip } from './TypeChip';
import { TypePickerField } from './TypePickerField';

interface VariantCardProps {
  variant: VariantEntry;
  index: number;
  readOnly?: boolean;
  canRemoveSlot?: boolean;
  onRemoveSlot?: () => void;
  onImageChange?: (ref: MediaRef) => void;
  onImageRemove?: () => void;
  onLabelChange?: (label: string) => void;
  onTypesChange?: (types: PokemonType[]) => void;
}

/**
 * One optional variant card, shared by the edit and clean views so both keep
 * the same side-by-side grid, image frame, label placement, and type chips.
 */
export function VariantCard({
  variant,
  index,
  readOnly = false,
  canRemoveSlot = false,
  onRemoveSlot,
  onImageChange,
  onImageRemove,
  onLabelChange,
  onTypesChange,
}: VariantCardProps) {
  const variantNumber = String(index + 1).padStart(2, '0');
  const label = (variant.label ?? '').trim();
  const types = variant.types;

  return (
    <div className="variant-slot-card flex flex-col rounded-[22px] border border-line-soft bg-surface/55 p-2.5 sm:p-3.5">
      {readOnly ? null : (
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.17em] text-ink-muted">
            Variant {variantNumber}
          </span>
          {canRemoveSlot ? (
            <button
              type="button"
              onClick={onRemoveSlot}
              title={`Remove variant slot ${variantNumber}`}
              aria-label={`Remove variant slot ${variantNumber}`}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}

      <div className="mx-auto w-full">
        <MediaSlot
          readOnly={readOnly}
          slotId={readOnly ? `variant-${variant.id}-view` : `variant-${variant.id}`}
          label={readOnly ? label || 'Variant' : `Variant ${variantNumber}`}
          media={variant.image}
          aspect="art"
          fit="natural"
          naturalMaxVh={readOnly ? 42 : 40}
          className="mx-auto"
          emptyLabel="Add image"
          onChange={(ref) => onImageChange?.(ref)}
          onRemove={() => onImageRemove?.()}
        />
      </div>

      {readOnly ? (
        label || types.length > 0 ? (
          <div className="mt-3">
            {label ? (
              <h3 className="break-words font-display text-[19px] font-semibold leading-snug tracking-[-0.01em] text-ink">
                {label}
              </h3>
            ) : null}
            {types.length > 0 ? (
              <div
                className={label ? 'mt-2 flex flex-wrap items-center gap-1.5' : 'flex flex-wrap items-center gap-1.5'}
                aria-label="Variant types"
              >
                {types.map((type) => (
                  <TypeChip key={type} type={type} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null
      ) : (
        <>
          <label
            htmlFor={`variant-label-${variant.id}`}
            className="mb-1.5 mt-3.5 block text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted"
          >
            Label{' '}
            <span className="font-semibold normal-case tracking-normal text-ink-faint">
              (optional)
            </span>
          </label>
          <input
            id={`variant-label-${variant.id}`}
            type="text"
            value={variant.label}
            onChange={(event) => onLabelChange?.(event.target.value)}
            placeholder="e.g. Mega, Alolan"
            autoComplete="off"
            spellCheck={false}
            maxLength={60}
            className="vault-field !py-2.5 text-[13px]"
          />

          <div className="mt-3.5">
            <TypePickerField
              types={types}
              onChange={(nextTypes) => onTypesChange?.(nextTypes)}
              pickerLabel={`Choose a Pokémon type for Variant ${variantNumber}`}
              floating
            />
          </div>
        </>
      )}
    </div>
  );
}
