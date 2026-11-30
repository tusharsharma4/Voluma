import { ChevronDown } from 'lucide-react';
import { BOOK_GENRES, type BookGenre, type SortOption } from '../types/book';

export type GenreFilter = 'All' | BookGenre;

interface FilterBarProps {
  selectedGenre: GenreFilter;
  onSelectGenre: (genre: GenreFilter) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
}

export function FilterBar({
  selectedGenre,
  onSelectGenre,
  sortBy,
  onSortChange,
}: FilterBarProps) {
  const genres: readonly GenreFilter[] = ['All', ...BOOK_GENRES];

  return (
    <div id="genre-bar" className="mx-auto max-w-7xl px-4 pt-6 pb-2 sm:px-8 sm:pt-8">
      <div className="flex flex-col gap-3.5 border-b border-[#EAE7E1] pb-4 sm:gap-4 sm:pb-5 md:flex-row md:items-center md:justify-between dark:border-[#2A2825]">
        {/* Minimal Scandinavian Category Chips */}
        <nav
          aria-label="Filter by genre"
          className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-0.5 whitespace-nowrap sm:mx-0 sm:px-0"
        >
          {genres.map((genre) => {
            const active = selectedGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() => onSelectGenre(genre)}
                className={`shrink-0 rounded-sm px-3.5 py-1.5 text-xs font-medium tracking-tight whitespace-nowrap ${
                  active
                    ? 'bg-[#141414] text-white dark:bg-[#F3F0EA] dark:text-[#121110]'
                    : 'bg-[#F2F0EB] text-[#141414] hover:bg-[#E7E4DC] dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:hover:bg-[#262421]'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </nav>

        {/* Minimal Text-Only Sort Selector */}
        <div className="relative flex shrink-0 items-center self-end md:self-auto">
          <label
            htmlFor="catalog-sort"
            className="mr-2 text-[11px] font-medium tracking-[0.12em] uppercase text-[#73716C] dark:text-[#9A958C]"
          >
            Sort by
          </label>
          <div className="relative flex items-center">
            <select
              id="catalog-sort"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="cursor-pointer appearance-none bg-transparent py-1 pr-5 text-xs font-medium text-[#141414] focus:outline-none dark:bg-[#121110] dark:text-[#F3F0EA]"
            >
              <option value="popular">Most Popular</option>
              <option value="title">Title A–Z</option>
              <option value="year">Year</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-0 h-3.5 w-3.5 text-[#73716C] dark:text-[#9A958C]" />
          </div>
        </div>
      </div>
    </div>
  );
}
