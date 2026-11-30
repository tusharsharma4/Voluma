import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { BookEntry, LastReadProgress } from '../types/book';
import { EditorialCover } from './EditorialCover';

interface EditorialHeroProps {
  featuredBook: BookEntry;
  lastRead: LastReadProgress | null;
  onOpenBook?: (book: BookEntry) => void;
}

export function EditorialHero({
  featuredBook,
  lastRead,
  onOpenBook,
}: EditorialHeroProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [loadedId, setLoadedId] = useState<number>(featuredBook.id);

  if (loadedId !== featuredBook.id) {
    setLoadedId(featuredBook.id);
    setImgFailed(false);
  }

  const isContinuing = lastRead !== null && lastRead.bookId === featuredBook.id;
  const yearLabel =
    featuredBook.year < 0 ? `${Math.abs(featuredBook.year)} BCE` : String(featuredBook.year);
  const showImage = Boolean(featuredBook.coverUrl) && !imgFailed;

  const progressRatio =
    isContinuing && lastRead.totalPages > 0
      ? Math.min(100, Math.round((lastRead.currentPage / lastRead.totalPages) * 100))
      : 0;

  return (
    <section
      aria-label="Featured volume"
      className="mx-auto max-w-7xl border-b border-[#EAE7E1] px-4 py-10 sm:px-8 lg:py-16 dark:border-[#2A2825]"
    >
      <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Editorial Column */}
        <div className="lg:col-span-7">
          <p className="text-[11px] font-medium tracking-[0.18em] uppercase text-[#73716C] dark:text-[#9A958C]">
            {isContinuing ? (
              <span className="text-[#C85A32] dark:text-[#D9774A]">
                Continue reading &middot; Page {lastRead.currentPage} of {lastRead.totalPages}
              </span>
            ) : (
              'Featured Classic'
            )}
          </p>

          <h1 className="mt-3 font-display text-4xl leading-[1.04] font-normal tracking-tight text-[#141414] sm:text-5xl lg:text-[64px] dark:text-[#F3F0EA]">
            {isContinuing ? 'Continue reading.' : 'Step inside the page.'}
          </h1>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#73716C] sm:text-base dark:text-[#9A958C]">
            {featuredBook.summary}
          </p>

          {isContinuing && (
            <div className="mt-5 max-w-xs">
              <div className="flex items-center justify-between text-xs text-[#73716C] dark:text-[#9A958C]">
                <span>
                  Page <span className="font-medium text-[#C85A32] dark:text-[#D9774A]">{lastRead.currentPage}</span> of{' '}
                  {lastRead.totalPages}
                </span>
                <span className="tabular-nums">{progressRatio}%</span>
              </div>
              <div className="mt-1.5 h-0.5 w-full bg-[#EAE7E1] dark:bg-[#2A2825]">
                <div
                  className="h-full bg-[#C85A32] transition-all dark:bg-[#D9774A]"
                  style={{ width: `${Math.max(4, progressRatio)}%` }}
                />
              </div>
            </div>
          )}

          <div className="mt-7 flex flex-wrap items-center gap-4 sm:gap-5">
            <Link
              to={`/book/${featuredBook.id}`}
              onClick={() => onOpenBook?.(featuredBook)}
              className="inline-flex items-center gap-2 rounded-full bg-[#141414] px-6 py-3 text-xs font-medium tracking-wide text-white hover:bg-[#2D2D2D] dark:bg-[#F3F0EA] dark:text-[#121110] dark:hover:bg-white"
            >
              <span>Open in 3D</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>

            <span className="text-xs text-[#73716C] dark:text-[#9A958C]">
              100 public-domain editions
            </span>
          </div>
        </div>

        {/* Right Featured Book Showcase */}
        <div className="lg:col-span-5">
          <Link
            to={`/book/${featuredBook.id}`}
            onClick={() => onOpenBook?.(featuredBook)}
            className="group mx-auto flex flex-col items-center gap-5 text-center focus:outline-none sm:mx-0 sm:flex-row sm:items-center sm:gap-8 sm:text-left lg:justify-end"
          >
            <div
              className="relative aspect-[2/3] w-44 max-w-[220px] shrink-0 overflow-hidden rounded-r-[3px] rounded-l-[1px] bg-[#F4F1EA] transition-transform duration-300 ease-out group-hover:-translate-y-1.5 sm:w-44 dark:bg-[#1C1B19]"
              style={{
                boxShadow: '0 22px 36px -12px rgba(0, 0, 0, 0.34)',
              }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-black/20 via-black/5 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-2.5 z-10 w-px bg-white/40"
              />

              {showImage ? (
                <img
                  src={featuredBook.coverUrl}
                  alt={`${featuredBook.title} by ${featuredBook.author} book cover`}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth <= 10 || img.naturalHeight <= 10) {
                      setImgFailed(true);
                    }
                  }}
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <EditorialCover book={featuredBook} />
              )}
            </div>

            <div className="min-w-0 max-w-[230px]">
              <p className="text-[11px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                {featuredBook.genre}
              </p>
              <h2 className="mt-2 font-display text-2xl leading-tight font-normal text-[#141414] group-hover:text-[#C85A32] sm:text-3xl dark:text-[#F3F0EA] dark:group-hover:text-[#D9774A]">
                {featuredBook.title}
              </h2>
              <p className="mt-1.5 text-sm text-[#73716C] dark:text-[#9A958C]">
                {featuredBook.author}
              </p>
              <p className="mt-4 border-t border-[#EAE7E1] pt-3 text-xs tabular-nums text-[#73716C] dark:border-[#2A2825] dark:text-[#9A958C]">
                {yearLabel} &bull;{' '}
                {isContinuing
                  ? `Page ${lastRead.currentPage} of ${lastRead.totalPages}`
                  : 'Full 3D Edition'}
              </p>
            </div>
          </Link>
        </div>
      </div>
    </section>
  );
}
