/**
 * Streaming sites do not publish the show poster in MPRIS. Prime Video only
 * sends a title such as "Prime Video: Brooklyn Nine-Nine - Season 4", so the
 * saver used to fall back to a play mark. TVmaze has a free, keyless search:
 * look the show up by name, cache the answer, and let the server proxy the
 * image. A miss or an offline laptop returns undefined and the saver keeps its
 * play mark. Only the show name leaves the laptop; a song title never does.
 */

const LOOKUP_PREFIX = /^(Prime Video|Netflix|Disney\+|Apple TV\+?|Hotstar|Hulu|Max|Paramount\+|JioCinema)\s*:\s*/i;

const CACHE_TTL = 6 * 60 * 60 * 1000;
const MISS_TTL = 10 * 60 * 1000;
const MAX_CACHE = 100;

export type PosterFetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface PosterOptions {
  /** Injectable for tests; production uses the global fetch. */
  fetcher?: PosterFetcher;
  now?: () => number;
}

const cache = new Map<string, { url?: string; at: number }>();
const pending = new Map<string, Promise<string | undefined>>();

/** The show name inside a streaming title, or undefined for music and pages. */
export function showName(title: string): string | undefined {
  const raw = String(title ?? "").trim();
  const prefix = raw.match(LOOKUP_PREFIX);
  if (!prefix) return undefined;
  let name = raw.slice(prefix[0].length).trim();
  if (!name) return undefined;
  name = name
    .replace(/\s*[-–—]\s*(?:Season|Series)\s+\d+\b.*$/i, "")
    .replace(/\s*[-–—]\s*S\d{1,2}(?:\s*E\d{1,3})?\b.*$/i, "")
    .replace(/\s*[-–—]\s*(?:Episode|Ep\.?)\s+\d+\b.*$/i, "")
    .replace(/\s*\((?:Season|Series)\s+\d+.*\)$/i, "")
    .trim();
  return name || undefined;
}

export function clearPosterCache(): void {
  cache.clear();
  pending.clear();
}

function remember(key: string, url: string | undefined, at: number): void {
  cache.set(key, url ? { url, at } : { at });
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest == null) break;
    cache.delete(oldest);
  }
}

interface SearchResult {
  url?: string;
  /** A real answer, including "no such show"; false for an offline error. */
  remember: boolean;
}

async function search(name: string, options: PosterOptions): Promise<SearchResult> {
  const fetcher = options.fetcher ?? fetch;
  try {
    const response = await fetcher(
      `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(name)}`,
      { headers: { accept: "application/json" }, signal: AbortSignal.timeout(3500) },
    );
    // A 404 is a real miss. A 5xx or a timeout is not: try again on the next poll.
    if (response.status === 404) return { remember: true };
    if (!response.ok) return { remember: false };
    const data = (await response.json()) as { image?: { medium?: string; original?: string } };
    for (const value of [data.image?.original, data.image?.medium]) {
      if (typeof value === "string" && /^https:\/\/[a-z0-9.-]*tvmaze\.com\//i.test(value)) {
        return { url: value, remember: true };
      }
    }
    return { remember: true };
  } catch {
    /* offline or a slow API: the saver keeps its play mark and asks again */
    return { remember: false };
  }
}

/** The poster URL for a streaming title, cached per show. */
export function lookupPoster(title: string, options: PosterOptions = {}): Promise<string | undefined> {
  const name = showName(title);
  if (!name) return Promise.resolve(undefined);
  const key = name.toLowerCase();
  const now = options.now?.() ?? Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < (hit.url ? CACHE_TTL : MISS_TTL)) return Promise.resolve(hit.url);

  const running = pending.get(key);
  if (running) return running;

  const task = search(name, options)
    .then((result) => {
      if (result.remember) remember(key, result.url, now);
      return result.url;
    })
    .finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
