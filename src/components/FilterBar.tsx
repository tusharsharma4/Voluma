import { useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { BOOK_GENRES, type BookGenre, type SortOption } from '../types/book';

export type GenreFilter = 'All' | BookGenre;

interface FilterBarProps {
  selectedGenre: GenreFilter;
  onSelectGenre: (genre: GenreFilter) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  count: number;
}

export function FilterBar({
  selectedGenre, onSelectGenre, sortBy, onSortChange, searchQuery, onSearchChange, count,
}: FilterBarProps) {
  const genres: readonly GenreFilter[] = ['All', ...BOOK_GENRES];
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const showSearch = searchOpen || Boolean(searchQuery);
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
        <button
          type="button"
          className="text-button search-toggle"
          aria-expanded={showSearch}
          aria-controls="catalog-search"
          onClick={() => {
            setSearchOpen(true);
            window.requestAnimationFrame(() => searchInput.current?.focus());
          }}
        >
          <Search size={16} /> Search the shelves
        </button>
      </div>
      <div id="catalog-search" className={`search-row ${showSearch ? 'visible' : ''}`}>
        <label className="search-field">
          <Search size={17} aria-hidden="true" />
          <input type="search" ref={searchInput} aria-label="Search the shelves" placeholder="Search by title, author, or genre" value={searchQuery} onChange={(event) => onSearchChange(event.target.value)} />
        </label>
        <button type="button" className="icon-button" aria-label={searchQuery ? 'Clear catalog search' : 'Close catalog search'} onClick={() => {
          if (searchQuery) { onSearchChange(''); searchInput.current?.focus(); } else setSearchOpen(false);
        }}><X size={17} /></button>
      </div>
      <div className="catalog-meta">
        <label className="voluma-catalog-sort">
          <span>Sort by</span>
          <select value={sortBy} onChange={(event) => onSortChange(event.target.value as SortOption)}>
            <option value="popular">Most Popular</option>
            <option value="title">Title A–Z</option>
            <option value="year">Year</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </div>
    </div>
  );
}
