import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, BookOpen, Trash2, X } from 'lucide-react';
import { getCachedBook, loadBookPages } from '../services/bookLoader';
import type { BookEntry, LastReadProgress, LoadedBook } from '../types/book';
import { EditorialCover } from './EditorialCover';

interface BookDetailsViewProps {
  book: BookEntry;
  isSaved: boolean;
  savedProgress: LastReadProgress | null;
  onToggleSave: (bookId: number) => void;
  onDeleteLocal?: (bookId: number) => void;
  onOpen3D: (book: BookEntry, prefetched?: LoadedBook | null) => void;
  onQuickReadOpenChange?: (open: boolean) => void;
  onBack: () => void;
}

export function BookDetailsView({
  book,
  isSaved,
  savedProgress,
  onToggleSave,
  onDeleteLocal,
  onOpen3D,
  onQuickReadOpenChange,
  onBack,
}: BookDetailsViewProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [prefetchedBook, setPrefetchedBook] = useState<LoadedBook | null>(
    () => getCachedBook(book.id) ?? null
  );
  const [isQuickReadOpen, setIsQuickReadOpen] = useState(false);
  const [quickReadError, setQuickReadError] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setImgFailed(false);
    setIsQuickReadOpen(false);
    setQuickReadError(null);

    const cached = getCachedBook(book.id);
    if (cached) {
      setPrefetchedBook(cached);
      return;
    }

    setPrefetchedBook(null);
    const controller = new AbortController();
    loadBookPages(book, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) {
          setPrefetchedBook(loaded);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setQuickReadError(
            err instanceof Error ? err.message : 'Unable to load full manuscript.'
          );
        }
      });

    return () => controller.abort();
  }, [book]);

  useEffect(() => {
    onQuickReadOpenChange?.(isQuickReadOpen);
    return () => {
      onQuickReadOpenChange?.(false);
    };
  }, [isQuickReadOpen, onQuickReadOpenChange]);

  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);
  const showImage = Boolean(book.coverUrl) && !imgFailed;
  const isResuming = savedProgress !== null && savedProgress.currentPage > 1;

  const isLocalUpload = book.id < 0;
  const isPdfUpload = prefetchedBook?.source === 'pdf';
  const lengthLabel = prefetchedBook
    ? isPdfUpload
      ? `${prefetchedBook.pages.length} PDF pages`
      : `${prefetchedBook.pages.length} pages (~${prefetchedBook.totalWords.toLocaleString()} words)`
    : 'Loading full length…';

  return (
    <section
      aria-label={`Details for ${book.title}`}
      className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 lg:py-12"
    >
      {/* Top Back Navigation */}
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs font-medium tracking-wide text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Back to Library</span>
      </button>

      <div className="mt-6 grid grid-cols-1 items-start gap-8 sm:mt-8 md:grid-cols-12 md:gap-10 lg:gap-16">
        {/* Left Column: Physical Book Cover */}
        <div className="flex justify-center md:col-span-5 md:justify-start">
          <div
            className="relative aspect-[2/3] w-52 max-w-[220px] overflow-hidden rounded-r-[4px] rounded-l-[1px] bg-[#F4F1EA] sm:w-64 sm:max-w-[260px] md:w-full md:max-w-[300px] dark:bg-[#1C1B19]"
            style={{
              boxShadow: '0 24px 44px -14px rgba(0, 0, 0, 0.32)',
            }}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3.5 bg-gradient-to-r from-black/22 via-black/6 to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-3 z-10 w-px bg-white/45"
            />

            {showImage ? (
              <img
                src={book.coverUrl}
                alt={`${book.title} by ${book.author} book cover`}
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
              <EditorialCover book={book} />
            )}
          </div>
        </div>

        {/* Right Column: Editorial Metadata & CTAs */}
        <div className="md:col-span-7">
          <p className="text-[11px] font-medium tracking-[0.18em] uppercase text-[#73716C] dark:text-[#9A958C]">
            {book.genre} &bull; {yearLabel}
          </p>

          <h1 className="mt-3 font-display text-3xl leading-[1.06] font-normal tracking-tight text-[#141414] sm:text-4xl lg:text-5xl dark:text-[#F3F0EA]">
            {book.title}
          </h1>

          <p className="mt-3 font-editorial text-xl italic text-[#73716C] dark:text-[#9A958C]">
            by {book.author}
          </p>

          {/* Clean Hairline Metadata Grid */}
          <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-[#EAE7E1] py-5 sm:grid-cols-3 dark:border-[#2A2825]">
            <div>
              <dt className="text-[10px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                Author
              </dt>
              <dd className="mt-1 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                {book.author}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                First Published
              </dt>
              <dd className="mt-1 text-sm font-medium tabular-nums text-[#141414] dark:text-[#F3F0EA]">
                {yearLabel}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                Genre
              </dt>
              <dd className="mt-1 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                {book.genre}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                Language
              </dt>
              <dd className="mt-1 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                English
              </dd>
            </div>
            <div className="col-span-2 sm:col-span-2">
              <dt className="text-[10px] font-medium tracking-[0.14em] uppercase text-[#73716C] dark:text-[#9A958C]">
                Estimated Length
              </dt>
              <dd className="mt-1 text-sm font-medium tabular-nums text-[#141414] dark:text-[#F3F0EA]">
                {lengthLabel}
              </dd>
            </div>
          </dl>

          {/* Synopsis */}
          <div className="mt-7">
            <h2 className="text-[11px] font-medium tracking-[0.16em] uppercase text-[#73716C] dark:text-[#9A958C]">
              Synopsis
            </h2>
            <p className="mt-2.5 max-w-2xl font-editorial text-lg leading-relaxed text-[#2C2A27] dark:text-[#D9D4CB]">
              {book.summary}
            </p>
          </div>

          {isResuming && (
            <p className="mt-5 text-xs font-medium text-[#C85A32] dark:text-[#D9774A]">
              Continue reading &middot; Page {savedProgress.currentPage} of {savedProgress.totalPages}
            </p>
          )}

          {/* Action Buttons */}
          <div className="mt-7 flex flex-wrap items-center gap-3.5">
            <button
              type="button"
              onClick={() => onOpen3D(book, prefetchedBook)}
              className="inline-flex items-center gap-2 rounded-full bg-[#141414] px-7 py-3.5 text-xs font-medium tracking-wide text-white transition-colors hover:bg-[#2B2B2B] dark:bg-[#F3F0EA] dark:text-[#121110] dark:hover:bg-white"
            >
              <span>{isResuming ? 'Continue in 3D' : 'Open in 3D'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>

            {!isLocalUpload ? (
              <button
                type="button"
                onClick={() => onToggleSave(book.id)}
                aria-pressed={isSaved}
                className={`inline-flex items-center gap-2 rounded-full border px-5 py-3 text-xs font-medium transition-colors ${
                  isSaved
                    ? 'border-[#C85A32] bg-[#C85A32]/10 text-[#9C3E1D] dark:border-[#D9774A] dark:bg-[#D9774A]/15 dark:text-[#F2A683]'
                    : 'border-[#EAE7E1] bg-white text-[#141414] hover:border-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:hover:border-[#9A958C]'
                }`}
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${
                    isSaved ? 'fill-current text-[#C85A32] dark:text-[#D9774A]' : ''
                  }`}
                />
                <span>{isSaved ? 'Saved to Library' : 'Save to Library'}</span>
              </button>
            ) : (
              onDeleteLocal && (
                <button
                  type="button"
                  onClick={() => onDeleteLocal(book.id)}
                  className="inline-flex items-center gap-2 rounded-full border border-[#EAE7E1] bg-white px-5 py-3 text-xs font-medium text-[#73716C] transition-colors hover:border-[#9C3E1D] hover:text-[#9C3E1D] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#9A958C] dark:hover:border-[#F2A683] dark:hover:text-[#F2A683]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove from Browser</span>
                </button>
              )
            )}

            {!isPdfUpload && (
              <button
                type="button"
                onClick={() => setIsQuickReadOpen(true)}
                className="inline-flex items-center gap-2 rounded-full border border-[#EAE7E1] bg-transparent px-5 py-3 text-xs font-medium text-[#73716C] transition-colors hover:border-[#141414] hover:text-[#141414] dark:border-[#2A2825] dark:text-[#9A958C] dark:hover:border-[#F3F0EA] dark:hover:text-[#F3F0EA]"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Quick 2D Read</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Optional Clean 2D Editorial Reading Drawer */}
      {isQuickReadOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#141414]/40 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Quick 2D Read: ${book.title}`}
          onClick={() => setIsQuickReadOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col border-l border-[#EAE7E1] bg-[#FAF9F6] shadow-2xl dark:border-[#2A2825] dark:bg-[#121110]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAE7E1] px-6 py-4 dark:border-[#2A2825]">
              <div className="min-w-0 pr-4">
                <h3 className="truncate font-display text-2xl text-[#141414] dark:text-[#F3F0EA]">
                  {book.title}
                </h3>
                <p className="text-xs text-[#73716C] dark:text-[#9A958C]">{book.author}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsQuickReadOpen(false)}
                aria-label="Close 2D reader"
                className="rounded-full p-2 text-[#73716C] transition-colors hover:bg-[#EAE7E1] hover:text-[#141414] dark:text-[#9A958C] dark:hover:bg-[#1C1B19] dark:hover:text-[#F3F0EA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div data-lenis-prevent className="flex-1 overflow-y-auto px-5 py-6 sm:px-10 sm:py-8">
              {prefetchedBook ? (
                <div className="space-y-10">
                  {prefetchedBook.pages
                    .filter((p) => p.kind === 'body')
                    .map((page) => (
                      <article
                        key={page.pageNumber}
                        className="border-b border-[#EAE7E1] pb-8 dark:border-[#2A2825]"
                      >
                        {page.chapterTitle && (
                          <p className="mb-3 text-[11px] font-medium tracking-[0.14em] uppercase text-[#C85A32] dark:text-[#D9774A]">
                            {page.chapterTitle}
                          </p>
                        )}
                        {page.illustrationUrl ? (
                          <figure className="my-4 flex flex-col items-center">
                            <img
                              src={page.illustrationUrl}
                              alt={page.illustrationCaption || `${book.title} illustration`}
                              loading="lazy"
                              className="max-h-[420px] w-auto rounded-lg border border-[#EAE7E1] object-contain dark:border-[#2A2825] dark:bg-[#EAE5DA] dark:p-2"
                            />
                            {page.illustrationCaption && (
                              <figcaption className="mt-3 text-center font-serif text-sm italic text-[#73716C] dark:text-[#9A958C]">
                                {page.illustrationCaption}
                              </figcaption>
                            )}
                          </figure>
                        ) : (
                          <div className="space-y-4 text-justify font-serif text-[16px] leading-[1.75] text-[#141414] dark:text-[#E5E0D7]">
                            {page.text.split(/\n\s*\n+/).map((para, idx) => (
                              <p key={idx}>{para}</p>
                            ))}
                          </div>
                        )}
                        <p className="mt-4 text-right text-[11px] tabular-nums text-[#73716C] dark:text-[#9A958C]">
                          Page {page.pageNumber}
                        </p>
                      </article>
                    ))}
                </div>
              ) : quickReadError ? (
                <p className="text-sm text-[#9C3E1D] dark:text-[#F2A683]">{quickReadError}</p>
              ) : (
                <p className="text-sm text-[#73716C] dark:text-[#9A958C]">Loading full text…</p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
