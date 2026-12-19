import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ChevronRight, Home } from 'lucide-react';
import { BookshelfRow } from '../components/BookshelfRow';
import { ShelfSkeleton } from '../components/ShelfSkeleton';
import { SortDropdown } from '../components/SortDropdown';
import { useSEO } from '../hooks/useSEO';
import { BOOK_GENRES, type BookEntry, type LastReadProgress } from '../types/book';

interface CurrentlyReadingPageProps {
  books: readonly BookEntry[];
  progressMap: Readonly<Record<string, LastReadProgress>>;
  badgeByBookId?: Readonly<Record<number, string>>;
  isLoading?: boolean;
  onSelectBook?: (book: BookEntry) => void;
  onRemoveBook?: (bookId: number) => void;
}

type ReadingSort = 'recent' | 'title' | 'progress';
const READING_SORT_OPTIONS: readonly { value: ReadingSort; label: string }[] = [
  { value: 'recent', label: 'Most Recent' },
  { value: 'progress', label: 'Highest Progress' },
  { value: 'title', label: 'Title A–Z' },
];
const BOOKS_PER_SHELF = 6;

export function CurrentlyReadingPage({
  books,
  progressMap,
  badgeByBookId,
  isLoading = false,
  onSelectBook,
  onRemoveBook,
}: CurrentlyReadingPageProps) {
  const [sortBy, setSortBy] = useState<ReadingSort>('recent');
  const [focusedGenre, setFocusedGenre] = useState<string | null>(null);

  useSEO({
    title: 'Currently Reading Shelf — Voluma',
    description:
      'Browse every book you are currently reading arranged on interactive Voluma library shelves.',
    canonicalPath: '/currently-reading',
    noindex: true,
    jsonLd: null,
  });

  const sortedBooks = useMemo(() => {
    const list = [...books];
    if (sortBy === 'title') {
      return list.sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortBy === 'progress') {
      return list.sort((a, b) => {
        const pa = progressMap[String(a.id)];
        const pb = progressMap[String(b.id)];
        const pctA = pa && pa.totalPages > 0 ? pa.currentPage / pa.totalPages : 0;
        const pctB = pb && pb.totalPages > 0 ? pb.currentPage / pb.totalPages : 0;
        return pctB - pctA;
      });
    }
    return list;
  }, [books, progressMap, sortBy]);

  const genreShelves = useMemo(() => {
    const byGenre = new Map<string, BookEntry[]>();
    for (const book of sortedBooks) {
      const key = book.genre || 'Classics';
      const existing = byGenre.get(key);
      if (existing) {
        existing.push(book);
      } else {
        byGenre.set(key, [book]);
      }
    }

    const ordered: Array<{ genre: string; books: BookEntry[] }> = [];
    for (const g of BOOK_GENRES) {
      const items = byGenre.get(g);
      if (items && items.length > 0) {
        ordered.push({ genre: g, books: items });
        byGenre.delete(g);
      }
    }

    for (const [extraGenre, items] of [...byGenre.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      if (items.length > 0) {
        ordered.push({ genre: extraGenre, books: items });
      }
    }

    return ordered;
  }, [sortedBooks]);

  const activeFocusedShelf = useMemo(() => {
    if (!focusedGenre) return null;
    return genreShelves.find((s) => s.genre === focusedGenre) ?? null;
  }, [focusedGenre, genreShelves]);

  const visibleShelves = activeFocusedShelf ? [activeFocusedShelf] : genreShelves;

  return (
    <section aria-labelledby="currently-reading-heading" className="voluma-reading-library mx-auto max-w-[1440px]">
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-2 border-b border-[#d0c4be]/40 pb-4 text-xs text-[#7e7570] dark:border-[#322d27] dark:text-[#a19589]"
      >
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
        >
          <Home className="h-3.5 w-3.5" />
          <span>Home</span>
        </Link>
        <ChevronRight className="h-3.5 w-3.5 opacity-60" />
        {activeFocusedShelf ? (
          <>
            <button
              type="button"
              onClick={() => setFocusedGenre(null)}
              className="cursor-pointer hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
            >
              Currently Reading
            </button>
            <ChevronRight className="h-3.5 w-3.5 opacity-60" />
            <span className="font-medium text-[#1c1c18] dark:text-[#f4efe6]">
              {activeFocusedShelf.genre}
            </span>
          </>
        ) : (
          <span className="font-medium text-[#1c1c18] dark:text-[#f4efe6]">Currently Reading</span>
        )}
      </nav>

      <div className="border-b border-[#d0c4be]/45 py-7 dark:border-[#322d27]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1
                id="currently-reading-heading"
                className="font-editorial text-3xl font-semibold tracking-tight text-[#1c1c18] sm:text-4xl dark:text-[#f4efe6]"
              >
                {activeFocusedShelf
                  ? `${activeFocusedShelf.genre} — Currently Reading`
                  : 'Currently Reading'}
              </h1>
              <span className="rounded-full bg-[#ffdcbd]/70 px-3 py-0.5 text-xs font-semibold text-[#2c1600] dark:bg-[#7d562d]/45 dark:text-[#ffdcbd]">
                {activeFocusedShelf ? activeFocusedShelf.books.length : books.length}{' '}
                {(activeFocusedShelf ? activeFocusedShelf.books.length : books.length) === 1
                  ? 'Volume'
                  : 'Volumes'}
              </span>
              {!activeFocusedShelf && genreShelves.length > 0 && (
                <span className="rounded-full bg-[#f1ede7] px-3 py-0.5 text-xs font-medium text-[#4d4540] dark:bg-[#28241f] dark:text-[#b5aba0]">
                  {genreShelves.length} {genreShelves.length === 1 ? 'Genre' : 'Genres'}
                </span>
              )}
            </div>
            <p className="mt-2 max-w-2xl text-sm text-[#4d4540] dark:text-[#b5aba0]">
              {activeFocusedShelf
                ? `All your active ${activeFocusedShelf.genre} books with live reading progress.`
                : 'Every book in your reading progress organized by genre on Voluma shelves.'}
            </p>
          </div>

          <SortDropdown label="Order" options={READING_SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
        </div>

        {genreShelves.length > 1 && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFocusedGenre(null)}
              className={`cursor-pointer rounded-full px-3.5 py-1 text-xs font-medium transition ${
                activeFocusedShelf === null
                  ? 'bg-[#1c1c18] text-[#fdf9f3] dark:bg-[#f4efe6] dark:text-[#141210]'
                  : 'bg-[#f1ede7] text-[#4d4540] hover:text-[#1c1c18] dark:bg-[#28241f] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]'
              }`}
            >
              All Genres ({books.length})
            </button>
            {genreShelves.map(({ genre, books: genreBooks }) => {
              const isSelected = activeFocusedShelf?.genre === genre;
              return (
                <button
                  key={genre}
                  type="button"
                  onClick={() => setFocusedGenre(genre)}
                  className={`cursor-pointer rounded-full px-3.5 py-1 text-xs font-medium transition ${
                    isSelected
                      ? 'bg-[#1c1c18] text-[#fdf9f3] dark:bg-[#f4efe6] dark:text-[#141210]'
                      : 'bg-[#f1ede7] text-[#4d4540] hover:text-[#1c1c18] dark:bg-[#28241f] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]'
                  }`}
                >
                  {genre} ({genreBooks.length})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {sortedBooks.length === 0 ? (
        isLoading ? (
          <div className="my-12">
            <ShelfSkeleton count={4} label="Loading your reading shelf…" />
          </div>
        ) : (
        <div className="my-12 flex flex-col items-center rounded-2xl border border-dashed border-[#d0c4be] bg-white px-6 py-16 text-center dark:border-[#322d27] dark:bg-[#1c1a17]">
          <BookOpen className="h-9 w-9 text-[#7d562d] dark:text-[#f0bd8b]" />
          <h2 className="font-editorial mt-4 text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
            No active reading sessions yet
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#4d4540] dark:text-[#b5aba0]">
            Open any classic or local PDF past page 1 and it will appear here on your reading shelf.
          </p>
          <Link
            to="/?tab=all-books"
            className="mt-6 rounded-full bg-[#1c1c18] px-6 py-2.5 text-xs font-semibold text-[#fdf9f3] hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Browse Books
          </Link>
        </div>
        )
      ) : (
        <div className="flex flex-col gap-12 py-9">
          {visibleShelves.flatMap(({ genre, books: genreBooks }) =>
            Array.from({ length: Math.ceil(genreBooks.length / BOOKS_PER_SHELF) }, (_, index) => {
              const start = index * BOOKS_PER_SHELF;
              return (
                <BookshelfRow
                  key={`${genre}-row-${index}`}
                  title={index === 0 ? genre : `${genre} · Shelf ${index + 1}`}
                  countBadge={
                    index === 0
                      ? `${genreBooks.length} ${genreBooks.length === 1 ? 'Book' : 'Books'}`
                      : undefined
                  }
                  books={genreBooks.slice(start, start + BOOKS_PER_SHELF)}
                  badgeByBookId={badgeByBookId}
                  progressMap={progressMap}
                  wallMounted
                  compact
                  onSelectBook={onSelectBook}
                  onRemoveBook={onRemoveBook}
                />
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
