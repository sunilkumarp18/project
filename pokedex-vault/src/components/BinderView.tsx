import { BookOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { collectBinderCards } from '../lib/pages';
import type { VaultPage } from '../lib/types';
import { AppTabs } from './AppTabs';
import { BrandLockup } from './BrandLockup';
import { CardBinder } from './CardBinder';

interface BinderViewProps {
  pages: VaultPage[];
  onOpenVault: () => void;
}

/**
 * The Binder tab: every filled card from every unlocked page, kept in a
 * standard 3 × 3 pocket binder. Nine cards fill one page; more cards add
 * more binder pages.
 */
export function BinderView({ pages, onOpenVault }: BinderViewProps) {
  const [binderPage, setBinderPage] = useState(0);
  const cards = useMemo(() => collectBinderCards(pages), [pages]);
  const totalBinderPages = Math.max(1, Math.ceil(cards.length / 9));
  const safeBinderPage = Math.min(binderPage, totalBinderPages - 1);

  return (
    <div className="min-h-screen pb-12">
      <header className="mx-auto flex w-full max-w-[1240px] items-center justify-between gap-2 px-2.5 pb-3 pt-5 min-[360px]:gap-3 min-[360px]:px-4 sm:px-6 sm:pt-7 lg:px-8">
        <BrandLockup />
      </header>

      <div className="mx-auto w-full max-w-[1240px] px-4 pt-3 sm:px-6 lg:px-8">
        <AppTabs active="binder" cardCount={cards.length} />
      </div>

      <main className="mx-auto w-full max-w-[1240px] px-4 pb-10 pt-5 sm:px-6 sm:pt-7 lg:px-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="max-w-2xl">
            <p className="flex items-center gap-2.5 text-[10px] font-extrabold uppercase tracking-[0.24em] text-coral">
              <span className="h-px w-6 bg-coral/70" aria-hidden="true" />
              Nine pockets to a page
            </p>
            <h1 className="mt-3 text-balance font-display text-[44px] font-semibold leading-[0.92] tracking-[-0.03em] text-ink sm:text-[58px] lg:text-[66px]">
              The binder
            </h1>
            <p className="mt-4 max-w-xl text-[13.5px] font-medium leading-relaxed text-ink-soft/90">
              Every card you have collected across your Vault sits in clear sleeves,
              nine cards to a page.
            </p>
          </div>
          {cards.length > 0 ? (
            <p className="text-[11px] font-bold text-ink-muted lg:pb-1 lg:text-right">
              {cards.length} {cards.length === 1 ? 'card' : 'cards'} · {totalBinderPages}{' '}
              {totalBinderPages === 1 ? 'binder page' : 'binder pages'}
            </p>
          ) : null}
        </div>

        {cards.length > 0 ? (
          <div className="mt-7 sm:mt-9">
            <CardBinder
              cards={cards}
              page={safeBinderPage}
              onPageChange={setBinderPage}
            />
          </div>
        ) : (
          <div className="relative mx-auto mt-8 flex min-h-[42vh] w-full max-w-[760px] flex-col items-center justify-center overflow-hidden rounded-[30px] border border-line-soft bg-[linear-gradient(160deg,rgba(29,43,47,0.92),rgba(17,27,30,0.86))] px-6 py-14 text-center shadow-sheet sm:mt-10">
            <div
              className="pointer-events-none absolute inset-3 rounded-[22px] border border-dashed border-line-soft/70"
              aria-hidden="true"
            />
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full border border-coral/25 bg-coral-soft/60 text-coral">
              <BookOpen className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <p className="relative mt-5 text-[10px] font-extrabold uppercase tracking-[0.22em] text-coral">
              Empty binder
            </p>
            <h2 className="relative mt-2 text-balance font-display text-[32px] font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[38px]">
              Your binder is empty
            </h2>
            <p className="relative mt-2.5 max-w-md text-[13.5px] font-medium leading-relaxed text-ink-muted">
              Add a card to any page in the Vault. Every filled card slot appears here
              in a nine-pocket binder page.
            </p>
            <button
              type="button"
              onClick={onOpenVault}
              className="relative mt-6 inline-flex h-10 items-center justify-center rounded-full bg-ink px-5 text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#142023] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              Open the Vault
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
