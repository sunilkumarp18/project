import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cx } from '../lib/cx';
import { formatPageNumber, TOTAL_POKEMON } from '../lib/pages';

interface PageNavigationProps {
  pageId: number;
  previousPageId: number | null;
  nextPageId: number | null;
  onNavigate: (targetPageId: number) => void;
}

interface NavButtonProps {
  direction: 'previous' | 'next';
  targetPageId: number | null;
  caption: string;
  ariaLabel: string;
  title: string;
  onNavigate: (targetPageId: number) => void;
}

function NavButton({
  direction,
  targetPageId,
  caption,
  ariaLabel,
  title,
  onNavigate,
}: NavButtonProps) {
  const isPrevious = direction === 'previous';
  const enabled = targetPageId !== null;
  const label = isPrevious ? 'Previous' : 'Next';
  const Icon = isPrevious ? ChevronLeft : ChevronRight;

  const icon = (
    <span
      aria-hidden="true"
      className={cx(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition duration-200 sm:h-10 sm:w-10',
        enabled
          ? 'border-line bg-surface-raised/85 text-ink-soft group-hover:border-steel-soft group-hover:bg-surface-raised group-hover:text-steel'
          : 'border-line-soft/80 bg-surface/40 text-ink-faint',
      )}
    >
      <Icon
        className={cx(
          'h-[18px] w-[18px]',
          enabled &&
            (isPrevious
              ? 'transition duration-200 group-hover:-translate-x-0.5'
              : 'transition duration-200 group-hover:translate-x-0.5'),
        )}
        strokeWidth={2.4}
      />
    </span>
  );

  const text = (
    <span className="min-w-0">
      <span
        className={cx(
          'block text-[9.5px] font-extrabold uppercase tracking-[0.16em] sm:text-[10px]',
          enabled ? 'text-ink-muted' : 'text-ink-faint',
        )}
      >
        {label}
      </span>
      <span
        className={cx(
          'mt-0.5 block truncate font-display text-[15px] font-semibold leading-tight tracking-[-0.01em] sm:text-[17px]',
          enabled ? 'text-ink' : 'text-ink-faint',
        )}
      >
        {caption}
      </span>
    </span>
  );

  return (
    <button
      type="button"
      onClick={() => {
        if (targetPageId !== null) onNavigate(targetPageId);
      }}
      disabled={!enabled}
      aria-label={ariaLabel}
      aria-keyshortcuts={isPrevious ? 'ArrowLeft' : 'ArrowRight'}
      title={title}
      className={cx(
        'group flex min-h-[68px] min-w-0 items-center gap-2.5 px-3 py-3 transition focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-steel/55 sm:gap-3.5 sm:px-5 sm:py-4',
        isPrevious
          ? 'justify-start rounded-l-[23px] border-r border-line-soft text-left'
          : 'justify-end rounded-r-[23px] text-right',
        enabled
          ? 'text-ink hover:bg-surface-raised/70'
          : 'cursor-not-allowed bg-surface/20 text-ink-faint',
      )}
    >
      {isPrevious ? (
        <>
          {icon}
          {text}
        </>
      ) : (
        <>
          {text}
          {icon}
        </>
      )}
    </button>
  );
}

/**
 * Previous / Next footer inside a Pokémon page. It appears in both the clean
 * reading view and edit mode. Next stays locked until the next page is
 * unlocked.
 */
export function PageNavigation({
  pageId,
  previousPageId,
  nextPageId,
  onNavigate,
}: PageNavigationProps) {
  const isFirstPage = pageId <= 1;
  const isLastPage = pageId >= TOTAL_POKEMON;

  const previousNumber = previousPageId !== null ? formatPageNumber(previousPageId) : '';
  const nextNumber = nextPageId !== null ? formatPageNumber(nextPageId) : '';

  const previous = {
    targetPageId: previousPageId,
    caption: previousPageId !== null ? previousNumber : isFirstPage ? 'First page' : 'Not unlocked',
    ariaLabel:
      previousPageId !== null
        ? `Previous page, ${previousNumber}`
        : isFirstPage
          ? 'Previous page, first page'
          : 'Previous page, not unlocked',
    title:
      previousPageId !== null
        ? `Open previous page ${previousNumber} (←)`
        : isFirstPage
          ? 'This is the first page'
          : 'No earlier unlocked page',
  };

  const next = {
    targetPageId: nextPageId,
    caption: nextPageId !== null ? nextNumber : isLastPage ? 'Last page' : 'Locked',
    ariaLabel:
      nextPageId !== null
        ? `Next page, ${nextNumber}`
        : isLastPage
          ? 'Next page, last page'
          : 'Next page, locked until this page is complete',
    title:
      nextPageId !== null
        ? `Open next page ${nextNumber} (→)`
        : isLastPage
          ? 'This is the last page'
          : 'Complete this page to unlock the next one',
  };

  return (
    <nav
      aria-label="Previous and next page"
      className="grid grid-cols-2 rounded-[24px] border border-line-soft bg-card/75 shadow-card"
    >
      <NavButton direction="previous" {...previous} onNavigate={onNavigate} />
      <NavButton direction="next" {...next} onNavigate={onNavigate} />
    </nav>
  );
}
