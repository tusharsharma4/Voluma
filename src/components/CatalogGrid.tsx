import type { BookEntry } from '../types/book';
import { BookCard } from './BookCard';

interface CatalogGridProps {
  books: readonly BookEntry[];
  emptyHeading?: string;
  emptyBody?: string;
  hideEmptyState?: boolean;
  onSelectBook?: (book: BookEntry) => void;
  onResetFilters: () => void;
}

export function CatalogGrid({
  books,
  emptyHeading = 'No matching editions found',
  emptyBody = 'Try adjusting your search or return to the full library.',
  hideEmptyState = false,
  onSelectBook,
  onResetFilters,
}: CatalogGridProps) {
  if (books.length === 0) {
    if (hideEmptyState) return null;
    return (
      <div className="mx-auto my-14 flex max-w-md flex-col items-center rounded-2xl border border-[#d0c4be]/40 bg-white px-6 py-12 text-center shadow-xs dark:border-[#322d27] dark:bg-[#1c1a17]">
        <h2 className="font-editorial text-3xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
          {emptyHeading}
        </h2>
        <p className="mt-2 text-sm text-[#4d4540] dark:text-[#b5aba0]">{emptyBody}</p>
        <button
          type="button"
          onClick={onResetFilters}
          className="mt-6 rounded-full bg-[#1c1c18] px-6 py-2.5 text-xs font-semibold text-[#fdf9f3] transition-colors hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
        >
          View all volumes
        </button>
      </div>
    );
  }

  return (
    <section aria-label="Voluma book gallery" className="py-6 sm:py-8">
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-6 xl:gap-y-10">
        {books.map((book) => (
          <BookCard
            key={book.id}
            book={book}
            badge={book.id > 0 ? '3D' : undefined}
            onSelect={onSelectBook}
          />
        ))}
      </div>
    </section>
  );
}
