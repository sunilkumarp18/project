import { useEffect, useState } from 'react';
import type { MediaRef } from '../lib/types';

interface SpriteBounds {
  /** Alpha-trimmed content box in source pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  imageWidth: number;
  imageHeight: number;
}

interface BoundsState {
  id: string;
  bounds: SpriteBounds | null;
}

interface SampleRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface DecodedFrameLike {
  displayWidth: number;
  displayHeight: number;
  close: () => void;
}

interface ImageDecoderLike {
  tracks: {
    ready: Promise<void>;
    selectedTrack: { frameCount: number } | null;
  };
  decode: (options: { frameIndex: number }) => Promise<{ image: DecodedFrameLike }>;
  close: () => void;
}

type ImageDecoderCtor = new (init: { data: ArrayBuffer; type: string }) => ImageDecoderLike;

type DecoderResult =
  | { status: 'ok'; bounds: SpriteBounds | null }
  | { status: 'skip' }
  | { status: 'unavailable' };

const MAX_SAMPLE_SIDE = 360;
const MAX_ANIMATION_FRAMES = 240;
const ALPHA_THRESHOLD = 16;
// Without ImageDecoder we cannot inspect every frame, so these formats keep
// their full canvas to guarantee that moving animation frames are never cut.
const NO_TRIM_FALLBACK_MIMES = new Set([
  'image/gif',
  'image/webp',
  'image/apng',
  'image/avif',
]);

const boundsCache = new Map<string, SpriteBounds | null>();
const pendingBounds = new Map<string, Promise<SpriteBounds | null>>();

function getImageDecoder(): ImageDecoderCtor | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder;
  return typeof ctor === 'function' ? ctor : null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Image could not be decoded.'));
    image.src = src;
  });
}

function scanOpaqueBounds(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): SampleRect | null {
  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, width, height).data;
  } catch {
    return null;
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] > ALPHA_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, maxX, maxY };
}

function unionRects(first: SampleRect, second: SampleRect): SampleRect {
  return {
    minX: Math.min(first.minX, second.minX),
    minY: Math.min(first.minY, second.minY),
    maxX: Math.max(first.maxX, second.maxX),
    maxY: Math.max(first.maxY, second.maxY),
  };
}

function boundsFromSample(
  union: SampleRect,
  sampleWidth: number,
  sampleHeight: number,
  imageWidth: number,
  imageHeight: number,
): SpriteBounds {
  const unionWidth = (union.maxX - union.minX + 1) / sampleWidth;
  const unionHeight = (union.maxY - union.minY + 1) / sampleHeight;

  // A nearly full box has no padding worth trimming.
  if (unionWidth * unionHeight > 0.97) {
    return {
      x: 0,
      y: 0,
      width: imageWidth,
      height: imageHeight,
      imageWidth,
      imageHeight,
    };
  }

  const scaleX = sampleWidth / imageWidth;
  const scaleY = sampleHeight / imageHeight;
  let x0 = union.minX / scaleX;
  let y0 = union.minY / scaleY;
  let x1 = (union.maxX + 1) / scaleX;
  let y1 = (union.maxY + 1) / scaleY;

  // A small safety margin keeps anti-aliased edges from clipping.
  const padding = Math.max(x1 - x0, y1 - y0) * 0.04;
  x0 = Math.max(0, x0 - padding);
  y0 = Math.max(0, y0 - padding);
  x1 = Math.min(imageWidth, x1 + padding);
  y1 = Math.min(imageHeight, y1 + padding);

  return {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
    imageWidth,
    imageHeight,
  };
}

/**
 * Decodes every frame (up to a safe cap) with the browser's ImageDecoder and
 * returns the union of all visible pixels, so moving animation frames are
 * never clipped by a crop measured from one frame.
 */
async function measureWithImageDecoder(
  url: string,
  mimeType: string,
): Promise<DecoderResult> {
  const Decoder = getImageDecoder();
  if (!Decoder) return { status: 'unavailable' };

  let decoder: ImageDecoderLike | null = null;
  try {
    const data = await (await fetch(url)).arrayBuffer();
    decoder = new Decoder({ data, type: mimeType });
    await decoder.tracks.ready;
    const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 1;
    if (!frameCount || frameCount > MAX_ANIMATION_FRAMES) {
      return { status: 'skip' };
    }

    let imageWidth = 0;
    let imageHeight = 0;
    let sampleWidth = 0;
    let sampleHeight = 0;
    let ctx: CanvasRenderingContext2D | null = null;
    let union: SampleRect | null = null;

    for (let index = 0; index < frameCount; index += 1) {
      const { image } = await decoder.decode({ frameIndex: index });
      try {
        if (index === 0) {
          imageWidth = image.displayWidth;
          imageHeight = image.displayHeight;
          if (!imageWidth || !imageHeight) return { status: 'skip' };
          const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(imageWidth, imageHeight));
          sampleWidth = Math.max(1, Math.round(imageWidth * scale));
          sampleHeight = Math.max(1, Math.round(imageHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = sampleWidth;
          canvas.height = sampleHeight;
          ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return { status: 'skip' };
        }
        if (!ctx) return { status: 'skip' };

        ctx.clearRect(0, 0, sampleWidth, sampleHeight);
        ctx.drawImage(
          image as unknown as CanvasImageSource,
          0,
          0,
          sampleWidth,
          sampleHeight,
        );
        const frameBounds = scanOpaqueBounds(ctx, sampleWidth, sampleHeight);
        if (frameBounds) {
          union = union ? unionRects(union, frameBounds) : frameBounds;
        }
      } finally {
        image.close();
      }
    }

    if (!union) return { status: 'ok', bounds: null };
    return {
      status: 'ok',
      bounds: boundsFromSample(union, sampleWidth, sampleHeight, imageWidth, imageHeight),
    };
  } catch {
    return { status: 'unavailable' };
  } finally {
    try {
      decoder?.close();
    } catch {
      // Ignore decoder cleanup errors.
    }
  }
}

/** Fallback for browsers without ImageDecoder: trim safe, single-frame formats only. */
async function measureWithImageElement(
  url: string,
  mimeType: string,
): Promise<SpriteBounds | null> {
  if (NO_TRIM_FALLBACK_MIMES.has(mimeType)) return null;

  // APNG files are PNG on the wire. Skip trimming when the acTL chunk exists.
  if (mimeType === 'image/png') {
    try {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      for (let index = 0; index + 3 < bytes.length; index += 1) {
        if (
          bytes[index] === 0x61 &&
          bytes[index + 1] === 0x63 &&
          bytes[index + 2] === 0x54 &&
          bytes[index + 3] === 0x4c
        ) {
          return null;
        }
      }
    } catch {
      return null;
    }
  }

  try {
    const image = await loadImageElement(url);
    const imageWidth = image.naturalWidth;
    const imageHeight = image.naturalHeight;
    if (!imageWidth || !imageHeight) return null;

    const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(imageWidth, imageHeight));
    const sampleWidth = Math.max(1, Math.round(imageWidth * scale));
    const sampleHeight = Math.max(1, Math.round(imageHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = sampleWidth;
    canvas.height = sampleHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(image, 0, 0, sampleWidth, sampleHeight);
    const bounds = scanOpaqueBounds(ctx, sampleWidth, sampleHeight);
    if (!bounds) return null;
    return boundsFromSample(bounds, sampleWidth, sampleHeight, imageWidth, imageHeight);
  } catch {
    return null;
  }
}

/**
 * Finds the visible bounds without modifying the original file. Animated
 * images use the union of every frame; when a browser cannot decode all
 * frames, animated formats keep their full canvas instead of risking a clip.
 */
async function measureVisibleBounds(
  url: string,
  mimeType: string,
): Promise<SpriteBounds | null> {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized.includes('svg')) return null;

  const decoded = await measureWithImageDecoder(url, normalized);
  if (decoded.status === 'ok') return decoded.bounds;
  if (decoded.status === 'skip') return null;
  return measureWithImageElement(url, normalized);
}

function useSpriteBounds(media: MediaRef, url: string | undefined): SpriteBounds | null {
  const [state, setState] = useState<BoundsState>(() => ({
    id: media.id,
    bounds: boundsCache.get(media.id) ?? null,
  }));

  useEffect(() => {
    if (boundsCache.has(media.id)) {
      setState({ id: media.id, bounds: boundsCache.get(media.id) ?? null });
      return;
    }
    if (!url) return;

    let cancelled = false;
    let request = pendingBounds.get(media.id);
    if (!request) {
      request = measureVisibleBounds(url, media.mimeType).then((bounds) => {
        boundsCache.set(media.id, bounds);
        pendingBounds.delete(media.id);
        return bounds;
      });
      pendingBounds.set(media.id, request);
    }

    request
      .then((bounds) => {
        if (!cancelled) setState({ id: media.id, bounds });
      })
      .catch(() => {
        if (!cancelled) setState({ id: media.id, bounds: null });
      });

    return () => {
      cancelled = true;
    };
  }, [media.id, media.mimeType, url]);

  if (state.id !== media.id) {
    return boundsCache.get(media.id) ?? null;
  }
  return state.bounds;
}

/**
 * Displays a sprite with transparent padding trimmed for display only. The
 * stored file is never changed. Animated images use the union of all frame
 * bounds. Small pixel sprites use crisp pixel scaling, and every sprite fills
 * the same share of its slot for a consistent size.
 */
export function SpriteImage({
  media,
  url,
  alt,
}: {
  media: MediaRef;
  url: string;
  alt: string;
}) {
  const bounds = useSpriteBounds(media, url);

  if (!bounds) {
    return (
      <img
        src={url}
        alt={alt}
        draggable={false}
        style={{ imageRendering: 'pixelated' }}
        onLoad={(event) => {
          const image = event.currentTarget;
          const small =
            image.naturalWidth > 0 &&
            image.naturalHeight > 0 &&
            Math.max(image.naturalWidth, image.naturalHeight) <= 512;
          image.style.imageRendering = small ? 'pixelated' : 'auto';
        }}
        className="absolute inset-0 h-full w-full object-contain p-1.5"
      />
    );
  }

  const longestSide = Math.max(bounds.width, bounds.height);
  const fill = 0.92;
  const widthPercent = (fill * 100 * bounds.imageWidth) / longestSide;
  const heightPercent = (fill * 100 * bounds.imageHeight) / longestSide;
  const centerX = (bounds.x + bounds.width / 2) / bounds.imageWidth;
  const centerY = (bounds.y + bounds.height / 2) / bounds.imageHeight;
  const pixelArt = Math.max(bounds.imageWidth, bounds.imageHeight) <= 512;

  return (
    <img
      src={url}
      alt={alt}
      draggable={false}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        width: `${widthPercent}%`,
        height: `${heightPercent}%`,
        maxWidth: 'none',
        transform: `translate(${-centerX * 100}%, ${-centerY * 100}%)`,
        imageRendering: pixelArt ? 'pixelated' : 'auto',
      }}
    />
  );
}
