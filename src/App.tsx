import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';
import { BookCard } from './components/BookCard';
import { BookDetailsView } from './components/BookDetailsView';
import { CatalogGrid } from './components/CatalogGrid';
import { EditorialHero } from './components/EditorialHero';
import { FilterBar, type GenreFilter } from './components/FilterBar';
import { Header } from './components/Header';
import { useAuth } from './context/AuthContext';
import { TOP_100_BOOKS } from './data/top100Books';
import { useSmoothScroll } from './hooks/useSmoothScroll';
import { deleteCachedBook } from './services/bookLoader';

const BookReaderModal = lazy(() =>
  import('./components/BookReaderModal').then((m) => ({ default: m.BookReaderModal }))
);
const UploadBookModal = lazy(() =>
  import('./components/UploadBookModal').then((m) => ({ default: m.UploadBookModal }))
);
import {
  mergeLocalAndCloudProfile,
  saveCloudReadingProgress,
  saveCloudSavedBooks,
  toLastReadProgress,
} from './services/userSync';
import type {
  BookEntry,
  LastReadProgress,
  LibrarySection,
  LoadedBook,
  SortOption,
} from './types/book';
import {
  clearBookProgress,
  readLastProgress,
  readProgressMap,
  readSavedBookIds,
  readSiteTheme,
  writeLastProgress,
  writeProgressMap,
  writeSavedBookIds,
  writeSiteTheme,
  type SiteTheme,
} from './utils/readingStorage';
import {
  deleteUploadedBook,
  listUploadedBooks,
  type UploadedBookSummary,
} from './utils/uploadedBooksStorage';

function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’".,:;!?-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function App() {
  const { user, authNotice, clearAuthNotice } = useAuth();

  const [siteTheme, setSiteTheme] = useState<SiteTheme>(() => readSiteTheme());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<GenreFilter>('All');
  const [sortBy, setSortBy] = useState<SortOption>('popular');
  const [activeSection, setActiveSection] = useState<LibrarySection>('library');

  const [detailsBook, setDetailsBook] = useState<BookEntry | null>(null);
  const [readerBook, setReaderBook] = useState<BookEntry | null>(null);
  const [readerInitialSpread, setReaderInitialSpread] = useState(0);
  const [readerPrefetched, setReaderPrefetched] = useState<LoadedBook | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isQuickReadOpen, setIsQuickReadOpen] = useState(false);

  useSmoothScroll({
    isModalOpen: Boolean(readerBook || isUploadOpen || isQuickReadOpen),
  });

  const [lastRead, setLastRead] = useState<LastReadProgress | null>(() => readLastProgress());
  const [progressMap, setProgressMap] = useState<Record<string, LastReadProgress>>(() =>
    readProgressMap()
  );
  const [savedIds, setSavedIds] = useState<number[]>(() => readSavedBookIds());
  const [uploadedBooks, setUploadedBooks] = useState<UploadedBookSummary[]>([]);

  const savedIdsRef = useRef(savedIds);
  savedIdsRef.current = savedIds;
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const syncedUidRef = useRef<string | null>(null);
  const progressDebounceRef = useRef<number | null>(null);

  // Sync HTML .dark class with siteTheme state
  useEffect(() => {
    document.documentElement.classList.toggle('dark', siteTheme === 'dark');
    writeSiteTheme(siteTheme);
  }, [siteTheme]);

  // Restore locally uploaded PDF/TXT editions from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    listUploadedBooks().then((items) => {
      if (!cancelled) {
        setUploadedBooks(items);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Merge local saved books & reading progress into Firestore on Google Sign-In
  useEffect(() => {
    if (!user) {
      syncedUidRef.current = null;
      return;
    }
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;

    let cancelled = false;
    mergeLocalAndCloudProfile(user.uid, savedIdsRef.current, progressMapRef.current)
      .then((merged) => {
        if (cancelled) return;

        setSavedIds(merged.savedBookIds);
        writeSavedBookIds(merged.savedBookIds);

        const nextMap: Record<string, LastReadProgress> = {};
        let newest: LastReadProgress | null = null;
        for (const [key, entry] of Object.entries(merged.readingProgress)) {
          const bookId = Number(key);
          if (Number.isNaN(bookId)) continue;
          const converted = toLastReadProgress(bookId, entry);
          nextMap[key] = converted;
          if (!newest || converted.updatedAt > newest.updatedAt) {
            newest = converted;
          }
        }

        setProgressMap(nextMap);
        writeProgressMap(nextMap);
        if (newest) {
          setLastRead(newest);
          writeLastProgress(newest);
        }
      })
      .catch(() => {
        // Keep working seamlessly with local state if Firestore is offline or rules reject
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    return () => {
      if (progressDebounceRef.current !== null) {
        window.clearTimeout(progressDebounceRef.current);
      }
    };
  }, []);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const featuredBook = useMemo(() => {
    if (lastRead) {
      const uploadedMatch = uploadedBooks.find((item) => item.id === lastRead.bookId)?.book;
      if (uploadedMatch) return uploadedMatch;
      const match = TOP_100_BOOKS.find((b) => b.id === lastRead.bookId);
      if (match) return match;
    }
    return TOP_100_BOOKS[0]!;
  }, [lastRead, uploadedBooks]);

  const filteredUploadedBooks = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchQuery);
    const terms = normalizedQuery ? normalizedQuery.split(' ') : [];

    return uploadedBooks.filter((item) => {
      if (selectedGenre !== 'All' && item.book.genre !== selectedGenre) {
        return false;
      }
      if (terms.length === 0) return true;
      const haystack = normalizeSearchText(
        `${item.book.title} ${item.book.author} ${item.fileName} ${item.kind}`
      );
      return terms.every((term) => haystack.includes(term));
    });
  }, [uploadedBooks, searchQuery, selectedGenre]);

  const filteredBooks = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchQuery);
    const terms = normalizedQuery ? normalizedQuery.split(' ') : [];

    const matching = TOP_100_BOOKS.filter((book) => {
      if (activeSection === 'saved' && !savedSet.has(book.id)) {
        return false;
      }
      if (selectedGenre !== 'All' && book.genre !== selectedGenre) {
        return false;
      }
      if (terms.length === 0) return true;

      const haystack = normalizeSearchText(
        `${book.title} ${book.author} ${book.genre} ${book.year} ${book.summary}`
      );
      return terms.every((term) => haystack.includes(term));
    });

    if (sortBy === 'popular') {
      return matching;
    }

    const sorted = [...matching];
    if (sortBy === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'year') {
      sorted.sort((a, b) => a.year - b.year);
    }
    return sorted;
  }, [searchQuery, selectedGenre, sortBy, activeSection, savedSet]);

  const handleOpenBookDetails = (book: BookEntry) => {
    setDetailsBook(book);
  };

  const handleLaunch3D = (book: BookEntry, prefetched?: LoadedBook | null) => {
    setReaderPrefetched(prefetched ?? null);
    const savedForBook = progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null);
    setReaderInitialSpread(savedForBook ? savedForBook.currentSpread : 0);
    setReaderBook(book);
  };

  const handleOpenUploadedBook = (
    book: BookEntry,
    loaded: LoadedBook,
    summary: UploadedBookSummary
  ) => {
    setUploadedBooks((prev) => [summary, ...prev.filter((item) => item.id !== summary.id)]);
    setReaderPrefetched(loaded);
    setReaderInitialSpread(0);
    setReaderBook(book);
  };

  const handleDeleteUploadedBook = useCallback(async (bookId: number) => {
    await deleteUploadedBook(bookId);
    deleteCachedBook(bookId);
    clearBookProgress(bookId);
    setUploadedBooks((prev) => prev.filter((item) => item.id !== bookId));
    setProgressMap((prev) => {
      if (!(String(bookId) in prev)) return prev;
      const next = { ...prev };
      delete next[String(bookId)];
      return next;
    });
    setLastRead((prev) => (prev?.bookId === bookId ? readLastProgress() : prev));
    setDetailsBook((prev) => (prev?.id === bookId ? null : prev));
    setReaderBook((prev) => (prev?.id === bookId ? null : prev));
  }, []);

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedGenre('All');
    setSortBy('popular');
    setActiveSection('library');
    setDetailsBook(null);
  };

  const handleToggleSave = useCallback(
    (bookId: number) => {
      setSavedIds((prev) => {
        const next = prev.includes(bookId)
          ? prev.filter((id) => id !== bookId)
          : [bookId, ...prev];
        writeSavedBookIds(next);
        if (user) {
          void saveCloudSavedBooks(user.uid, next).catch(() => {});
        }
        return next;
      });
    },
    [user]
  );

  const handleProgressChange = useCallback(
    (progress: LastReadProgress) => {
      setLastRead(progress);
      writeLastProgress(progress);
      setProgressMap((prev) => ({
        ...prev,
        [String(progress.bookId)]: progress,
      }));

      if (user && progress.bookId > 0) {
        if (progressDebounceRef.current !== null) {
          window.clearTimeout(progressDebounceRef.current);
        }
        progressDebounceRef.current = window.setTimeout(() => {
          void saveCloudReadingProgress(user.uid, progress).catch(() => {});
        }, 1500);
      }
    },
    [user]
  );

  const handleJumpToGenres = () => {
    setDetailsBook(null);
    setActiveSection('library');
    window.setTimeout(() => {
      const el = document.getElementById('genre-bar');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const handleToggleSiteTheme = useCallback(
    (event?: MouseEvent<HTMLButtonElement>) => {
      const nextTheme: SiteTheme = siteTheme === 'dark' ? 'light' : 'dark';
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const doc = document as Document & {
        startViewTransition?: (callback: () => void) => { ready: Promise<void> };
      };

      if (!doc.startViewTransition || prefersReducedMotion) {
        setSiteTheme(nextTheme);
        return;
      }

      const rect = event?.currentTarget?.getBoundingClientRect();
      const x =
        rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const y =
        rect && rect.height > 0 ? rect.top + rect.height / 2 : 0;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      const transition = doc.startViewTransition(() => {
        flushSync(() => {
          setSiteTheme(nextTheme);
        });
        document.documentElement.classList.toggle('dark', nextTheme === 'dark');
      });

      void transition.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 550,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      });
    },
    [siteTheme]
  );

  const showHero =
    !detailsBook &&
    activeSection === 'library' &&
    searchQuery.trim() === '' &&
    selectedGenre === 'All';

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[#FAF9F6] text-[#141414] dark:bg-[#121110] dark:text-[#F3F0EA]">
      <Header
        searchQuery={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          if (detailsBook && val.trim().length > 0) {
            setDetailsBook(null);
          }
        }}
        activeSection={activeSection}
        onSelectSection={(section) => {
          setDetailsBook(null);
          setActiveSection(section);
          if (section === 'library') {
            setSelectedGenre('All');
          }
        }}
        onJumpToGenres={handleJumpToGenres}
        onOpenUpload={() => setIsUploadOpen(true)}
        siteTheme={siteTheme}
        onToggleSiteTheme={handleToggleSiteTheme}
      />

      {authNotice && (
        <div className="border-b border-[#EAE7E1] bg-[#FFFFFF] px-5 py-2.5 text-xs text-[#73716C] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#9A958C]">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 sm:px-3">
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={clearAuthNotice}
              aria-label="Dismiss notice"
              className="rounded-full p-1 hover:text-[#141414] dark:hover:text-[#F3F0EA]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {detailsBook ? (
          <BookDetailsView
            book={detailsBook}
            isSaved={savedSet.has(detailsBook.id)}
            savedProgress={
              progressMap[String(detailsBook.id)] ??
              (lastRead?.bookId === detailsBook.id ? lastRead : null)
            }
            onToggleSave={handleToggleSave}
            onDeleteLocal={handleDeleteUploadedBook}
            onOpen3D={handleLaunch3D}
            onQuickReadOpenChange={setIsQuickReadOpen}
            onBack={() => {
              setIsQuickReadOpen(false);
              setDetailsBook(null);
            }}
          />
        ) : (
          <>
            {showHero && (
              <EditorialHero
                featuredBook={featuredBook}
                lastRead={lastRead}
                onOpenBook={handleOpenBookDetails}
              />
            )}

            {activeSection === 'saved' && (
              <div className="mx-auto max-w-7xl border-b border-[#EAE7E1] px-5 pt-10 pb-6 sm:px-8 dark:border-[#2A2825]">
                <p className="text-[11px] font-medium tracking-[0.16em] uppercase text-[#73716C] dark:text-[#9A958C]">
                  Personal Shelf
                </p>
                <h1 className="mt-2 font-display text-4xl font-normal text-[#141414] sm:text-5xl dark:text-[#F3F0EA]">
                  Saved volumes
                </h1>
              </div>
            )}

            {filteredUploadedBooks.length > 0 &&
              (activeSection === 'saved' || selectedGenre === 'All') && (
                <section
                  aria-label="Your uploaded editions"
                  className="mx-auto max-w-7xl border-b border-[#EAE7E1] px-5 py-9 sm:px-8 dark:border-[#2A2825]"
                >
                  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-medium tracking-[0.18em] uppercase text-[#C85A32] dark:text-[#D9774A]">
                        Saved in Browser
                      </p>
                      <h2 className="mt-1 font-display text-2xl font-normal text-[#141414] sm:text-3xl dark:text-[#F3F0EA]">
                        Your Uploaded Editions
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsUploadOpen(true)}
                      className="rounded-full border border-[#EAE7E1] px-3.5 py-1.5 text-xs font-medium text-[#141414] transition-colors hover:border-[#141414] dark:border-[#2A2825] dark:text-[#F3F0EA] dark:hover:border-[#9A958C]"
                    >
                      + Upload PDF / TXT
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-4 xl:grid-cols-5 xl:gap-x-8 xl:gap-y-12">
                    {filteredUploadedBooks.map((item) => {
                      const prog = progressMap[String(item.id)];
                      const progressLabel =
                        prog && prog.currentPage > 1
                          ? `Page ${prog.currentPage} of ${prog.totalPages}`
                          : undefined;
                      return (
                        <BookCard
                          key={item.id}
                          book={item.book}
                          badge={item.kind.toUpperCase()}
                          progressLabel={progressLabel}
                          onSelect={handleOpenBookDetails}
                          onRemove={(id) => {
                            void handleDeleteUploadedBook(id);
                          }}
                        />
                      );
                    })}
                  </div>
                </section>
              )}

            {!(
              activeSection === 'saved' &&
              filteredBooks.length === 0 &&
              filteredUploadedBooks.length > 0
            ) && (
              <>
                <FilterBar
                  selectedGenre={selectedGenre}
                  onSelectGenre={setSelectedGenre}
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                />

                <CatalogGrid
                  books={filteredBooks}
                  emptyHeading={
                    activeSection === 'saved'
                      ? 'Your reading list is empty'
                      : 'No matching editions found'
                  }
                  emptyBody={
                    activeSection === 'saved'
                      ? 'Open any book details page and select Save to Library, or upload a PDF/TXT to keep it here.'
                      : 'Try adjusting your search or return to the full library.'
                  }
                  onSelectBook={handleOpenBookDetails}
                  onResetFilters={handleResetFilters}
                />
              </>
            )}
          </>
        )}
      </main>

      <footer className="border-t border-[#EAE7E1] bg-[#FAF9F6] py-8 dark:border-[#2A2825] dark:bg-[#121110]">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-5 text-xs text-[#73716C] sm:flex-row sm:px-8 dark:text-[#9A958C]">
          <span>
            <span className="font-display text-base text-[#141414] dark:text-[#F3F0EA]">
              Voluma<span className="text-[#C85A32] dark:text-[#D9774A]">.</span>
            </span>{' '}
            &mdash; Public Domain 3D Literary Archive
          </span>
          <span>Texts streamed via Gutendex &amp; Project Gutenberg</span>
        </div>
      </footer>

      {readerBook && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#DDD6CA] text-sm text-[#141414]">
              Opening 3D reader…
            </div>
          }
        >
          <BookReaderModal
            book={readerBook}
            initialLoadedBook={readerPrefetched}
            initialSpread={readerInitialSpread}
            isSaved={savedSet.has(readerBook.id)}
            onToggleSave={handleToggleSave}
            onProgressChange={handleProgressChange}
            onClose={() => {
              setReaderBook(null);
              setReaderPrefetched(null);
            }}
          />
        </Suspense>
      )}

      {isUploadOpen && (
        <Suspense fallback={null}>
          <UploadBookModal
            isOpen={isUploadOpen}
            onClose={() => setIsUploadOpen(false)}
            onLoaded={handleOpenUploadedBook}
          />
        </Suspense>
      )}
    </div>
  );
}
