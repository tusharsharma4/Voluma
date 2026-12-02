import type { BookEntry } from '../types/book';

const MAX_CACHED_COVERS = 48;
const DECODED_COVER_CACHE = new Map<string, HTMLImageElement>();
const INFLIGHT_COVER_LOADS = new Map<string, Promise<HTMLImageElement | null>>();

function getCacheKey(book: Pick<BookEntry, 'id' | 'coverUrl'>): string {
  return `${book.id}:${book.coverUrl}`;
}

export function isDirectCorsCoverUrl(coverUrl: string): boolean {
  return coverUrl.startsWith('/') || coverUrl.includes('res.cloudinary.com');
}

function setDecodedCover(key: string, img: HTMLImageElement): void {
  DECODED_COVER_CACHE.delete(key);
  DECODED_COVER_CACHE.set(key, img);
  while (DECODED_COVER_CACHE.size > MAX_CACHED_COVERS) {
    const oldest = DECODED_COVER_CACHE.keys().next();
    if (oldest.done) break;
    DECODED_COVER_CACHE.delete(oldest.value);
  }
}

export function getCachedCoverImage(
  book: Pick<BookEntry, 'id' | 'coverUrl'>
): HTMLImageElement | null {
  if (!book.coverUrl) return null;
  const cached = DECODED_COVER_CACHE.get(getCacheKey(book));
  if (cached && cached.complete && cached.naturalWidth > 10) {
    return cached;
  }
  return null;
}

export function buildCoverCandidateUrls(
  book: Pick<BookEntry, 'title' | 'coverUrl'>
): Array<{ src: string; crossOrigin: 'anonymous' | null }> {
  if (!book.coverUrl) return [];

  if (isDirectCorsCoverUrl(book.coverUrl)) {
    return [{ src: book.coverUrl, crossOrigin: 'anonymous' }];
  }

  if (book.coverUrl.includes('openlibrary.org')) {
    return [{ src: `/api/gutenberg?url=${encodeURIComponent(book.coverUrl)}`, crossOrigin: null }];
  }

  const cleanCoverTitle = book.title
    .split(/[;:]/)[0]!
    .replace(
      /,\s*(?:Vol(?:ume)?\.?\s*\d+|Prince of Denmark|An Autobiography|A Grotesque Romance|A Nightmare|and On The Duty.*|an American Slave)$/i,
      ''
    )
    .trim();

  return [
    { src: `/api/gutenberg?url=${encodeURIComponent(book.coverUrl)}`, crossOrigin: null },
    {
      src: `/api/gutenberg?url=${encodeURIComponent(
        `https://covers.openlibrary.org/b/title/${encodeURIComponent(cleanCoverTitle)}-L.jpg?default=false`
      )}`,
      crossOrigin: null,
    },
  ];
}

export function preloadCoverImage(
  book: Pick<BookEntry, 'id' | 'title' | 'coverUrl'>
): Promise<HTMLImageElement | null> {
  if (!book.coverUrl || book.id <= 0 || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  const key = getCacheKey(book);
  const cached = DECODED_COVER_CACHE.get(key);
  if (cached && cached.complete && cached.naturalWidth > 10) {
    return Promise.resolve(cached);
  }

  const existing = INFLIGHT_COVER_LOADS.get(key);
  if (existing) return existing;

  const candidates = buildCoverCandidateUrls(book);
  if (candidates.length === 0) return Promise.resolve(null);

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const tryNext = (index: number) => {
      const candidate = candidates[index];
      if (!candidate) {
        INFLIGHT_COVER_LOADS.delete(key);
        resolve(null);
        return;
      }

      const img = new Image();
      if (candidate.crossOrigin) {
        img.crossOrigin = candidate.crossOrigin;
      }
      img.decoding = 'async';

      const finishSuccess = () => {
        if (img.naturalWidth > 10 && img.naturalHeight > 10) {
          setDecodedCover(key, img);
          INFLIGHT_COVER_LOADS.delete(key);
          resolve(img);
        } else {
          tryNext(index + 1);
        }
      };

      img.onload = () => {
        if (typeof img.decode === 'function') {
          void img.decode().then(finishSuccess, finishSuccess);
        } else {
          finishSuccess();
        }
      };
      img.onerror = () => tryNext(index + 1);
      img.src = candidate.src;
    };

    tryNext(0);
  });

  INFLIGHT_COVER_LOADS.set(key, promise);
  return promise;
}
