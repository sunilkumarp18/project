import { useCallback, useEffect, useState } from 'react';

export type AppRoute =
  | { view: 'home' }
  | { view: 'binder' }
  | { view: 'world' }
  | { view: 'studio'; pageId?: number }
  | { view: 'page'; pageId: number };

export function parseHash(hash: string): AppRoute {
  const cleaned = hash.replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned === 'vault') return { view: 'home' };
  if (cleaned === 'binder') return { view: 'binder' };
  if (cleaned === 'world') return { view: 'world' };
  if (cleaned === 'studio') return { view: 'studio' };

  const studioMatch = /^studio\/(\d+)$/.exec(cleaned);
  if (studioMatch) {
    const pageId = Number(studioMatch[1]);
    if (Number.isSafeInteger(pageId) && pageId >= 1) {
      return { view: 'studio', pageId };
    }
  }

  const match = /^page\/(\d+)$/.exec(cleaned);
  if (match) {
    const pageId = Number(match[1]);
    if (Number.isSafeInteger(pageId) && pageId >= 1) {
      return { view: 'page', pageId };
    }
  }
  return { view: 'home' };
}

export function pageHash(pageId: number): string {
  return `#/page/${pageId}`;
}

export function homeHash(): string {
  return '#/';
}

export function binderHash(): string {
  return '#/binder';
}

export function worldHash(): string {
  return '#/world';
}

export function studioHash(pageId?: number): string {
  return pageId ? `#/studio/${pageId}` : '#/studio';
}

/** Tiny hash router so refreshes, back/forward, and static hosting all work. */
export function useHashRoute(): { route: AppRoute; navigate: (hash: string) => void } {
  const [route, setRoute] = useState<AppRoute>(() => parseHash(window.location.hash));

  useEffect(() => {
    const handleHashChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const navigate = useCallback((hash: string) => {
    const next = hash.startsWith('#') ? hash : `#${hash}`;
    if (window.location.hash === next) {
      setRoute(parseHash(next));
    } else {
      window.location.hash = next;
    }
  }, []);

  return { route, navigate };
}
