import type { LastReadProgress } from '../types/book';
import { isFunctionalStorageAllowed } from './consent';

const LAST_READ_KEY = 'voluma:last-read';
const PROGRESS_MAP_KEY = 'voluma:reading-progress-map';
const SAVED_BOOKS_KEY = 'voluma:saved-books';
const SITE_THEME_KEY = 'voluma:site-theme';

export type SiteTheme = 'light' | 'dark';

export function readSiteTheme(): SiteTheme {
  try {
    const saved = window.localStorage.getItem(SITE_THEME_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function writeSiteTheme(theme: SiteTheme): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(SITE_THEME_KEY, theme);
  } catch {
    // Ignore storage failures
  }
}

export function readProgressMap(): Record<string, LastReadProgress> {
  try {
    const raw = window.localStorage.getItem(PROGRESS_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<LastReadProgress>>;
    const result: Record<string, LastReadProgress> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.bookId === 'number' &&
        typeof entry.currentSpread === 'number' &&
        typeof entry.totalSpreads === 'number'
      ) {
        result[key] = {
          bookId: entry.bookId,
          currentSpread: entry.currentSpread,
          totalSpreads: Math.max(1, entry.totalSpreads),
          currentPage: typeof entry.currentPage === 'number' ? entry.currentPage : 1,
          totalPages: typeof entry.totalPages === 'number' ? entry.totalPages : 1,
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeProgressMap(map: Record<string, LastReadProgress>): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(PROGRESS_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage failures
  }
}

export function readLastProgress(): LastReadProgress | null {
  try {
    const raw = window.localStorage.getItem(LAST_READ_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastReadProgress>;
    if (
      typeof parsed.bookId !== 'number' ||
      typeof parsed.currentSpread !== 'number' ||
      typeof parsed.totalSpreads !== 'number'
    ) {
      return null;
    }
    return {
      bookId: parsed.bookId,
      currentSpread: parsed.currentSpread,
      totalSpreads: Math.max(1, parsed.totalSpreads),
      currentPage: typeof parsed.currentPage === 'number' ? parsed.currentPage : 1,
      totalPages: typeof parsed.totalPages === 'number' ? parsed.totalPages : 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writeLastProgress(progress: LastReadProgress): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(LAST_READ_KEY, JSON.stringify(progress));
    const currentMap = readProgressMap();
    currentMap[String(progress.bookId)] = progress;
    writeProgressMap(currentMap);
  } catch {
    // Ignore storage failures
  }
}

export function readSavedBookIds(): number[] {
  try {
    const raw = window.localStorage.getItem(SAVED_BOOKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is number => typeof item === 'number');
  } catch {
    return [];
  }
}

export function writeSavedBookIds(ids: readonly number[]): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(SAVED_BOOKS_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage failures
  }
}

export function clearBookProgress(bookId: number): void {
  try {
    const map = readProgressMap();
    if (String(bookId) in map) {
      delete map[String(bookId)];
      writeProgressMap(map);
    }
    const last = readLastProgress();
    if (last?.bookId === bookId) {
      window.localStorage.removeItem(LAST_READ_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}
