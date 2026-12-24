import { useCallback, useEffect, useRef, useState } from 'react';

export type SaveStatus = 'saved' | 'saving' | 'error';

interface UseAutosaveOptions<T> {
  save: (value: T) => Promise<void>;
  /**
   * 0 (the default) starts writing as soon as schedule() is called, which
   * keeps the window for a quick refresh/close as small as IndexedDB allows.
   * A positive value debounces writes.
   */
  delay?: number;
}

export interface AutosaveController<T> {
  status: SaveStatus;
  /** Queues a new snapshot for saving. Safe to call on every change. */
  schedule: (value: T) => void;
  /** Writes the newest snapshot immediately and resolves when it is stored. */
  flush: () => Promise<void>;
  retry: () => Promise<void>;
}

/**
 * Queued autosave. Saves never overlap, so an older snapshot can never
 * overwrite a newer one. The newest snapshot is scheduled synchronously from
 * the editor's change path (not from a React effect), so a save starts before
 * the browser can process a reload. `flush()` is awaited before navigation,
 * completion, or reopening.
 */
export function useAutosave<T>({ save, delay = 0 }: UseAutosaveOptions<T>): AutosaveController<T> {
  const [status, setStatus] = useState<SaveStatus>('saved');

  const latestRef = useRef<T | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);

  const setStatusSafe = useCallback((next: SaveStatus) => {
    if (mountedRef.current) setStatus(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const commit = useCallback((): Promise<void> => {
    clearTimer();
    const snapshot = latestRef.current;
    if (!dirtyRef.current || snapshot === null) {
      return chainRef.current.catch(() => undefined);
    }

    dirtyRef.current = false;
    setStatusSafe('saving');

    const task = chainRef.current.catch(() => undefined).then(() => saveRef.current(snapshot));
    chainRef.current = task;

    return task.then(
      () => {
        // Only the newest queued save decides the final status.
        if (chainRef.current === task && !dirtyRef.current) setStatusSafe('saved');
      },
      (error: unknown) => {
        if (chainRef.current === task) {
          dirtyRef.current = true;
          setStatusSafe('error');
        }
        throw error;
      },
    );
  }, [clearTimer, setStatusSafe]);

  const schedule = useCallback(
    (value: T) => {
      latestRef.current = value;
      dirtyRef.current = true;
      setStatusSafe('saving');
      clearTimer();

      if (delay <= 0) {
        void commit().catch(() => undefined);
        return;
      }

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void commit().catch(() => undefined);
      }, delay);
    },
    [clearTimer, commit, delay, setStatusSafe],
  );

  const flush = useCallback(async (): Promise<void> => {
    clearTimer();
    await chainRef.current.catch(() => undefined);
    if (dirtyRef.current) {
      await commit();
    } else {
      await chainRef.current;
    }
  }, [clearTimer, commit]);

  const retry = useCallback(async (): Promise<void> => {
    if (!dirtyRef.current) dirtyRef.current = true;
    await commit();
  }, [commit]);

  // Flush if the tab is hidden, closed, or a debounced save is still waiting.
  useEffect(() => {
    const flushImmediately = () => {
      if (dirtyRef.current) {
        void commit().catch(() => undefined);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushImmediately();
    };

    window.addEventListener('pagehide', flushImmediately);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushImmediately);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [commit]);

  // Save the newest snapshot if the editor unmounts with work still pending.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      if (dirtyRef.current && latestRef.current !== null) {
        const snapshot = latestRef.current;
        dirtyRef.current = false;
        const task = chainRef.current
          .catch(() => undefined)
          .then(() => saveRef.current(snapshot));
        chainRef.current = task;
        void task.catch(() => undefined);
      }
    };
  }, [clearTimer]);

  return { status, schedule, flush, retry };
}
