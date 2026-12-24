import type { VaultPage } from '../lib/types';
import { VaultSlot, vaultGridColumnClass } from './VaultSlot';

export interface VaultGridItem {
  slotNumber: number;
  page?: VaultPage;
}

interface VaultGridProps {
  items: VaultGridItem[];
  onOpen: (pageId: number) => void;
  bookmarkedPageId?: number | null;
}

/** Responsive album grid of unlocked pages and sealed locked pages. */
export function VaultGrid({ items, onOpen, bookmarkedPageId = null }: VaultGridProps) {
  return (
    <div className={vaultGridColumnClass()}>
      {items.map((item, index) => (
        <VaultSlot
          key={item.slotNumber}
          slotNumber={item.slotNumber}
          page={item.page}
          index={index}
          bookmarked={item.page !== undefined && item.page.id === bookmarkedPageId}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
