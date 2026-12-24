import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronRight,
  Footprints,
  Map,
  MapPin,
  Move,
  Pencil,
  Scissors,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../context/ToastContext';
import { homeHash, pageHash, studioHash } from '../hooks/useHashRoute';
import { formatCount, formatPageNumber } from '../lib/pages';
import type {
  SpriteAnimationMap,
  VaultPage,
  WorldPlacementMap,
  WorldSpriteEditMap,
} from '../lib/types';
import {
  KANTO_WORLD_PAGE_COUNT,
  isKantoPage,
  loadPlacements,
  loadSpriteEdits,
  removeSpriteAnimation,
  savePlacement,
} from '../lib/world';
import { AppTabs } from './AppTabs';
import { BrandLockup } from './BrandLockup';
import { WorldStage, type WorldActor } from './WorldStage';

interface WorldViewProps {
  pages: VaultPage[];
  animations: SpriteAnimationMap;
}

function pageTitle(page: VaultPage): string {
  return page.name.trim() || 'Untitled page';
}

const PRIMARY_LINK =
  'inline-flex h-10 items-center justify-center rounded-full bg-ink px-4 text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-[#142023] shadow-[0_14px_26px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper';
const GHOST_LINK =
  'inline-flex h-10 items-center justify-center rounded-full border border-line bg-surface/70 px-4 text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40';

const EMPTY_PLACEMENTS: WorldPlacementMap = {};
const EMPTY_EDITS: WorldSpriteEditMap = {};

const STEPS: Array<{ title: string; text: string }> = [
  {
    title: 'Complete a page',
    text: 'Finish any Kanto page (#001–#151) in the Vault. Only completed pages can enter the world.',
  },
  {
    title: 'Cut its sprite sheet',
    text: 'Open the Sprite Studio, load a sheet, set the grid and background colour, then map the walk rows and an optional jump.',
  },
  {
    title: 'Watch it move in',
    text: 'Save the animation. The Pokémon moves into its own spot in Kanto and walks in place there. Drag it on the map to place it on any spot, or click it for a jump.',
  },
];

/**
 * The world tab: the whole Kanto map with every completed, animated Kanto
 * page living in its own small block. Other completed Kanto pages wait in the
 * roster until they get a cut sprite sheet from the studio.
 */
export function WorldView({ pages, animations }: WorldViewProps) {
  const toast = useToast();
  const storedPlacements = useLiveQuery(() => loadPlacements(), []);
  const placements = storedPlacements ?? EMPTY_PLACEMENTS;
  const storedEdits = useLiveQuery(() => loadSpriteEdits(), []);
  const edits = storedEdits ?? EMPTY_EDITS;
  const [movingId, setMovingId] = useState<number | null>(null);
  const kantoPages = useMemo(
    () => pages.filter((page) => isKantoPage(page.id)).sort((a, b) => a.id - b.id),
    [pages],
  );
  const completedKanto = useMemo(
    () => kantoPages.filter((page) => page.status === 'complete'),
    [kantoPages],
  );
  const worldPages = useMemo(
    () => completedKanto.filter((page) => Boolean(animations[String(page.id)])),
    [completedKanto, animations],
  );
  const waitingPages = useMemo(
    () => completedKanto.filter((page) => !animations[String(page.id)]),
    [completedKanto, animations],
  );
  const actors = useMemo<WorldActor[]>(
    () =>
      worldPages.flatMap((page) => {
        const animation = animations[String(page.id)];
        if (!animation) return [];
        return [{ pageId: page.id, name: pageTitle(page), animation }];
      }),
    [worldPages, animations],
  );

  const [removingId, setRemovingId] = useState<number | null>(null);
  const [focusAfterRemove, setFocusAfterRemove] = useState<number | null>(null);
  const rosterRef = useRef<HTMLElement | null>(null);

  // Once the removed page moves to "Waiting for a sprite", put focus on its
  // Animate link so keyboard users land on the next useful control.
  useEffect(() => {
    if (focusAfterRemove === null) return;
    const link = rosterRef.current?.querySelector<HTMLElement>(
      `[data-animate-page="${focusAfterRemove}"]`,
    );
    if (!link) return;
    link.focus();
    setFocusAfterRemove(null);
  }, [focusAfterRemove, waitingPages]);

  // Removing is immediate: no confirmation dialog.
  const removeFromWorld = useCallback(
    async (pageId: number) => {
      if (removingId !== null) return;
      const page = worldPages.find((item) => item.id === pageId);
      if (!page) return;
      setRemovingId(pageId);
      try {
        await removeSpriteAnimation(pageId);
        setMovingId((current) => (current === pageId ? null : current));
        setFocusAfterRemove(pageId);
        toast.info(`${pageTitle(page)} left Kanto. Its animation was removed.`);
      } catch {
        toast.error('Could not remove the sprite from the world. Try again.');
      } finally {
        setRemovingId(null);
      }
    },
    [worldPages, removingId, toast],
  );

  // Edit opens that page's Sprite Studio, where sprite size and walk speed live.
  const openEdit = useCallback((pageId: number) => {
    window.location.hash = studioHash(pageId);
  }, []);

  const placedCount = worldPages.filter((page) =>
    Boolean(placements[String(page.id)]),
  ).length;

  const handleRemoveActor = useCallback(
    (pageId: number) => {
      void removeFromWorld(pageId);
    },
    [removeFromWorld],
  );

  const nameForPage = useCallback(
    (pageId: number) => {
      const page = kantoPages.find((item) => item.id === pageId);
      return page ? pageTitle(page) : 'This Pokémon';
    },
    [kantoPages],
  );

  const startMove = useCallback((pageId: number) => setMovingId(pageId), []);
  const endMove = useCallback(() => setMovingId(null), []);

  const handlePlace = useCallback(
    (pageId: number, u: number, v: number) => {
      void savePlacement(pageId, u, v)
        .then(() => {
          toast.info(`${nameForPage(pageId)} now walks on that spot.`);
        })
        .catch(() => {
          toast.error('Could not save that spot. Try again.');
        });
    },
    [nameForPage, toast],
  );

  const completedCount = completedKanto.length;
  const percent = Math.round((completedCount / KANTO_WORLD_PAGE_COUNT) * 100);
  const firstWaitingId = waitingPages[0]?.id;
  const studioLink = studioHash(firstWaitingId);

  return (
    <div className="min-h-screen pb-12">
      <header className="mx-auto flex w-full max-w-[1240px] items-center justify-between gap-2 px-2.5 pb-3 pt-5 min-[360px]:gap-3 min-[360px]:px-4 sm:px-6 sm:pt-7 lg:px-8">
        <BrandLockup />
      </header>

      <div className="mx-auto w-full max-w-[1240px] px-4 pt-3 sm:px-6 lg:px-8">
        <AppTabs active="world" />
      </div>

      <main className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-8">
        <div className="mb-6 mt-4 flex flex-col gap-4 sm:mb-7 sm:mt-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="max-w-2xl">
            <p className="flex items-center gap-2.5 text-[10px] font-extrabold uppercase tracking-[0.24em] text-coral">
              <span className="h-px w-6 bg-coral/70" aria-hidden="true" />
              A world for finished pages
            </p>
            <h1 className="mt-3 text-balance font-display text-[44px] font-semibold leading-[0.92] tracking-[-0.03em] text-ink sm:text-[58px] lg:text-[62px]">
              Kanto World
            </h1>
            <p className="mt-4 max-w-xl text-[13.5px] font-medium leading-relaxed text-ink-soft/90">
              The whole Kanto map fills with life as your pages are completed. Cut a walking
              sprite in the Sprite Studio, and the Pokémon moves into its own small spot on the
              map. Every Pokémon walks in place on its spot. Drag a Pokémon to a new spot, and it
              walks in place there.
            </p>
          </div>
          <div className="shrink-0 lg:pb-1 lg:text-right">
            <p className="text-[11px] font-bold text-ink-muted">
              {formatCount(completedCount)} of {KANTO_WORLD_PAGE_COUNT} Kanto pages complete
            </p>
            <p className="mt-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-ink-faint">
              {formatCount(worldPages.length)} in Kanto
              {placedCount > 0 ? ` · ${formatCount(placedCount)} placed` : ''} ·{' '}
              {formatCount(waitingPages.length)} waiting for a sprite
            </p>
          </div>
        </div>

        {actors.length === 0 ? (
          <div className="mb-5 flex flex-col gap-4 rounded-[24px] border border-gold/30 bg-[linear-gradient(135deg,rgba(228,181,108,0.13),rgba(240,127,94,0.06))] p-4 shadow-card sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-5">
            <div className="flex min-w-0 items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold text-[#20180D] shadow-sm">
                <Footprints className="h-5 w-5" strokeWidth={2.3} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.2em] text-coral">
                  {completedKanto.length > 0 ? 'Waiting for a walking sprite' : 'A quiet landscape'}
                </p>
                <h2 className="mt-1 text-balance font-display text-[23px] font-semibold leading-tight text-ink sm:text-[26px]">
                  {completedKanto.length > 0
                    ? completedKanto.length === 1
                      ? `${pageTitle(completedKanto[0])} is ready to enter`
                      : `${completedKanto.length} Kanto pages are ready to enter`
                    : 'Kanto is waiting'}
                </h2>
                <p className="mt-1.5 max-w-[560px] text-[12.5px] font-medium leading-relaxed text-ink-soft">
                  {completedKanto.length > 0
                    ? 'Open the Sprite Studio, cut a walk sheet, and save it. The Pokémon moves into its own spot in Kanto as soon as it is saved.'
                    : 'Complete a page in the Vault, then cut its sprite sheet in the Sprite Studio. Bulbasaur’s walk sheet is ready: finish page #001 and it moves into Kanto.'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {completedKanto.length > 0 ? (
                <>
                  <a href={studioLink} className={PRIMARY_LINK}>
                    Open Sprite Studio
                  </a>
                  <a href={homeHash()} className={GHOST_LINK}>
                    Open the Vault
                  </a>
                </>
              ) : (
                <>
                  <a href={homeHash()} className={PRIMARY_LINK}>
                    Open the Vault
                  </a>
                  <a href={studioHash()} className={GHOST_LINK}>
                    Open Sprite Studio
                  </a>
                </>
              )}
            </div>
          </div>
        ) : null}

        <div className="grid justify-center gap-6 lg:grid-cols-[minmax(0,540px)_minmax(280px,380px)] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,560px)_minmax(320px,400px)] xl:gap-10">
          {/* The whole map, shown tall and uncut like a poster. */}
          <section
            aria-label="Kanto world"
            className="relative mx-auto aspect-[9/16] w-full max-w-[420px] overflow-hidden rounded-[28px] border border-line/80 bg-[#1d2f20] shadow-card sm:max-w-[460px] lg:max-w-none"
          >
            <WorldStage
              actors={actors}
              placements={placements}
              edits={edits}
              movingId={movingId}
              onStartMove={startMove}
              onEndMove={endMove}
              onPlace={handlePlace}
              onEdit={openEdit}
              onRemove={handleRemoveActor}
            />

            <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0B1315]/78 py-1 pl-1.5 pr-2.5 text-ink shadow-sm backdrop-blur-md">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gold text-[#20180D]">
                <Map className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
              </span>
              <span className="text-[9.5px] font-extrabold uppercase tracking-[0.15em]">Kanto</span>
              <span className="h-2.5 w-px bg-white/20 max-[379px]:hidden" aria-hidden="true" />
              <span className="text-[9.5px] font-bold text-ink-soft max-[379px]:hidden">
                {formatCount(worldPages.length)} in the world
              </span>
            </div>
          </section>

          <div className="mx-auto flex w-full max-w-[560px] flex-col gap-5 lg:mx-0 lg:max-w-none">
            <aside
              ref={rosterRef}
              tabIndex={-1}
              aria-label="Kanto roster"
              className="flex flex-col rounded-[28px] border border-line/80 bg-card/70 p-4 shadow-card outline-none sm:p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-ink-soft">
                  Kanto roster
                </p>
                <span className="rounded-full border border-line-soft bg-surface/60 px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-faint">
                  {completedCount}/{KANTO_WORLD_PAGE_COUNT} complete
                </span>
              </div>
              <div
                className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#243338] shadow-inset"
                role="progressbar"
                aria-label="Kanto pages complete"
                aria-valuemin={0}
                aria-valuemax={KANTO_WORLD_PAGE_COUNT}
                aria-valuenow={completedCount}
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#7FC49A] to-[#E4B56C]"
                  style={{ width: `${completedCount > 0 ? Math.max(3, percent) : 0}%` }}
                />
              </div>

              <a
                href={studioHash()}
                title="Open the Sprite Studio"
                className="group mt-4 flex items-center gap-3 rounded-[18px] border border-gold/35 bg-[linear-gradient(135deg,rgba(228,181,108,0.16),rgba(240,127,94,0.08))] px-3.5 py-3 transition hover:border-gold/65 hover:bg-[linear-gradient(135deg,rgba(228,181,108,0.24),rgba(240,127,94,0.14))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold text-[#20180D] shadow-sm">
                  <Scissors className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[19px] font-semibold leading-none text-ink">
                    Sprite Studio
                  </span>
                  <span className="mt-1 block text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-gold">
                    Internal tool · cut a sprite sheet
                  </span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-gold transition duration-200 group-hover:translate-x-0.5"
                  strokeWidth={2.4}
                  aria-hidden="true"
                />
              </a>

              <div className="mt-4 max-h-[430px] space-y-4 overflow-y-auto pr-0.5">
                {worldPages.length > 0 ? (
                  <div>
                    <h2 className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.17em] text-ink-faint">
                      <Footprints className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
                      In the world · {worldPages.length}
                    </h2>
                    <ul className="mt-2 space-y-1.5">
                      {worldPages.map((page) => (
                        <li
                          key={page.id}
                          className="flex items-center gap-1 rounded-[14px] border border-line-soft/70 bg-surface/55 pl-3 pr-1.5 transition hover:border-moss/50 hover:bg-surface-raised"
                        >
                          <a
                            href={pageHash(page.id)}
                            title={`Open page ${formatPageNumber(page.id)}`}
                            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full bg-moss shadow-[0_0_0_3px_rgba(127,196,154,0.16)]"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-ink">
                              {pageTitle(page)}
                            </span>
                            {placements[String(page.id)] ? (
                              <span
                                title="Placed on the map"
                                className="flex shrink-0 items-center text-gold"
                              >
                                <MapPin className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
                                <span className="sr-only">Placed on the map</span>
                              </span>
                            ) : null}
                            <span className="shrink-0 text-[10px] font-extrabold text-ink-faint">
                              {formatPageNumber(page.id)}
                            </span>
                          </a>
                          <button
                            type="button"
                            data-roster-edit={page.id}
                            onClick={() => openEdit(page.id)}
                            aria-label={`Edit ${pageTitle(page)}`}
                            title="Edit in Sprite Studio (size and speed)"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-faint transition hover:bg-surface-raised hover:text-steel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-roster-place={page.id}
                            onClick={() => startMove(page.id)}
                            aria-label={`Place ${pageTitle(page)} on the map`}
                            title="Place on the map"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-faint transition hover:bg-surface-raised hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                          >
                            <Move className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-roster-remove={page.id}
                            onClick={() => void removeFromWorld(page.id)}
                            disabled={removingId === page.id}
                            aria-label={`Remove ${pageTitle(page)} from the world`}
                            title="Remove this sprite from the world"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-faint transition hover:bg-[#3a2825] hover:text-coral disabled:cursor-wait disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {waitingPages.length > 0 ? (
                  <div>
                    <h2 className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.17em] text-coral">
                      <span className="h-1.5 w-1.5 rounded-full bg-coral" aria-hidden="true" />
                      Waiting for a sprite · {waitingPages.length}
                    </h2>
                    <ul className="mt-2 space-y-1.5">
                      {waitingPages.map((page) => (
                        <li
                          key={page.id}
                          className="flex items-center gap-2 rounded-[14px] border border-line-soft/70 bg-surface/55 px-3 py-2"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-bold text-ink">
                              {pageTitle(page)}
                            </span>
                            <span className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink-faint">
                              {formatPageNumber(page.id)} · needs a walk sheet
                            </span>
                          </span>
                          <a
                            href={studioHash(page.id)}
                            data-animate-page={page.id}
                            aria-label={`Animate ${pageTitle(page)}`}
                            title="Cut a walk sheet in the Sprite Studio"
                            className="shrink-0 rounded-full border border-coral/40 bg-coral-soft/60 px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.09em] text-coral transition hover:border-coral/70 hover:bg-coral-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45"
                          >
                            Animate
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {completedKanto.length === 0 ? (
                  <div className="rounded-[16px] border border-dashed border-line-soft bg-surface/40 px-4 py-5 text-center">
                    <p className="text-[12px] font-semibold text-ink-soft">
                      No Kanto pages are complete yet.
                    </p>
                    <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-ink-muted">
                      Finish a page in the Vault (#001–#151) and it appears here. Bulbasaur is
                      already prepared, so completing #001 lets it move in right away.
                    </p>
                  </div>
                ) : null}
              </div>

              <p className="mt-3 border-t border-dashed border-line-soft/80 pt-3 text-[10.5px] font-medium leading-relaxed text-ink-faint">
                Drag a Pokémon in the scene to place it, or use the place button on its row. Use
                the zoom buttons to look closer, then drag empty ground to pan. Every Pokémon walks
                in place on its spot. Choose Edit on a row or card to open that page's Sprite
                Studio for its size and walk speed. Click a Pokémon in Kanto to make it jump. The
                bin removes its sprite at once, with no question asked; add it again in the Studio.
              </p>
            </aside>

            <section aria-label="How the world works" className="grid gap-3">
              {STEPS.map((step, index) => (
                <div
                  key={step.title}
                  className="flex items-start gap-3 rounded-[20px] border border-line/70 bg-card/55 p-4 shadow-card"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] bg-mist font-display text-[15px] font-semibold text-steel">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-[19px] font-semibold leading-tight text-ink">
                      {step.title}
                    </h2>
                    <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink-muted">
                      {step.text}
                    </p>
                  </div>
                </div>
              ))}
            </section>
          </div>
        </div>
      </main>

    </div>
  );
}
