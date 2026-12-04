import type { BookEntry } from '../types/book';
import { CatalogShelves } from './BookshelfRow';

interface CatalogGridProps {
  books: readonly BookEntry[];
  emptyHeading?: string;
  emptyBody?: string;
  hideEmptyState?: boolean;
  onSelectBook?: (book: BookEntry) => void;
  onResetFilters: () => void;
  savedSet: ReadonlySet<number>;
  onToggleSave: (bookId: number) => void;
}

export function CatalogGrid({
  books,
  emptyHeading = 'No matching editions found',
  emptyBody = 'Try adjusting your search or return to the full library.',
  hideEmptyState = false,
  onSelectBook,
  onResetFilters,
  savedSet,
  onToggleSave,
}: CatalogGridProps) {
  if (books.length === 0) {
    if (hideEmptyState) return null;
    return (
      <div className="empty-state voluma-catalog-empty">
        <h2>{emptyHeading}</h2>
        <p>{emptyBody}</p>
        <button
          type="button"
          onClick={onResetFilters}
          className="button ink-button"
        >
          View all volumes
        </button>
      </div>
    );
  }

  return (
    <section aria-label="Voluma catalog shelves" className="voluma-catalog-results">
      <CatalogShelves books={books} savedSet={savedSet} onToggleSave={onToggleSave} onSelectBook={onSelectBook} />
    </section>
  );
}
