import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

interface SectionCardProps {
  index: number;
  title: string;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Read mode is an open folio section; feature is the one framed hero card. */
  variant?: 'edit' | 'read' | 'feature';
}

/** A rounded form section with a numbered label. */
export function SectionCard({
  index,
  title,
  trailing,
  children,
  className,
  variant = 'edit',
}: SectionCardProps) {
  return (
    <section
      className={cx(
        variant === 'feature'
          ? 'rounded-[28px] border border-line/80 bg-[linear-gradient(150deg,rgba(31,46,50,0.96),rgba(20,31,34,0.9))] p-5 shadow-sheet sm:p-7 lg:p-8'
          : variant === 'read'
            ? 'border-t border-line-soft/70 pt-5 sm:pt-6'
            : 'rounded-[26px] border-[1.5px] border-dashed border-line bg-card/90 p-5 shadow-card sm:p-7',
        className,
      )}
      aria-labelledby={`section-title-${index}`}
    >
      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mb-6">
        <span className="flex h-7 min-w-7 items-center justify-center rounded-[10px] bg-ink px-1.5 font-display text-[12px] font-semibold leading-none tracking-[0.02em] text-[#142023]">
          {String(index).padStart(2, '0')}
        </span>
        <h2
          id={`section-title-${index}`}
          className="text-[12px] font-extrabold uppercase tracking-[0.18em] text-ink sm:text-[13px]"
        >
          {title}
        </h2>
        <span className="hidden h-px min-w-6 flex-1 bg-line/70 sm:block" aria-hidden="true" />
        {trailing ? (
          <div className="ml-auto text-[11px] font-semibold text-ink-muted sm:ml-0">
            {trailing}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}
