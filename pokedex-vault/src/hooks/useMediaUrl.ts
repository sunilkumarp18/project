import { useEffect, useState } from 'react';
import { db } from '../lib/db';
import type { MediaRef } from '../lib/types';

export type MediaUrlVariant = 'original' | 'thumb';

interface MediaUrlState {
  id: string;
  url?: string;
  loading: boolean;
  width?: number;
  height?: number;
}

/**
 * Resolves a MediaRef to an object URL from IndexedDB. The original blob is
 * used for page slots (so animations keep playing); the generated thumbnail
 * is used for lightweight grid previews.
 */
export function useMediaUrl(
  ref: MediaRef | undefined | null,
  variant: MediaUrlVariant = 'original',
): { url: string | undefined; loading: boolean; width?: number; height?: number } {
  const id = ref?.id ?? '';
  const [state, setState] = useState<MediaUrlState>({ id: '', loading: false });

  useEffect(() => {
    if (!id) {
      setState({ id: '', loading: false });
      return;
    }

    let cancelled = false;
    let objectUrl: string | undefined;
    setState({ id, loading: true });

    db.media
      .get(id)
      .then((record) => {
        if (cancelled) return;
        const blob = record
          ? variant === 'thumb'
            ? record.thumbBlob ?? (record.kind === 'image' ? record.blob : undefined)
            : record.blob
          : undefined;
        if (!blob) {
          setState({ id, loading: false });
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setState({
          id,
          url: objectUrl,
          loading: false,
          width: typeof record?.width === 'number' ? record.width : undefined,
          height: typeof record?.height === 'number' ? record.height : undefined,
        });
      })
      .catch(() => {
        if (!cancelled) setState({ id, loading: false });
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, variant]);

  if (state.id !== id) {
    return { url: undefined, loading: Boolean(id), width: undefined, height: undefined };
  }
  return {
    url: state.url,
    loading: state.loading,
    width: state.width,
    height: state.height,
  };
}
