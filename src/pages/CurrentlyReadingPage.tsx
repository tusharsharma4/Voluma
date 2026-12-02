import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen, ChevronRight, Home } from 'lucide-react';
import { BookshelfRow } from '../components/BookshelfRow';
import { useSEO } from '../hooks/useSEO';
import { BOOK_GENRES, type BookEntry, type LastReadProgress } from '../types/book';

interface CurrentlyReadingPageProps {
  books: readonly BookEntry[];
  progressMap: Readonly<Record<string, LastReadProgress>>;
  badgeByBookId?: Readonly<Record<number, string>>;
  onSelectBook?: (book: BookEntry) => void;
  onRemoveBook?: (bookId: number) => void;
}

type ReadingSort = 'recent' | 'title' | 'progress';

export function CurrentlyReadingPage({
  books,
  progressMap,
  badgeByBookId,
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

  const focusedShelfRows = useMemo(() => {
    if (!activeFocusedShelf) return [];
    const rows: BookEntry[][] = [];
    for (let i = 0; i < activeFocusedShelf.books.length; i += 6) {
      rows.push(activeFocusedShelf.books.slice(i, i + 6));
    }
    return rows;
  }, [activeFocusedShelf]);

  return (
    <section aria-labelledby="currently-reading-heading" className="mx-auto max-w-[1440px]">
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

          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="reading-shelf-sort"
              className="text-[11px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]"
            >
              Order
            </label>
            <select
              id="reading-shelf-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ReadingSort)}
              className="rounded-full border border-[#d0c4be]/60 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c1c18] focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#1c1a17] dark:text-[#f4efe6]"
            >
              <option value="recent">Most Recent</option>
              <option value="progress">Highest Progress</option>
              <option value="title">Title A–Z</option>
            </select>

            {activeFocusedShelf ? (
              <button
                type="button"
                onClick={() => setFocusedGenre(null)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#d0c4be]/60 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c1c18] transition hover:bg-[#f7f3ed] dark:border-[#322d27] dark:bg-[#1c1a17] dark:text-[#f4efe6] dark:hover:bg-[#28241f]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>All Genre Shelves</span>
              </button>
            ) : (
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#d0c4be]/60 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c1c18] transition hover:bg-[#f7f3ed] dark:border-[#322d27] dark:bg-[#1c1a17] dark:text-[#f4efe6] dark:hover:bg-[#28241f]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back Home</span>
              </Link>
            )}
          </div>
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
      ) : activeFocusedShelf ? (
        <div className="flex flex-col gap-12 py-9">
          {focusedShelfRows.map((rowBooks, idx) => (
            <BookshelfRow
              key={`${activeFocusedShelf.genre}-row-${idx}`}
              title={
                idx === 0
                  ? activeFocusedShelf.genre
                  : `${activeFocusedShelf.genre} · Shelf ${idx + 1}`
              }
              countBadge={
                idx === 0
                  ? `${activeFocusedShelf.books.length} ${
                      activeFocusedShelf.books.length === 1 ? 'Book' : 'Books'
                    }`
                  : undefined
              }
              actionLabel={idx === 0 && genreShelves.length > 1 ? 'All genres' : undefined}
              onAction={
                idx === 0 && genreShelves.length > 1 ? () => setFocusedGenre(null) : undefined
              }
              books={rowBooks}
              badgeByBookId={badgeByBookId}
              progressMap={progressMap}
              compact
              onSelectBook={onSelectBook}
              onRemoveBook={onRemoveBook}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-12 py-9">
          {genreShelves.map(({ genre, books: genreBooks }) => (
            <BookshelfRow
              key={genre}
              title={genre}
              countBadge={`${genreBooks.length} ${genreBooks.length === 1 ? 'Book' : 'Books'}`}
              actionLabel="Full shelf"
              onAction={() => setFocusedGenre(genre)}
              books={genreBooks.slice(0, 6)}
              badgeByBookId={badgeByBookId}
              progressMap={progressMap}
              compact
              onSelectBook={onSelectBook}
              onRemoveBook={onRemoveBook}
            />
          ))}
        </div>
      )}
    </section>
  );
}
