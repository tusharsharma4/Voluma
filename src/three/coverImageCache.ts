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

  if (book.coverUrl.startsWith('data:') || book.coverUrl.startsWith('blob:')) {
    return [{ src: book.coverUrl, crossOrigin: null }];
  }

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

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [125, 86, 45];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

export function shadeHexColor(hex: string, delta: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return rgbToHex(r + delta, g + delta, b + delta);
}

export function isLightHexColor(hex: string): boolean {
  const [r, g, b] = parseHexRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.64;
}

export function sampleDominantCoverHex(
  source: HTMLImageElement | HTMLCanvasElement | null | undefined,
  fallbackHex: string,
  coverAspect: number
): string {
  if (!source) return fallbackHex;
  try {
    const sampleW = 28;
    const sampleH = 38;
    const canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fallbackHex;
    const sourceWidth = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const sourceHeight = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    const coverWidth = Math.min(sourceWidth, sourceHeight * coverAspect);
    const coverHeight = Math.min(sourceHeight, sourceWidth / coverAspect);
    // Match the front cover crop, inset enough to avoid source borders.
    ctx.drawImage(
      source,
      (sourceWidth - coverWidth) / 2 + coverWidth * 0.07,
      (sourceHeight - coverHeight) / 2 + coverHeight * 0.05,
      coverWidth * 0.86,
      coverHeight * 0.9,
      0, 0, sampleW, sampleH
    );
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    const buckets = new Map<string, { count: number; rSum: number; gSum: number; bSum: number }>();
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3]! < 180) continue;
      const r = data[index]!;
      const g = data[index + 1]!;
      const b = data[index + 2]!;
      const key = `${r >> 5}:${g >> 5}:${b >> 5}`;
      const entry = buckets.get(key) ?? { count: 0, rSum: 0, gSum: 0, bSum: 0 };
      entry.count++;
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
      buckets.set(key, entry);
    }

    let best;
    for (const candidate of buckets.values()) {
      if (!best || candidate.count > best.count) best = candidate;
    }
    return best
      ? rgbToHex(best.rSum / best.count, best.gSum / best.count, best.bSum / best.count)
      : fallbackHex;
  } catch {
    return fallbackHex;
  }
}
