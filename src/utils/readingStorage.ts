import type {
  FlipbookCoverStyle,
  FlipbookDirection,
  FlipbookDisplayMode,
  LastReadProgress,
  PageBookmark,
  ReadingTheme,
} from '../types/book';
import { isFunctionalStorageAllowed } from './consent';

const LAST_READ_KEY = 'voluma:last-read';
const PROGRESS_MAP_KEY = 'voluma:reading-progress-map';
const PENDING_PROGRESS_KEY = 'voluma:pending-reading-progress';
const SAVED_BOOKS_KEY = 'voluma:saved-books';
const SITE_THEME_KEY = 'voluma:site-theme';
const PAGE_BOOKMARKS_KEY = 'voluma:page-bookmarks';
const FLIPBOOK_PREFS_KEY = 'voluma:flipbook-prefs';

export interface StoredFlipbookPrefs {
  theme?: ReadingTheme;
  coverStyle?: FlipbookCoverStyle;
  displayMode?: FlipbookDisplayMode;
  direction?: FlipbookDirection;
  autoFlipSeconds?: number;
}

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

function readingStorageKey(key: string, uid?: string): string {
  return uid ? `${key}:uid:${uid}` : key;
}

export function readProgressMap(uid?: string): Record<string, LastReadProgress> {
  return readStoredProgress(PROGRESS_MAP_KEY, uid);
}

export function readPendingProgress(uid: string): Record<string, LastReadProgress> {
  return readStoredProgress(PENDING_PROGRESS_KEY, uid);
}

function readStoredProgress(storageKey: string, uid?: string): Record<string, LastReadProgress> {
  try {
    const raw = window.localStorage.getItem(readingStorageKey(storageKey, uid));
    const legacy = raw || uid ? null : window.localStorage.getItem(LAST_READ_KEY);
    const last = legacy ? JSON.parse(legacy) as Partial<LastReadProgress> : null;
    const parsed = raw ? JSON.parse(raw) as Record<string, Partial<LastReadProgress>>
      : last && typeof last.bookId === 'number' ? { [last.bookId]: last } : {};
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
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : 0,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeProgressMap(map: Record<string, LastReadProgress>, uid?: string): void {
  writeStoredProgress(PROGRESS_MAP_KEY, map, uid);
}

export function writePendingProgress(map: Record<string, LastReadProgress>, uid: string): void {
  writeStoredProgress(PENDING_PROGRESS_KEY, map, uid);
}

function writeStoredProgress(storageKey: string, map: Record<string, LastReadProgress>, uid?: string): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(readingStorageKey(storageKey, uid), JSON.stringify(map));
  } catch {
    // Ignore storage failures
  }
}

export function readSavedBookIds(uid?: string): number[] {
  try {
    const raw = window.localStorage.getItem(readingStorageKey(SAVED_BOOKS_KEY, uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is number => typeof item === 'number');
  } catch {
    return [];
  }
}

export function writeSavedBookIds(ids: readonly number[], uid?: string): void {
  if (!isFunctionalStorageAllowed()) return;
  try {
    window.localStorage.setItem(readingStorageKey(SAVED_BOOKS_KEY, uid), JSON.stringify(ids));
  } catch {
    // Ignore storage failures
  }
}

export function readPageBookmarks(bookId?: number, uid?: string): PageBookmark[] {
  try {
    if (!isFunctionalStorageAllowed()) return [];
    const raw = window.localStorage.getItem(readingStorageKey(PAGE_BOOKMARKS_KEY, uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PageBookmark[];
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (b) =>
        b &&
        typeof b.id === 'string' &&
        typeof b.bookId === 'number' &&
        typeof b.pageNumber === 'number'
    );
    return bookId !== undefined ? valid.filter((b) => b.bookId === bookId) : valid;
  } catch {
    return [];
  }
}

function writeAllPageBookmarks(bookmarks: PageBookmark[], uid?: string): void {
  try {
    if (!isFunctionalStorageAllowed()) return;
    window.localStorage.setItem(readingStorageKey(PAGE_BOOKMARKS_KEY, uid), JSON.stringify(bookmarks.slice(0, 500)));
  } catch {
    // Ignore storage failures
  }
}

export function addPageBookmark(
  bookmark: Omit<PageBookmark, 'id' | 'createdAt'>,
  uid?: string,
): PageBookmark[] {
  const all = readPageBookmarks(undefined, uid);
  const existingIdx = all.findIndex(
    (b) => b.bookId === bookmark.bookId && b.pageNumber === bookmark.pageNumber
  );
  const entry: PageBookmark = {
    ...bookmark,
    id: `${bookmark.bookId}:${bookmark.pageNumber}`,
    createdAt: Date.now(),
  };
  const next =
    existingIdx >= 0
      ? all.map((b, idx) => (idx === existingIdx ? entry : b))
      : [entry, ...all];
  writeAllPageBookmarks(next, uid);
  return next.filter((b) => b.bookId === bookmark.bookId);
}

export function removePageBookmark(bookId: number, pageNumber: number, uid?: string): PageBookmark[] {
  const next = readPageBookmarks(undefined, uid).filter(
    (b) => !(b.bookId === bookId && b.pageNumber === pageNumber)
  );
  writeAllPageBookmarks(next, uid);
  return next.filter((b) => b.bookId === bookId);
}

export function togglePageBookmark(
  bookmark: Omit<PageBookmark, 'id' | 'createdAt'>,
  uid?: string,
): { bookmarks: PageBookmark[]; added: boolean } {
  const current = readPageBookmarks(bookmark.bookId, uid);
  const exists = current.some((b) => b.pageNumber === bookmark.pageNumber);
  if (exists) {
    return {
      bookmarks: removePageBookmark(bookmark.bookId, bookmark.pageNumber, uid),
      added: false,
    };
  }
  return {
    bookmarks: addPageBookmark(bookmark, uid),
    added: true,
  };
}

export function readFlipbookPrefs(): StoredFlipbookPrefs {
  try {
    if (!isFunctionalStorageAllowed()) return {};
    const raw = window.localStorage.getItem(FLIPBOOK_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredFlipbookPrefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeFlipbookPrefs(prefs: StoredFlipbookPrefs): void {
  try {
    if (!isFunctionalStorageAllowed()) return;
    const prev = readFlipbookPrefs();
    window.localStorage.setItem(FLIPBOOK_PREFS_KEY, JSON.stringify({ ...prev, ...prefs }));
  } catch {
    // Ignore storage failures
  }
}
