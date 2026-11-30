import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { X } from 'lucide-react';
import { BookCard } from './components/BookCard';
import { BookDetailsView } from './components/BookDetailsView';
import { CatalogGrid } from './components/CatalogGrid';
import { EditorialHero } from './components/EditorialHero';
import { FilterBar, type GenreFilter } from './components/FilterBar';
import { Header } from './components/Header';
import { useAuth } from './context/AuthContext';
import { TOP_100_BOOKS } from './data/top100Books';
import { getSiteBaseUrl, useSEO } from './hooks/useSEO';
import { useSmoothScroll } from './hooks/useSmoothScroll';
import { AboutPage, PrivacyPage, TermsPage } from './pages/InfoPages';
import { deleteCachedBook, setCachedBook } from './services/bookLoader';
import {
  mergeLocalAndCloudProfile,
  saveCloudReadingProgress,
  saveCloudSavedBooks,
  toLastReadProgress,
} from './services/userSync';
import {
  BOOK_GENRES,
  type BookEntry,
  type BookGenre,
  type LastReadProgress,
  type LibrarySection,
  type LoadedBook,
  type SortOption,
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

const BookReaderModal = lazy(() =>
  import('./components/BookReaderModal').then((m) => ({ default: m.BookReaderModal }))
);
const UploadBookModal = lazy(() =>
  import('./components/UploadBookModal').then((m) => ({ default: m.UploadBookModal }))
);

function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’".,:;!?-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pageToSpread(pageNumber: number): number {
  if (!Number.isFinite(pageNumber) || pageNumber <= 1) return 0;
  return Math.floor(pageNumber / 2);
}

function parseGenreParam(raw: string | null): GenreFilter {
  if (!raw || raw === 'All') return 'All';
  return BOOK_GENRES.includes(raw as BookGenre) ? (raw as BookGenre) : 'All';
}

function parseSortParam(raw: string | null): SortOption {
  if (raw === 'title' || raw === 'year') return raw;
  return 'popular';
}

interface BookRouteProps {
  findBookById: (id: number) => BookEntry | null;
  uploadedBooksReady: boolean;
  savedSet: Set<number>;
  progressMap: Record<string, LastReadProgress>;
  lastRead: LastReadProgress | null;
  prefetchedRef: React.MutableRefObject<LoadedBook | null>;
  onToggleSave: (bookId: number) => void;
  onDeleteLocal: (bookId: number) => void;
  onOpen3D: (book: BookEntry, prefetched?: LoadedBook | null) => void;
  onQuickReadOpenChange: (open: boolean) => void;
  onProgressChange: (progress: LastReadProgress) => void;
}

function RouteSEO(props: Parameters<typeof useSEO>[0]) {
  useSEO(props);
  return null;
}

function BookDetailsRoute({
  findBookById,
  uploadedBooksReady,
  savedSet,
  progressMap,
  lastRead,
  onToggleSave,
  onDeleteLocal,
  onOpen3D,
  onQuickReadOpenChange,
}: Omit<BookRouteProps, 'prefetchedRef' | 'onProgressChange'>) {
  const navigate = useNavigate();
  const { bookId } = useParams<{ bookId: string }>();
  const numericId = Number(bookId);
  const book = Number.isInteger(numericId) ? findBookById(numericId) : null;
  const siteBaseUrl = getSiteBaseUrl();

  const yearLabel = book
    ? book.year < 0
      ? `${Math.abs(book.year)} BCE`
      : String(book.year)
    : '';

  useSEO({
    title: book
      ? `Read ${book.title} by ${book.author} Free Online — Voluma 3D`
      : 'Voluma — Free Books Online | Interactive 3D Ebook Library',
    description: book
      ? `Read ${book.title} (${yearLabel}) by ${book.author} free online in an interactive 3D hardcover reader. ${book.summary.slice(0, 120)}`
      : 'Read the top 100 best books of all time free online in a realistic 3D page-flipping reader.',
    canonicalPath: book ? `/book/${book.id}` : '/',
    ogType: book ? 'book' : 'website',
    ogImage: book?.coverUrl || undefined,
    noindex: !book || book.id < 0,
    jsonLd:
      book && book.id > 0
        ? {
            '@context': 'https://schema.org',
            '@type': 'Book',
            name: book.title,
            author: {
              '@type': 'Person',
              name: book.author,
            },
            datePublished: String(book.year),
            genre: book.genre,
            ...(book.coverUrl ? { image: book.coverUrl } : {}),
            inLanguage: 'en',
            isAccessibleForFree: true,
            url: `${siteBaseUrl}/book/${book.id}`,
            description: book.summary,
          }
        : null,
  });

  if (!bookId || !Number.isInteger(numericId)) {
    return <Navigate to="/" replace />;
  }

  if (!book) {
    if (numericId < 0 && !uploadedBooksReady) {
      return (
        <div className="mx-auto max-w-6xl px-5 py-16 text-sm text-[#73716C] dark:text-[#9A958C]">
          Loading local edition…
        </div>
      );
    }
    return <Navigate to="/" replace />;
  }

  return (
    <BookDetailsView
      book={book}
      isSaved={savedSet.has(book.id)}
      savedProgress={
        progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null)
      }
      onToggleSave={onToggleSave}
      onDeleteLocal={onDeleteLocal}
      onOpen3D={onOpen3D}
      onQuickReadOpenChange={onQuickReadOpenChange}
      onBack={() => {
        onQuickReadOpenChange(false);
        navigate('/');
      }}
    />
  );
}

function BookReaderRoute({
  findBookById,
  uploadedBooksReady,
  savedSet,
  progressMap,
  lastRead,
  prefetchedRef,
  onToggleSave,
  onProgressChange,
}: Pick<
  BookRouteProps,
  | 'findBookById'
  | 'uploadedBooksReady'
  | 'savedSet'
  | 'progressMap'
  | 'lastRead'
  | 'prefetchedRef'
  | 'onToggleSave'
  | 'onProgressChange'
>) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { bookId } = useParams<{ bookId: string }>();
  const numericId = Number(bookId);
  const book = Number.isInteger(numericId) ? findBookById(numericId) : null;

  useSEO({
    title: book ? `Reading ${book.title} — Voluma 3D` : 'Reading — Voluma 3D',
    description: book
      ? `Reading ${book.title} by ${book.author} in Voluma's interactive 3D hardcover book reader.`
      : 'Reading in Voluma 3D.',
    canonicalPath: book && book.id > 0 ? `/book/${book.id}` : '/',
    noindex: true,
    jsonLd: null,
  });

  const handleUrlStateChange = useCallback(
    (page: number, isFullView: boolean) => {
      if (!bookId) return;
      const nextParams = new URLSearchParams();
      nextParams.set('page', String(page));
      if (isFullView) {
        nextParams.set('full', '1');
      }
      const nextSearch = `?${nextParams.toString()}`;
      if (location.search !== nextSearch) {
        navigate(`${location.pathname}${nextSearch}`, {
          replace: true,
          state: location.state,
        });
      }
    },
    [bookId, location.pathname, location.search, location.state, navigate]
  );

  if (!bookId || !Number.isInteger(numericId)) {
    return <Navigate to="/" replace />;
  }

  if (!book) {
    if (numericId < 0 && !uploadedBooksReady) {
      return (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#DDD6CA] text-sm text-[#141414]">
          Opening 3D reader…
        </div>
      );
    }
    return <Navigate to="/" replace />;
  }

  const rawPage = searchParams.get('page');
  const parsedPage = rawPage !== null ? Number(rawPage) : NaN;
  const savedForBook =
    progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null);
  const initialSpread =
    Number.isFinite(parsedPage) && parsedPage >= 1
      ? pageToSpread(Math.floor(parsedPage))
      : savedForBook
        ? savedForBook.currentSpread
        : 0;

  const initialFullView = searchParams.get('full') === '1';
  const initialLoaded =
    prefetchedRef.current?.bookId === book.id ? prefetchedRef.current : null;

  const routeState = location.state as { fromUpload?: boolean } | null;

  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#DDD6CA] text-sm text-[#141414]">
          Opening 3D reader…
        </div>
      }
    >
      <BookReaderModal
        book={book}
        initialLoadedBook={initialLoaded}
        initialSpread={initialSpread}
        initialFullView={initialFullView}
        isSaved={savedSet.has(book.id)}
        onToggleSave={onToggleSave}
        onProgressChange={onProgressChange}
        onUrlStateChange={handleUrlStateChange}
        onClose={() => {
          prefetchedRef.current = null;
          if (routeState?.fromUpload || book.id < 0) {
            navigate('/');
          } else {
            navigate(`/book/${book.id}`);
          }
        }}
      />
    </Suspense>
  );
}

export default function App() {
  const { user, authNotice, clearAuthNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isReadRoute = Boolean(useMatch('/read/:bookId'));
  const isDetailsRoute = Boolean(useMatch('/book/:bookId'));

  const [siteTheme, setSiteTheme] = useState<SiteTheme>(() => readSiteTheme());
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isQuickReadOpen, setIsQuickReadOpen] = useState(false);

  const searchQuery = !isReadRoute && !isDetailsRoute ? searchParams.get('q') ?? '' : '';
  const selectedGenre: GenreFilter =
    !isReadRoute && !isDetailsRoute ? parseGenreParam(searchParams.get('genre')) : 'All';
  const sortBy: SortOption =
    !isReadRoute && !isDetailsRoute ? parseSortParam(searchParams.get('sort')) : 'popular';
  const activeSection: LibrarySection =
    !isReadRoute && !isDetailsRoute && searchParams.get('tab') === 'saved'
      ? 'saved'
      : 'library';

  useSmoothScroll({
    isModalOpen: Boolean(isReadRoute || isUploadOpen || isQuickReadOpen),
  });

  const [lastRead, setLastRead] = useState<LastReadProgress | null>(() => readLastProgress());
  const [progressMap, setProgressMap] = useState<Record<string, LastReadProgress>>(() =>
    readProgressMap()
  );
  const [savedIds, setSavedIds] = useState<number[]>(() => readSavedBookIds());
  const [uploadedBooks, setUploadedBooks] = useState<UploadedBookSummary[]>([]);
  const [uploadedBooksReady, setUploadedBooksReady] = useState(false);

  const prefetchedRef = useRef<LoadedBook | null>(null);
  const savedIdsRef = useRef(savedIds);
  savedIdsRef.current = savedIds;
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const syncedUidRef = useRef<string | null>(null);
  const progressDebounceRef = useRef<number | null>(null);

  const updateLibraryParams = useCallback(
    (updates: {
      q?: string;
      genre?: GenreFilter;
      sort?: SortOption;
      tab?: LibrarySection;
    }) => {
      const next = new URLSearchParams(location.pathname === '/' ? searchParams : undefined);

      if (updates.q !== undefined) {
        if (updates.q.trim()) next.set('q', updates.q);
        else next.delete('q');
      }
      if (updates.genre !== undefined) {
        if (updates.genre !== 'All') next.set('genre', updates.genre);
        else next.delete('genre');
      }
      if (updates.sort !== undefined) {
        if (updates.sort !== 'popular') next.set('sort', updates.sort);
        else next.delete('sort');
      }
      if (updates.tab !== undefined) {
        if (updates.tab === 'saved') next.set('tab', 'saved');
        else next.delete('tab');
      }

      const qs = next.toString();
      if (location.pathname !== '/') {
        navigate(qs ? `/?${qs}` : '/');
      } else {
        setSearchParams(next, { replace: true });
      }
    },
    [location.pathname, navigate, searchParams, setSearchParams]
  );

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
        setUploadedBooksReady(true);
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

  const findBookById = useCallback(
    (id: number): BookEntry | null => {
      const uploadedMatch = uploadedBooks.find((item) => item.id === id)?.book;
      if (uploadedMatch) return uploadedMatch;
      return TOP_100_BOOKS.find((b) => b.id === id) ?? null;
    },
    [uploadedBooks]
  );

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

  const handleLaunch3D = useCallback(
    (book: BookEntry, prefetched?: LoadedBook | null) => {
      if (prefetched) {
        setCachedBook(book.id, prefetched);
        prefetchedRef.current = prefetched;
      } else {
        prefetchedRef.current = null;
      }
      const savedForBook =
        progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null);
      const startPage =
        savedForBook && savedForBook.currentPage > 1 ? savedForBook.currentPage : 1;
      navigate(`/read/${book.id}?page=${startPage}`);
    },
    [lastRead, navigate, progressMap]
  );

  const handleOpenUploadedBook = useCallback(
    (book: BookEntry, loaded: LoadedBook, summary: UploadedBookSummary) => {
      setUploadedBooks((prev) => [summary, ...prev.filter((item) => item.id !== summary.id)]);
      setCachedBook(book.id, loaded);
      prefetchedRef.current = loaded;
      navigate(`/read/${book.id}?page=1`, { state: { fromUpload: true } });
    },
    [navigate]
  );

  const handleDeleteUploadedBook = useCallback(
    async (bookId: number) => {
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
      if (location.pathname === `/book/${bookId}` || location.pathname === `/read/${bookId}`) {
        navigate('/');
      }
    },
    [location.pathname, navigate]
  );

  const handleResetFilters = useCallback(() => {
    navigate('/');
  }, [navigate]);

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

  const handleJumpToGenres = useCallback(() => {
    updateLibraryParams({ tab: 'library' });
    window.setTimeout(() => {
      const el = document.getElementById('genre-bar');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }, [updateLibraryParams]);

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
    activeSection === 'library' &&
    searchQuery.trim() === '' &&
    selectedGenre === 'All';

  const siteBaseUrl = getSiteBaseUrl();

  const homeSeoProps = {
    title: 'Voluma — Free Books Online | Interactive 3D Ebook Library',
    description:
      'Read free books online in Voluma’s interactive 3D book reader. Explore the best books to read, classic books online across fiction, sci-fi, mystery, and philosophy, or upload your own PDFs.',
    canonicalPath: '/',
    ogType: 'website' as const,
    noindex: activeSection === 'saved' || searchQuery.trim().length > 0,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Voluma',
      url: `${siteBaseUrl}/`,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${siteBaseUrl}/?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  };

  const libraryHomeElement = (
    <>
      {showHero ? (
        <EditorialHero
          featuredBook={featuredBook}
          lastRead={lastRead}
        />
      ) : activeSection === 'library' ? (
        <h1 className="sr-only">
          Voluma — Free Books Online | Interactive 3D Ebook Library
        </h1>
      ) : null}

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
            className="mx-auto max-w-7xl border-b border-[#EAE7E1] px-4 py-8 sm:px-8 sm:py-9 dark:border-[#2A2825]"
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
                className="rounded-full border border-[#EAE7E1] px-3.5 py-1.5 text-xs font-medium text-[#141414] hover:border-[#141414] dark:border-[#2A2825] dark:text-[#F3F0EA] dark:hover:border-[#9A958C]"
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
            onSelectGenre={(genre) => updateLibraryParams({ genre })}
            sortBy={sortBy}
            onSortChange={(sort) => updateLibraryParams({ sort })}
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
            onResetFilters={handleResetFilters}
          />
        </>
      )}
    </>
  );

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[#FAF9F6] text-[#141414] dark:bg-[#121110] dark:text-[#F3F0EA]">
      <Header
        searchQuery={searchQuery}
        onSearchChange={(val) => updateLibraryParams({ q: val })}
        activeSection={activeSection}
        onSelectSection={(section) => {
          if (section === 'library') {
            updateLibraryParams({ tab: 'library', genre: 'All' });
          } else {
            updateLibraryParams({ tab: 'saved' });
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
        <Routes>
          <Route
            path="/"
            element={
              <>
                <RouteSEO {...homeSeoProps} />
                {libraryHomeElement}
              </>
            }
          />
          <Route
            path="/book/:bookId"
            element={
              <BookDetailsRoute
                findBookById={findBookById}
                uploadedBooksReady={uploadedBooksReady}
                savedSet={savedSet}
                progressMap={progressMap}
                lastRead={lastRead}
                onToggleSave={handleToggleSave}
                onDeleteLocal={handleDeleteUploadedBook}
                onOpen3D={handleLaunch3D}
                onQuickReadOpenChange={setIsQuickReadOpen}
              />
            }
          />
          <Route
            path="/read/:bookId"
            element={
              <BookReaderRoute
                findBookById={findBookById}
                uploadedBooksReady={uploadedBooksReady}
                savedSet={savedSet}
                progressMap={progressMap}
                lastRead={lastRead}
                prefetchedRef={prefetchedRef}
                onToggleSave={handleToggleSave}
                onProgressChange={handleProgressChange}
              />
            }
          />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <footer className="border-t border-[#EAE7E1] bg-[#FAF9F6] py-8 dark:border-[#2A2825] dark:bg-[#121110]">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-5 text-xs text-[#73716C] sm:flex-row sm:px-8 dark:text-[#9A958C]">
          <span>
            <span className="font-display text-base text-[#141414] dark:text-[#F3F0EA]">
              Voluma<span className="text-[#C85A32] dark:text-[#D9774A]">.</span>
            </span>{' '}
            &mdash; Public Domain 3D Literary Archive
          </span>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-5">
            <Link
              to="/about"
              className="hover:text-[#141414] dark:hover:text-[#F3F0EA]"
            >
              About Us
            </Link>
            <Link
              to="/privacy"
              className="hover:text-[#141414] dark:hover:text-[#F3F0EA]"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              className="hover:text-[#141414] dark:hover:text-[#F3F0EA]"
            >
              Terms &amp; Conditions
            </Link>
          </nav>
        </div>
      </footer>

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
