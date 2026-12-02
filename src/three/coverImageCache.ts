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
  fallbackHex: string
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
    ctx.drawImage(source, 0, 0, sampleW, sampleH);
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    const allBuckets = new Map<string, { wSum: number; rSum: number; gSum: number; bSum: number }>();
    const nonWhiteBuckets = new Map<string, { wSum: number; rSum: number; gSum: number; bSum: number }>();
    let totalWeight = 0;
    let nonWhiteWeight = 0;

    for (let y = 0; y < sampleH; y++) {
      for (let x = 0; x < sampleW; x++) {
        const idx = (y * sampleW + x) * 4;
        if ((data[idx + 3] ?? 255) < 180) continue;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;

        const isEdge = x < 5 || x >= sampleW - 4 || y < 5 || y >= sampleH - 5;
        const weight = x < 4 ? 3 : isEdge ? 2 : 1;
        totalWeight += weight;

        const key = `${Math.floor(r / 24)}:${Math.floor(g / 24)}:${Math.floor(b / 24)}`;
        const entry = allBuckets.get(key) ?? { wSum: 0, rSum: 0, gSum: 0, bSum: 0 };
        entry.wSum += weight;
        entry.rSum += r * weight;
        entry.gSum += g * weight;
        entry.bSum += b * weight;
        allBuckets.set(key, entry);

        if (!(r > 240 && g > 240 && b > 240)) {
          nonWhiteWeight += weight;
          const nw = nonWhiteBuckets.get(key) ?? { wSum: 0, rSum: 0, gSum: 0, bSum: 0 };
          nw.wSum += weight;
          nw.rSum += r * weight;
          nw.gSum += g * weight;
          nw.bSum += b * weight;
          nonWhiteBuckets.set(key, nw);
        }
      }
    }

    // Prefer cover's colored ink/cloth tone when meaningful non-white cover pixels exist;
    // never return pure white paper as the hardcover binding color (use book's curated accentColor instead).
    const nonWhiteRatio = totalWeight > 0 ? nonWhiteWeight / totalWeight : 0;
    const useNonWhite = nonWhiteRatio >= 0.16 && nonWhiteBuckets.size > 0;
    const sourceMap = useNonWhite ? nonWhiteBuckets : allBuckets;
    let best: { wSum: number; rSum: number; gSum: number; bSum: number } | null = null;
    for (const candidate of sourceMap.values()) {
      if (!best || candidate.wSum > best.wSum) best = candidate;
    }
    if (!best || best.wSum <= 0) return fallbackHex;
    const avgR = best.rSum / best.wSum;
    const avgG = best.gSum / best.wSum;
    const avgB = best.bSum / best.wSum;
    if (avgR > 224 && avgG > 224 && avgB > 224) {
      return fallbackHex;
    }
    return rgbToHex(avgR, avgG, avgB);
  } catch {
    return fallbackHex;
  }
}
