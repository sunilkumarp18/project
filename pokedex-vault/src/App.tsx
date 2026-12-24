import { useLiveQuery } from 'dexie-react-hooks';
import { MotionConfig } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BinderView } from './components/BinderView';
import { LockedScreen } from './components/LockedScreen';
import { PageView } from './components/PageView';
import { SpriteStudio } from './components/SpriteStudio';
import { BootErrorScreen, BootScreen } from './components/SystemScreens';
import { VaultHome } from './components/VaultHome';
import { WorldView } from './components/WorldView';
import { ToastProvider } from './context/ToastContext';
import { binderHash, homeHash, pageHash, useHashRoute } from './hooks/useHashRoute';
import { writeBookmarkPageId } from './lib/bookmark';
import { db, ensureVaultInitialized } from './lib/db';
import type { SpriteAnimationMap, VaultPage } from './lib/types';
import { ensureWorldSeeded, loadAnimations } from './lib/world';

type BootState = 'loading' | 'ready' | 'error';

function VaultApp() {
  const pages = useLiveQuery<VaultPage[]>(() => db.pages.orderBy('id').toArray(), []);
  const animationMap = useLiveQuery<SpriteAnimationMap>(() => loadAnimations(), []);
  const { route, navigate } = useHashRoute();
  const animations = animationMap ?? {};

  const unlockedIds = useMemo(() => (pages ?? []).map((page) => page.id), [pages]);
  const routeKey =
    route.view === 'home'
      ? 'home'
      : route.view === 'binder'
        ? 'binder'
        : route.view === 'world'
          ? 'world'
          : route.view === 'studio'
            ? `studio-${route.pageId ?? 'pick'}`
            : `page-${route.pageId}`;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [routeKey]);

  // Remember where the collector stopped so the Vault home can mark it.
  useEffect(() => {
    if (route.view === 'page' && unlockedIds.includes(route.pageId)) {
      writeBookmarkPageId(route.pageId);
    }
  }, [route, unlockedIds]);

  const openPage = useCallback(
    (pageId: number) => {
      navigate(pageHash(pageId));
    },
    [navigate],
  );

  const navigatePage = useCallback(
    (targetId: number) => {
      navigate(pageHash(targetId));
    },
    [navigate],
  );

  const exitToVault = useCallback(() => {
    navigate(homeHash());
  }, [navigate]);

  const openBinder = useCallback(() => {
    navigate(binderHash());
  }, [navigate]);

  if (pages === undefined) {
    return <BootScreen message="Opening your vault…" />;
  }

  if (route.view === 'home') {
    return <VaultHome pages={pages} onOpenPage={openPage} />;
  }

  if (route.view === 'binder') {
    return <BinderView pages={pages} onOpenVault={exitToVault} />;
  }

  if (route.view === 'world') {
    return <WorldView pages={pages} animations={animations} />;
  }

  if (route.view === 'studio') {
    return (
      <SpriteStudio
        pages={pages}
        animations={animations}
        initialPageId={route.pageId}
      />
    );
  }

  const highestUnlockedId = unlockedIds.length > 0 ? unlockedIds[unlockedIds.length - 1] : 1;

  if (!unlockedIds.includes(route.pageId)) {
    return (
      <LockedScreen
        pageId={route.pageId}
        highestUnlockedId={highestUnlockedId}
        onBack={exitToVault}
      />
    );
  }

  return (
    <PageView
      pageId={route.pageId}
      pages={pages}
      unlockedIds={unlockedIds}
      onNavigatePage={navigatePage}
      onExitToVault={exitToVault}
      onOpenBinder={openBinder}
    />
  );
}

export default function App() {
  const [bootState, setBootState] = useState<BootState>('loading');
  const [bootError, setBootError] = useState('');

  useEffect(() => {
    let cancelled = false;

    ensureVaultInitialized()
      .then(() => ensureWorldSeeded())
      .then(() => {
        if (!cancelled) setBootState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setBootError(
          'Pokédex Vault needs IndexedDB to store your pages. Allow site storage in this browser (private windows often block it), then reload.',
        );
        setBootState('error');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        {bootState === 'loading' ? <BootScreen /> : null}
        {bootState === 'error' ? <BootErrorScreen message={bootError} /> : null}
        {bootState === 'ready' ? <VaultApp /> : null}
      </ToastProvider>
    </MotionConfig>
  );
}
