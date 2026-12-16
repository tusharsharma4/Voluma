import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { isDirectCorsCoverUrl } from '../three/coverImageCache';
import { EditorialCover } from './EditorialCover';
import type { BookEntry, LastReadProgress } from '../types/book';
import { BookPreviewActiveContext, BookPreviewContext, bookPreviewSource, type BookPreviewSource } from './bookPreviewSource';

interface CurrentlyReadingShelfProps {
  books: readonly BookEntry[];
  progressMap: Readonly<Record<string, LastReadProgress>>;
  badgeByBookId?: Readonly<Record<number, string>>;
  onSelectBook?: (book: BookEntry) => void;
  title?: string;
  subtitle?: string;
  showHeader?: boolean;
  scrollAnchor?: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface SpinePalette {
  bg: string;
  text: string;
  muted: string;
  accent: string;
}

const COVER_SPINE_CACHE = new Map<string, SpinePalette>();
const COVER_SPINE_INFLIGHT = new Map<string, Promise<SpinePalette | null>>();

function buildSpinePaletteFromRgb(r: number, g: number, b: number): SpinePalette {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  const luminance = (0.2126 * cr + 0.7152 * cg + 0.0722 * cb) / 255;
  const isLight = luminance > 0.56;
  return {
    bg: `rgb(${cr}, ${cg}, ${cb})`,
    text: isLight ? '#181612' : '#fdf9f3',
    muted: isLight ? '#4f4a43' : '#d5ccc0',
    accent: isLight ? '#8a341a' : '#e7c382',
  };
}

function deriveSpinePaletteFromHex(hex: string): SpinePalette {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return buildSpinePaletteFromRgb(r, g, b);
    }
  }
  return buildSpinePaletteFromRgb(28, 28, 24);
}

function sampleDominantCoverPalette(img: HTMLImageElement): SpinePalette | null {
  try {
    const sampleW = 24;
    const sampleH = 36;
    const canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, sampleW, sampleH);
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

    const allBuckets = new Map<string, { wSum: number; rSum: number; gSum: number; bSum: number }>();
    const nonWhiteBuckets = new Map<string, { wSum: number; rSum: number; gSum: number; bSum: number }>();
    let totalWeight = 0;
    let nonWhiteWeight = 0;

    for (let y = 0; y < sampleH; y++) {
      for (let x = 0; x < sampleW; x++) {
        const idx = (y * sampleW + x) * 4;
        const a = data[idx + 3] ?? 255;
        if (a < 180) continue;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;

        // Emphasize left spine-edge & outer perimeter strips so spine wraps naturally from cover
        const isEdge = x < 6 || x >= sampleW - 4 || y < 5 || y >= sampleH - 5;
        const weight = x < 5 ? 3 : isEdge ? 2 : 1;
        totalWeight += weight;

        const bucketKey = `${Math.floor(r / 24)}:${Math.floor(g / 24)}:${Math.floor(b / 24)}`;
        const entry = allBuckets.get(bucketKey) ?? { wSum: 0, rSum: 0, gSum: 0, bSum: 0 };
        entry.wSum += weight;
        entry.rSum += r * weight;
        entry.gSum += g * weight;
        entry.bSum += b * weight;
        allBuckets.set(bucketKey, entry);

        const isNearWhite = r > 240 && g > 240 && b > 240;
        if (!isNearWhite) {
          nonWhiteWeight += weight;
          const nwEntry = nonWhiteBuckets.get(bucketKey) ?? { wSum: 0, rSum: 0, gSum: 0, bSum: 0 };
          nwEntry.wSum += weight;
          nwEntry.rSum += r * weight;
          nwEntry.gSum += g * weight;
          nwEntry.bSum += b * weight;
          nonWhiteBuckets.set(bucketKey, nwEntry);
        }
      }
    }

    // Use pure cover background when cover itself is intentionally white (>48% weight), else pick dominant ink/cloth tone
    const useNonWhite = totalWeight > 0 && nonWhiteWeight / totalWeight >= 0.42 && nonWhiteBuckets.size > 0;
    const source = useNonWhite ? nonWhiteBuckets : allBuckets;
    let best: { wSum: number; rSum: number; gSum: number; bSum: number } | null = null;
    for (const candidate of source.values()) {
      if (!best || candidate.wSum > best.wSum) {
        best = candidate;
      }
    }
    if (!best || best.wSum <= 0) return null;
    return buildSpinePaletteFromRgb(
      best.rSum / best.wSum,
      best.gSum / best.wSum,
      best.bSum / best.wSum
    );
  } catch {
    return null;
  }
}

function loadCoverSpinePalette(coverUrl: string): Promise<SpinePalette | null> {
  const cached = COVER_SPINE_CACHE.get(coverUrl);
  if (cached) return Promise.resolve(cached);

  const existing = COVER_SPINE_INFLIGHT.get(coverUrl);
  if (existing) return existing;

  const promise = new Promise<SpinePalette | null>((resolve) => {
    const img = new Image();
    const isDirectCors =
      coverUrl.startsWith('/') || coverUrl.includes('res.cloudinary.com');
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const palette = img.naturalWidth > 10 ? sampleDominantCoverPalette(img) : null;
      if (palette) {
        COVER_SPINE_CACHE.set(coverUrl, palette);
      }
      COVER_SPINE_INFLIGHT.delete(coverUrl);
      resolve(palette);
    };
    img.onerror = () => {
      COVER_SPINE_INFLIGHT.delete(coverUrl);
      resolve(null);
    };
    img.src = isDirectCors
      ? coverUrl
      : `/api/gutenberg?url=${encodeURIComponent(coverUrl)}`;
  });

  COVER_SPINE_INFLIGHT.set(coverUrl, promise);
  return promise;
}

function getBookDimensions(book: BookEntry, progress?: LastReadProgress) {
  const hash = Math.abs(book.id * 2654435761) % 97;
  const heightPx = 192 + (hash % 34);
  const pages = progress?.totalPages ?? 220;
  const spineWidthPx = Math.max(32, Math.min(44, Math.round(32 + pages / 40)));
  const palette = deriveSpinePaletteFromHex(book.accentColor);
  return { heightPx, spineWidthPx, palette };
}

function SpineShelfBookCard({
  book,
  progress,
  badge,
  expandedWidth,
  isExpanded,
  onActivate,
  onOpenBook,
}: {
  book: BookEntry;
  progress?: LastReadProgress;
  badge?: string;
  expandedWidth: number;
  isExpanded: boolean;
  onActivate: () => void;
  onOpenBook: (source: BookPreviewSource) => void;
}) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [sampledPalette, setSampledPalette] = useState<SpinePalette | null>(() =>
    book.coverUrl ? (COVER_SPINE_CACHE.get(book.coverUrl) ?? null) : null
  );
  const { heightPx, spineWidthPx, palette: fallbackPalette } = useMemo(
    () => getBookDimensions(book, progress),
    [book, progress]
  );

  useEffect(() => {
    if (!book.coverUrl) {
      setSampledPalette(null);
      return;
    }
    const cached = COVER_SPINE_CACHE.get(book.coverUrl);
    if (cached) {
      setSampledPalette(cached);
      return;
    }
    let active = true;
    void loadCoverSpinePalette(book.coverUrl).then((res) => {
      if (active && res) {
        setSampledPalette(res);
      }
    });
    return () => {
      active = false;
    };
  }, [book.coverUrl]);

  const palette = sampledPalette ?? fallbackPalette;

  const pct =
    progress && progress.totalPages > 0
      ? Math.min(100, Math.round((progress.currentPage / progress.totalPages) * 100))
      : 0;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);
  const showImage = Boolean(book.coverUrl) && !coverFailed;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const cover = event.currentTarget.querySelector<HTMLElement>('[data-current-cover]');
    const spine = event.currentTarget.querySelector<HTMLElement>('[data-current-spine]');
    onOpenBook(bookPreviewSource(event.currentTarget, isExpanded ? cover : spine));
  };

  return (
    <div
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' && matchMedia('(any-hover: hover) and (any-pointer: fine)').matches) onActivate();
      }}
      onFocus={(event) => { if (event.target.matches(':focus-visible')) onActivate(); }}
      className="group relative flex shrink-0 items-end transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{
        width: isExpanded ? expandedWidth : spineWidthPx,
        height: 234,
      }}
    >
      <button
        type="button"
        onClick={handleClick}
        aria-expanded={isExpanded}
        aria-label={`${book.title} by ${book.author}${progress ? `, ${pct}% read` : ''}`}
        className="relative flex h-full w-full cursor-pointer touch-manipulation items-end text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7d562d]"
        style={{ perspective: '1200px' }}
      >
        {/* Standing Book Spine */}
        <div
          data-current-spine
          aria-hidden={isExpanded}
          className={`relative flex shrink-0 flex-col items-center justify-between overflow-hidden rounded-t-[3px] border border-black/15 px-1 py-2.5 shadow-[inset_-4px_0_8px_rgba(0,0,0,0.18),2px_0_8px_rgba(28,25,23,0.16)] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${isExpanded
            ? 'pointer-events-none w-0 -translate-x-2 opacity-0 [transform:rotateY(-85deg)]'
            : 'w-full opacity-100 [transform:rotateY(0deg)]'
            }`}
          style={{
            height: heightPx,
            backgroundColor: palette.bg,
            color: palette.text,
          }}
        >
          <span
            aria-hidden="true"
            className="h-[2px] w-4/5 rounded-full opacity-80"
            style={{ backgroundColor: palette.accent }}
          />

          <span
            className="font-editorial my-1.5 line-clamp-1 max-h-[126px] overflow-hidden text-[11px] font-semibold tracking-wide"
            style={{
              writingMode: 'vertical-rl',
              textOrientation: 'mixed',
            }}
          >
            {book.title}
          </span>

          <div className="flex flex-col items-center gap-1">
            {progress && (
              <span
                title={`${pct}% read`}
                className="text-[8.5px] font-bold tabular-nums opacity-90"
                style={{ color: palette.accent }}
              >
                {pct}%
              </span>
            )}
            <span
              aria-hidden="true"
              className="h-[2px] w-4/5 rounded-full opacity-80"
              style={{ backgroundColor: palette.accent }}
            />
          </div>
        </div>

        {/* Flipped-Out Front Cover + Reading Details on Hover */}
        <div
          style={{ width: isExpanded ? expandedWidth : 0 }}
          className={`flex h-full items-end gap-3.5 overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${isExpanded
            ? 'translate-x-0 opacity-100 [transform:rotateY(0deg)]'
            : 'pointer-events-none opacity-0 [transform:rotateY(72deg)]'
            }`}
        >
          <div data-current-cover className="voluma-current-cover relative aspect-[1/1.5] w-[144px] shrink-0 overflow-hidden rounded-r-[4px] rounded-l-[2px] bg-[#f1ede7] shadow-[0_18px_36px_-10px_rgba(28,25,23,0.38)] dark:bg-[#221f1b] dark:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.65)]">
            {showImage ? (
              <img
                src={book.coverUrl}
                alt={`${book.title} cover`}
                crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth <= 10 || img.naturalHeight <= 10) {
                    setCoverFailed(true);
                  }
                }}
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <EditorialCover book={book} compact />
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/35 via-white/10 to-transparent"
            />
            {badge && (
              <span className="absolute top-2 right-2 rounded bg-[#fdf9f3]/92 px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase text-[#1c1c18] backdrop-blur-xs dark:bg-[#1c1a17]/92 dark:text-[#f4efe6]">
                {badge}
              </span>
            )}
          </div>

          <div className="voluma-current-copy flex h-[216px] min-w-[168px] flex-1 flex-col justify-between py-0.5 pr-1">
            <div>
              <h3 className="font-editorial line-clamp-2 text-[16px] leading-snug font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                {book.title}
              </h3>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                {book.summary}
              </p>
            </div>

            <div className="space-y-1.5 border-t border-[#d0c4be]/45 pt-2.5 text-[10.5px] dark:border-[#322d27]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Author
                </span>
                <span className="truncate font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {book.author}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Genre
                </span>
                <span className="font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {book.genre} · {yearLabel}
                </span>
              </div>
              {progress && (
                <div className="pt-1">
                  <div className="flex items-center justify-between text-[10.5px] font-semibold">
                    <span className="text-[#4d4540] dark:text-[#b5aba0]">
                      Page {progress.currentPage} of {progress.totalPages}
                    </span>
                    <span className="text-[#7d562d] tabular-nums dark:text-[#f0bd8b]">
                      {pct}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#e6e2dc] dark:bg-[#322d27]">
                    <div
                      className="h-full rounded-full bg-[#7d562d] dark:bg-[#f0bd8b]"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </div>
              )}
              <p className="pt-1 text-[10.5px] font-semibold text-[#7d562d] dark:text-[#f0bd8b]">
                Open book details →
              </p>
            </div>
          </div>
        </div>
      </button>
    </div>
  );
}

export function CurrentlyReadingShelf({
  books,
  progressMap,
  badgeByBookId,
  onSelectBook,
  title = 'Currently Reading',
  subtitle = 'Select a spine to see its cover and reading progress.',
  showHeader = true,
  scrollAnchor,
  actionLabel,
  onAction,
}: CurrentlyReadingShelfProps) {
  const navigate = useNavigate();
  const openPreview = useContext(BookPreviewContext);
  const previewActive = useContext(BookPreviewActiveContext);
  // By default NO book starts flipped open; books stand cleanly side-by-side until hovered
  const [hoveredBookId, setHoveredBookId] = useState<number | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.min(1440, Math.max(320, window.innerWidth - 32)) : 1280
  );

  useLayoutEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 0) setContainerWidth(next);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [books.length]);

  const shelfRows = useMemo(() => {
    const gapPx = 6; // gap-1.5
    const padX = containerWidth >= 1024 ? 64 : containerWidth >= 640 ? 48 : 24;
    const maxRowWidth = Math.max(220, containerWidth - padX);
    const expandedCardWidth = Math.min(336, maxRowWidth);
    const chunks: Array<{
      books: BookEntry[];
      starts: number[];
      maxRowWidth: number;
      expandedCardWidth: number;
    }> = [];
    let currentRow: BookEntry[] = [];
    let currentStarts: number[] = [];
    let usedWidth = 0;

    for (const book of books) {
      const { spineWidthPx } = getBookDimensions(book, progressMap[String(book.id)]);
      const startX = currentRow.length === 0 ? 0 : usedWidth + gapPx;
      const nextWidth = startX + spineWidthPx;
      if (currentRow.length > 0 && nextWidth > maxRowWidth) {
        chunks.push({
          books: currentRow,
          starts: currentStarts,
          maxRowWidth,
          expandedCardWidth,
        });
        currentRow = [book];
        currentStarts = [0];
        usedWidth = spineWidthPx;
      } else {
        currentRow.push(book);
        currentStarts.push(startX);
        usedWidth = nextWidth;
      }
    }
    if (currentRow.length > 0) {
      chunks.push({
        books: currentRow,
        starts: currentStarts,
        maxRowWidth,
        expandedCardWidth,
      });
    }
    return chunks;
  }, [books, progressMap, containerWidth]);

  if (books.length === 0) return null;

  return (
    <section ref={sectionRef} className="w-full" aria-label={title} data-scroll-anchor={scrollAnchor}>
      {showHeader && (
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-editorial text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                {title}
              </h2>
              <span className="rounded-full bg-[#ffdcbd]/60 px-2.5 py-0.5 text-[11px] font-semibold text-[#2c1600] dark:bg-[#7d562d]/40 dark:text-[#ffdcbd]">
                {books.length} Active
              </span>
            </div>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#7e7570] dark:text-[#a19589]">{subtitle}</p>
            )}
          </div>

          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="group inline-flex cursor-pointer items-center gap-1 text-[13px] font-semibold text-[#7d562d] transition-colors hover:text-[#1c1c18] dark:text-[#f0bd8b] dark:hover:text-[#f4efe6]"
            >
              <span>{actionLabel}</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </button>
          )}
        </div>
      )}

      <div className="space-y-10">
        {shelfRows.map((row, rowIdx) => {
          const hoveredIdx =
            hoveredBookId !== null ? row.books.findIndex((b) => b.id === hoveredBookId) : -1;
          const shiftX =
            hoveredIdx >= 0
              ? Math.max(
                  0,
                  (row.starts[hoveredIdx] ?? 0) + row.expandedCardWidth - row.maxRowWidth
                )
              : 0;

          return (
            <div
              key={rowIdx}
              className="relative"
              onMouseLeave={() => { if (!previewActive) setHoveredBookId(null); }}
            >
              <div className="overflow-x-clip px-3 pb-0 sm:px-6 lg:px-8">
                <div
                  className="flex items-end gap-1.5 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ transform: `translateX(-${shiftX}px)` }}
                >
                  {row.books.map((book) => (
                    <SpineShelfBookCard
                      key={book.id}
                      book={book}
                      progress={progressMap[String(book.id)]}
                      badge={badgeByBookId?.[book.id] ?? (book.id > 0 ? '3D' : undefined)}
                      expandedWidth={row.expandedCardWidth}
                      isExpanded={hoveredBookId === book.id}
                      onActivate={() => setHoveredBookId(book.id)}
                      onOpenBook={(source) => {
                        onSelectBook?.(book);
                        if (openPreview) openPreview(book, source);
                        else navigate(`/book/${book.id}`);
                      }}
                    />
                  ))}
                </div>
              </div>

              {/* Warm Oak Shelf Ledge */}
              <div aria-hidden="true" className="relative z-0">
                <div className="h-1.5 w-full rounded-t-xs bg-gradient-to-r from-[#F7EFE3] via-[#F2E5D3] to-[#F7EFE3] dark:from-[#3d3124] dark:via-[#4d3d2d] dark:to-[#3d3124]" />
                <div className="h-3.5 w-full rounded-b-xs bg-gradient-to-b from-[#E7D6C0] to-[#D5C0A5] shadow-md dark:from-[#5c452f] dark:to-[#443121]" />
                <div className="h-4 w-full bg-gradient-to-b from-[#1c1c18]/12 to-transparent blur-xs dark:from-black/45" />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
