import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMediaUrl } from '../hooks/useMediaUrl';
import {
  formatPageNumber,
  getCardHeading,
  getCardName,
  getCardNumber,
  type BinderCard,
} from '../lib/pages';
import {
  binderFlipShadeVariants,
  binderFlipVariants,
  useFlipDirection,
} from '../lib/sheetFlip';

function BinderPocketCard({ entry }: { entry: BinderCard }) {
  const { card, cardIndex, pageId, pageName } = entry;
  const { url, loading } = useMediaUrl(card.image, 'thumb');
  const heading = getCardHeading(card);
  const officialName = getCardName(card, cardIndex);
  const cardNumber = getCardNumber(cardIndex);
  const pageNumber = formatPageNumber(pageId);
  const label = `Page ${pageNumber}${pageName ? ` ${pageName}` : ''} · Card ${cardNumber}${
    heading ? ` · ${heading}` : ''
  } · ${officialName}`;

  return (
    <div
      role="listitem"
      aria-label={label}
      title={label}
      data-binder-source-page={pageId}
      data-binder-card-id={card.id}
      className="binder-pocket"
    >
      {card.image ? (
        loading ? (
          <span className="binder-shimmer" aria-hidden="true" />
        ) : url ? (
          <img
            src={url}
            alt=""
            draggable={false}
            className="binder-card-image"
          />
        ) : (
          <span className="binder-fallback">Preview unavailable</span>
        )
      ) : (
        <div className="binder-text-card">
          <span className="binder-text-eyebrow">
            {heading || `Card ${cardNumber}`}
          </span>
          <span className="binder-text-name">{officialName}</span>
        </div>
      )}
      <span className="binder-pocket-shine" aria-hidden="true" />
    </div>
  );
}

interface BinderSheetProps {
  pageIndex: number;
  totalPages: number;
  pageCards: BinderCard[];
  rangeStart: number;
  rangeEnd: number;
  direction: number;
}

function BinderSheet({
  pageIndex,
  totalPages,
  pageCards,
  rangeStart,
  rangeEnd,
  direction,
}: BinderSheetProps) {
  const isPresent = useIsPresent();

  return (
    <motion.div
      custom={direction}
      variants={binderFlipVariants}
      initial="enter"
      animate="center"
      exit="exit"
      data-exiting={isPresent ? 'false' : 'true'}
      aria-hidden={!isPresent ? true : undefined}
      className={
        isPresent
          ? 'binder-sheet flip-sheet relative'
          : 'binder-sheet flip-sheet pointer-events-none absolute inset-0'
      }
      role="list"
      aria-label={`Binder page ${pageIndex + 1} of ${totalPages}, cards ${rangeStart} to ${rangeEnd}`}
    >
      <motion.span
        className="flip-shade"
        variants={binderFlipShadeVariants}
        aria-hidden="true"
      />
      <div className="binder-grid">
        {Array.from({ length: 9 }, (_, cellIndex) => {
          const entry = pageCards[cellIndex];
          return entry ? (
            <BinderPocketCard key={entry.key} entry={entry} />
          ) : (
            <div
              key={`empty-${cellIndex}`}
              className="binder-pocket binder-pocket-empty"
              aria-hidden="true"
            />
          );
        })}
      </div>
    </motion.div>
  );
}

interface CardBinderProps {
  cards: BinderCard[];
  page: number;
  onPageChange: (page: number) => void;
}

/**
 * A standard 3 × 3 pocket binder page. Filled cards sit in clear sleeves;
 * empty pockets show the page mat. Every nine cards make one binder page.
 */
export function CardBinder({ cards, page, onPageChange }: CardBinderProps) {
  const totalPages = Math.max(1, Math.ceil(cards.length / 9));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const start = safePage * 9;
  const pageCards = cards.slice(start, start + 9);
  const rangeStart = cards.length === 0 ? 0 : start + 1;
  const rangeEnd = Math.min(cards.length, start + pageCards.length);

  const { direction: turnDirection, turn } = useFlipDirection(safePage);
  const prevButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const pageTurnFromButtonRef = useRef(false);

  useEffect(() => {
    if (!pageTurnFromButtonRef.current) return;
    pageTurnFromButtonRef.current = false;
    const active = document.activeElement;
    const prev = prevButtonRef.current;
    const next = nextButtonRef.current;
    const focusStayedOnEnabledButton =
      (active === prev && !prev?.disabled) || (active === next && !next?.disabled);
    if (focusStayedOnEnabledButton) return;
    if (prev && !prev.disabled) prev.focus();
    else if (next && !next.disabled) next.focus();
  }, [safePage]);

  const handlePageTurn = (nextPage: number) => {
    const active = document.activeElement;
    pageTurnFromButtonRef.current =
      active === prevButtonRef.current || active === nextButtonRef.current;
    onPageChange(nextPage);
  };

  const pageButtonClass =
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface-raised/70 text-ink-soft shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 disabled:cursor-not-allowed disabled:border-line-soft disabled:text-ink-faint disabled:hover:border-line-soft sm:h-11 sm:w-11';

  return (
    <div className="binder-book-wrap">
      <div className="binder-layout">
        {totalPages > 1 ? (
          <button
            ref={prevButtonRef}
            type="button"
            onClick={() => handlePageTurn(safePage - 1)}
            disabled={safePage === 0}
            aria-label="Previous binder page"
            aria-controls="binder-page-stage"
            className={pageButtonClass}
          >
            <ChevronLeft
              className="h-4 w-4 sm:h-[18px] sm:w-[18px]"
              strokeWidth={2.5}
              aria-hidden="true"
            />
          </button>
        ) : null}

        <div className="binder-book">
          <div
            id="binder-page-stage"
            className="binder-stage flip-stage"
            data-turn={turn}
          >
            <span className="binder-ring binder-ring-1" aria-hidden="true" />
            <span className="binder-ring binder-ring-2" aria-hidden="true" />
            <span className="binder-ring binder-ring-3" aria-hidden="true" />
            <AnimatePresence initial={false} custom={turnDirection} mode="sync">
              <BinderSheet
                key={safePage}
                pageIndex={safePage}
                totalPages={totalPages}
                pageCards={pageCards}
                rangeStart={rangeStart}
                rangeEnd={rangeEnd}
                direction={turnDirection}
              />
            </AnimatePresence>
          </div>
        </div>

        {totalPages > 1 ? (
          <button
            ref={nextButtonRef}
            type="button"
            onClick={() => handlePageTurn(safePage + 1)}
            disabled={safePage >= totalPages - 1}
            aria-label="Next binder page"
            aria-controls="binder-page-stage"
            className={pageButtonClass}
          >
            <ChevronRight
              className="h-4 w-4 sm:h-[18px] sm:w-[18px]"
              strokeWidth={2.5}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>

      {totalPages > 1 ? (
        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="mt-4 text-center text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted"
        >
          Binder page {safePage + 1} of {totalPages}{' '}
          <span className="ml-1.5 font-semibold normal-case tracking-normal text-ink-faint">
            cards {rangeStart}–{rangeEnd} of {cards.length}
          </span>
        </p>
      ) : null}
    </div>
  );
}
