import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';

export interface MediaTaskTracker {
  /** Marks a media upload/download as in flight; call the returned function when it settles. */
  begin: () => () => void;
  /** Resolves when no media task is in flight. */
  wait: () => Promise<void>;
}

/** Creates a tracker for in-flight media tasks on one page. */
export function useMediaTaskTracker(): MediaTaskTracker {
  const pendingRef = useRef(0);
  const waitersRef = useRef<Array<() => void>>([]);

  const begin = useCallback(() => {
    pendingRef.current += 1;
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      pendingRef.current = Math.max(0, pendingRef.current - 1);
      if (pendingRef.current === 0) {
        const waiters = waitersRef.current;
        waitersRef.current = [];
        for (const resolve of waiters) resolve();
      }
    };
  }, []);

  const wait = useCallback(async () => {
    while (pendingRef.current > 0) {
      await new Promise<void>((resolve) => waitersRef.current.push(resolve));
    }
  }, []);

  return useMemo(() => ({ begin, wait }), [begin, wait]);
}

const MediaTaskContext = createContext<MediaTaskTracker | null>(null);

export function MediaTaskProvider({
  tracker,
  children,
}: {
  tracker: MediaTaskTracker;
  children: ReactNode;
}) {
  return <MediaTaskContext.Provider value={tracker}>{children}</MediaTaskContext.Provider>;
}

/** Returns the page's media task tracker, or null outside a page editor. */
export function useMediaTasks(): MediaTaskTracker | null {
  return useContext(MediaTaskContext);
}
