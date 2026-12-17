import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BOOK_GENRES, type BookGenre, type SortOption } from '../types/book';
import { MobileGenrePicker } from './MobileGenrePicker';
import { SortDropdown } from './SortDropdown';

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
  searchOpenRequest?: number;
}

export function FilterBar({
  selectedGenre, onSelectGenre, sortBy, onSortChange, searchQuery, onSearchChange, searchOpenRequest = 0,
}: FilterBarProps) {
  const genres: readonly GenreFilter[] = ['All', ...BOOK_GENRES];
  const [searchOpen, setSearchOpen] = useState(() => searchOpenRequest > 0);
  const searchInput = useRef<HTMLInputElement>(null);
  const showSearch = searchOpen || Boolean(searchQuery);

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
              {genre === 'All' ? 'All books' : genre}
            </button>
          ))}
        </nav>
        <MobileGenrePicker selectedGenre={selectedGenre} onSelectGenre={onSelectGenre} />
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
        <SortDropdown label="Sort by" options={SORT_OPTIONS} value={sortBy} onChange={onSortChange} />
      </div>
    </div>
  );
}
