import { House, Sparkles } from 'lucide-react';

export type SpriteGroupBadgeKind = 'roman' | 'text' | 'home' | 'mega' | 'gigantamax' | 'extra';

export interface SpriteGroupBadgeInfo {
  kind: SpriteGroupBadgeKind;
  text: string;
}

/**
 * Chooses the mark for a sprite group: roman numerals stay in round badges,
 * while common side-game groups get a small icon instead of cut-off letters.
 */
export function getSpriteGroupBadgeInfo(label: string): SpriteGroupBadgeInfo {
  const trimmed = label.trim();
  if (!trimmed) return { kind: 'text', text: '?' };

  const genMatch = /^(?:gen(?:eration)?\.?\s*)?([ivxlcdm]+|\d+)$/i.exec(trimmed);
  if (genMatch) {
    const value = genMatch[1];
    return {
      kind: /^[ivxlcdm]+$/i.test(value) ? 'roman' : 'text',
      text: value.toUpperCase(),
    };
  }

  const normalized = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (/^(?:pokemon\s+)?(?:home|hom)\b/.test(normalized)) {
    return { kind: 'home', text: 'HOM' };
  }
  if (/^(?:mega|megas|meg|mega\s+evolution|mega\s+evolutions)\b/.test(normalized)) {
    return { kind: 'mega', text: 'MEG' };
  }
  if (/^(?:gigantamax|gmax|giga|gig|dynamax|dmax)\b/.test(normalized)) {
    return { kind: 'gigantamax', text: 'GIG' };
  }
  if (/^(?:ext|extra|extras|external|side|side\s+game|side\s+games|spinoff|spin\s+off)\b/.test(normalized)) {
    return { kind: 'extra', text: 'EXT' };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  const token = words.length > 1 ? words[words.length - 1] : words[0];
  return { kind: 'text', text: token.slice(0, 3).toUpperCase() };
}

function MegaStoneIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
      <path
        d="M10 1.9 15.7 5 17.2 10.8 13.5 16.2 6.5 16.2 2.8 10.8 4.3 5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M10 5.4 12.9 7.1 13.7 10.2 11.7 13 8.3 13 6.3 10.2 7.1 7.1Z"
        fill="currentColor"
        opacity="0.92"
      />
      <path
        d="M8.1 8.1 10 6.6l1.9 1.5"
        fill="none"
        stroke="#142023"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}

function GigantamaxBandIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
      <path
        d="M3.2 12.2c0 1.9 3 3.4 6.8 3.4s6.8-1.5 6.8-3.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M5 12.1c.7 1.1 2.7 1.9 5 1.9s4.3-.8 5-1.9"
        fill="none"
        stroke="#142023"
        strokeWidth="0.9"
        strokeLinecap="round"
        opacity="0.45"
      />
      <path d="M10 3.1 13.1 6.6 10 10.4 6.9 6.6Z" fill="currentColor" />
      <path
        d="M10 4.9v3.5"
        fill="none"
        stroke="#142023"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.5"
      />
      <circle cx="4.4" cy="9.5" r="0.9" fill="currentColor" opacity="0.75" />
      <circle cx="15.6" cy="9.5" r="0.9" fill="currentColor" opacity="0.75" />
    </svg>
  );
}

interface SpriteGroupBadgeProps {
  label: string;
  className?: string;
  /** Optional description for a standalone badge; adjacent text labels hide it. */
  title?: string;
}

/** Round badge used beside a sprite group name in edit and read views. */
export function SpriteGroupBadge({ label, className, title }: SpriteGroupBadgeProps) {
  const info = getSpriteGroupBadgeInfo(label);
  const isIcon = info.kind !== 'roman' && info.kind !== 'text';
  const accessibleTitle = title ?? (label.trim() || 'Sprite group');

  return (
    <span
      title={accessibleTitle}
      aria-hidden={title === undefined ? true : undefined}
      aria-label={title !== undefined ? accessibleTitle : undefined}
      className={
        className ??
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-soft bg-surface-raised px-1 font-display text-[11px] font-semibold leading-none text-ink'
      }
    >
      {info.kind === 'home' ? <House className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" /> : null}
      {info.kind === 'mega' ? <MegaStoneIcon /> : null}
      {info.kind === 'gigantamax' ? <GigantamaxBandIcon /> : null}
      {info.kind === 'extra' ? (
        <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
      ) : null}
      {!isIcon ? <span>{info.text}</span> : null}
    </span>
  );
}
