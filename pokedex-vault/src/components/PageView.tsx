import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pencil,
} from 'lucide-react';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { PasteTargetProvider } from '../context/PasteContext';
import { useToast } from '../context/ToastContext';
import { isEditableElement } from '../lib/clipboard';
import { formatPageNumber, TOTAL_POKEMON, TOTAL_POKEMON_LABEL } from '../lib/pages';
import {
  pageFlipShadeVariants,
  pageFlipVariants,
  useFlipDirection,
} from '../lib/sheetFlip';
import type { VaultPage } from '../lib/types';
import { PageEditor } from './PageEditor';

interface PageViewProps {
  pageId: number;
  pages: VaultPage[];
  unlockedIds: number[];
  onNavigatePage: (targetId: number) => void;
  onExitToVault: () => void;
  onOpenBinder: () => void;
}

/** Single unlocked-neighbor rule for the top arrows and the in-page footer. */
function getUnlockedNeighbors(pageId: number, unlockedIds: number[]) {
  return {
    previousId: pageId > 1 && unlockedIds.includes(pageId - 1) ? pageId - 1 : null,
    nextId: unlockedIds.includes(pageId + 1) ? pageId + 1 : null,
  };
}

interface PageSheetProps {
  page: VaultPage;
  direction: number;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  flushRef: MutableRefObject<(() => Promise<void>) | null>;
  onNavigate: (targetPageId: number) => void;
  previousPageId: number | null;
  nextPageId: number | null;
  onCeremonyActiveChange: (active: boolean) => void;
}

function PageSheet({
  page,
  direction,
  editing,
  onEditingChange,
  flushRef,
  onNavigate,
  previousPageId,
  nextPageId,
  onCeremonyActiveChange,
}: PageSheetProps) {
  const isPresent = useIsPresent();

  return (
    <motion.main
      custom={direction}
      variants={pageFlipVariants}
      initial="enter"
      animate="center"
      exit="exit"
      data-exiting={isPresent ? 'false' : 'true'}
      aria-hidden={!isPresent ? true : undefined}
      className={
        isPresent
          ? 'page-sheet flip-sheet relative w-full min-h-[calc(100vh-4rem)]'
          : 'page-sheet flip-sheet pointer-events-none absolute inset-x-0 top-0 w-full min-h-[calc(100vh-4rem)]'
      }
    >
      <motion.span
        className="flip-shade"
        variants={pageFlipShadeVariants}
        aria-hidden="true"
      />
      <PasteTargetProvider>
        <PageEditor
          page={page}
          editing={editing}
          onEditingChange={onEditingChange}
          flushRef={flushRef}
          onNavigate={onNavigate}
          previousPageId={previousPageId}
          nextPageId={nextPageId}
          onCeremonyActiveChange={onCeremonyActiveChange}
        />
      </PasteTargetProvider>
    </motion.main>
  );
}

/**
 * Full-screen page shell. Keeps the top bar steady and flips the content
 * sheet around its left spine like a book page. ← and → move between
 * unlocked pages unless the user is typing or a dialog is open.
 */
export function PageView({
  pageId,
  pages,
  unlockedIds,
  onNavigatePage,
  onExitToVault,
  onOpenBinder,
}: PageViewProps) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [ceremonyActive, setCeremonyActive] = useState(false);
  const flushRef = useRef<(() => Promise<void>) | null>(null);

  const { direction: sheetDirection, turn: sheetTurn } = useFlipDirection(pageId);
  const currentPage = pages.find((page) => page.id === pageId) ?? null;

  useEffect(() => {
    setEditing(false);
    setEditBusy(false);
    setCeremonyActive(false);
  }, [pageId]);

  const flushOrWarn = async (): Promise<boolean> => {
    try {
      await flushRef.current?.();
      return true;
    } catch {
      toast.error('Could not save your latest changes. Check browser storage, then try again.');
      return false;
    }
  };

  const toggleEditing = async () => {
    if (ceremonyActive || editBusy || !currentPage) return;
    if (!editing) {
      setEditing(true);
      return;
    }
    setEditBusy(true);
    try {
      if (await flushOrWarn()) {
        setEditing(false);
      }
    } finally {
      setEditBusy(false);
    }
  };

  const navigateTo = async (targetId: number) => {
    if (ceremonyActive || targetId < 1 || !unlockedIds.includes(targetId)) return;
    if (!(await flushOrWarn())) return;
    setEditing(false);
    onNavigatePage(targetId);
  };

  const openCreatedPage = async (targetId: number) => {
    if (ceremonyActive) return;
    if (!(await flushOrWarn())) return;
    setEditing(false);
    onNavigatePage(targetId);
  };

  const exitToVault = async () => {
    if (ceremonyActive) return;
    if (!(await flushOrWarn())) return;
    onExitToVault();
  };

  const openBinder = async () => {
    if (ceremonyActive) return;
    if (!(await flushOrWarn())) return;
    setEditing(false);
    onOpenBinder();
  };

  // Arrow keys move between unlocked pages. Inputs, textareas, iframes, and
  // open dialogs keep their normal keyboard behavior.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (ceremonyActive) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (isEditableElement(event.target)) return;

      const targetId = event.key === 'ArrowLeft' ? pageId - 1 : pageId + 1;
      if (!unlockedIds.includes(targetId)) return;
      event.preventDefault();
      void (async () => {
        try {
          await flushRef.current?.();
          onNavigatePage(targetId);
        } catch {
          toast.error(
            'Could not save your latest changes. Check browser storage, then try again.',
          );
        }
      })();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pageId, unlockedIds, onNavigatePage, toast, flushRef, ceremonyActive]);

  const neighbors = getUnlockedNeighbors(pageId, unlockedIds);
  const hasPrev = neighbors.previousId !== null;
  const hasNext = neighbors.nextId !== null;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-line/60 bg-paper/80 shadow-[0_1px_0_rgba(255,255,255,0.03)] backdrop-blur-xl">
        <div className="mx-auto grid h-16 max-w-[1180px] grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center justify-start gap-1.5">
            <button
              type="button"
              onClick={() => void exitToVault()}
              disabled={ceremonyActive}
              aria-label="Back to the Vault"
              className="group inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-card/80 px-2.5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2 sm:px-4"
            >
              <ArrowLeft
                className="h-4 w-4 transition duration-200 group-hover:-translate-x-0.5"
                strokeWidth={2.4}
                aria-hidden="true"
              />
              Vault
            </button>
            <button
              type="button"
              onClick={() => void openBinder()}
              disabled={ceremonyActive}
              aria-label="Open The binder"
              title="Open The binder"
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-card/80 px-2.5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3.5"
            >
              <BookOpen className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
              <span className="hidden xl:inline">The binder</span>
            </button>
          </div>

          <nav aria-label="Page navigation" className="flex items-center justify-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => void navigateTo(pageId - 1)}
              disabled={!hasPrev || ceremonyActive}
              aria-label="Previous unlocked page"
              aria-keyshortcuts="ArrowLeft"
              title={hasPrev ? 'Previous page (←)' : 'No earlier unlocked page'}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-card/80 text-ink transition hover:border-ink/30 hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/40 disabled:text-ink-faint sm:h-10 sm:w-10"
            >
              <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2.3} aria-hidden="true" />
            </button>
            <div className="flex min-w-0 items-center justify-center gap-2 sm:gap-2.5">
              <span className="font-display text-[20px] font-semibold leading-none tracking-[-0.01em] text-ink sm:text-[24px]">
                {formatPageNumber(pageId)}
              </span>
              <span className="hidden text-[9px] font-extrabold uppercase tracking-[0.18em] text-ink-muted md:inline">
                of {TOTAL_POKEMON_LABEL} pages
              </span>
            </div>
            <button
              type="button"
              onClick={() => void navigateTo(pageId + 1)}
              disabled={!hasNext || ceremonyActive}
              aria-label="Next unlocked page"
              aria-keyshortcuts="ArrowRight"
              title={
                hasNext
                  ? 'Next page (→)'
                  : pageId >= TOTAL_POKEMON
                    ? 'This is the last page'
                    : 'Complete this page to unlock the next one'
              }
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-card/80 text-ink transition hover:border-ink/30 hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/40 disabled:text-ink-faint sm:h-10 sm:w-10"
            >
              <ChevronRight className="h-[18px] w-[18px]" strokeWidth={2.3} aria-hidden="true" />
            </button>
          </nav>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => void toggleEditing()}
              disabled={!currentPage || editBusy || ceremonyActive}
              aria-label={editing ? 'Finish editing' : 'Edit page'}
              aria-pressed={editing}
              title={editing ? 'Finish editing and save' : 'Edit this page'}
              className={
                editing
                  ? 'inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-full border border-moss/40 bg-moss-soft text-[11px] font-extrabold uppercase tracking-[0.1em] text-moss transition hover:border-moss/70 hover:bg-[#294838] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:px-4'
                  : 'inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-full bg-ink text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#142023] shadow-[0_14px_26px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:px-4'
              }
            >
              {editBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} aria-hidden="true" />
              ) : editing ? (
                <Check className="h-4 w-4" strokeWidth={2.7} aria-hidden="true" />
              ) : (
                <Pencil className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{editing ? 'Done' : 'Edit'}</span>
            </button>
          </div>
        </div>
      </header>

      <div
        className="page-stage flip-stage relative flex-1 overflow-x-clip"
        data-turn={sheetTurn}
      >
        <AnimatePresence initial={false} custom={sheetDirection} mode="sync">
          {currentPage ? (
            <PageSheet
              key={currentPage.id}
              page={currentPage}
              direction={sheetDirection}
              editing={editing}
              onEditingChange={setEditing}
              flushRef={flushRef}
              onNavigate={openCreatedPage}
              previousPageId={neighbors.previousId}
              nextPageId={neighbors.nextId}
              onCeremonyActiveChange={setCeremonyActive}
            />
          ) : null}
        </AnimatePresence>

        {!currentPage ? (
          <div className="mx-auto w-full max-w-[1180px] px-4 pb-10 pt-8 sm:px-6 lg:px-8">
            <div className="mb-6 h-7 w-40 animate-pulse rounded-full bg-line/60" />
            <div className="space-y-5">
              {[0, 1, 2].map((item) => (
                <div
                  key={item}
                  className="h-40 animate-pulse rounded-[28px] border-[1.5px] border-dashed border-line bg-card/50"
                />
              ))}
            </div>
            <span className="sr-only">Loading page…</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
