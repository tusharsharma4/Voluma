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
    <div id="genre-bar" className="pb-2">
      <div className="flex flex-col gap-3.5 border-b border-[#d0c4be]/40 pb-4 sm:gap-4 sm:pb-5 md:flex-row md:items-center md:justify-between dark:border-[#322d27]">
        <nav
          aria-label="Filter by genre"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto rounded-full bg-[#f1ede7] p-1 whitespace-nowrap dark:bg-[#28241f]"
        >
          {genres.map((genre) => {
            const active = selectedGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectGenre(genre)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-tight whitespace-nowrap transition-all ${active
                  ? 'bg-white text-[#1c1c18] shadow-[0_1px_3px_rgba(28,25,23,0.08)] dark:bg-[#1c1a17] dark:text-[#f4efe6]'
                  : 'text-[#4d4540] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]'
                  }`}
              >
                {genre}
              </button>
            );
          })}
        </nav>

        <div className="relative flex shrink-0 items-center self-end md:self-auto">
          <label
            htmlFor="catalog-sort"
            className="mr-2 text-[11px] font-semibold tracking-[0.12em] uppercase text-[#7e7570] dark:text-[#a19589]"
          >
            Sort by
          </label>
          <div className="relative flex items-center rounded-full border border-[#d0c4be]/50 bg-white px-3 py-1.5 dark:border-[#322d27] dark:bg-[#1c1a17]">
            <select
              id="catalog-sort"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="cursor-pointer appearance-none bg-transparent pr-5 text-xs font-semibold text-[#1c1c18] focus:outline-none dark:bg-[#1c1a17] dark:text-[#f4efe6]"
            >
              <option value="popular">Most Popular</option>
              <option value="title">Title A–Z</option>
              <option value="year">Year</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[#7e7570] dark:text-[#a19589]" />
          </div>
        </div>
      </div>
    </div>
  );
}
