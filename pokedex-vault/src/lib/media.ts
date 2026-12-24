import { db } from './db';
import type { MediaRecord, MediaRef } from './types';

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaError';
  }
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  gif: 'image/gif',
  webp: 'image/webp',
  apng: 'image/apng',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/apng': 'apng',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
};

const THUMB_MAX_SIZE = 480;
const REMOTE_FETCH_TIMEOUT_MS = 30_000;

export function createMediaId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toMediaRef(record: MediaRecord): MediaRef {
  return {
    id: record.id,
    mimeType: record.mimeType,
    filename: record.filename,
  };
}

export function extensionForMime(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return EXT_BY_MIME[normalized] ?? 'bin';
}

export function getFileExtension(filename: string): string {
  const clean = filename.split(/[?#]/)[0] ?? '';
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function filenameFromUrl(rawUrl: string, mimeType: string): string {
  try {
    const url = new URL(rawUrl);
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    let name = decodeURIComponent(last);
    name = name.replace(/[^\w.\-() ]+/g, '_').slice(0, 120);
    if (!name) return `pasted-image.${extensionForMime(mimeType)}`;
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) {
      name = `${name}.${extensionForMime(mimeType)}`;
    }
    return name;
  } catch {
    return `pasted-image.${extensionForMime(mimeType)}`;
  }
}

function sanitizeFilename(filename: string, fallbackBase: string, mimeType: string): string {
  const base = filename.split(/[\\/]/).pop()?.trim() ?? '';
  const name = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').slice(0, 160);
  if (!name) return `${fallbackBase}.${extensionForMime(mimeType)}`;
  return name;
}

export function formatMediaType(mimeType: string, filename = ''): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized === 'image/apng') return 'APNG';
  if (normalized === 'image/svg+xml') return 'SVG';
  const ext = getFileExtension(filename) || extensionForMime(normalized);
  if (ext === 'apng') return 'APNG';
  const labels: Record<string, string> = {
    jpeg: 'JPG',
    jpg: 'JPG',
    webp: 'WEBP',
    png: 'PNG',
    gif: 'GIF',
    svg: 'SVG',
    avif: 'AVIF',
  };
  return labels[ext] ?? (ext ? ext.toUpperCase() : 'FILE');
}

export function isImageFileLike(file: { type: string; name: string }): boolean {
  if (file.type.toLowerCase().startsWith('image/')) return true;
  return getFileExtension(file.name) in IMAGE_MIME_BY_EXT;
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string; inner?: { name?: string } }).name;
  const innerName = (error as { inner?: { name?: string } }).inner?.name;
  return name === 'QuotaExceededError' || innerName === 'QuotaExceededError';
}

function storageError(error: unknown, subject: string): MediaError {
  if (isQuotaError(error)) {
    return new MediaError(
      `Browser storage is full. Export a backup, then free some space before adding this ${subject}.`,
    );
  }
  return new MediaError(`Could not save the ${subject} to local storage.`);
}

async function readHeaderBytes(blob: Blob, length = 512): Promise<Uint8Array> {
  const buffer = await blob.slice(0, length).arrayBuffer();
  return new Uint8Array(buffer);
}

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

/** Detects an image MIME type from the blob header, independent of its name. */
export async function sniffImageMime(blob: Blob): Promise<string | null> {
  const declared = blob.type.split(';')[0].trim().toLowerCase();
  if (declared.startsWith('image/') && declared !== 'image/*') {
    return declared;
  }

  try {
    const bytes = await readHeaderBytes(blob, 512);
    const header6 = ascii(bytes, 0, 6);
    if (header6 === 'GIF87a' || header6 === 'GIF89a') return 'image/gif';
    if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
    if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
    if (ascii(bytes, 0, 2) === 'BM') return 'image/bmp';
    if (ascii(bytes, 4, 4) === 'ftyp') {
      const brand = ascii(bytes, 8, 4);
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
    }
    if (startsWithBytes(bytes, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon';

    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart();
    if (/^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) {
      return 'image/svg+xml';
    }
  } catch {
    // Ignore read failures; the caller reports a friendly error.
  }

  return null;
}

async function detectImageMime(blob: Blob, filename: string): Promise<string | null> {
  const sniffed = await sniffImageMime(blob);
  if (sniffed) return sniffed;
  const ext = getFileExtension(filename);
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

function normalizeBlobType(blob: Blob, mimeType: string): Blob {
  if (blob.type.split(';')[0].trim().toLowerCase() === mimeType) return blob;
  // This changes only the MIME label. The bytes of the original file stay identical.
  return new Blob([blob], { type: mimeType });
}

let webpSupport: boolean | null = null;

function canvasSupportsWebp(): boolean {
  if (webpSupport === null) {
    try {
      const canvas = document.createElement('canvas');
      webpSupport = canvas.toDataURL('image/webp').startsWith('data:image/webp');
    } catch {
      webpSupport = false;
    }
  }
  return webpSupport;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxSize: number,
): HTMLCanvasElement {
  if (!width || !height) {
    throw new MediaError('The image has no readable dimensions.');
  }
  const scale = Math.min(1, maxSize / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new MediaError('Could not prepare the image preview.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function encodeThumb(canvas: HTMLCanvasElement): Promise<Blob> {
  if (canvasSupportsWebp()) {
    const webp = await canvasToBlob(canvas, 'image/webp', 0.82);
    if (webp) return webp;
  }
  const png = await canvasToBlob(canvas, 'image/png');
  if (png) return png;
  throw new MediaError('Could not create a preview for this image.');
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new MediaError('This image could not be decoded.'));
    };
    image.src = objectUrl;
  });
}

interface ThumbnailResult {
  thumbBlob: Blob;
  width: number;
  height: number;
}

/**
 * Builds a small preview from a decoded copy. The original Blob is never
 * modified, re-encoded, or replaced. For animated images the preview shows
 * the first frame, while the original stays animated everywhere it is shown.
 */
async function createImageThumbnail(blob: Blob): Promise<ThumbnailResult> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      try {
        const canvas = drawToCanvas(bitmap, bitmap.width, bitmap.height, THUMB_MAX_SIZE);
        const thumbBlob = await encodeThumb(canvas);
        return { thumbBlob, width: bitmap.width, height: bitmap.height };
      } finally {
        bitmap.close?.();
      }
    } catch {
      // Fall through to the <img> decoder, which handles a few extra formats.
    }
  }

  const image = await loadImageElement(blob);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const canvas = drawToCanvas(image, width, height, THUMB_MAX_SIZE);
  const thumbBlob = await encodeThumb(canvas);
  return { thumbBlob, width, height };
}

/**
 * Stores an image Blob exactly as supplied. Only the separate thumbnail is
 * resized, so GIF, WebP, and APNG animations remain intact.
 */
export async function storeImage(blob: Blob, filename: string): Promise<MediaRef> {
  if (blob.size === 0) {
    throw new MediaError('That image file is empty.');
  }

  const mimeType = await detectImageMime(blob, filename);
  if (!mimeType) {
    throw new MediaError(
      'That file is not a supported image. Use PNG, JPG, GIF, WebP, APNG, AVIF, or SVG.',
    );
  }

  const typedBlob = normalizeBlobType(blob, mimeType);
  const safeName = sanitizeFilename(filename, 'pasted-image', mimeType);

  let thumbnail: ThumbnailResult;
  try {
    thumbnail = await createImageThumbnail(typedBlob);
  } catch {
    throw new MediaError('This image could not be read. It may be damaged or use an unsupported format.');
  }

  const record: MediaRecord = {
    id: createMediaId(),
    kind: 'image',
    mimeType,
    filename: safeName,
    blob: typedBlob,
    thumbBlob: thumbnail.thumbBlob,
    width: thumbnail.width,
    height: thumbnail.height,
    createdAt: Date.now(),
  };

  try {
    await db.media.put(record);
  } catch (error) {
    throw storageError(error, 'image');
  }

  return toMediaRef(record);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)((?:;[^,]*)*),(.*)$/s.exec(dataUrl);
  if (!match) throw new MediaError('That image link is not valid.');
  const mimeType = match[1].trim().toLowerCase();
  const meta = match[2] ?? '';
  const payload = match[3] ?? '';
  if (!mimeType.startsWith('image/')) {
    throw new MediaError('That link is not an image.');
  }

  try {
    if (/;base64/i.test(meta)) {
      const binary = atob(payload.replace(/\s+/g, ''));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      return new Blob([bytes], { type: mimeType });
    }
    return new Blob([decodeURIComponent(payload)], { type: mimeType });
  } catch {
    throw new MediaError('That image link is not valid.');
  }
}

function isProbablyUrl(text: string): boolean {
  return /^(?:https?:\/\/|www\.)/i.test(text) || /^data:image\//i.test(text);
}

/**
 * Downloads an image from a pasted image URL. Remote hosts must allow
 * cross-origin reads; the error message tells the user what to do if not.
 */
async function fetchImageFromUrl(rawUrl: string): Promise<{ blob: Blob; filename: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new MediaError('The image link is empty.');

  if (/^data:image\//i.test(trimmed)) {
    const blob = dataUrlToBlob(trimmed);
    const mimeType = (await sniffImageMime(blob)) ?? blob.type;
    return {
      blob: normalizeBlobType(blob, mimeType),
      filename: `pasted-image.${extensionForMime(mimeType)}`,
    };
  }

  let url: URL;
  try {
    const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
    url = new URL(candidate);
  } catch {
    throw new MediaError('That does not look like an image link.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new MediaError('Only http and https image links are supported.');
  }
  if (!isProbablyUrl(trimmed)) {
    throw new MediaError('That does not look like an image link.');
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url.href, {
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') {
      throw new MediaError('The image link took too long to load. Save the image and upload it instead.');
    }
    throw new MediaError(
      'That image link could not be downloaded. The site may block direct downloads. Save the image and upload it instead.',
    );
  } finally {
    window.clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new MediaError(`That image link returned an error (${response.status}).`);
  }

  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    throw new MediaError('The image link could not be read.');
  }

  if (blob.size === 0) throw new MediaError('That image link returned an empty file.');

  const mimeType = (await sniffImageMime(blob)) ?? IMAGE_MIME_BY_EXT[getFileExtension(url.pathname)];
  if (!mimeType) {
    throw new MediaError('That link did not return an image. Paste a direct image link or upload the file.');
  }

  return {
    blob: normalizeBlobType(blob, mimeType),
    filename: filenameFromUrl(url.href, mimeType),
  };
}

export async function storeImageFromUrl(url: string): Promise<MediaRef> {
  const { blob, filename } = await fetchImageFromUrl(url);
  return storeImage(blob, filename);
}

export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (error instanceof MediaError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
