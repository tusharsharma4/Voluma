import { useState, type CSSProperties } from 'react';
import { ArrowRight, Bookmark, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BookEntry, LastReadProgress } from '../types/book';
import { isDirectCorsCoverUrl } from '../three/coverImageCache';
import { EditorialCover } from './EditorialCover';
import { BookArtworkFaces } from './home/BookArtwork';
import { useBookPreviewLink } from './bookPreviewSource';

interface ShelfBookCardProps {
  book: BookEntry;
  badge?: string;
  progressLabel?: string;
  progressPercent?: number;
  saved?: boolean;
  onToggleSave?: (bookId: number) => void;
  onSelectBook?: (book: BookEntry) => void;
  onRemoveBook?: (bookId: number) => void;
}

function ShelfBookItem({
  book,
  badge,
  progressLabel,
  progressPercent,
  saved,
  onToggleSave,
  compact = false,
  dimensional = false,
  showCaption = false,
  onSelectBook,
  onRemoveBook,
}: ShelfBookCardProps & { compact?: boolean; dimensional?: boolean; showCaption?: boolean }) {
  const [coverFailed, setCoverFailed] = useState(false);
  const showImage = Boolean(book.coverUrl) && !coverFailed;
  const openPreview = useBookPreviewLink(book, onSelectBook);
  const progressDescription = progressLabel ?? (progressPercent !== undefined ? `${progressPercent}% read` : '');

  return (
    <div className={`group relative flex flex-col ${compact ? 'mx-auto w-full max-w-[144px]' : ''}`}>
      <Link
        to={book.id < 0 ? '#' : `/book/${book.id}`}
        onClick={openPreview}
        aria-label={dimensional ? `${book.title} by ${book.author}${progressDescription ? `, ${progressDescription}` : ''}` : undefined}
        className="flex flex-col focus:outline-none"
      >
        {dimensional ? (
          <div className="voluma-shelf-book-stage">
            <div className="book-object" style={{ '--book-color': book.accentColor } as CSSProperties}>
              <BookArtworkFaces book={book} />
            </div>
            {badge && <span className="voluma-shelf-format">{badge}</span>}
          </div>
        ) : (
          <div data-preview-cover className="voluma-shelf-cover relative aspect-[1/1.5] w-full overflow-hidden rounded-xs bg-[#f1ede7] shadow-[0_8px_16px_rgba(28,25,23,0.18)] dark:bg-[#221f1b] dark:shadow-[0_10px_20px_rgba(0,0,0,0.45)]">
            {showImage ? (
              <img
                src={book.coverUrl}
                alt={`${book.title} by ${book.author}`}
                crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
                loading="lazy"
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

          {/* Realistic Left Spine Fold Overlay */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/35 via-white/10 to-transparent"
          />

          {badge && (
            <span
              className={`absolute top-2 right-2 rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase backdrop-blur-xs ${badge === '3D'
                ? 'bg-[#ffdcbd] text-[#2c1600]'
                : 'bg-[#fdf9f3]/90 text-[#1c1c18] dark:bg-[#1c1a17]/90 dark:text-[#f4efe6]'
                }`}
            >
              {badge}
            </span>
          )}
        </div>
        )}

        {dimensional && !showCaption ? (
          <div className="shelf-tag voluma-catalog-book-tag" aria-hidden="true">
            <b>{book.title}</b>
            <small>{book.author}</small>
            {progressLabel && <small className="voluma-shelf-progress">{progressLabel}</small>}
          </div>
        ) : (
          <div className="mt-3 min-w-0">
            <p className="truncate text-[13px] font-semibold text-[#1c1c18] transition-colors group-hover:text-[#7d562d] dark:text-[#f4efe6] dark:group-hover:text-[#f0bd8b]">
              {book.title}
            </p>
            <p className="truncate text-xs text-[#7e7570] dark:text-[#a19589]">{book.author}</p>
            {progressLabel && <p className="voluma-shelf-progress">{progressLabel}</p>}
            {progressPercent !== undefined && (
              <div className="reading-room-progress">
                <progress aria-label={`Reading progress for ${book.title}`} max={100} value={progressPercent} />
                <span>{progressPercent}%</span>
              </div>
            )}
          </div>
        )}
      </Link>
      {onToggleSave && (
        <button
          type="button"
          className="icon-button voluma-shelf-bookmark"
          aria-label={saved ? `Remove ${book.title} from saved books` : `Save ${book.title}`}
          aria-pressed={Boolean(saved)}
          onClick={() => onToggleSave(book.id)}
        >
          <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
        </button>
      )}
      {onRemoveBook && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemoveBook(book.id);
          }}
          aria-label={`Remove ${book.title}`}
          title={`Remove ${book.title}`}
          className="absolute top-2 left-2 z-20 rounded-full bg-white/90 p-1.5 text-[#4d4540] opacity-90 shadow-xs backdrop-blur-xs transition-[opacity,color,background-color] hover:bg-[#ba1a1a] hover:text-white focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 dark:bg-[#1c1a17]/90 dark:text-[#b5aba0]"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

interface CatalogShelvesProps {
  books: readonly BookEntry[];
  badgeByBookId?: Readonly<Record<number, string>>;
  progressMap?: Readonly<Record<string, LastReadProgress>>;
  savedSet?: ReadonlySet<number>;
  onToggleSave?: (bookId: number) => void;
  onSelectBook?: (book: BookEntry) => void;
  onRemoveBook?: (bookId: number) => void;
}

export function CatalogShelves({
  books, badgeByBookId, progressMap, savedSet, onToggleSave, onSelectBook, onRemoveBook,
}: CatalogShelvesProps) {
  return (
    <div className="voluma-catalog-shelves">
      {books.map((book) => {
        const progress = progressMap?.[String(book.id)];
        return (
          <div className="voluma-shelf-cell" key={book.id}>
            <ShelfBookItem
              book={book}
              badge={badgeByBookId?.[book.id] ?? (book.id > 0 && !onToggleSave ? '3D' : undefined)}
              progressLabel={progress && progress.currentPage > 1 ? `Page ${progress.currentPage} of ${progress.totalPages}` : undefined}
              saved={savedSet?.has(book.id)}
              compact
              dimensional
              onToggleSave={onToggleSave}
              onSelectBook={onSelectBook}
              onRemoveBook={onRemoveBook}
            />
          </div>
        );
      })}
    </div>
  );
}

interface BookshelfRowProps {
  title: string;
  subtitle?: string;
  countBadge?: string;
  actionLabel?: string;
  onAction?: () => void;
  filterChips?: readonly string[];
  activeChip?: string;
  onSelectChip?: (chip: string) => void;
  books: readonly BookEntry[];
  badgeByBookId?: Readonly<Record<number, string>>;
  progressMap?: Readonly<Record<string, LastReadProgress>>;
  compact?: boolean;
  wallMounted?: boolean;
  scrollAnchor?: string;
  onSelectBook?: (book: BookEntry) => void;
  onRemoveBook?: (bookId: number) => void;
}

const compactWallShelfColumns = 3;

export function BookshelfRow({
  title,
  subtitle,
  countBadge,
  actionLabel,
  onAction,
  filterChips,
  activeChip,
  onSelectChip,
  books,
  badgeByBookId,
  progressMap,
  compact = false,
  wallMounted = false,
  scrollAnchor,
  onSelectBook,
  onRemoveBook,
}: BookshelfRowProps) {
  if (books.length === 0) return null;
  const bookItems = books.map((book) => {
    const progress = progressMap?.[String(book.id)];
    const percent = progress && progress.totalPages > 0
      ? Math.min(100, Math.max(0, Math.round(progress.currentPage / progress.totalPages * 100)))
      : undefined;
    return (
      <ShelfBookItem
        key={book.id}
        book={book}
        badge={badgeByBookId?.[book.id] ?? ((!wallMounted || progressMap) && book.id > 0 ? '3D' : undefined)}
        compact={compact}
        dimensional={wallMounted}
        showCaption={wallMounted}
        progressPercent={wallMounted ? percent : undefined}
        onSelectBook={onSelectBook}
        onRemoveBook={onRemoveBook}
      />
    );
  });

  return (
    <section className="w-full" data-scroll-anchor={scrollAnchor}>
      <div className={`${compact ? 'mb-5' : 'mb-7'} flex flex-col justify-between gap-3 md:flex-row md:items-baseline`}>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-editorial text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
              {title}
            </h2>
            {countBadge && (
              <span className="rounded-full bg-[#ffdcbd]/60 px-2.5 py-0.5 text-[11px] font-semibold text-[#2c1600] dark:bg-[#7d562d]/40 dark:text-[#ffdcbd]">
                {countBadge}
              </span>
            )}
          </div>
          {subtitle && (
            <p className="mt-0.5 text-xs text-[#7e7570] dark:text-[#a19589]">{subtitle}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {filterChips && filterChips.length > 0 && onSelectChip && (
            <div className="inline-flex flex-wrap items-center rounded-full bg-[#f1ede7] p-1 dark:bg-[#28241f]">
              {filterChips.map((chip) => {
                const isActive = activeChip === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectChip(chip)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${isActive
                      ? 'bg-white text-[#1c1c18] shadow-[0_1px_3px_rgba(28,25,23,0.06)] dark:bg-[#1c1a17] dark:text-[#f4efe6]'
                      : 'text-[#4d4540] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]'
                      }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          )}

          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="group inline-flex items-center gap-1 text-[13px] font-semibold text-[#7d562d] transition-colors hover:text-[#1c1c18] dark:text-[#f0bd8b] dark:hover:text-[#f4efe6]"
            >
              <span>{actionLabel}</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </button>
          )}
        </div>
      </div>

      {wallMounted ? (
        <div
          className={`voluma-wall-shelf${progressMap ? ' reading-room-shelf' : ''}`}
          style={{
            '--wall-shelf-columns': progressMap ? 6 : Math.max(compactWallShelfColumns, books.length),
            '--wall-shelf-compact-columns': compactWallShelfColumns,
          } as CSSProperties}
        >
          {bookItems}
          {Array.from({ length: Math.ceil(books.length / compactWallShelfColumns) }, (_, row) => (
            <div key={row} className="voluma-wall-shelf-board" style={{ gridRow: `${row + 1} / span 1` }} aria-hidden="true">
              {['start', 'end'].map((side) => (
                <span className="voluma-shelf-chain" data-side={side} key={side}>
                  <span className="voluma-shelf-chain-run">
                    <span className="voluma-shelf-chain-anchor" />
                    {Array.from({ length: 11 }, (_, index) => <i key={index} />)}
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      ) : (
      <div className="relative pt-1">
        <div
          className={`relative z-10 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 ${compact ? 'gap-4 px-2 sm:gap-5 sm:px-4 lg:px-6' : 'gap-5 px-3 sm:gap-6 sm:px-6 lg:px-8'
            }`}
        >
          {bookItems}
        </div>

        {/* Light Oak Shelf Ledge */}
        <div className="relative mt-2">
          <div className="h-1 w-full bg-gradient-to-r from-[#F7EFE3] via-[#F2E5D3] to-[#F7EFE3] dark:from-[#3d3124] dark:via-[#493a2b] dark:to-[#3d3124]" />
          <div
            className={`w-full bg-gradient-to-b from-[#E7D6C0] to-[#D5C0A5] dark:from-[#5c452f] dark:to-[#443121] ${progressMap
              ? 'flex min-h-[22px] items-center px-3 py-1 sm:px-6 lg:px-8'
              : compact
                ? 'h-3'
                : 'h-4'
              }`}
          >
            {progressMap && (
              <div className="grid w-full grid-cols-2 gap-5 sm:grid-cols-3 sm:gap-6 md:grid-cols-4 lg:grid-cols-6">
                {books.map((book) => {
                  const prog = progressMap[String(book.id)];
                  const pct =
                    prog && prog.totalPages > 0
                      ? Math.min(100, Math.round((prog.currentPage / prog.totalPages) * 100))
                      : 0;
                  return (
                    <div key={book.id} className="flex items-center gap-2">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-black/15 dark:bg-black/35">
                        <div
                          className="h-full rounded-full bg-[#7d562d] dark:bg-[#f0bd8b]"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                      <span className="text-[9px] font-bold tracking-wider text-[#694825] tabular-nums dark:text-[#ffdcbd]">
                        {pct}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className={`${compact ? 'h-4' : 'h-6'} w-full bg-gradient-to-b from-black/15 to-transparent dark:from-black/45`} />
        </div>
      </div>
      )}
    </section>
  );
}
