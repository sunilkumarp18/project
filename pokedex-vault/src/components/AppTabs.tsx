import { BookOpen, LayoutGrid, Map } from 'lucide-react';
import { binderHash, homeHash, worldHash } from '../hooks/useHashRoute';
import { cx } from '../lib/cx';

interface AppTabsProps {
  active: 'vault' | 'binder' | 'world';
  /** Number shown beside "The binder" when the vault has filled cards. */
  cardCount?: number;
}

/** Top-level tabs shared by the Vault home, The binder, and The world views. */
export function AppTabs({ active, cardCount = 0 }: AppTabsProps) {
  const tabClass = (selected: boolean) =>
    cx(
      'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[10.5px] font-extrabold uppercase tracking-[0.11em] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 sm:px-4',
      selected
        ? 'bg-ink text-[#142023] shadow-sm'
        : 'text-ink-muted hover:bg-surface-raised hover:text-ink',
    );

  return (
    <nav
      aria-label="Main tabs"
      className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-[22px] border border-line-soft bg-card/70 p-1 shadow-card backdrop-blur-sm sm:rounded-full"
    >
      <a
        href={homeHash()}
        aria-current={active === 'vault' ? 'page' : undefined}
        className={tabClass(active === 'vault')}
      >
        <LayoutGrid className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
        The Vault
      </a>
      <a
        href={binderHash()}
        aria-current={active === 'binder' ? 'page' : undefined}
        className={tabClass(active === 'binder')}
      >
        <BookOpen className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
        The binder
        {cardCount > 0 ? (
          <span
            aria-hidden="true"
            className={cx(
              'ml-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[9px] font-extrabold leading-none tracking-normal',
              active === 'binder'
                ? 'bg-[#142023]/12 text-[#142023]'
                : 'bg-surface-raised text-ink-muted',
            )}
          >
            {cardCount > 999 ? '999+' : cardCount}
          </span>
        ) : null}
      </a>
      <a
        href={worldHash()}
        aria-current={active === 'world' ? 'page' : undefined}
        className={tabClass(active === 'world')}
      >
        <Map className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
        The world
      </a>
    </nav>
  );
}
