import { Bookmark, ChevronRight, Download, Loader2, Search, Upload, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { useToast } from '../context/ToastContext';
import { readBookmarkPageId } from '../lib/bookmark';
import {
  BackupError,
  downloadBlob,
  exportVaultBackup,
  importBackup,
  readBackupFile,
  type BackupPreview,
} from '../lib/backup';
import {
  collectBinderCards,
  computeVaultProgress,
  formatCount,
  formatPageNumber,
  TOTAL_POKEMON,
  TOTAL_POKEMON_LABEL,
  VAULT_BATCH_SIZE,
} from '../lib/pages';
import type { VaultPage } from '../lib/types';
import { AppTabs } from './AppTabs';
import { BackupDialog } from './BackupDialog';
import { BrandLockup } from './BrandLockup';
import { VaultGrid, type VaultGridItem } from './VaultGrid';
import { VaultProgressPanel } from './VaultProgressPanel';

interface VaultHomeProps {
  pages: VaultPage[];
  onOpenPage: (pageId: number) => void;
}

/**
 * Vault home: album overview, progress, name search, and the export/import
 * backup controls. All data comes from IndexedDB via the live query in App.
 */
export function VaultHome({ pages, onOpenPage }: VaultHomeProps) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [importParsing, setImportParsing] = useState(false);
  const [importPreview, setImportPreview] = useState<BackupPreview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [storedBookmarkId] = useState<number | null>(() => readBookmarkPageId());
  const importInputRef = useRef<HTMLInputElement>(null);

  const sortedPages = [...pages].sort((a, b) => a.id - b.id);
  const binderCardCount = collectBinderCards(sortedPages).length;
  const progress = computeVaultProgress(sortedPages);
  const {
    unlockedCount,
    sealedCount,
    totalSlots,
    highestId,
    nextHallName,
    nextBatchRoomCount,
    nextSealedId,
  } = progress;

  const normalizedQuery = query.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const matchingPages = isSearching
    ? sortedPages.filter(
        (page) => page.name.trim().length > 0 && page.name.toLowerCase().includes(normalizedQuery),
      )
    : sortedPages;

  const pageById = new Map(sortedPages.map((page) => [page.id, page]));
  const fallbackBookmarkId = sortedPages.length > 0 ? sortedPages[sortedPages.length - 1].id : 1;
  const bookmarkId =
    storedBookmarkId !== null && pageById.has(storedBookmarkId)
      ? storedBookmarkId
      : fallbackBookmarkId;
  const bookmarkPage = pageById.get(bookmarkId);
  const bookmarkName = bookmarkPage?.name.trim() || 'Untitled page';
  const gridItems: VaultGridItem[] = [];
  if (isSearching) {
    for (const page of matchingPages) {
      gridItems.push({ slotNumber: page.id, page });
    }
  } else {
    for (let slotNumber = 1; slotNumber <= totalSlots; slotNumber += 1) {
      gridItems.push({ slotNumber, page: pageById.get(slotNumber) });
    }
  }

  const backupBusy = exportBusy || importParsing || importBusy;

  /* ------------------------------ backup actions ----------------------------- */

  const handleExport = async () => {
    if (backupBusy) return;
    setExportBusy(true);
    try {
      const result = await exportVaultBackup();
      downloadBlob(result.blob, result.filename);
      toast.success(
        `Backup exported: ${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} and ${result.mediaCount} media ${result.mediaCount === 1 ? 'file' : 'files'}.`,
      );
    } catch (error) {
      toast.error(
        error instanceof BackupError
          ? error.message
          : 'Could not export the vault. Try again.',
      );
    } finally {
      setExportBusy(false);
    }
  };

  const openImportPicker = () => {
    if (backupBusy) return;
    importInputRef.current?.click();
  };

  const handleImportInput = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || backupBusy) return;

    setImportParsing(true);
    try {
      const preview = await readBackupFile(file);
      setImportPreview(preview);
    } catch (error) {
      toast.error(
        error instanceof BackupError
          ? error.message
          : 'This backup could not be opened. Check that it is a Pokédex Vault .zip file.',
      );
    } finally {
      setImportParsing(false);
    }
  };

  const cancelImport = () => {
    if (importBusy) return;
    setImportPreview(null);
  };

  const confirmImport = async () => {
    if (!importPreview || importBusy) return;
    setImportBusy(true);
    try {
      const result = await importBackup(importPreview);
      setImportPreview(null);
      setQuery('');
      toast.success(
        `Backup restored. ${result.pageCount} ${result.pageCount === 1 ? 'page is' : 'pages are'} unlocked.`,
      );
    } catch (error) {
      toast.error(
        error instanceof BackupError
          ? error.message
          : 'Could not import this backup. Your current vault was not changed.',
      );
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="min-h-screen pb-6">
      <header className="mx-auto flex w-full max-w-[1240px] items-center justify-between gap-2 px-2.5 pb-3 pt-5 min-[360px]:gap-3 min-[360px]:px-4 sm:px-6 sm:pt-7 lg:px-8">
        <BrandLockup />

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={handleImportInput}
          />
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={backupBusy || sortedPages.length === 0}
            title="Export vault as a .zip backup"
            aria-label="Export vault as a .zip backup"
            className="inline-flex h-10 w-10 items-center justify-center gap-2 rounded-full border border-line/80 bg-card/70 text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink-soft shadow-sm transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40 disabled:cursor-wait disabled:opacity-55 sm:w-auto sm:px-3.5"
          >
            {exportBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.3} aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Export .zip</span>
          </button>
          <button
            type="button"
            onClick={openImportPicker}
            disabled={backupBusy}
            title="Import a vault backup (.zip)"
            aria-label="Import a vault backup (.zip)"
            className="inline-flex h-10 w-10 items-center justify-center gap-2 rounded-full bg-ink text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#142023] shadow-[0_14px_26px_-16px_rgba(0,0,0,0.9)] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:px-3.5"
          >
            {importParsing ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.3} aria-hidden="true" />
            ) : (
              <Upload className="h-4 w-4" strokeWidth={2.3} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Import .zip</span>
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1240px] px-4 pt-3 sm:px-6 lg:px-8">
        <AppTabs active="vault" cardCount={binderCardCount} />
      </div>

      <main className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-8">
        <div className="mb-6 mt-4 flex flex-col gap-4 sm:mb-8 sm:mt-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="max-w-2xl">
            <p className="flex items-center gap-2.5 text-[10px] font-extrabold uppercase tracking-[0.24em] text-coral">
              <span className="h-px w-6 bg-coral/70" aria-hidden="true" />
              A page for every memory
            </p>
            <h1 className="mt-3 text-balance font-display text-[44px] font-semibold leading-[0.92] tracking-[-0.03em] text-ink sm:text-[58px] lg:text-[66px]">
              The Vault
            </h1>
          </div>
          <div className="max-w-sm lg:pb-1 lg:text-right">
            <p className="text-[13.5px] font-medium leading-relaxed text-ink-soft/90">
              Fill one page at a time. Each completed page unseals the next blank page in
              your collection.
            </p>
            <p className="mt-2 text-[10.5px] font-bold uppercase tracking-[0.14em] text-ink-faint">
              {TOTAL_POKEMON_LABEL} pages · halls of {VAULT_BATCH_SIZE}, with{' '}
              {TOTAL_POKEMON % VAULT_BATCH_SIZE} in the last
            </p>
            <button
              type="button"
              onClick={() => onOpenPage(bookmarkId)}
              title={`Continue with page ${formatPageNumber(bookmarkId)}${bookmarkPage?.name.trim() ? `, ${bookmarkPage.name.trim()}` : ''}`}
              className="group mt-4 inline-flex w-full items-center gap-2.5 rounded-[18px] border border-gold/35 bg-[linear-gradient(135deg,rgba(228,181,108,0.16),rgba(240,127,94,0.08))] px-3 py-2.5 pr-3.5 text-left shadow-[0_16px_32px_-24px_rgba(0,0,0,0.9)] transition hover:border-gold/65 hover:bg-[linear-gradient(135deg,rgba(228,181,108,0.24),rgba(240,127,94,0.14))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper sm:w-auto lg:ml-auto"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold text-[#20180D] shadow-sm">
                <Bookmark className="h-4 w-4" strokeWidth={2.4} fill="currentColor" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-extrabold uppercase tracking-[0.13em] text-gold">
                  Continue where you stopped
                </span>
                <span className="mt-0.5 block truncate text-[12px] font-semibold text-ink-soft">
                  {formatPageNumber(bookmarkId)} · {bookmarkName}
                </span>
              </span>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-gold transition duration-200 group-hover:translate-x-0.5"
                strokeWidth={2.4}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <VaultProgressPanel progress={progress} />

        {/* Search + grid */}
        <section aria-label="Pages" className="mt-8 sm:mt-10">
          <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-[440px]">
              <Search
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={2.2}
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="search"
                role="searchbox"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) {
                    event.preventDefault();
                    setQuery('');
                  }
                }}
                placeholder="Search pages by name..."
                aria-label="Search pages by name"
                autoComplete="off"
                spellCheck={false}
                className="h-[50px] w-full rounded-[16px] border border-line/80 bg-card/70 pl-11 pr-11 text-[14px] font-semibold text-ink shadow-card transition placeholder:font-medium placeholder:text-ink-faint focus:border-steel-soft focus:bg-card focus:outline-none focus:ring-4 focus:ring-steel/15"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[10px] text-ink-muted transition hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                >
                  <X className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <p className="text-[11px] font-bold text-ink-muted lg:text-right">
              {isSearching
                ? `${matchingPages.length} ${matchingPages.length === 1 ? 'name match' : 'name matches'}`
                : `${formatCount(unlockedCount)} of ${TOTAL_POKEMON_LABEL} unlocked · ${formatCount(sealedCount)} sealed`}
            </p>
          </div>

          {gridItems.length > 0 ? (
            <div className="mt-5">
              <VaultGrid
                items={gridItems}
                onOpen={onOpenPage}
                bookmarkedPageId={bookmarkId}
              />
            </div>
          ) : (
            <div className="mt-5 flex flex-col items-center justify-center rounded-[28px] border border-dashed border-line bg-card/60 px-6 py-14 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-mist-line bg-mist text-steel">
                <Search className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-display text-[26px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                No pages match &ldquo;{query.trim()}&rdquo;
              </h3>
              <p className="mt-1.5 max-w-sm text-[13px] font-medium leading-relaxed text-ink-muted">
                Search looks only at names you have entered. Try another word, or clear
                the search to see every page.
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-5 inline-flex h-10 items-center justify-center rounded-full border border-line bg-surface-raised/70 px-4 text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink-soft transition hover:border-ink/30 hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
              >
                Clear search
              </button>
            </div>
          )}
        </section>

        <footer className="mt-12 flex flex-col items-center gap-2 border-t border-line-soft/70 pb-2 pt-5 text-center text-[11px] font-medium leading-relaxed text-ink-muted sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:text-left">
          <p>
            Everything stays in this browser. Export a .zip backup now and then to keep
            your collection safe.
          </p>
          <p className="shrink-0 text-ink-faint">
            {nextSealedId !== null ? (
              <>
                Next sealed page:{' '}
                <span className="font-bold text-ink-soft">
                  {formatPageNumber(nextSealedId)}
                </span>
              </>
            ) : unlockedCount >= TOTAL_POKEMON ? (
              <>
                All{' '}
                <span className="font-bold text-ink-soft">
                  {TOTAL_POKEMON_LABEL} Pokémon pages
                </span>{' '}
                are unlocked.
              </>
            ) : (
              <>
                Next hall:{' '}
                <span className="font-bold text-ink-soft">
                  complete {formatPageNumber(highestId)} to open {nextHallName ?? 'the next hall'} with{' '}
                  {formatCount(nextBatchRoomCount)} new{' '}
                  {nextBatchRoomCount === 1 ? 'page' : 'pages'}
                </span>
              </>
            )}
          </p>
        </footer>
      </main>

      <BackupDialog
        preview={importPreview}
        busy={importBusy}
        onCancel={cancelImport}
        onConfirm={() => void confirmImport()}
      />
    </div>
  );
}
