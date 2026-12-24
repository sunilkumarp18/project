import { Plus } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import {
  MAX_POKEMON_TYPES,
  normalizePokemonTypes,
  POKEMON_TYPES,
  typeStyle,
  type PokemonType,
} from '../lib/pokemonTypes';
import { TypeChip } from './TypeChip';

interface TypePickerFieldProps {
  types: PokemonType[];
  onChange: (types: PokemonType[]) => void;
  /** Accessible name for the popover when a page holds several type pickers. */
  pickerLabel?: string;
  /**
   * Shows the list in a portal: under the field on desktop and as a
   * full-width panel near the bottom on phones. Use it inside narrow cards.
   */
  floating?: boolean;
}

interface PopoverPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const MOBILE_BREAKPOINT = 640;
const MOBILE_GAP = 12;
/** Matches the inline popover's 15rem height cap. */
const POPOVER_MAX_HEIGHT = 240;
/** Keeps the type list readable inside narrow cards on tablets. */
const MIN_POPOVER_WIDTH = 256;

function measurePopover(anchor: DOMRect): PopoverPosition {
  if (window.innerWidth < MOBILE_BREAKPOINT) {
    return {
      left: MOBILE_GAP,
      width: window.innerWidth - MOBILE_GAP * 2,
      bottom: MOBILE_GAP,
      maxHeight: Math.round(window.innerHeight * 0.48),
    };
  }

  const width = Math.min(
    Math.max(anchor.width, MIN_POPOVER_WIDTH),
    window.innerWidth - MOBILE_GAP * 2,
  );
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
  const spaceBelow = window.innerHeight - anchor.bottom;
  const spaceAbove = anchor.top;
  const openUpward = spaceBelow < POPOVER_MAX_HEIGHT + 16 && spaceAbove > spaceBelow;

  if (openUpward) {
    return {
      left,
      width,
      bottom: window.innerHeight - anchor.top + 8,
      maxHeight: Math.min(POPOVER_MAX_HEIGHT, spaceAbove - 16),
    };
  }
  return {
    left,
    width,
    top: anchor.bottom + 8,
    maxHeight: Math.min(POPOVER_MAX_HEIGHT, spaceBelow - 16),
  };
}

/**
 * Type row with colored chips and a compact popover. The popover closes at
 * two types, on Escape, or on an outside click. The page and each variant
 * use their own instance, so every popover gets a unique id.
 */
export function TypePickerField({
  types,
  onChange,
  pickerLabel = 'Choose a Pokémon type',
  floating = false,
}: TypePickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [floatPosition, setFloatPosition] = useState<PopoverPosition | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const pickerId = `type-picker-${useId().replace(/:/g, '')}`;

  useLayoutEffect(() => {
    if (!floating) return;
    if (!open) {
      setFloatPosition(null);
      return;
    }

    const updatePositionNow = () => {
      const anchor = wrapperRef.current?.getBoundingClientRect();
      if (!anchor) return;
      if (anchor.bottom < 0 || anchor.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      setFloatPosition(measurePopover(anchor));
    };
    updatePositionNow();

    // Follow the field while the page scrolls or its rows wrap, and close it
    // when the field leaves the screen. A page scroll can start right after
    // the click, so do not close the list on every scroll event.
    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        updatePositionNow();
      });
    };

    const wrapper = wrapperRef.current;
    const observer =
      wrapper && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleUpdate)
        : null;
    if (wrapper) observer?.observe(wrapper);

    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate);
    };
  }, [floating, open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (wrapperRef.current?.contains(target) || popoverRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      addButtonRef.current?.focus();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const addType = (type: PokemonType) => {
    if (types.includes(type) || types.length >= MAX_POKEMON_TYPES) return;
    const next = normalizePokemonTypes([...types, type]);
    onChange(next);
    if (next.length >= MAX_POKEMON_TYPES) {
      restoreFocusRef.current = true;
      setOpen(false);
    }
  };

  const removeType = (type: PokemonType) => {
    onChange(types.filter((item) => item !== type));
  };

  const atLimit = types.length >= MAX_POKEMON_TYPES;
  const showPopover = open && !atLimit && (!floating || floatPosition !== null);

  // A portaled list sits at the end of the page, so move focus into it when
  // it opens. This keeps Tab on the type choices after a keyboard open.
  useEffect(() => {
    if (!showPopover) return;
    const firstOption = popoverRef.current?.querySelector<HTMLButtonElement>('button');
    firstOption?.focus({ preventScroll: true });
  }, [showPopover]);

  // When the second type closes the list, the Add type button disappears.
  // Put focus on a type chip instead so keyboard users do not lose their place.
  useEffect(() => {
    if (open || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const removeButton = wrapperRef.current?.querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove type"]',
    );
    removeButton?.focus({ preventScroll: true });
  }, [open, types]);

  const popover = showPopover ? (
    <div
      ref={popoverRef}
      id={pickerId}
      role="group"
      aria-label={pickerLabel}
      style={
        floating && floatPosition
          ? {
              position: 'fixed',
              left: floatPosition.left,
              width: floatPosition.width,
              top: floatPosition.top,
              bottom: floatPosition.bottom,
              maxHeight: floatPosition.maxHeight,
            }
          : undefined
      }
      className={cx(
        'type-picker-popover flex flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-line bg-[#1B2529] p-2.5 shadow-card',
        floating
          ? 'z-[70]'
          : 'absolute left-0 right-0 top-full z-20 mt-2 max-h-[15rem]',
      )}
    >
      {POKEMON_TYPES.map((type) => {
        const selected = types.includes(type);
        const style = typeStyle(type);
        return (
          <button
            key={type}
            type="button"
            onClick={() => addType(type)}
            aria-pressed={selected}
            className={cx(
              'rounded-full px-2.5 py-1 text-[11px] font-bold leading-none transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45',
              selected
                ? 'cursor-default ring-2 ring-white/70 ring-offset-2 ring-offset-[#1B2529]'
                : 'opacity-90 hover:-translate-y-0.5 hover:opacity-100',
            )}
            style={{ backgroundColor: style.background, color: style.color }}
          >
            {type}
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <div ref={wrapperRef} className="relative">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted">
          Type
        </span>
        {types.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Selected types">
            {types.map((type) => (
              <TypeChip key={type} type={type} onRemove={() => removeType(type)} />
            ))}
          </div>
        ) : null}
        {!atLimit ? (
          <button
            ref={addButtonRef}
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls={open ? pickerId : undefined}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-dashed border-line bg-surface/40 px-2.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
          >
            <Plus className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />
            Add type
          </button>
        ) : null}
      </div>

      {floating && popover ? createPortal(popover, document.body) : popover}
    </div>
  );
}
