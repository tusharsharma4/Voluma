import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EditorialCover } from './EditorialCover';
import type { BookEntry, LastReadProgress } from '../types/book';

interface CurrentlyReadingShelfProps {
  books: readonly BookEntry[];
  progressMap: Readonly<Record<string, LastReadProgress>>;
  badgeByBookId?: Readonly<Record<number, string>>;
  onSelectBook?: (book: BookEntry) => void;
  title?: string;
  subtitle?: string;
  showHeader?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

const SPINE_THEMES = [
  { bg: '#1c1c18', text: '#fdf9f3', muted: '#c7baa9', accent: '#d4a373' },
  { bg: '#7c2d12', text: '#fef6ee', muted: '#f0cbb0', accent: '#f4d3a1' },
  { bg: '#1e3a5f', text: '#f4f8fc', muted: '#c1d6eb', accent: '#dfc69a' },
  { bg: '#1e3a3a', text: '#f2faf8', muted: '#b9ded6', accent: '#e6c88a' },
  { bg: '#f1ede7', text: '#1c1c18', muted: '#6b6359', accent: '#7d562d' },
  { bg: '#5b2131', text: '#fdf2f4', muted: '#ecc5cf', accent: '#e7c998' },
  { bg: '#d9c5a3', text: '#1f1912', muted: '#594834', accent: '#7c2d12' },
  { bg: '#2c302e', text: '#f6f5f0', muted: '#c6c3b8', accent: '#d9a466' },
] as const;

function getBookDimensions(book: BookEntry, progress?: LastReadProgress) {
  const hash = Math.abs(book.id * 2654435761) % 97;
  const heightPx = 192 + (hash % 34);
  const pages = progress?.totalPages ?? 220;
  const spineWidthPx = Math.max(32, Math.min(44, Math.round(32 + pages / 40)));
  const palette = SPINE_THEMES[Math.abs(book.id) % SPINE_THEMES.length]!;
  return { heightPx, spineWidthPx, palette };
}

function SpineShelfBookCard({
  book,
  progress,
  badge,
  isExpanded,
  onActivate,
  onOpenBook,
}: {
  book: BookEntry;
  progress?: LastReadProgress;
  badge?: string;
  isExpanded: boolean;
  onActivate: () => void;
  onOpenBook: () => void;
}) {
  const [coverFailed, setCoverFailed] = useState(false);
  const { heightPx, spineWidthPx, palette } = useMemo(
    () => getBookDimensions(book, progress),
    [book, progress]
  );

  const pct =
    progress && progress.totalPages > 0
      ? Math.min(100, Math.round((progress.currentPage / progress.totalPages) * 100))
      : 0;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);
  const showImage = Boolean(book.coverUrl) && !coverFailed;

  const handleClick = () => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(hover: none)').matches &&
      !isExpanded
    ) {
      onActivate();
      return;
    }
    onOpenBook();
  };

  return (
    <div
      onMouseEnter={onActivate}
      onFocus={onActivate}
      className="group relative flex shrink-0 items-end transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{
        width: isExpanded ? 336 : spineWidthPx,
        height: 234,
      }}
    >
      <button
        type="button"
        onClick={handleClick}
        aria-expanded={isExpanded}
        aria-label={`${book.title} by ${book.author}${progress ? `, ${pct}% read` : ''}`}
        className="relative flex h-full w-full cursor-pointer items-end text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7d562d]"
        style={{ perspective: '1200px' }}
      >
        {/* Standing Book Spine */}
        <div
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
          className={`flex h-full items-end gap-3.5 overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${isExpanded
            ? 'w-[336px] translate-x-0 opacity-100 [transform:rotateY(0deg)]'
            : 'pointer-events-none w-0 opacity-0 [transform:rotateY(72deg)]'
            }`}
        >
          <div className="relative aspect-[1/1.5] w-[144px] shrink-0 overflow-hidden rounded-r-[4px] rounded-l-[2px] bg-[#f1ede7] shadow-[0_18px_36px_-10px_rgba(28,25,23,0.38)] dark:bg-[#221f1b] dark:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.65)]">
            {showImage ? (
              <img
                src={book.coverUrl}
                alt={`${book.title} cover`}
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

          <div className="flex h-[216px] min-w-[168px] flex-1 flex-col justify-between py-0.5 pr-1">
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
  subtitle = 'Hover any spine to turn out its cover and reading progress, or click to continue',
  showHeader = true,
  actionLabel,
  onAction,
}: CurrentlyReadingShelfProps) {
  const navigate = useNavigate();
  // By default NO book starts flipped open; books stand cleanly side-by-side until hovered
  const [hoveredBookId, setHoveredBookId] = useState<number | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.min(1440, Math.max(320, window.innerWidth - 32)) : 1280
  );

  useEffect(() => {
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
    const chunks: BookEntry[][] = [];
    let currentRow: BookEntry[] = [];
    let usedWidth = 0;

    for (const book of books) {
      const { spineWidthPx } = getBookDimensions(book, progressMap[String(book.id)]);
      const nextWidth = currentRow.length === 0 ? spineWidthPx : usedWidth + gapPx + spineWidthPx;
      if (currentRow.length > 0 && nextWidth > maxRowWidth) {
        chunks.push(currentRow);
        currentRow = [book];
        usedWidth = spineWidthPx;
      } else {
        currentRow.push(book);
        usedWidth = nextWidth;
      }
    }
    if (currentRow.length > 0) {
      chunks.push(currentRow);
    }
    return chunks;
  }, [books, progressMap, containerWidth]);

  if (books.length === 0) return null;

  return (
    <section ref={sectionRef} className="w-full" aria-label={title}>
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
        {shelfRows.map((rowBooks, rowIdx) => (
          <div
            key={rowIdx}
            className="relative"
            onMouseLeave={() => setHoveredBookId(null)}
          >
            <div className="no-scrollbar flex items-end gap-1.5 overflow-x-auto px-3 pb-0 sm:px-6 lg:px-8">
              {rowBooks.map((book) => (
                <SpineShelfBookCard
                  key={book.id}
                  book={book}
                  progress={progressMap[String(book.id)]}
                  badge={badgeByBookId?.[book.id] ?? (book.id > 0 ? '3D' : undefined)}
                  isExpanded={hoveredBookId === book.id}
                  onActivate={() => setHoveredBookId(book.id)}
                  onOpenBook={() => {
                    onSelectBook?.(book);
                    navigate(`/book/${book.id}`);
                  }}
                />
              ))}
            </div>

            {/* Warm Oak Shelf Ledge */}
            <div aria-hidden="true" className="relative z-0">
              <div className="h-1.5 w-full rounded-t-xs bg-gradient-to-r from-[#F7EFE3] via-[#F2E5D3] to-[#F7EFE3] dark:from-[#3d3124] dark:via-[#4d3d2d] dark:to-[#3d3124]" />
              <div className="h-3.5 w-full rounded-b-xs bg-gradient-to-b from-[#E7D6C0] to-[#D5C0A5] shadow-md dark:from-[#5c452f] dark:to-[#443121]" />
              <div className="h-4 w-full bg-gradient-to-b from-[#1c1c18]/12 to-transparent blur-xs dark:from-black/45" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
