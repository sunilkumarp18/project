const BOOKMARK_STORAGE_KEY = 'pokedex-vault:last-page';

interface StoredBookmark {
  pageId: number;
  savedAt: number;
}

/** Reads the page where the collector last stopped, if one is stored. */
export function readBookmarkPageId(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BOOKMARK_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const pageId =
      typeof parsed === 'number'
        ? parsed
        : parsed && typeof parsed === 'object' && 'pageId' in parsed
          ? (parsed as { pageId?: unknown }).pageId
          : null;
    if (typeof pageId === 'number' && Number.isInteger(pageId) && pageId >= 1) {
      return pageId;
    }
    return null;
  } catch {
    return null;
  }
}

/** Saves the last visited page so the Vault home can mark its ribbon. */
export function writeBookmarkPageId(pageId: number): void {
  if (typeof window === 'undefined') return;
  if (!Number.isInteger(pageId) || pageId < 1) return;
  try {
    const value: StoredBookmark = { pageId, savedAt: Date.now() };
    window.localStorage.setItem(BOOKMARK_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // A full or blocked localStorage must not stop page navigation.
  }
}
