import { Plus } from 'lucide-react';
import { MAX_VARIANTS } from '../lib/pages';
import type { PokemonType } from '../lib/pokemonTypes';
import type { MediaRef, VariantEntry } from '../lib/types';
import { VariantCard } from './VariantCard';

interface VariantGridProps {
  variants: VariantEntry[];
  onAdd: () => void;
  onRemoveSlot: (variantId: string) => void;
  onImageChange: (variantId: string, ref: MediaRef) => void;
  onImageRemove: (variantId: string) => void;
  onLabelChange: (variantId: string, label: string) => void;
  onTypesChange: (variantId: string, types: PokemonType[]) => void;
}

/**
 * Optional alternate forms of the same Pokémon. Images sit side by side in
 * one wrapping row; each slot can hold an optional name such as "Mega" or
 * "Alolan" and up to two types of its own.
 */
export function VariantGrid({
  variants,
  onAdd,
  onRemoveSlot,
  onImageChange,
  onImageRemove,
  onLabelChange,
  onTypesChange,
}: VariantGridProps) {
  const atLimit = variants.length >= MAX_VARIANTS;

  return (
    <div>
      <div className="variant-slot-grid">
        {variants.map((variant, index) => (
          <VariantCard
            key={variant.id}
            variant={variant}
            index={index}
            canRemoveSlot={variants.length > 1}
            onRemoveSlot={() => onRemoveSlot(variant.id)}
            onImageChange={(ref) => onImageChange(variant.id, ref)}
            onImageRemove={() => onImageRemove(variant.id)}
            onLabelChange={(label) => onLabelChange(variant.id, label)}
            onTypesChange={(types) => onTypesChange(variant.id, types)}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={onAdd}
        disabled={atLimit}
        className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-dashed border-line bg-surface/45 px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/30 disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/30 disabled:hover:text-ink-faint"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
        {atLimit ? `Variant limit reached (${MAX_VARIANTS})` : 'Add variant'}
      </button>
    </div>
  );
}
