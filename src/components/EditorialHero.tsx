import { useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Box, Info, Star } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BookEntry, LastReadProgress } from '../types/book';
import { EditorialCover } from './EditorialCover';

interface EditorialHeroProps {
  spotlightBooks: readonly BookEntry[];
  lastRead: LastReadProgress | null;
  onOpenBook?: (book: BookEntry) => void;
}

const ARCHIVAL_QUOTES: Readonly<Record<number, string>> = {
  64317: '“So we beat on, boats against the current, borne back ceaselessly into the past.”',
  1342: '“It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.”',
  84: '“Beware; for I am fearless, and therefore powerful.”',
  11: '“Why, sometimes I’ve believed as many as six impossible things before breakfast.”',
  2701: '“Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse...”',
};

export function EditorialHero({
  spotlightBooks,
  lastRead,
  onOpenBook,
}: EditorialHeroProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedCovers, setFailedCovers] = useState<Record<number, boolean>>({});

  const safeBooks = spotlightBooks.length > 0 ? spotlightBooks : [];
  const currentIndex = safeBooks.length > 0 ? activeIndex % safeBooks.length : 0;
  const activeBook = safeBooks[currentIndex];
  if (!activeBook) return null;

  const isContinuing = lastRead !== null && lastRead.bookId === activeBook.id;
  const yearLabel =
    activeBook.year < 0 ? `${Math.abs(activeBook.year)} BCE` : String(activeBook.year);
  const quoteText = ARCHIVAL_QUOTES[activeBook.id] ?? activeBook.summary;
  const showImage = Boolean(activeBook.coverUrl) && !failedCovers[activeBook.id];

  const handleStep = (dir: -1 | 1) => {
    if (safeBooks.length <= 1) return;
    setActiveIndex((prev) => (prev + dir + safeBooks.length) % safeBooks.length);
  };

  return (
    <section aria-label="Featured volume" className="mb-12 w-full">
      <div className="grid grid-cols-1 overflow-hidden rounded-2xl bg-white shadow-[0_16px_40px_-12px_rgba(28,25,23,0.07)] xl:grid-cols-12 dark:bg-[#1c1a17] dark:shadow-[0_20px_48px_-14px_rgba(0,0,0,0.5)]">
        {/* Left Column: Editorial Curation Details */}
        <div className="relative z-10 flex flex-col justify-between bg-white p-7 md:p-11 xl:col-span-7 dark:bg-[#1c1a17]">
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ffca98]/45 px-3 py-1 text-[10px] font-bold tracking-widest uppercase text-[#623f18] dark:bg-[#7d562d]/45 dark:text-[#ffdcbd]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#7d562d] dark:bg-[#f0bd8b]" />
                {isContinuing ? 'Continue Reading' : 'Volume of the Month'}
              </span>
              <span className="text-[11px] font-semibold tracking-wide text-[#7e7570] dark:text-[#a19589]">
                {isContinuing && lastRead
                  ? `Page ${lastRead.currentPage} of ${lastRead.totalPages}`
                  : `Archival Selection #${String(currentIndex + 1).padStart(2, '0')}`}
              </span>
            </div>

            <h1 className="font-editorial mb-2 text-3xl leading-[1.08] font-semibold tracking-tight text-[#1c1c18] sm:text-[44px] md:text-[52px] md:leading-[1.06] dark:text-[#f4efe6]">
              {activeBook.title}
            </h1>

            <p className="mb-6 text-[13px] font-semibold tracking-wide text-[#7d562d] dark:text-[#f0bd8b]">
              {activeBook.author}{' '}
              <span className="font-normal text-[#d0c4be] dark:text-[#473f36]">·</span>{' '}
              Original {yearLabel} Edition
            </p>

            <div className="mb-8 max-w-xl border-l-2 border-[#ffca98] pl-4 dark:border-[#7d562d]">
              <p className="font-editorial text-base leading-relaxed italic text-[#4d4540] sm:text-[17px] dark:text-[#d8cfc3]">
                {quoteText}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[#7e7570] dark:text-[#a19589]">
                Presented in high-fidelity 3D volume view with digitized cloth cover, realistic
                page curvature, and justified archival typography.
              </p>
            </div>
          </div>

          {/* Action Row & Metadata */}
          <div className="flex flex-wrap items-center gap-3 pt-2 sm:gap-4">
            <Link
              to={`/read/${activeBook.id}?page=${
                isContinuing && lastRead ? Math.max(1, lastRead.currentPage) : 1
              }`}
              onClick={() => onOpenBook?.(activeBook)}
              className="group inline-flex items-center gap-2.5 rounded-full bg-[#1c1c18] px-6 py-3 text-[12px] font-semibold tracking-wider uppercase text-[#fdf9f3] shadow-[0_4px_16px_rgba(28,25,23,0.2)] transition-all hover:-translate-y-0.5 hover:bg-[#2e2a27] hover:shadow-[0_6px_22px_rgba(28,25,23,0.28)] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
            >
              <Box className="h-[17px] w-[17px] text-[#ffdcbd] transition-transform group-hover:rotate-12 dark:text-[#7d562d]" />
              <span>Open in 3D Room</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </Link>

            <Link
              to={`/book/${activeBook.id}`}
              onClick={() => onOpenBook?.(activeBook)}
              className="inline-flex items-center gap-2 rounded-full bg-[#f7f3ed] px-5 py-3 text-[13px] font-semibold text-[#1c1c18] transition-colors hover:bg-[#f1ede7] dark:bg-[#28241f] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
            >
              <Info className="h-4 w-4 text-[#7e7570] dark:text-[#a19589]" />
              <span>Curator&apos;s Notes</span>
            </Link>

            <div className="ml-auto hidden items-center gap-2 text-[11px] font-semibold text-[#7e7570] sm:flex dark:text-[#a19589]">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#f1ede7] px-2.5 py-1 text-[#1c1c18] dark:bg-[#28241f] dark:text-[#f4efe6]">
                <BadgeCheck className="h-3.5 w-3.5 text-[#7d562d] dark:text-[#f0bd8b]" />
                Public Domain
              </span>
              <span>· {activeBook.genre}</span>
            </div>
          </div>
        </div>

        {/* Right Column: Tactile Showcase Canvas (Warm Sand) */}
        <div className="relative flex flex-col items-center justify-center overflow-hidden bg-[#ffdcbd]/35 p-7 md:p-10 xl:col-span-5 dark:bg-[#7d562d]/15">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#ffca98]/45 blur-3xl dark:bg-[#7d562d]/25"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-20 -left-20 h-64 w-64 rounded-full bg-white/55 blur-2xl dark:bg-[#141210]/40"
          />

          <Link
            to={`/book/${activeBook.id}`}
            onClick={() => onOpenBook?.(activeBook)}
            className="relative w-full max-w-sm rounded-xl bg-white p-5 shadow-[0_24px_48px_-12px_rgba(77,45,15,0.18)] transition-transform duration-500 hover:scale-[1.02] sm:p-6 dark:bg-[#221f1b] dark:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.6)]"
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="rounded bg-[#f1ede7] px-2 py-0.5 text-[9px] font-bold tracking-wider uppercase text-[#4d4540] dark:bg-[#28241f] dark:text-[#d8cfc3]">
                3D Digitized
              </span>
              <div className="flex items-center gap-1 text-[11px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                <Star className="h-3.5 w-3.5 fill-[#7d562d] text-[#7d562d] dark:fill-[#f0bd8b] dark:text-[#f0bd8b]" />
                <span>4.94</span>
              </div>
            </div>

            {/* Book Cover Stage */}
            <div className="relative mb-5 flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-[#f7f3ed] p-4 dark:bg-[#141210]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-60"
                style={{
                  background: `radial-gradient(circle at 50% 45%, ${activeBook.accentColor}26, transparent 70%)`,
                }}
              />
              <div className="relative aspect-[2/3] h-full overflow-hidden rounded-r-sm rounded-l-[1px] shadow-[0_14px_28px_-6px_rgba(28,25,23,0.42)]">
                {showImage ? (
                  <img
                    src={activeBook.coverUrl}
                    alt={`${activeBook.title} cover`}
                    onLoad={(e) => {
                      if (e.currentTarget.naturalWidth <= 10) {
                        setFailedCovers((p) => ({ ...p, [activeBook.id]: true }));
                      }
                    }}
                    onError={() => setFailedCovers((p) => ({ ...p, [activeBook.id]: true }))}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <EditorialCover book={activeBook} compact />
                )}
                <div className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/30 via-white/10 to-transparent" />
              </div>
            </div>

            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="font-editorial truncate text-[18px] font-semibold leading-tight text-[#1c1c18] dark:text-[#f4efe6]">
                  {activeBook.title}
                </p>
                <p className="mt-0.5 truncate text-xs text-[#4d4540] dark:text-[#b5aba0]">
                  {activeBook.author} · {yearLabel}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                  Access
                </span>
                <span className="font-editorial text-[18px] font-bold text-[#1c1c18] dark:text-[#f4efe6]">
                  Free
                </span>
              </div>
            </div>
          </Link>

          {/* Carousel Controls */}
          {safeBooks.length > 1 && (
            <div className="mt-5 flex w-full max-w-sm items-center justify-between pt-2">
              <div className="flex items-center gap-1.5">
                {safeBooks.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-label={`Show ${b.title}`}
                    onClick={() => setActiveIndex(idx)}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === currentIndex
                        ? 'w-6 bg-[#7d562d] dark:bg-[#f0bd8b]'
                        : 'w-1.5 bg-[#d0c4be] hover:bg-[#7e7570] dark:bg-[#473f36]'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleStep(-1)}
                  title="Previous volume"
                  aria-label="Previous featured volume"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#1c1c18] shadow-xs transition-all hover:scale-105 hover:bg-[#ebe8e2] dark:bg-[#221f1b] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleStep(1)}
                  title="Next volume"
                  aria-label="Next featured volume"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#1c1c18] shadow-xs transition-all hover:scale-105 hover:bg-[#ebe8e2] dark:bg-[#221f1b] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
                >
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
