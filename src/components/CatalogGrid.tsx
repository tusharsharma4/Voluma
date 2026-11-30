import type { BookEntry } from '../types/book';
import { BookCard } from './BookCard';

interface CatalogGridProps {
  books: readonly BookEntry[];
  emptyHeading?: string;
  emptyBody?: string;
  onSelectBook?: (book: BookEntry) => void;
  onResetFilters: () => void;
}

export function CatalogGrid({
  books,
  emptyHeading = 'No matching editions found',
  emptyBody = 'Try adjusting your search or return to the full library.',
  onSelectBook,
  onResetFilters,
}: CatalogGridProps) {
  if (books.length === 0) {
    return (
      <div className="mx-auto my-20 flex max-w-md flex-col items-center px-6 py-12 text-center">
        <h2 className="font-display text-3xl font-normal text-[#141414] dark:text-[#F3F0EA]">
          {emptyHeading}
        </h2>
        <p className="mt-2 text-sm text-[#73716C] dark:text-[#9A958C]">{emptyBody}</p>
        <button
          type="button"
          onClick={onResetFilters}
          className="mt-6 rounded-full border border-[#141414] px-5 py-2 text-xs font-medium text-[#141414] transition-colors hover:bg-[#141414] hover:text-white dark:border-[#F3F0EA] dark:text-[#F3F0EA] dark:hover:bg-[#F3F0EA] dark:hover:text-[#121110]"
        >
          View all volumes
        </button>
      </div>
    );
  }

  return (
    <section aria-label="Voluma book gallery" className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-10 lg:py-12">
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-4 xl:grid-cols-5 xl:gap-x-8 xl:gap-y-12">
        {books.map((book) => (
          <BookCard key={book.id} book={book} onSelect={onSelectBook} />
        ))}
      </div>
    </section>
  );
}
