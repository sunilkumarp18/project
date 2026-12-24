import { X } from 'lucide-react';
import { cx } from '../lib/cx';
import { typeStyle, type PokemonType } from '../lib/pokemonTypes';

interface TypeChipProps {
  type: PokemonType;
  onRemove?: () => void;
  size?: 'sm' | 'md';
}

/** Colored type pill. The remove button appears only in edit mode. */
export function TypeChip({ type, onRemove, size = 'sm' }: TypeChipProps) {
  const style = typeStyle(type);
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full font-bold leading-none tracking-[0.01em]',
        size === 'md' ? 'px-3 py-1.5 text-[12px]' : 'px-2.5 py-1 text-[11px]',
      )}
      style={{ backgroundColor: style.background, color: style.color }}
    >
      {type}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          title={`Remove ${type} type`}
          aria-label={`Remove type ${type}`}
          className="-mr-1 ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-black/15 transition hover:bg-black/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <X className="h-2.5 w-2.5" strokeWidth={2.8} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}
