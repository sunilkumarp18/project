import { BrandGlyph } from './BrandGlyph';

/** Shared brand lockup used by the Vault home and The binder headers. */
export function BrandLockup() {
  return (
    <div className="flex min-w-0 items-center gap-2.5 min-[360px]:gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[16px] bg-ink text-[#142023] shadow-[0_18px_30px_-18px_rgba(0,0,0,0.95)] ring-1 ring-white/10 min-[360px]:h-11 min-[360px]:w-11">
        <BrandGlyph className="h-5 w-5 min-[360px]:h-6 min-[360px]:w-6" />
      </span>
      <div className="min-w-0">
        <p className="truncate font-display text-[21px] font-semibold leading-none tracking-[-0.02em] text-ink min-[360px]:text-[26px] sm:text-[30px]">
          Pokédex Vault
        </p>
        <p className="mt-1.5 hidden items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.2em] text-ink-muted min-[400px]:flex">
          <span className="h-1 w-1 rounded-full bg-coral" aria-hidden="true" />
          Private collector&rsquo;s album
        </p>
      </div>
    </div>
  );
}
