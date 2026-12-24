import { CheckCircle2, Lock, Pencil } from 'lucide-react';
import { cx } from '../lib/cx';
import type { PageStatus } from '../lib/types';

const STATUS_STYLES: Record<
  PageStatus,
  { label: string; icon: typeof Lock; className: string }
> = {
  locked: {
    label: 'Locked',
    icon: Lock,
    className: 'border-[#3E4B50] bg-[#222F34] text-[#B4BEC2]',
  },
  in_progress: {
    label: 'In Progress',
    icon: Pencil,
    className: 'border-[#5C4B2C] bg-gold-soft text-gold',
  },
  complete: {
    label: 'Complete',
    icon: CheckCircle2,
    className: 'border-[#325542] bg-moss-soft text-moss',
  },
};

export function StatusBadge({
  status,
  size = 'md',
  className,
}: {
  status: PageStatus;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const config = STATUS_STYLES[status];
  const Icon = config.icon;

  return (
    <span
      className={cx(
        'inline-flex items-center whitespace-nowrap rounded-full border font-extrabold uppercase leading-none tracking-[0.08em]',
        size === 'sm' ? 'gap-1 px-1.5 py-1 text-[9.5px]' : 'gap-1.5 px-2.5 py-1.5 text-[10px]',
        config.className,
        className,
      )}
    >
      <Icon
        className={size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5'}
        strokeWidth={2.5}
        aria-hidden="true"
      />
      {config.label}
    </span>
  );
}
