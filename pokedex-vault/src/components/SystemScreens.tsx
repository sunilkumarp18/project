import { AlertCircle, Loader2 } from 'lucide-react';
import { BrandGlyph } from './BrandGlyph';

export function BootScreen({ message = 'Opening your vault…' }: { message?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <span className="flex h-16 w-16 animate-floatSoft items-center justify-center rounded-[22px] bg-ink text-[#142023] shadow-[0_22px_44px_-20px_rgba(0,0,0,0.9)]">
        <BrandGlyph className="h-9 w-9" />
      </span>
      <p className="font-display text-[30px] font-semibold leading-none tracking-[-0.02em] text-ink">
        Pokédex Vault
      </p>
      <p className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.2em] text-ink-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.4} aria-hidden="true" />
        {message}
      </p>
    </div>
  );
}

export function BootErrorScreen({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-[30px] border-[1.5px] border-dashed border-line bg-card p-7 text-center shadow-card sm:p-9">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-coral-soft text-coral">
          <AlertCircle className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-[30px] font-semibold leading-tight tracking-[-0.02em] text-ink">
          The Vault could not open
        </h1>
        <p className="mt-2.5 text-[13px] font-medium leading-relaxed text-ink-soft">
          {message}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-ink px-5 text-[11px] font-extrabold uppercase tracking-[0.11em] text-[#142023] transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          Reload page
        </button>
      </div>
    </div>
  );
}
