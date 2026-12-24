import { BookOpen } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import { getCardHeading, isCardFilled, isVariantFilled } from '../lib/pages';
import { getRegionForPage } from '../lib/regions';
import {
  STAMP_PRESS_INNER_RING_OFFSET_SECONDS,
  STAMP_PRESS_MODAL_DELAY_SECONDS,
  STAMP_PRESS_RING_OFFSET_SECONDS,
  STAMP_PRESS_SECONDS,
} from '../lib/stampPress';
import type { EditablePageFields, SpriteAnimation } from '../lib/types';
import { CardSlot } from './CardSlot';
import { MediaSlot } from './MediaSlot';
import { OtherSpriteGrid } from './OtherSpriteGrid';
import { PassportStamp } from './PassportStamp';
import { SectionCard } from './SectionCard';
import { SpriteGroupBadge } from './SpriteGroupBadge';
import { SpriteWorldSection } from './SpriteWorldSection';
import { TypeChip } from './TypeChip';
import { VariantCard } from './VariantCard';

interface PageReaderProps {
  page: EditablePageFields;
  pageId: number;
  /** Set when the page is complete; shows its region passport stamp. */
  completedAt?: number | null;
  /** Set while a fresh stamp press should play at the page stamp spot. */
  stampPressKey?: number | null;
  /** True when the Complete dialog is fading, so the stamp waits for it. */
  stampPressWaitForModal?: boolean;
  /** The page's saved animations; the first one is its main animation. */
  animations?: SpriteAnimation[];
  /** Saved Sprite World copies on this page; they count as page content. */
  spriteWorldCount?: number;
  /** Page-level controls such as Previous / Next, shown below the content. */
  footer?: ReactNode;
}

const noop = () => undefined;
/**
 * Clean read-only page view. It shows only the content the collector saved:
 * no inputs, upload buttons, or save bar, and no empty sections. Completed
 * pages show a hand-pressed region passport stamp. Cards stay in a row on
 * the page; the whole-vault collection is in The binder tab.
 */
export function PageReader({
  page,
  pageId,
  completedAt = null,
  stampPressKey = null,
  stampPressWaitForModal = true,
  animations = [],
  spriteWorldCount = 0,
  footer,
}: PageReaderProps) {
  const name = page.name.trim();
  const types = page.types;
  const description = page.description;
  const nameImage = page.nameImage;

  const groups = page.spriteGroups
    .map((group) => ({
      ...group,
      slots: group.slots.filter((slot) => Boolean(slot.image)),
    }))
    .filter((group) => group.slots.length > 0);

  const otherSprites = page.otherSprites.filter((slot) => Boolean(slot.image));

  const cards = page.cards
    .map((card, index) => ({ card, index }))
    .filter(({ card }) => isCardFilled(card));
  const hasAnyCardHeading = cards.some(({ card }) => getCardHeading(card).length > 0);
  const hasAnyCardImage = cards.some(({ card }) => Boolean(card.image));
  const variants = page.variants.filter(isVariantFilled);
  const art = page.art.filter((entry) => Boolean(entry.image));
  const animeImage = page.anime.image;

  const hasDescription = description.trim().length > 0;
  const hasHeroText = Boolean(name || types.length > 0);
  // A tall image stays balanced with the text beside it: shorter when the
  // text block is only a name, roomier when there is a full description.
  const nameImageMaxVh = hasDescription ? 46 : hasHeroText ? 34 : 48;
  const hasHero = Boolean(hasHeroText || nameImage || hasDescription);
  const completedStamp =
    typeof completedAt === 'number' && Number.isFinite(completedAt) ? completedAt : null;
  const region = getRegionForPage(pageId);
  const [finishedPressKey, setFinishedPressKey] = useState<number | null>(null);
  const stampPress =
    completedStamp !== null &&
    stampPressKey !== null &&
    finishedPressKey !== stampPressKey;
  const stampPressDelay = stampPressWaitForModal ? STAMP_PRESS_MODAL_DELAY_SECONDS : 0;
  const stampPressStyle = stampPress
    ? ({
        '--stamp-press-duration': `${STAMP_PRESS_SECONDS}s`,
        '--stamp-press-delay': `${stampPressDelay}s`,
        '--stamp-ring-delay': `${stampPressDelay + STAMP_PRESS_RING_OFFSET_SECONDS}s`,
        '--stamp-ring-inner-delay': `${stampPressDelay + STAMP_PRESS_INNER_RING_OFFSET_SECONDS}s`,
      } as CSSProperties)
    : undefined;
  const empty =
    !hasHero &&
    variants.length === 0 &&
    groups.length === 0 &&
    otherSprites.length === 0 &&
    cards.length === 0 &&
    !animeImage &&
    art.length === 0 &&
    spriteWorldCount === 0 &&
    animations.length === 0;

  if (empty) {
    return (
      <div className="mx-auto w-full max-w-[1180px] px-4 pb-12 pt-6 sm:px-6 sm:pt-8 lg:px-8">
        <div className="relative mx-auto flex min-h-[46vh] w-full max-w-[860px] flex-col items-center justify-center overflow-hidden rounded-[30px] border border-line-soft bg-[linear-gradient(160deg,rgba(29,43,47,0.92),rgba(17,27,30,0.86))] px-6 py-16 text-center shadow-sheet">
          <div
            className="pointer-events-none absolute inset-3 rounded-[22px] border border-dashed border-line-soft/70"
            aria-hidden="true"
          />
          <span className="relative flex h-14 w-14 items-center justify-center rounded-full border border-coral/25 bg-coral-soft/60 text-coral">
            <BookOpen className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <p className="relative mt-5 text-[10px] font-extrabold uppercase tracking-[0.22em] text-coral">
            Blank folio
          </p>
          <h1 className="relative mt-2 text-balance font-display text-[34px] font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[40px]">
            This page is empty
          </h1>
          <p className="relative mt-2.5 max-w-sm text-[13.5px] font-medium leading-relaxed text-ink-muted">
            Choose Edit at the top to add a name, types, and images to this page.
          </p>
        </div>
        {footer ? <div className="mt-6 sm:mt-8">{footer}</div> : null}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 pb-12 pt-6 sm:px-6 sm:pt-8 lg:px-8">
      <div className="space-y-5 sm:space-y-6">
        {hasHero ? (
          <SectionCard
            index={1}
            title={name || nameImage || types.length > 0 ? 'Name' : 'Description'}
            variant="feature"
            className="relative"
          >
            {completedStamp !== null ? (
              <div className="relative z-20 mb-4 flex justify-end sm:pointer-events-none sm:absolute sm:right-4 sm:top-4 sm:mb-0 lg:right-6 lg:top-5">
                <div className="stamp-slot relative inline-flex shrink-0" style={stampPressStyle}>
                  {stampPress ? (
                    <div className="stamp-press-layer" aria-hidden="true">
                      <span className="stamp-press-ring" style={{ borderColor: region.ink }} />
                      <span
                        className="stamp-press-ring stamp-press-ring-inner"
                        style={{ borderColor: region.ink }}
                      />
                      <div
                        key={stampPressKey}
                        className="stamp-press-stamp"
                        onAnimationEnd={(event) => {
                          if (event.target === event.currentTarget && stampPressKey !== null) {
                            setFinishedPressKey(stampPressKey);
                          }
                        }}
                      >
                        <PassportStamp pageId={pageId} completedAt={completedStamp} size={124} />
                      </div>
                    </div>
                  ) : null}
                  {stampPress ? (
                    <div key={`settle-${stampPressKey}`} className="stamp-press-settle">
                      <PassportStamp pageId={pageId} completedAt={completedStamp} size={124} />
                    </div>
                  ) : (
                    <PassportStamp pageId={pageId} completedAt={completedStamp} size={124} />
                  )}
                </div>
              </div>
            ) : null}
            <div
              className={cx(
                'grid gap-5',
                nameImage
                  ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,300px)] sm:items-center lg:grid-cols-[minmax(0,1fr)_340px]'
                  : '',
                completedStamp !== null && !nameImage && 'sm:pr-[138px]',
              )}
            >
              <div className="min-w-0">
                {name || types.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                    {name ? (
                      <h1 className="min-w-0 break-words text-balance font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.025em] text-ink sm:text-[52px] lg:text-[60px]">
                        {name}
                      </h1>
                    ) : null}
                    {types.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2" aria-label="Types">
                        {types.map((type) => (
                          <TypeChip key={type} type={type} size="md" />
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {hasDescription ? (
                  <>
                    {name || types.length > 0 ? (
                      <span className="mt-5 block h-px w-10 bg-coral/60" aria-hidden="true" />
                    ) : null}
                    <p
                      className={cx(
                        'max-w-[72ch] whitespace-pre-wrap break-words text-[16px] leading-[1.8] text-ink-soft',
                        (name || types.length > 0) && 'mt-4',
                      )}
                    >
                      {description}
                    </p>
                  </>
                ) : null}
              </div>

              {nameImage ? (
                <div className="w-full">
                  <MediaSlot
                    readOnly
                    slotId="name-image"
                    label="Name image"
                    media={nameImage}
                    aspect="art"
                    fit="natural"
                    naturalMaxVh={nameImageMaxVh}
                    className="mx-auto"
                    onChange={noop}
                    onRemove={noop}
                  />
                </div>
              ) : null}
            </div>
          </SectionCard>
        ) : null}

        {variants.length > 0 ? (
          <SectionCard index={2} title="Variants" variant="read">
            <div className="variant-slot-grid">
              {variants.map((variant, index) => (
                <VariantCard key={variant.id} variant={variant} index={index} readOnly />
              ))}
            </div>
          </SectionCard>
        ) : null}

        {groups.length > 0 ? (
          <SectionCard index={3} title="Sprites" variant="read">
            <div className="sprite-group-grid-wrap">
              <div className="sprite-group-grid">
                {groups.map((group) => {
                  const label = group.label.trim();
                  return (
                    <div
                      key={group.id}
                      style={{ '--sprite-span': Math.min(group.slots.length, 6) } as CSSProperties}
                      className={cx(
                        'sprite-group-card rounded-[22px] border border-line-soft bg-surface/55 p-3 sm:p-3.5',
                        group.slots.length > 1 && 'sprite-group-card-multi',
                      )}
                    >
                      {label ? (
                        <div className="mb-3 flex items-center gap-1.5 sm:gap-2">
                          <SpriteGroupBadge label={label} />
                          <h3
                            title={label}
                            className={cx(
                              'min-w-0 truncate text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink',
                              group.slots.length > 1 ? 'max-w-[12rem]' : 'max-w-[5.5rem]',
                            )}
                          >
                            {label}
                          </h3>
                        </div>
                      ) : null}
                      <div className="sprite-slot-grid">
                        {group.slots.map((slot, slotIndex) => (
                          <div key={slot.id} className="sprite-slot-cell min-w-0">
                            <MediaSlot
                              readOnly
                              slotId={`${group.id}-${slot.id}-view`}
                              label={`${label || 'Sprite group'} sprite ${slotIndex + 1}`}
                              media={slot.image}
                              compact
                              variant="sprite"
                              aspect="square"
                              onChange={noop}
                              onRemove={noop}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </SectionCard>
        ) : null}

        {otherSprites.length > 0 ? (
          <SectionCard index={4} title="Other Sprites" variant="read">
            <OtherSpriteGrid slots={otherSprites} readOnly />
          </SectionCard>
        ) : null}

        {cards.length > 0 ? (
          <SectionCard index={5} title="Cards" variant="read">
            <div className="card-slot-grid">
              {cards.map(({ card, index }) => (
                <CardSlot
                  key={card.id}
                  card={card}
                  index={index}
                  readOnly
                  reserveHeadingSpace={hasAnyCardHeading}
                  reserveVisualSpace={hasAnyCardImage}
                />
              ))}
            </div>
          </SectionCard>
        ) : null}

        {animeImage ? (
          <SectionCard index={6} title="Anime" variant="read">
            <div className="mx-auto w-full max-w-[620px]">
              <MediaSlot
                readOnly
                slotId="anime-photo"
                label="Anime image"
                media={animeImage}
                aspect="photo"
                fit="natural"
                className="mx-auto"
                onChange={noop}
                onRemove={noop}
              />
            </div>
          </SectionCard>
        ) : null}

        <SectionCard index={7} title="Sprite World" variant="read">
          <SpriteWorldSection
            pageId={pageId}
            name={page.name}
            types={types}
            description={description}
            variants={page.variants}
            animations={animations}
          />
        </SectionCard>

        {art.length > 0 ? (
          <SectionCard index={8} title="Art" variant="read">
            <div className="art-slot-grid">
              {art.map((entry, index) => {
                const artNumber = String(index + 1).padStart(2, '0');
                return (
                  <div key={entry.id} className="art-slot-card">
                    <MediaSlot
                      readOnly
                      slotId={`art-${entry.id}-view`}
                      label={`Art ${artNumber}`}
                      media={entry.image}
                      aspect="art"
                      fit="natural"
                      className="mx-auto"
                      onChange={noop}
                      onRemove={noop}
                    />
                  </div>
                );
              })}
            </div>
          </SectionCard>
        ) : null}
      </div>
      {footer ? <div className="mt-6 sm:mt-8">{footer}</div> : null}
    </div>
  );
}
