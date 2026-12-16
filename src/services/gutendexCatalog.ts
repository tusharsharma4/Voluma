import { TOP_100_BOOKS } from '../data/top100Books';
import type { BookEntry, BookGenre, OpenLibraryWorkDetails } from '../types/book';

interface GutendexAuthorRaw {
  name?: string;
  birth_year?: number | null;
  death_year?: number | null;
}

interface GutendexBookRaw {
  id: number;
  title?: string;
  authors?: GutendexAuthorRaw[];
  subjects?: string[];
  bookshelves?: string[];
  summaries?: string[];
  languages?: string[];
  formats?: Record<string, string>;
  archiveSource?: 'gutenberg' | 'openlibrary';
  openLibraryKey?: string;
  iaId?: string;
  iaIds?: string[];
  firstPublishYear?: number;
}

interface GutendexListResponse {
  count?: number;
  nextPage?: number | null;
  next?: string | null;
  results?: GutendexBookRaw[];
}

export interface ArchiveSearchResult {
  books: BookEntry[];
  totalCount: number;
  nextPage: number | null;
}

const ARCHIVE_ACCENTS = [
  '#7c2d12',
  '#1e3a5f',
  '#1e3a3a',
  '#4c1d95',
  '#5b2131',
  '#14532d',
  '#78350f',
  '#374151',
  '#7f1d1d',
  '#312e81',
] as const;

const TOP_BOOK_MAP = new Map<number, BookEntry>(TOP_100_BOOKS.map((b) => [b.id, b]));
const DYNAMIC_CACHE_STORAGE_KEY = 'voluma_gutendex_books_v1';
const SAVED_DYNAMIC_STORAGE_KEY = 'voluma_saved_dynamic_books_v1';
const READING_DYNAMIC_STORAGE_KEY = 'voluma_reading_archive_books_v1';

const dynamicBookMemory = new Map<number, BookEntry>();
const searchMemoryCache = new Map<string, ArchiveSearchResult>();
const subjectMemoryCache = new Map<string, ArchiveSearchResult>();
const workDetailsCache = new Map<string, OpenLibraryWorkDetails | null>();
const inFlightWorkDetails = new Map<string, Promise<OpenLibraryWorkDetails | null>>();

function loadStoredBookMap(storage: Storage | undefined, key: string): Record<string, BookEntry> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, BookEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function hydrateMemoryFromStorage(): void {
  if (typeof window === 'undefined') return;
  for (const mapObj of [
    loadStoredBookMap(window.sessionStorage, DYNAMIC_CACHE_STORAGE_KEY),
    loadStoredBookMap(window.localStorage, SAVED_DYNAMIC_STORAGE_KEY),
    loadStoredBookMap(window.localStorage, READING_DYNAMIC_STORAGE_KEY),
  ]) {
    for (const entry of Object.values(mapObj)) {
      if (entry && typeof entry.id === 'number' && entry.id > 0) {
        dynamicBookMemory.set(entry.id, entry);
      }
    }
  }
}

hydrateMemoryFromStorage();

function persistDynamicBookToSession(book: BookEntry): void {
  if (typeof window === 'undefined' || book.id <= 0 || TOP_BOOK_MAP.has(book.id)) return;
  try {
    const existing = loadStoredBookMap(window.sessionStorage, DYNAMIC_CACHE_STORAGE_KEY);
    existing[String(book.id)] = book;
    const entries = Object.entries(existing);
    const trimmed =
      entries.length > 160 ? Object.fromEntries(entries.slice(entries.length - 160)) : existing;
    window.sessionStorage.setItem(DYNAMIC_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

function scopedArchiveKey(key: string, uid?: string): string {
  return uid ? `${key}:uid:${uid}` : key;
}

export function persistSavedDynamicBook(book: BookEntry, isSaved: boolean, uid?: string): void {
  if (typeof window === 'undefined' || book.id <= 0 || TOP_BOOK_MAP.has(book.id)) return;
  try {
    const existing = loadStoredBookMap(window.localStorage, scopedArchiveKey(SAVED_DYNAMIC_STORAGE_KEY, uid));
    if (isSaved) {
      existing[String(book.id)] = book;
    } else {
      delete existing[String(book.id)];
    }
    window.localStorage.setItem(scopedArchiveKey(SAVED_DYNAMIC_STORAGE_KEY, uid), JSON.stringify(existing));
  } catch {
    // Ignore storage quota errors
  }
}

export function persistReadingArchiveBook(book: BookEntry, uid?: string): void {
  if (typeof window === 'undefined' || book.id <= 0 || TOP_BOOK_MAP.has(book.id)) return;
  try {
    const existing = loadStoredBookMap(window.localStorage, scopedArchiveKey(READING_DYNAMIC_STORAGE_KEY, uid));
    existing[String(book.id)] = book;
    const entries = Object.entries(existing);
    const trimmed =
      entries.length > 80 ? Object.fromEntries(entries.slice(entries.length - 80)) : existing;
    window.localStorage.setItem(scopedArchiveKey(READING_DYNAMIC_STORAGE_KEY, uid), JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

function formatAuthorName(rawName: string | undefined): string {
  const trimmed = rawName?.trim() ?? '';
  if (!trimmed) return 'Public Domain Author';
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2 && !/^(?:jr\.?|sr\.?|ii|iii|iv)$/i.test(parts[1]!)) {
    return `${parts[1]} ${parts[0]}`;
  }
  return trimmed;
}

function inferGenre(subjects: readonly string[], bookshelves: readonly string[]): BookGenre {
  const combined = `${subjects.join(' ')} ${bookshelves.join(' ')}`.toLowerCase();
  if (/\b(?:science fiction|space|martian|time travel|futuristic)\b/.test(combined)) return 'Sci-Fi';
  if (/\b(?:fantasy|fairy tales|magic|witch|mythology|wizard)\b/.test(combined)) return 'Fantasy';
  if (/\b(?:detective|mystery|crime|murder|sherlock|thriller)\b/.test(combined)) return 'Mystery';
  if (/\b(?:horror|gothic|ghost|vampire|supernatural|macabre)\b/.test(combined)) return 'Horror';
  if (/\b(?:philosophy|ethics|stoic|metaphysics|logic|essays)\b/.test(combined)) return 'Philosophy';
  if (/\b(?:history|historical|war|empire|civilization|biography|memoir)\b/.test(combined)) {
    return 'History';
  }
  if (/\b(?:romance|love stories|courtship|marriage)\b/.test(combined)) return 'Romance';
  if (/\b(?:adventure|sea stories|voyages|pirates|expedition)\b/.test(combined)) return 'Adventure';
  if (/\b(?:nonfiction|non-fiction)\b/.test(combined)) return 'Nonfiction';
  if (/\b(?:fiction|novels|short stories|drama)\b/.test(combined)) return 'Fiction';
  if (/\b(?:self-help|personal finance|psychology|business)\b/.test(combined)) return 'Nonfiction';
  return 'Classics';
}

function inferApproxYear(authors: readonly GutendexAuthorRaw[]): number {
  const primary = authors[0];
  if (!primary) return 1900;
  if (typeof primary.death_year === 'number' && Number.isFinite(primary.death_year)) {
    return primary.death_year < 0 ? primary.death_year - 10 : Math.min(1929, primary.death_year - 12);
  }
  if (typeof primary.birth_year === 'number' && Number.isFinite(primary.birth_year)) {
    return primary.birth_year < 0 ? primary.birth_year + 35 : Math.min(1929, primary.birth_year + 35);
  }
  return 1900;
}

function hasReadableFormat(formats: Record<string, string> | undefined): boolean {
  if (!formats) return false;
  return Object.entries(formats).some(
    ([mime, url]) =>
      Boolean(url) &&
      !url.endsWith('.zip') &&
      (mime.startsWith('text/html') || mime.startsWith('text/plain'))
  );
}

export function mapGutendexBookToEntry(raw: GutendexBookRaw): BookEntry | null {
  if (!raw || typeof raw.id !== 'number' || raw.id <= 0) return null;
  const existingCurated = TOP_BOOK_MAP.get(raw.id);
  if (existingCurated) return existingCurated;

  if (!hasReadableFormat(raw.formats)) return null;

  const title = raw.title?.replace(/\s+/g, ' ').trim() || `Archive Edition #${raw.id}`;
  const authors = Array.isArray(raw.authors) ? raw.authors : [];
  const author =
    authors.length > 0
      ? authors.slice(0, 2).map((a) => formatAuthorName(a.name)).join(' & ')
      : 'Public Domain Author';

  const subjects = Array.isArray(raw.subjects) ? raw.subjects : [];
  const bookshelves = Array.isArray(raw.bookshelves) ? raw.bookshelves : [];
  const genre = inferGenre(subjects, bookshelves);
  const year =
    typeof raw.firstPublishYear === 'number' && Number.isFinite(raw.firstPublishYear)
      ? raw.firstPublishYear
      : inferApproxYear(authors);
  const accentColor = ARCHIVE_ACCENTS[raw.id % ARCHIVE_ACCENTS.length] ?? '#7c2d12';

  const coverUrl =
    raw.formats?.['image/jpeg'] ||
    (raw.iaId
      ? `https://archive.org/services/img/${encodeURIComponent(raw.iaId)}`
      : `https://www.gutenberg.org/cache/epub/${raw.id}/pg${raw.id}.cover.medium.jpg`);

  const rawSummary = raw.summaries?.find((s) => typeof s === 'string' && s.trim().length > 20);
  const cleanTags = [...subjects, ...bookshelves.map((b) => b.replace(/^Category:\s*/i, ''))]
    .map((t) => t.replace(/--/g, ' · ').trim())
    .filter(Boolean)
    .slice(0, 3);
  const archiveLabel =
    raw.archiveSource === 'openlibrary'
      ? 'Open Library / Internet Archive'
      : 'Project Gutenberg';
  const summary = rawSummary
    ? rawSummary.replace(/\s+/g, ' ').trim()
    : cleanTags.length > 0
      ? `Open-access edition from ${archiveLabel} (${cleanTags.join('; ')}).`
      : `Open-access volume #${raw.id} from the ${archiveLabel} archive.`;

  return {
    id: raw.id,
    title,
    author,
    genre,
    year,
    coverUrl,
    accentColor,
    summary,
    archiveSource: raw.archiveSource,
    openLibraryKey: raw.openLibraryKey,
    iaId: raw.iaId,
    iaIds: Array.isArray(raw.iaIds) ? raw.iaIds : raw.iaId ? [raw.iaId] : undefined,
  };
}

export function getCachedArchiveBook(id: number, uid?: string): BookEntry | null {
  const cached = TOP_BOOK_MAP.get(id) ?? dynamicBookMemory.get(id);
  if (cached || !uid || typeof window === 'undefined') return cached ?? null;
  try {
    const key = String(id);
    return loadStoredBookMap(window.localStorage, scopedArchiveKey(SAVED_DYNAMIC_STORAGE_KEY, uid))[key]
      ?? loadStoredBookMap(window.localStorage, scopedArchiveKey(READING_DYNAMIC_STORAGE_KEY, uid))[key]
      ?? null;
  } catch { return null; }
}

export function cacheArchiveBook(book: BookEntry): void {
  if (book.id <= 0 || TOP_BOOK_MAP.has(book.id)) return;
  dynamicBookMemory.set(book.id, book);
  persistDynamicBookToSession(book);
}

export async function fetchArchiveBookById(
  id: number,
  signal?: AbortSignal
): Promise<BookEntry | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const cached = getCachedArchiveBook(id);
  if (cached) return cached;

  const timeout = AbortSignal.timeout(12000);
  const res = await fetch(`/api/gutenberg?metaBookId=${id}&v=6`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Archive lookup failed (${res.status})`);

  const data = (await res.json()) as GutendexBookRaw;
  const mapped = mapGutendexBookToEntry(data);
  if (!mapped || mapped.id !== id) throw new Error('Invalid archive edition metadata');
  cacheArchiveBook(mapped);
  return mapped;
}

export async function searchGutendexArchive(
  query: string,
  options?: { page?: number; signal?: AbortSignal }
): Promise<ArchiveSearchResult> {
  const trimmed = query.trim();
  const page = options?.page && options.page >= 1 ? Math.floor(options.page) : 1;
  if (trimmed.length < 2) {
    return { books: [], totalCount: 0, nextPage: null };
  }

  const cacheKey = `${trimmed.toLowerCase()}::${page}`;
  const cached = searchMemoryCache.get(cacheKey);
  if (cached) return cached;

  const timeout = AbortSignal.timeout(12000);
  const res = await fetch(
    `/api/gutenberg?search=${encodeURIComponent(trimmed)}&page=${page}&v=6`,
    { signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout }
  );
  if (!res.ok) {
    throw new Error(`Archive search failed (${res.status})`);
  }

  const data = (await res.json()) as GutendexListResponse;
  if (!Array.isArray(data.results)) throw new Error('Invalid archive search response');
  const rawResults = data.results;
  const books: BookEntry[] = [];
  for (const item of rawResults) {
    const mapped = mapGutendexBookToEntry(item);
    if (mapped) {
      cacheArchiveBook(mapped);
      books.push(mapped);
    }
  }

  const nextPage =
    typeof data.nextPage === 'number'
      ? data.nextPage
      : typeof data.next === 'string' && data.next.length > 0
        ? page + 1
        : null;

  const result: ArchiveSearchResult = {
    books,
    totalCount: typeof data.count === 'number' ? data.count : books.length,
    nextPage,
  };

  if (searchMemoryCache.size > 40) {
    const firstKey = searchMemoryCache.keys().next().value;
    if (firstKey !== undefined) searchMemoryCache.delete(firstKey);
  }
  searchMemoryCache.set(cacheKey, result);
  return result;
}

export async function browseOpenLibrarySubject(
  subject: string,
  options?: { page?: number; signal?: AbortSignal }
): Promise<ArchiveSearchResult> {
  const trimmed = subject.trim();
  const page = options?.page && options.page >= 1 ? Math.floor(options.page) : 1;
  if (trimmed.length < 2) {
    return { books: [], totalCount: 0, nextPage: null };
  }

  const cacheKey = `${trimmed.toLowerCase()}::${page}`;
  const cached = subjectMemoryCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(
    `/api/gutenberg?subject=${encodeURIComponent(trimmed)}&page=${page}&v=5`,
    { signal: options?.signal }
  );
  if (!res.ok) {
    throw new Error(`Open Library subject lookup failed (${res.status})`);
  }

  const data = (await res.json()) as GutendexListResponse;
  const rawResults = Array.isArray(data.results) ? data.results : [];
  const books: BookEntry[] = [];
  for (const item of rawResults) {
    const mapped = mapGutendexBookToEntry(item);
    if (mapped) {
      cacheArchiveBook(mapped);
      books.push(mapped);
    }
  }

  const result: ArchiveSearchResult = {
    books,
    totalCount: typeof data.count === 'number' ? data.count : books.length,
    nextPage: typeof data.nextPage === 'number' ? data.nextPage : null,
  };

  if (subjectMemoryCache.size > 30) {
    const firstKey = subjectMemoryCache.keys().next().value;
    if (firstKey !== undefined) subjectMemoryCache.delete(firstKey);
  }
  subjectMemoryCache.set(cacheKey, result);
  return result;
}

export async function fetchOpenLibraryDetails(
  book: BookEntry,
  signal?: AbortSignal
): Promise<OpenLibraryWorkDetails | null> {
  if (book.id < 0) return null;
  const cacheKey = book.openLibraryKey || `${book.id}:${book.title}:${book.author}`;
  if (workDetailsCache.has(cacheKey)) {
    return workDetailsCache.get(cacheKey) ?? null;
  }

  let pending = inFlightWorkDetails.get(cacheKey);
  if (!pending) {
    const params = new URLSearchParams({ olDetails: '1' });
    if (book.openLibraryKey) {
      params.set('workKey', book.openLibraryKey);
    } else {
      params.set('title', book.title);
      params.set('author', book.author);
    }

    pending = fetch(`/api/gutenberg?${params.toString()}`, { signal })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as OpenLibraryWorkDetails;
        if (!data || typeof data.workKey !== 'string') return null;
        workDetailsCache.set(cacheKey, data);
        return data;
      })
      .catch(() => null)
      .finally(() => {
        inFlightWorkDetails.delete(cacheKey);
      });
    inFlightWorkDetails.set(cacheKey, pending);
  }

  return pending;
}
