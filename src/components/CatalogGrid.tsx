import { useLayoutEffect, useRef } from 'react';
import { ensureGsap, Flip, gsap, MOTION } from '../lib/motion';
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
  const gridRef = useRef<HTMLElement>(null);
  const flipState = useRef<ReturnType<typeof Flip.getState> | null>(null);
  const bookKey = books.map((b) => b.id).join(',');

  useLayoutEffect(() => {
    const root = gridRef.current;
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    ensureGsap();
    const cards = root.querySelectorAll('article, [data-flip-card]');
    if (flipState.current && cards.length > 0) {
      Flip.from(flipState.current, {
        duration: 0.45,
        ease: MOTION.ease.default,
        stagger: 0.025,
        scale: true,
        prune: true,
      });
    } else if (cards.length > 0) {
      gsap.from(cards, {
        y: 18,
        autoAlpha: 0,
        duration: 0.55,
        stagger: { amount: 0.25 },
        ease: MOTION.ease.default,
        clearProps: 'transform,opacity,visibility',
      });
    }
    return () => {
      const nextCards = root.querySelectorAll('article, [data-flip-card]');
      if (nextCards.length > 0) {
        flipState.current = Flip.getState(nextCards);
      }
    };
  }, [bookKey]);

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
    <section ref={gridRef} aria-label="Voluma catalog shelves" className="voluma-catalog-results">
      <CatalogShelves books={books} savedSet={savedSet} onToggleSave={onToggleSave} onSelectBook={onSelectBook} />
    </section>
  );
}
