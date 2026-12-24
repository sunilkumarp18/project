import type { VaultPage } from './types';

export type RegionId =
  | 'kanto'
  | 'johto'
  | 'hoenn'
  | 'sinnoh'
  | 'unova'
  | 'kalos'
  | 'alola'
  | 'galar'
  | 'paldea';

export type StampShape =
  | 'circle'
  | 'squircle'
  | 'diamond'
  | 'octagon'
  | 'pentagon'
  | 'oval'
  | 'hexagon'
  | 'shield'
  | 'sunburst';

export interface RegionInfo {
  id: RegionId;
  name: string;
  /** First page number in this region, based on dex order. */
  start: number;
  /** Last page number in this region, based on dex order. */
  end: number;
  /** Stamp ink colour for this region. */
  ink: string;
  shape: StampShape;
  shapeLabel: string;
}

/**
 * The nine Pokémon regions, decided only by page (dex) number. Each region
 * has its own passport-stamp shape and ink colour.
 */
export const REGIONS: RegionInfo[] = [
  {
    id: 'kanto',
    name: 'Kanto',
    start: 1,
    end: 151,
    ink: '#E05A4A',
    shape: 'circle',
    shapeLabel: 'round seal',
  },
  {
    id: 'johto',
    name: 'Johto',
    start: 152,
    end: 251,
    ink: '#E2B257',
    shape: 'squircle',
    shapeLabel: 'rounded square seal',
  },
  {
    id: 'hoenn',
    name: 'Hoenn',
    start: 252,
    end: 386,
    ink: '#5CC08D',
    shape: 'diamond',
    shapeLabel: 'diamond seal',
  },
  {
    id: 'sinnoh',
    name: 'Sinnoh',
    start: 387,
    end: 493,
    ink: '#78B1D2',
    shape: 'octagon',
    shapeLabel: 'octagon seal',
  },
  {
    id: 'unova',
    name: 'Unova',
    start: 494,
    end: 649,
    ink: '#A38CE8',
    shape: 'pentagon',
    shapeLabel: 'pentagon seal',
  },
  {
    id: 'kalos',
    name: 'Kalos',
    start: 650,
    end: 721,
    ink: '#E58BAE',
    shape: 'oval',
    shapeLabel: 'oval seal',
  },
  {
    id: 'alola',
    name: 'Alola',
    start: 722,
    end: 809,
    ink: '#42C4BA',
    shape: 'hexagon',
    shapeLabel: 'hexagon seal',
  },
  {
    id: 'galar',
    name: 'Galar',
    start: 810,
    end: 905,
    ink: '#CB6B7E',
    shape: 'shield',
    shapeLabel: 'shield seal',
  },
  {
    id: 'paldea',
    name: 'Paldea',
    start: 906,
    end: 1025,
    ink: '#E89A4F',
    shape: 'sunburst',
    shapeLabel: 'sunburst seal',
  },
];

/** The Vault opens in halls of 30 pages. */
export const VAULT_BATCH_SIZE = 30;
/** Halls of 30 pages needed for the whole album (the last hall has 5 pages). */
export const TOTAL_HALLS = Math.ceil(
  REGIONS[REGIONS.length - 1].end / VAULT_BATCH_SIZE,
);

/** The region for a page, decided by its dex number. */
export function getRegionForPage(pageId: number): RegionInfo {
  const safeId = Number.isFinite(pageId) ? Math.floor(pageId) : 1;
  return (
    REGIONS.find((region) => safeId >= region.start && safeId <= region.end) ??
    (safeId < 1 ? REGIONS[0] : REGIONS[REGIONS.length - 1])
  );
}

export function getRegionPageCount(region: RegionInfo): number {
  return region.end - region.start + 1;
}

export function formatPageRange(region: RegionInfo): string {
  const pad = (value: number) => String(value).padStart(3, '0');
  return `#${pad(region.start)}–#${pad(region.end)}`;
}

const STAMP_MONTH_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

const STAMP_YEAR = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
});

const STAMP_FULL_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function safeDate(timestamp: number): Date | null {
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A readable stamp date, for example "Dec 18, 2026". */
export function formatStampDate(timestamp: number): string {
  const date = safeDate(timestamp);
  return date ? STAMP_FULL_DATE.format(date) : '';
}

/** Date split for the centre of a stamp: "Dec 18" and "2026". */
export function formatStampDateParts(timestamp: number): { monthDay: string; year: string } {
  const date = safeDate(timestamp);
  if (!date) return { monthDay: '', year: '' };
  return {
    monthDay: STAMP_MONTH_DAY.format(date),
    year: STAMP_YEAR.format(date),
  };
}

/* -------------------------------------------------------------------------- */
/* Halls: batches of 30 pages named after the regions they hold               */
/* -------------------------------------------------------------------------- */

const MAX_PAGE_ID = REGIONS[REGIONS.length - 1].end;
const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export interface HallInfo {
  /** 1-based hall number. Hall 1 holds pages #001–#030. */
  number: number;
  /** Every region that has at least one page in this hall, in dex order. */
  regions: RegionInfo[];
  /** Full display name, for example "Kanto Hall II" or "Kanto–Johto Hall". */
  name: string;
}

/** 1-based hall that holds a page. */
export function getHallNumberForPage(pageId: number): number {
  const safeId = Math.min(
    MAX_PAGE_ID,
    Math.max(1, Math.floor(Number.isFinite(pageId) ? pageId : 1)),
  );
  return Math.ceil(safeId / VAULT_BATCH_SIZE);
}

function getHallRegions(hallNumber: number): RegionInfo[] {
  const start = (hallNumber - 1) * VAULT_BATCH_SIZE + 1;
  const end = Math.min(MAX_PAGE_ID, hallNumber * VAULT_BATCH_SIZE);
  return REGIONS.filter((region) => region.start <= end && region.end >= start);
}

/**
 * Batches of 30 pages are halls, named by the real region of their pages.
 * A hall fully inside one region takes that region name, numbered in order
 * (Kanto Hall, Kanto Hall II, ...). A hall that crosses a region border uses
 * both names (Kanto–Johto Hall). Hall 35 is Paldea Hall IV.
 */
export function getHallInfo(hallNumber: number): HallInfo {
  const safeNumber = Math.floor(Number.isFinite(hallNumber) ? hallNumber : 1);
  const number = Math.min(TOTAL_HALLS, Math.max(1, safeNumber));
  const hallRegions = getHallRegions(number);
  if (hallRegions.length > 1) {
    const first = hallRegions[0];
    const last = hallRegions[hallRegions.length - 1];
    return {
      number,
      regions: hallRegions,
      name: `${first.name}–${last.name} Hall`,
    };
  }

  const region = hallRegions[0] ?? REGIONS[REGIONS.length - 1];
  let ordinal = 0;
  for (let hall = 1; hall <= number; hall += 1) {
    const regionsInHall = getHallRegions(hall);
    if (regionsInHall.length === 1 && regionsInHall[0].id === region.id) ordinal += 1;
  }
  const suffix = ordinal > 1 ? ` ${ROMAN_NUMERALS[ordinal - 1] ?? ordinal}` : '';
  return {
    number,
    regions: hallRegions,
    name: `${region.name} Hall${suffix}`,
  };
}

export function getHallName(hallNumber: number): string {
  return getHallInfo(hallNumber).name;
}

/* -------------------------------------------------------------------------- */
/* Wings: whole regions                                                        */
/* -------------------------------------------------------------------------- */

export interface CompletedWingInfo {
  region: RegionInfo;
  completedAt: number;
  startedAt: number | null;
  pageCount: number;
}

export interface WingStatus {
  region: RegionInfo;
  totalPages: number;
  completedPages: number;
  isComplete: boolean;
  /** Latest completion time in the region when the wing is complete. */
  completedAt: number | null;
  /** Earliest recorded completion time in the region. */
  startedAt: number | null;
}

/**
 * Single owner for the wing-complete check. Returns the large-seal details
 * when every page in the region exists and is complete, otherwise null.
 */
export function getCompletedWing(
  region: RegionInfo,
  pages: VaultPage[],
  fallbackCompletedAt = 0,
): CompletedWingInfo | null {
  const totalPages = getRegionPageCount(region);
  const regionPages = pages.filter((page) => page.id >= region.start && page.id <= region.end);
  if (regionPages.length !== totalPages) return null;
  if (!regionPages.every((page) => page.status === 'complete')) return null;

  const times = regionPages
    .map((page) => page.completedAt)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return {
    region,
    completedAt: times.length > 0 ? Math.max(...times) : fallbackCompletedAt,
    startedAt: times.length > 0 ? Math.min(...times) : null,
    pageCount: totalPages,
  };
}

/** Completion state for each of the nine region wings. */
export function getWingStatuses(pages: VaultPage[]): WingStatus[] {
  return REGIONS.map((region) => {
    const totalPages = getRegionPageCount(region);
    const regionPages = pages.filter((page) => page.id >= region.start && page.id <= region.end);
    const completed = regionPages.filter((page) => page.status === 'complete');
    const times = completed
      .map((page) => page.completedAt)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const wing = getCompletedWing(region, regionPages, times[0] ?? 0);
    return {
      region,
      totalPages,
      completedPages: completed.length,
      isComplete: wing !== null,
      completedAt: wing && wing.completedAt > 0 ? wing.completedAt : null,
      startedAt: times.length > 0 ? Math.min(...times) : null,
    };
  });
}
