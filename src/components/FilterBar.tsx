import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { BOOK_GENRES, type BookGenre, type SortOption } from '../types/book';

const SORT_OPTIONS: ReadonlyArray<{ value: SortOption; label: string }> = [
  { value: 'popular', label: 'Most Popular' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'year', label: 'Year' },
];

export type GenreFilter = 'All' | BookGenre;

interface FilterBarProps {
  selectedGenre: GenreFilter;
  onSelectGenre: (genre: GenreFilter) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  count: number;
  searchOpenRequest?: number;
}

export function FilterBar({
  selectedGenre, onSelectGenre, sortBy, onSortChange, searchQuery, onSearchChange, count, searchOpenRequest = 0,
}: FilterBarProps) {
  const genres: readonly GenreFilter[] = ['All', ...BOOK_GENRES];
  const [searchOpen, setSearchOpen] = useState(() => searchOpenRequest > 0);
  const [sortOpen, setSortOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const sortWrapRef = useRef<HTMLDivElement>(null);
  const showSearch = searchOpen || Boolean(searchQuery);
  const activeSortLabel = SORT_OPTIONS.find((opt) => opt.value === sortBy)?.label ?? 'Most Popular';

  useEffect(() => {
    if (!sortOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (!sortWrapRef.current?.contains(event.target as Node)) {
        setSortOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSortOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [sortOpen]);

  useEffect(() => {
    if (searchOpenRequest === 0) return;
    setSearchOpen(true);
    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => {
        searchInput.current?.focus({ preventScroll: true });
      });
    });
    return () => {
      window.cancelAnimationFrame(frame1);
      window.cancelAnimationFrame(frame2);
    };
  }, [searchOpenRequest]);
  return (
    <div id="genre-bar" className="voluma-collection-filters">
      <div className="collection-tools">
        <nav aria-label="Filter by genre" className="genre-tabs">
          {genres.map((genre) => (
            <button
              key={genre}
              type="button"
              className={selectedGenre === genre ? 'active' : ''}
              aria-pressed={selectedGenre === genre}
              onClick={() => onSelectGenre(genre)}
            >
              {genre === 'All' ? <>All books<sup>{count}</sup></> : genre}
            </button>
          ))}
        </nav>
        <label className="voluma-mobile-genres">
          <span className="sr-only">Filter by genre</span>
          <select value={selectedGenre} onChange={(event) => onSelectGenre(genres.find((genre) => genre === event.target.value) ?? 'All')}>
            {genres.map((genre) => (
              <option key={genre} value={genre}>{genre === 'All' ? `All books (${count})` : genre}</option>
            ))}
          </select>
        </label>
        <div className="voluma-inline-search">
          <div id="catalog-search" className={`voluma-inline-search-box ${showSearch ? 'open' : ''}`} aria-hidden={!showSearch}>
            <div className="voluma-inline-search-inner">
              <div className="voluma-inline-search-field">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  ref={searchInput}
                  tabIndex={showSearch ? 0 : -1}
                  aria-label="Search the shelves"
                  placeholder="Search title, author, genre"
                  value={searchQuery}
                  onChange={(event) => onSearchChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !searchQuery) {
                      setSearchOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  tabIndex={showSearch ? 0 : -1}
                  className="voluma-inline-search-close"
                  aria-label={searchQuery ? 'Clear catalog search' : 'Close catalog search'}
                  onClick={() => {
                    if (searchQuery) {
                      onSearchChange('');
                      searchInput.current?.focus({ preventScroll: true });
                    } else {
                      setSearchOpen(false);
                    }
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="text-button search-toggle"
            aria-expanded={showSearch}
            aria-controls="catalog-search"
            onClick={() => {
              if (showSearch && !searchQuery) {
                setSearchOpen(false);
                return;
              }
              setSearchOpen(true);
              window.requestAnimationFrame(() => searchInput.current?.focus({ preventScroll: true }));
            }}
          >
            <Search size={16} /> Search the shelves
          </button>
        </div>
      </div>
      <div className="catalog-meta">
        <div ref={sortWrapRef} className="voluma-catalog-sort">
          <span id="voluma-sort-label" className="voluma-sort-label">Sort by</span>
          <div className="voluma-sort-dropdown">
            <button
              type="button"
              className="voluma-sort-trigger"
              aria-labelledby="voluma-sort-label voluma-sort-value"
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              onClick={() => setSortOpen((prev) => !prev)}
            >
              <span id="voluma-sort-value">{activeSortLabel}</span>
              <ChevronDown size={14} className={sortOpen ? 'rotated' : ''} aria-hidden="true" />
            </button>
            <ul
              role="listbox"
              aria-labelledby="voluma-sort-label"
              className={`voluma-sort-menu ${sortOpen ? 'open' : ''}`}
              aria-hidden={!sortOpen}
            >
              {SORT_OPTIONS.map((option) => {
                const selected = option.value === sortBy;
                return (
                  <li key={option.value} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      tabIndex={sortOpen ? 0 : -1}
                      className={`voluma-sort-option ${selected ? 'selected' : ''}`}
                      onClick={() => {
                        onSortChange(option.value);
                        setSortOpen(false);
                      }}
                    >
                      <span>{option.label}</span>
                      {selected && <Check size={13} aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
