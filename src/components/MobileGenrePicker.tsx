import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { BOOK_GENRES, type BookGenre } from '../types/book';

type Genre = 'All' | BookGenre;
const genres: readonly Genre[] = ['All', ...BOOK_GENRES];

export function MobileGenrePicker({ selectedGenre, onSelectGenre }: {
  selectedGenre?: Genre;
  onSelectGenre: (genre: Genre) => void;
}) {
  const [placement, setPlacement] = useState<{ above: boolean; height: number } | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const label = selectedGenre === 'All' ? 'All books' : selectedGenre ?? 'Browse by genre';
  const open = placement !== null;

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setPlacement(null);
    };
    const dismissOnResize = () => setPlacement(null);
    document.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('resize', dismissOnResize);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('resize', dismissOnResize);
    };
  }, [open]);

  function closeAndFocus() {
    setPlacement(null);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div
      className="voluma-mobile-genres voluma-sort-dropdown"
      ref={picker}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setPlacement(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        closeAndFocus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="voluma-sort-trigger"
        aria-label={selectedGenre ? `Filter by genre, ${label}` : undefined}
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        onClick={(event) => {
          if (open) {
            setPlacement(null);
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          const below = window.innerHeight - bounds.bottom;
          const above = below < 300 && bounds.top > below;
          setPlacement({ above, height: Math.max(44, (above ? bounds.top : below) - 16) });
        }}
      >
        <span>{label}</span>
        <ChevronDown size={14} className={open ? 'rotated' : ''} aria-hidden="true" />
      </button>
      {placement && (
        <div
          id={panelId}
          className="voluma-sort-menu voluma-genre-menu open"
          data-above={placement.above || undefined}
          style={{ maxHeight: placement.height }}
          data-lenis-prevent
          role="group"
          aria-label="Genres"
        >
          {genres.map((genre) => (
            <button
              key={genre}
              type="button"
              className={`voluma-sort-option${genre === selectedGenre ? ' selected' : ''}`}
              aria-pressed={selectedGenre === undefined ? undefined : genre === selectedGenre}
              onClick={() => {
                closeAndFocus();
                onSelectGenre(genre);
              }}
            >
              {genre === 'All' ? 'All books' : genre}
              {genre === selectedGenre && <Check size={13} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
