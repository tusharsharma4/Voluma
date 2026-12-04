import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { BookCard } from './components/BookCard';
import { AppShell, type ShellNavKey } from './components/AppShell';
import { BackToTopButton } from './components/BackToTopButton';
import { BookDetailsView } from './components/BookDetailsView';
import { BookshelfRow } from './components/BookshelfRow';
import { CatalogGrid } from './components/CatalogGrid';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { CurrentlyReadingShelf } from './components/CurrentlyReadingShelf';
import { EditorialHero } from './components/EditorialHero';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FilterBar, type GenreFilter } from './components/FilterBar';
import { HomeFaqSection } from './components/HomeFaqSection';
import { DiscoverBooks } from './components/home/DiscoverBooks';
import { HomeMotion } from './components/home/HomeMotion';
import { DimensionalRail, LibraryShowcase, ReadingRoom } from './components/home/LibraryShowcase';
import { SiteFooter } from './components/SiteFooter';
import { useAuth } from './context/AuthContext';
import { CUSTOM_BOOKS } from './data/customBooks';
import { TOP_100_BOOKS } from './data/top100Books';
import { getSiteBaseUrl, useSEO } from './hooks/useSEO';
import { useArchiveSearch } from './hooks/useArchiveSearch';
import { useLibraryMotion } from './hooks/useLibraryMotion';
import { useSmoothScroll } from './hooks/useSmoothScroll';
import { logConsentedPageView } from './lib/firebase';
import { deleteCachedBook, setCachedBook } from './services/bookLoader';
import {
  browseOpenLibrarySubject,
  cacheArchiveBook,
  fetchArchiveBookById,
  getCachedArchiveBook,
  listSavedDynamicBooks,
  persistReadingArchiveBook,
  persistSavedDynamicBook,
} from './services/gutendexCatalog';
import {
  deleteCloudReadingProgress,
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
  applyConsentPreferences,
  readStoredConsent,
  saveConsentPreferences,
  type CookieConsentPreferences,
} from './utils/consent';
import {
  deleteUploadedBook,
  listUploadedBooks,
  type UploadedBookSummary,
} from './utils/uploadedBooksStorage';

const FallingBooks = lazy(() => import('./components/home/FallingBooks'));
const BookReaderModal = lazy(() =>
  import('./components/BookReaderModal').then((m) => ({ default: m.BookReaderModal }))
);
const UploadBookModal = lazy(() =>
  import('./components/UploadBookModal').then((m) => ({ default: m.UploadBookModal }))
);
const PrivacyPreferencesModal = lazy(() =>
  import('./components/PrivacyPreferencesModal').then((m) => ({
    default: m.PrivacyPreferencesModal,
  }))
);
const AboutPage = lazy(() =>
  import('./pages/InfoPages').then((m) => ({ default: m.AboutPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/InfoPages').then((m) => ({ default: m.PrivacyPage }))
);
const TermsPage = lazy(() =>
  import('./pages/InfoPages').then((m) => ({ default: m.TermsPage }))
);
const CookiePolicyPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.CookiePolicyPage }))
);
const FaqPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.FaqPage }))
);
const HelpPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.HelpPage }))
);
const ContactPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.ContactPage }))
);
const DisclaimerPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.DisclaimerPage }))
);
const CopyrightPolicyPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.CopyrightPolicyPage }))
);
const AccessibilityPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.AccessibilityPage }))
);
const ChangelogPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.ChangelogPage }))
);
const HtmlSitemapPage = lazy(() =>
  import('./pages/SupportPages').then((m) => ({ default: m.HtmlSitemapPage }))
);
const CurrentlyReadingPage = lazy(() =>
  import('./pages/CurrentlyReadingPage').then((m) => ({ default: m.CurrentlyReadingPage }))
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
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

const GENRE_TO_SUBJECT: Record<BookGenre, string> = {
  Fiction: 'fiction',
  'Sci-Fi': 'science fiction',
  Fantasy: 'fantasy',
  Mystery: 'mystery',
  Philosophy: 'philosophy',
  History: 'history',
  Romance: 'romance',
  Horror: 'horror',
  Adventure: 'adventure',
  Classics: 'classics',
  Nonfiction: 'nonfiction',
};

const NONFICTION_FILTERS = ['All', 'Nonfiction', 'Philosophy', 'History'] as const;
type NonfictionFilter = (typeof NONFICTION_FILTERS)[number];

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
  onOpen3D: (book: BookEntry, prefetched?: LoadedBook | null, pageOverride?: number) => void;
  onQuickReadOpenChange: (open: boolean) => void;
  onSelectBook: (book: BookEntry) => void;
  onExploreGenre: (genre: BookEntry['genre']) => void;
  onExploreSubject?: (subject: string) => void;
  onProgressChange: (progress: LastReadProgress) => void;
}

function RouteSEO(props: Parameters<typeof useSEO>[0]) {
  useSEO(props);
  return null;
}

type EditionStatus = 'loading' | 'error' | 'done';

function useResolvedBook(
  numericId: number,
  findBookById: (id: number) => BookEntry | null,
  uploadedBooksReady: boolean
): { book: BookEntry | null; status: EditionStatus; retry: () => void } {
  const validId = Number.isSafeInteger(numericId) && numericId !== 0;
  const localMatch = validId ? findBookById(numericId) : null;
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((previous) => previous + 1);
  const [remoteState, setRemoteState] = useState<{
    id: number;
    attempt: number;
    book: BookEntry | null;
    status: EditionStatus;
  } | null>(null);

  useEffect(() => {
    if (localMatch || !validId || numericId < 0) return;

    const controller = new AbortController();
    setRemoteState({ id: numericId, attempt, book: null, status: 'loading' });
    fetchArchiveBookById(numericId, controller.signal)
      .then((book) => {
        if (!controller.signal.aborted) {
          setRemoteState({ id: numericId, attempt, book, status: 'done' });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRemoteState({ id: numericId, attempt, book: null, status: 'error' });
        }
      });

    return () => controller.abort();
  }, [numericId, localMatch, validId, attempt]);

  if (localMatch) return { book: localMatch, status: 'done', retry };
  if (!validId) return { book: null, status: 'done', retry };
  if (numericId < 0) return { book: null, status: uploadedBooksReady ? 'done' : 'loading', retry };
  const current = remoteState?.id === numericId && remoteState.attempt === attempt ? remoteState : null;
  return { book: current?.book ?? null, status: current?.status ?? 'loading', retry };
}

function UnresolvedEdition({
  status,
  retry,
  local,
}: {
  status: EditionStatus;
  retry: () => void;
  local: boolean;
}) {
  if (status === 'done') {
    return (
      <Suspense fallback={null}>
        <NotFoundPage
          title="Edition Not Found"
          description="This link does not point to an available edition in Voluma."
        />
      </Suspense>
    );
  }
  return (
    <div className="mx-auto max-w-6xl px-5 py-16 text-center text-sm text-[#4d4540] dark:text-[#b5aba0]">
      {status === 'loading' ? (
        <p role="status">{local ? 'Loading local edition…' : 'Loading archive edition…'}</p>
      ) : (
        <>
          <p role="alert">The archive could not load this edition. Please try again.</p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-full bg-[#1c1c18] px-5 py-2 font-semibold text-[#fdf9f3] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Retry
          </button>
        </>
      )}
    </div>
  );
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
  onSelectBook,
  onExploreGenre,
  onExploreSubject,
}: Omit<BookRouteProps, 'prefetchedRef' | 'onProgressChange'>) {
  const navigate = useNavigate();
  const { bookId } = useParams<{ bookId: string }>();
  const numericId = /^-?[1-9]\d*$/.test(bookId ?? '') ? Number(bookId) : NaN;
  const { book, status, retry } = useResolvedBook(numericId, findBookById, uploadedBooksReady);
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

  if (!book) {
    return <UnresolvedEdition status={status} retry={retry} local={numericId < 0} />;
  }

  return (
    <BookDetailsView
      key={book.id}
      book={book}
      isSaved={savedSet.has(book.id)}
      savedProgress={
        progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null)
      }
      onToggleSave={onToggleSave}
      onDeleteLocal={onDeleteLocal}
      onOpen3D={onOpen3D}
      onQuickReadOpenChange={onQuickReadOpenChange}
      onSelectBook={onSelectBook}
      onExploreGenre={onExploreGenre}
      onExploreSubject={onExploreSubject}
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
  const numericId = /^-?[1-9]\d*$/.test(bookId ?? '') ? Number(bookId) : NaN;
  const { book, status, retry } = useResolvedBook(numericId, findBookById, uploadedBooksReady);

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
      const curParams = new URLSearchParams(location.search);
      const nextParams = new URLSearchParams();
      nextParams.set('page', String(page));
      if (isFullView) {
        nextParams.set('full', '1');
      }
      for (const debugKey of ['debugFlip', 'flipDir', 'flipT', 'debugSharpness']) {
        const val = curParams.get(debugKey);
        if (val !== null) nextParams.set(debugKey, val);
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

  if (!book) {
    return (
      <div className="min-h-screen bg-[#fdf9f3] dark:bg-[#141210]">
        <UnresolvedEdition status={status} retry={retry} local={numericId < 0} />
      </div>
    );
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
  const { motionPaused, reducedMotion, toggleMotion } = useLibraryMotion();
  const { user, authNotice, clearAuthNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isReadRoute = Boolean(useMatch('/read/:bookId'));
  const isDetailsRoute = Boolean(useMatch('/book/:bookId'));

  const [siteTheme, setSiteTheme] = useState<SiteTheme>(() => readSiteTheme());
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isQuickReadOpen, setIsQuickReadOpen] = useState(false);
  const [consent, setConsent] = useState<CookieConsentPreferences | null>(() => readStoredConsent());
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(
    () => typeof window !== 'undefined' && window.navigator.onLine === false
  );

  useEffect(() => {
    const existing = readStoredConsent();
    if (existing) {
      applyConsentPreferences(existing);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!consent?.analytics) return;
    const timer = window.setTimeout(() => {
      void logConsentedPageView(`${location.pathname}${location.search}`, document.title);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [consent?.analytics, location.pathname, location.search]);

  const searchQuery = !isReadRoute && !isDetailsRoute ? searchParams.get('q') ?? '' : '';
  const selectedSubject = !isReadRoute && !isDetailsRoute ? (searchParams.get('subject') ?? '').trim() : '';
  const selectedGenre: GenreFilter =
    !isReadRoute && !isDetailsRoute ? parseGenreParam(searchParams.get('genre')) : 'All';
  const sortBy: SortOption =
    !isReadRoute && !isDetailsRoute ? parseSortParam(searchParams.get('sort')) : 'popular';

  const rawTab = !isReadRoute && !isDetailsRoute ? searchParams.get('tab') : null;
  const activeNav: ShellNavKey =
    rawTab === 'saved'
      ? 'saved'
      : rawTab === 'my-library'
        ? 'my-library'
        : rawTab === 'all-books' ||
          selectedGenre !== 'All' ||
          sortBy !== 'popular' ||
          searchQuery.trim().length > 0 ||
          selectedSubject.length > 0
          ? 'all-books'
          : 'home';
  const activeSection: LibrarySection = activeNav === 'saved' ? 'saved' : 'library';
  const trimmedQuery = searchQuery.trim();
  const remoteQuery = activeNav === 'all-books' && trimmedQuery.length >= 2 ? trimmedQuery : '';

  const [nonfictionFilter, setNonfictionFilter] = useState<NonfictionFilter>('All');

  const isScrollModalOpen = Boolean(isReadRoute || isUploadOpen || isQuickReadOpen || isPrivacyModalOpen);
  const { scrollToTop } = useSmoothScroll({
    isModalOpen: isScrollModalOpen,
    resetScrollKey: !isReadRoute
      ? `${location.pathname}:${activeNav}:${selectedGenre}:${selectedSubject}`
      : undefined,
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
      subject?: string;
      sort?: SortOption;
      tab?: ShellNavKey | LibrarySection;
    }) => {
      const next = new URLSearchParams(location.pathname === '/' ? searchParams : undefined);

      if (updates.q !== undefined) {
        if (updates.q.trim()) {
          next.set('q', updates.q);
          next.delete('subject');
        } else {
          next.delete('q');
        }
      }
      if (updates.subject !== undefined) {
        if (updates.subject.trim()) {
          next.set('subject', updates.subject.trim());
          next.set('tab', 'all-books');
          next.delete('q');
        } else {
          next.delete('subject');
        }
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
        if (updates.tab === 'saved' || updates.tab === 'my-library' || updates.tab === 'all-books') {
          next.set('tab', updates.tab);
        } else {
          next.delete('tab');
          next.delete('subject');
        }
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

  const archiveSearch = useArchiveSearch(remoteQuery);
  const archiveResult = archiveSearch.result;

  const [subjectBrowseState, setSubjectBrowseState] = useState<{
    subject: string;
    books: BookEntry[];
    totalCount: number;
    nextPage: number | null;
    isLoading: boolean;
    isLoadingMore: boolean;
    error: string | null;
  }>({
    subject: '',
    books: [],
    totalCount: 0,
    nextPage: null,
    isLoading: false,
    isLoadingMore: false,
    error: null,
  });

  const activeArchiveSubject =
    activeSection === 'library' && searchQuery.trim() === ''
      ? selectedSubject.length >= 2
        ? selectedSubject
        : selectedGenre !== 'All'
          ? GENRE_TO_SUBJECT[selectedGenre]
          : ''
      : '';

  useEffect(() => {
    if (activeArchiveSubject.length < 2) {
      setSubjectBrowseState({
        subject: '',
        books: [],
        totalCount: 0,
        nextPage: null,
        isLoading: false,
        isLoadingMore: false,
        error: null,
      });
      return;
    }

    const controller = new AbortController();
    setSubjectBrowseState({
      subject: activeArchiveSubject,
      books: [],
      totalCount: 0,
      nextPage: null,
      isLoading: true,
      isLoadingMore: false,
      error: null,
    });

    browseOpenLibrarySubject(activeArchiveSubject, { page: 1, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setSubjectBrowseState({
          subject: activeArchiveSubject,
          books: res.books,
          totalCount: res.totalCount,
          nextPage: res.nextPage,
          isLoading: false,
          isLoadingMore: false,
          error: null,
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSubjectBrowseState({
          subject: activeArchiveSubject,
          books: [],
          totalCount: 0,
          nextPage: null,
          isLoading: false,
          isLoadingMore: false,
          error: 'Unable to load archive books for this category right now.',
        });
      });

    return () => controller.abort();
  }, [activeArchiveSubject]);

  const subjectResults = subjectBrowseState.subject === activeArchiveSubject ? subjectBrowseState : null;

  const handleLoadMoreSubject = useCallback(() => {
    const nextPage = subjectBrowseState.nextPage;
    const currentSubject = subjectBrowseState.subject;
    if (!nextPage || subjectBrowseState.isLoadingMore) return;

    setSubjectBrowseState((prev) => ({ ...prev, isLoadingMore: true, error: null }));
    browseOpenLibrarySubject(currentSubject, { page: nextPage })
      .then((res) => {
        setSubjectBrowseState((prev) => {
          if (prev.subject !== currentSubject) return prev;
          const seen = new Set(prev.books.map((b) => b.id));
          const merged = [...prev.books];
          for (const b of res.books) {
            if (!seen.has(b.id)) {
              seen.add(b.id);
              merged.push(b);
            }
          }
          return {
            ...prev,
            books: merged,
            totalCount: res.totalCount,
            nextPage: res.nextPage,
            isLoadingMore: false,
          };
        });
      })
      .catch(() => {
        setSubjectBrowseState((prev) => prev.subject === currentSubject ? {
          ...prev,
          isLoadingMore: false,
          error: 'Could not load more Open Library editions.',
        } : prev);
      });
  }, [
    subjectBrowseState.nextPage,
    subjectBrowseState.subject,
    subjectBrowseState.isLoadingMore,
  ]);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const [readingHydrationTick, setReadingHydrationTick] = useState(0);
  const attemptedHydrationIdsRef = useRef(new Set<number>());

  const findBookById = useCallback(
    (id: number): BookEntry | null => {
      void readingHydrationTick;
      const uploadedMatch = uploadedBooks.find((item) => item.id === id)?.book;
      if (uploadedMatch) return uploadedMatch;
      return TOP_100_BOOKS.find((b) => b.id === id) ?? getCachedArchiveBook(id);
    },
    [uploadedBooks, readingHydrationTick]
  );

  useEffect(() => {
    const missingIds = Object.values(progressMap)
      .filter((p) => p.currentPage > 1 && p.bookId > 0)
      .map((p) => p.bookId)
      .filter((id) => !findBookById(id) && !attemptedHydrationIdsRef.current.has(id));

    if (missingIds.length === 0) return;

    let cancelled = false;
    for (const id of missingIds.slice(0, 12)) {
      attemptedHydrationIdsRef.current.add(id);
      void fetchArchiveBookById(id)
        .then((fetched) => {
          if (cancelled || !fetched) return;
          persistReadingArchiveBook(fetched);
          setReadingHydrationTick((n) => n + 1);
        })
        .catch(() => { });
    }

    return () => {
      cancelled = true;
    };
  }, [progressMap, findBookById]);

  const featuredBook = useMemo(() => {
    if (lastRead) {
      const uploadedMatch = uploadedBooks.find((item) => item.id === lastRead.bookId)?.book;
      if (uploadedMatch) return uploadedMatch;
      const match =
        TOP_100_BOOKS.find((b) => b.id === lastRead.bookId) ??
        getCachedArchiveBook(lastRead.bookId);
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

    const basePool: BookEntry[] = [...TOP_100_BOOKS];
    if (activeSection === 'saved') {
      const seen = new Set(basePool.map((b) => b.id));
      for (const savedDynamic of listSavedDynamicBooks()) {
        if (!seen.has(savedDynamic.id)) {
          seen.add(savedDynamic.id);
          basePool.push(savedDynamic);
        }
      }
    }

    const matching = basePool.filter((book) => {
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

  const visibleArchiveBooks = useMemo(() => {
    const curatedIds = new Set(filteredBooks.map((book) => book.id));
    return (archiveResult?.books ?? []).filter((book) => (
      !curatedIds.has(book.id) &&
      (selectedGenre === 'All' || (getCachedArchiveBook(book.id) ?? book).genre === selectedGenre)
    ));
  }, [archiveResult, filteredBooks, selectedGenre]);

  const visibleGenreArchiveBooks = useMemo(() => {
    if (!activeArchiveSubject) return [];
    const curatedIds = new Set(filteredBooks.map((b) => b.id));
    const list = (subjectResults?.books ?? []).filter((book) => (
      !curatedIds.has(book.id) &&
      (selectedGenre === 'All' || (getCachedArchiveBook(book.id) ?? book).genre === selectedGenre)
    ));
    if (sortBy === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortBy === 'year') {
      return [...list].sort((a, b) => a.year - b.year);
    }
    return list;
  }, [activeArchiveSubject, filteredBooks, subjectResults, selectedGenre, sortBy]);

  const handleLaunch3D = useCallback(
    (book: BookEntry, prefetched?: LoadedBook | null, pageOverride?: number) => {
      if (prefetched) {
        setCachedBook(book.id, prefetched);
        prefetchedRef.current = prefetched;
      } else {
        prefetchedRef.current = null;
      }
      const savedForBook =
        progressMap[String(book.id)] ?? (lastRead?.bookId === book.id ? lastRead : null);
      const startPage =
        typeof pageOverride === 'number' && pageOverride >= 1
          ? pageOverride
          : savedForBook && savedForBook.currentPage > 1
            ? savedForBook.currentPage
            : 1;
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

  const handleRemoveFromCurrentlyReading = useCallback(
    async (bookId: number) => {
      clearBookProgress(bookId);
      setProgressMap((prev) => {
        if (!(String(bookId) in prev)) return prev;
        const next = { ...prev };
        delete next[String(bookId)];
        return next;
      });
      setLastRead((prev) => (prev?.bookId === bookId ? readLastProgress() : prev));
      if (user && bookId > 0) {
        try {
          await deleteCloudReadingProgress(user.uid, bookId);
        } catch (err) {
          console.error('Failed to remove reading progress from Firestore:', err);
        }
      }
    },
    [user]
  );

  const handleResetFilters = useCallback(() => {
    navigate('/');
  }, [navigate]);

  const handleToggleSave = useCallback(
    (bookId: number) => {
      const targetBook = findBookById(bookId);
      setSavedIds((prev) => {
        const isRemoving = prev.includes(bookId);
        const next = isRemoving ? prev.filter((id) => id !== bookId) : [bookId, ...prev];
        if (targetBook) {
          persistSavedDynamicBook(targetBook, !isRemoving);
        }
        writeSavedBookIds(next);
        if (user) {
          void saveCloudSavedBooks(user.uid, next).catch(() => { });
        }
        return next;
      });
    },
    [user, findBookById]
  );

  const handleProgressChange = useCallback(
    (progress: LastReadProgress) => {
      setLastRead(progress);
      writeLastProgress(progress);
      const trackedBook = findBookById(progress.bookId);
      if (trackedBook && trackedBook.id > 0) {
        persistReadingArchiveBook(trackedBook);
      }
      setProgressMap((prev) => ({
        ...prev,
        [String(progress.bookId)]: progress,
      }));

      if (user && progress.bookId > 0) {
        if (progressDebounceRef.current !== null) {
          window.clearTimeout(progressDebounceRef.current);
        }
        progressDebounceRef.current = window.setTimeout(() => {
          void saveCloudReadingProgress(user.uid, progress).catch(() => { });
        }, 1500);
      }
    },
    [user, findBookById]
  );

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

  const spotlightBooks = useMemo(() => {
    const customIds = new Set(CUSTOM_BOOKS.map((b) => b.id));
    const list: BookEntry[] = [];
    const seen = new Set<number>();

    if (lastRead && customIds.has(lastRead.bookId)) {
      const lastBook = CUSTOM_BOOKS.find((b) => b.id === lastRead.bookId);
      if (lastBook) {
        seen.add(lastBook.id);
        list.push(lastBook);
      }
    }

    for (const b of CUSTOM_BOOKS) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      list.push(b);
    }

    return list;
  }, [lastRead]);

  const allCurrentlyReadingBooks = useMemo(() => {
    const entries = Object.values(progressMap)
      .filter((p) => p.currentPage > 1)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const books: BookEntry[] = [];
    const seen = new Set<number>();

    for (const prog of entries) {
      const b = findBookById(prog.bookId);
      if (b && !seen.has(b.id)) {
        seen.add(b.id);
        books.push(b);
      }
    }
    return books;
  }, [progressMap, findBookById]);

  const uploadedBadges = useMemo(() => {
    const map: Record<number, string> = {};
    for (const item of uploadedBooks) {
      map[item.id] = item.kind.toUpperCase();
    }
    return map;
  }, [uploadedBooks]);

  const essentialClassicsShelf = useMemo(() => {
    const preferredIds = [64317, 1342, 2554, 2701, 174, 1727];
    const picked = preferredIds
      .map((id) => TOP_100_BOOKS.find((b) => b.id === id))
      .filter((b): b is BookEntry => Boolean(b));
    return picked.length >= 6 ? picked : TOP_100_BOOKS.slice(0, 6);
  }, []);

  const mysteryThrillsShelf = useMemo(() => {
    return TOP_100_BOOKS.filter(
      (b) => b.genre === 'Mystery' || b.genre === 'Horror'
    ).slice(0, 6);
  }, []);

  const nonfictionShelf = useMemo(() => {
    const genres = nonfictionFilter === 'All' ? NONFICTION_FILTERS : [nonfictionFilter];
    return TOP_100_BOOKS.filter((book) => genres.some((genre) => genre === book.genre)).slice(0, 6);
  }, [nonfictionFilter]);

  const scienceFictionShelf = useMemo(
    () => TOP_100_BOOKS.filter((book) => book.genre === 'Sci-Fi').slice(0, 6),
    []
  );

  const adventureFantasyShelf = useMemo(() => {
    return TOP_100_BOOKS.filter(
      (b) => b.genre === 'Adventure' || b.genre === 'Fantasy'
    ).slice(0, 6);
  }, []);

  const siteBaseUrl = getSiteBaseUrl();

  const homeSeoProps = {
    title: 'Voluma — Free Books Online | Interactive 3D Literary Library',
    description:
      'Read free books online in Voluma’s interactive 3D book reader. Explore curated classics, search Gutenberg & Open Library open-access editions, or open private PDFs.',
    canonicalPath: '/',
    ogType: 'website' as const,
    noindex:
      activeNav === 'saved' ||
      activeNav === 'my-library' ||
      searchQuery.trim().length > 0 ||
      selectedSubject.length > 0,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Organization',
          name: 'Voluma',
          url: `${siteBaseUrl}/`,
          logo: `${siteBaseUrl}/apple-touch-icon.png`,
          contactPoint: {
            '@type': 'ContactPoint',
            email: 'tusharsharmabs05@gmail.com',
            contactType: 'customer support',
          },
        },
        {
          '@type': 'WebSite',
          name: 'Voluma',
          url: `${siteBaseUrl}/`,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${siteBaseUrl}/?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
          },
        },
      ],
    },
  };

  const showShelvesHome =
    activeNav === 'home' &&
    searchQuery.trim() === '' &&
    selectedSubject === '' &&
    selectedGenre === 'All' &&
    sortBy === 'popular';

  const openBookDetails = useCallback((book: BookEntry) => {
    cacheArchiveBook(book);
    navigate(`/book/${book.id}`);
  }, [navigate]);

  const libraryHomeElement = (
    <div className="w-full">
      {showShelvesHome ? (
        <HomeMotion paused={motionPaused}>
          <EditorialHero
            spotlightBooks={spotlightBooks}
            onOpenPdf={() => setIsUploadOpen(true)}
            lastRead={lastRead}
            onOpenBook={openBookDetails}
            onBrowse={() => updateLibraryParams({ tab: 'all-books', genre: 'All', q: '', subject: '' })}
            motionPaused={motionPaused}
            reducedMotion={reducedMotion}
            onToggleMotion={toggleMotion}
          />
          <DiscoverBooks books={CUSTOM_BOOKS.slice(0, 8)} paused={motionPaused} onOpen={openBookDetails} />

          <section className="collection section-pad" aria-labelledby="home-collection-title">
            <div className="section-title" data-reveal>
              <div>
                <span className="eyebrow">01 / The library</span>
                <h2 id="home-collection-title">A good place<br />to get <em>lost.</em></h2>
              </div>
              <p>Free classics, fresh perspectives, and a place to pick up where you left off.</p>
              <span className="small-stamp">HAND<br />PICKED<span>✳</span>WITH CARE</span>
            </div>
            <div className="collection-tools">
              <div className="genre-tabs" role="group" aria-label="Browse by genre">
                <button type="button" className="active" onClick={() => updateLibraryParams({ tab: 'all-books', genre: 'All', subject: '', q: '' })}>
                  All books<sup>{TOP_100_BOOKS.length}</sup>
                </button>
                {BOOK_GENRES.map((genre) => (
                  <button key={genre} type="button" onClick={() => updateLibraryParams({ tab: 'all-books', genre, subject: '', q: '' })}>
                    {genre}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-10 pb-6">
            {allCurrentlyReadingBooks.length > 0 && (
              <CurrentlyReadingShelf
                books={allCurrentlyReadingBooks}
                progressMap={progressMap}
                badgeByBookId={uploadedBadges}
                actionLabel={`All Books (${allCurrentlyReadingBooks.length})`}
                onAction={() => navigate('/currently-reading')}
                onSelectBook={(book) => cacheArchiveBook(book)}
              />
            )}

            <BookshelfRow
              title="Essential Classics"
              subtitle="Masterpieces of literature preserved in archival format"
              books={essentialClassicsShelf}
              compact
              onSelectBook={(book) => cacheArchiveBook(book)}
            />

            <BookshelfRow
              title="Mystery & Late-Night Thrills"
              subtitle="Atmospheric tales, detective cases, and gothic suspense"
              actionLabel="Explore Mystery"
              onAction={() => updateLibraryParams({ tab: 'all-books', genre: 'Mystery' })}
              books={mysteryThrillsShelf}
              compact
              onSelectBook={(book) => cacheArchiveBook(book)}
            />

            <BookshelfRow
              title="Nonfiction &amp; Big Ideas"
              subtitle="Personal development, philosophy, and history"
              filterChips={NONFICTION_FILTERS}
              activeChip={nonfictionFilter}
              onSelectChip={(chip) => setNonfictionFilter(chip as NonfictionFilter)}
              books={nonfictionShelf}
              compact
              onSelectBook={cacheArchiveBook}
            />

            <BookshelfRow
              title="Science Fiction"
              subtitle="Distant worlds and imagined futures"
              actionLabel="Explore Science Fiction"
              onAction={() => updateLibraryParams({ tab: 'all-books', genre: 'Sci-Fi' })}
              books={scienceFictionShelf}
              compact
              onSelectBook={cacheArchiveBook}
            />

            <BookshelfRow
              title="Adventure & Fantasy"
              subtitle="Voyages across uncharted seas and imagined realms"
              actionLabel="Explore Adventure"
              onAction={() => updateLibraryParams({ tab: 'all-books', genre: 'Adventure' })}
              books={adventureFantasyShelf}
              compact
              onSelectBook={(book) => cacheArchiveBook(book)}
            />

            </div>
          </section>
          <LibraryShowcase
            books={[...essentialClassicsShelf, ...CUSTOM_BOOKS, ...adventureFantasyShelf]}
            onOpen={openBookDetails}
            paused={motionPaused}
            onBrowse={(genre) => updateLibraryParams({ tab: 'all-books', genre: genre ?? 'All', subject: '', q: '' })}
          />
          <DimensionalRail books={spotlightBooks} onOpen={openBookDetails} paused={motionPaused} />
          <ReadingRoom
            book={featuredBook}
            onOpen={openBookDetails}
            onRead={() => handleLaunch3D(featuredBook)}
            paused={motionPaused}
          />
          <div className="section-pad"><HomeFaqSection /></div>
        </HomeMotion>
      ) : (
        <>
          <h1 className="sr-only">
            Voluma — Free Books Online | Interactive 3D Ebook Library
          </h1>

          {activeNav === 'saved' && (
            <div className="mb-6 border-b border-[#d0c4be]/40 pb-5 dark:border-[#322d27]">
              <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                Personal Shelf
              </p>
              <h2 className="font-editorial mt-1 text-3xl font-semibold text-[#1c1c18] sm:text-4xl dark:text-[#f4efe6]">
                Saved Volumes
              </h2>
            </div>
          )}

          {activeNav === 'my-library' && (
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#d0c4be]/40 pb-5 dark:border-[#322d27]">
              <div>
                <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                  Personal Collection
                </p>
                <h2 className="font-editorial mt-1 text-3xl font-semibold text-[#1c1c18] sm:text-4xl dark:text-[#f4efe6]">
                  My Library &amp; Local PDFs
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsUploadOpen(true)}
                className="rounded-full bg-[#1c1c18] px-5 py-2.5 text-xs font-semibold text-[#fdf9f3] transition-colors hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
              >
                + Upload PDF / TXT
              </button>
            </div>
          )}

          {(activeNav === 'my-library' || filteredUploadedBooks.length > 0) && (
              <section aria-label="Your uploaded editions" className="mb-8">
                {filteredUploadedBooks.length > 0 ? (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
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
                ) : activeNav === 'my-library' ? (
                  <div className="flex flex-col items-center rounded-2xl border border-dashed border-[#d0c4be] bg-white px-6 py-12 text-center dark:border-[#322d27] dark:bg-[#1c1a17]">
                    <h3 className="font-editorial text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                      No local PDF or TXT editions yet
                    </h3>
                    <p className="mt-2 max-w-md text-sm text-[#4d4540] dark:text-[#b5aba0]">
                      Drop any PDF or plain-text book to read it inside Voluma&apos;s interactive 3D
                      volume viewer—saved privately in your browser.
                    </p>
                    <button
                      type="button"
                      onClick={() => setIsUploadOpen(true)}
                      className="mt-6 rounded-full bg-[#1c1c18] px-6 py-2.5 text-xs font-semibold text-[#fdf9f3] hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
                    >
                      Upload PDF / TXT
                    </button>
                  </div>
                ) : null}
              </section>
            )}

          {activeNav !== 'my-library' &&
            !(
              activeSection === 'saved' &&
              filteredBooks.length === 0 &&
              filteredUploadedBooks.length > 0
            ) && (
              <>
                <FilterBar
                  selectedGenre={selectedGenre}
                  onSelectGenre={(genre) => updateLibraryParams({ genre, subject: '' })}
                  sortBy={sortBy}
                  onSortChange={(sort) => updateLibraryParams({ sort })}
                />

                {selectedSubject.length >= 2 && activeSection === 'library' && searchQuery.trim() === '' && (
                  <div className="mb-5 flex items-center gap-2">
                    <span className="rounded-full bg-[#7d562d]/12 px-3 py-1 text-xs font-medium text-[#7d562d] dark:bg-[#f0bd8b]/15 dark:text-[#f0bd8b]">
                      Topic: {selectedSubject}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateLibraryParams({ subject: '' })}
                      className="cursor-pointer text-xs font-medium text-[#7e7570] underline hover:text-[#1c1c18] dark:text-[#a19589] dark:hover:text-[#f4efe6]"
                    >
                      Clear topic
                    </button>
                  </div>
                )}

                {(selectedSubject.length < 2 || trimmedQuery) && (
                  <CatalogGrid
                    books={filteredBooks}
                    emptyHeading={
                      activeSection === 'saved'
                        ? 'Your reading list is empty'
                        : 'No matching editions found'
                    }
                    emptyBody={
                      activeSection === 'saved'
                        ? 'Open any book details page and select Add to Shelf, or upload a PDF/TXT to keep it here.'
                        : 'Try adjusting your search or explore another shelf.'
                    }
                    hideEmptyState={
                      activeSection === 'library' && Boolean(trimmedQuery || activeArchiveSubject)
                    }
                    onSelectBook={(book) => cacheArchiveBook(book)}
                    onResetFilters={handleResetFilters}
                  />
                )}

                {activeArchiveSubject.length >= 2 && (
                  <section
                    aria-label={`${selectedSubject || selectedGenre} Archive Editions`}
                    className={
                      selectedSubject.length >= 2
                        ? 'py-4'
                        : 'mt-4 border-t border-[#d0c4be]/40 py-8 dark:border-[#322d27]'
                    }
                  >
                    <h2 className="font-editorial text-2xl font-semibold text-[#1c1c18] sm:text-3xl dark:text-[#f4efe6]">
                      {selectedSubject ? `Topic: ${selectedSubject}` : `More in ${selectedGenre}`}
                    </h2>
                    {(!subjectResults || subjectResults.isLoading) && (
                      <p role="status" className="py-4 text-sm text-[#4d4540] dark:text-[#b5aba0]">
                        Finding readable {selectedSubject || selectedGenre} editions…
                      </p>
                    )}
                    {subjectResults?.error && (
                      <p role="alert" className="py-4 text-sm text-[#ba1a1a] dark:text-[#ff8a80]">
                        {subjectResults.error}
                      </p>
                    )}
                    <CatalogGrid
                      books={visibleGenreArchiveBooks}
                      hideEmptyState
                      onSelectBook={cacheArchiveBook}
                      onResetFilters={handleResetFilters}
                    />
                    {subjectResults?.nextPage && (
                      <button
                        type="button"
                        onClick={handleLoadMoreSubject}
                        disabled={subjectResults.isLoadingMore}
                        className="mt-4 rounded-full bg-[#1c1c18] px-6 py-2.5 text-xs font-semibold text-[#fdf9f3] disabled:opacity-50 dark:bg-[#f4efe6] dark:text-[#141210]"
                      >
                        {subjectResults.isLoadingMore ? 'Loading more editions…' : 'Load more editions'}
                      </button>
                    )}
                    {subjectResults && !subjectResults.isLoading && !subjectResults.error &&
                      !subjectResults.nextPage && visibleGenreArchiveBooks.length === 0 && (
                        <p className="py-4 text-sm text-[#4d4540] dark:text-[#b5aba0]">
                          No additional editions found.
                        </p>
                      )}
                  </section>
                )}

                {activeNav === 'all-books' && trimmedQuery.length === 1 &&
                  filteredBooks.length === 0 && filteredUploadedBooks.length === 0 && (
                    <p role="status" className="py-6 text-sm text-[#4d4540] dark:text-[#b5aba0]">
                      Enter at least two characters to search the wider catalog.
                    </p>
                  )}

                {remoteQuery && (
                  <section aria-label="Wider catalog" className="mt-4 py-6">
                    <div role="status" className="text-sm text-[#4d4540] dark:text-[#b5aba0]">
                      {archiveSearch.isLoading && 'Searching the wider catalog…'}
                      {archiveResult?.isLoadingMore && 'Searching for more editions…'}
                      {archiveResult && !archiveResult.error && !archiveResult.nextPage &&
                        visibleArchiveBooks.length === 0 && filteredBooks.length === 0 &&
                        filteredUploadedBooks.length === 0 &&
                        (uploadedBooksReady ? 'No results' : 'Checking your local library…')}
                    </div>
                    {archiveResult?.error && (
                      <div className="mb-4 text-sm text-[#ba1a1a] dark:text-[#ff8a80]">
                        <p role="alert">{archiveResult.error}</p>
                        {!archiveResult.nextPage && (
                          <button type="button" onClick={archiveSearch.retry} className="mt-2 underline">
                            Retry search
                          </button>
                        )}
                      </div>
                    )}
                    {visibleArchiveBooks.length > 0 && (
                      <>
                        <h2 className="font-editorial text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                          Wider catalog
                        </h2>
                        <CatalogGrid
                          books={visibleArchiveBooks}
                          onSelectBook={cacheArchiveBook}
                          onResetFilters={handleResetFilters}
                        />
                      </>
                    )}
                    {archiveResult?.nextPage && (
                      <button
                        type="button"
                        onClick={() => void archiveSearch.loadMore()}
                        disabled={archiveResult.isLoadingMore}
                        className="mt-4 rounded-full bg-[#1c1c18] px-6 py-2.5 text-xs font-semibold text-[#fdf9f3] disabled:opacity-50 dark:bg-[#f4efe6] dark:text-[#141210]"
                      >
                        {archiveResult.error ? 'Retry loading more' : 'Load more editions'}
                      </button>
                    )}
                  </section>
                )}
              </>
            )}
        </>
      )}
    </div>
  );

  const handleAcceptAllConsent = useCallback(() => {
    setConsent(saveConsentPreferences({ functional: true, analytics: true }));
  }, []);

  const handleRejectNonEssentialConsent = useCallback(() => {
    setConsent(saveConsentPreferences({ functional: false, analytics: false }));
  }, []);

  const handleSaveCustomConsent = useCallback(
    (prefs: { functional: boolean; analytics: boolean }) => {
      setConsent(saveConsentPreferences(prefs));
    },
    []
  );

  const handleLocalDataCleared = useCallback(() => {
    setUploadedBooks([]);
    setProgressMap({});
    setSavedIds([]);
    setLastRead(null);
  }, []);

  const footerElement = (
    <SiteFooter
      onOpenPrivacySettings={() => setIsPrivacyModalOpen(true)}
      beforeLinks={location.pathname === '/' && showShelvesHome && (
        <Suspense fallback={<div className="falling-books-placeholder" aria-hidden="true" />}>
          <FallingBooks books={spotlightBooks} onOpen={openBookDetails} paused={motionPaused} />
        </Suspense>
      )}
    />
  );

  if (isReadRoute) {
    return (
      <ErrorBoundary>
        <Routes>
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
          <Route
            path="*"
            element={
              <Suspense fallback={null}>
                <NotFoundPage />
              </Suspense>
            }
          />
        </Routes>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <AppShell
        activeNav={activeNav}
        onSelectNav={(nav) => {
          if (nav === 'home') {
            updateLibraryParams({ tab: 'home', genre: 'All', sort: 'popular', q: '' });
          } else if (nav === 'all-books') {
            updateLibraryParams({ tab: 'all-books' });
          } else if (nav === 'my-library') {
            updateLibraryParams({ tab: 'my-library', genre: 'All' });
          } else if (nav === 'saved') {
            updateLibraryParams({ tab: 'saved' });
          }
        }}
        onOpenUpload={() => setIsUploadOpen(true)}
        savedCount={savedSet.size}
        motionPaused={motionPaused}
        reducedMotion={reducedMotion}
        onToggleMotion={toggleMotion}
        searchQuery={searchQuery}
        onSearchChange={(val) => updateLibraryParams({ q: val })}
        siteTheme={siteTheme}
        onToggleSiteTheme={handleToggleSiteTheme}
        continueBook={featuredBook}
        continueProgress={
          progressMap[String(featuredBook.id)] ??
          (lastRead?.bookId === featuredBook.id ? lastRead : null)
        }
        authNotice={authNotice}
        onDismissAuthNotice={clearAuthNotice}
        isOffline={isOffline}
        onOpenPrivacySettings={() => setIsPrivacyModalOpen(true)}
        footer={footerElement}
      >
        <Suspense
          fallback={
            <div className="mx-auto max-w-6xl px-4 py-16 text-xs text-[#73716C] dark:text-[#9A958C]">
              Loading page…
            </div>
          }
        >
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <RouteSEO {...homeSeoProps} />
                  {libraryHomeElement}
                  {!isScrollModalOpen && (activeNav === 'home' || activeNav === 'all-books') && (
                    <BackToTopButton
                      onScrollToTop={scrollToTop}
                      showAfterPixels={activeNav === 'all-books' ? 280 : 480}
                    />
                  )}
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
                  onSelectBook={(book) => cacheArchiveBook(book)}
                  onExploreGenre={(genre) =>
                    updateLibraryParams({ tab: 'all-books', genre, subject: '' })
                  }
                  onExploreSubject={(subject) => updateLibraryParams({ subject })}
                />
              }
            />
            <Route path="/about" element={<AboutPage />} />
            <Route
              path="/privacy"
              element={<PrivacyPage onOpenPrivacySettings={() => setIsPrivacyModalOpen(true)} />}
            />
            <Route path="/terms" element={<TermsPage />} />
            <Route
              path="/cookies"
              element={
                <CookiePolicyPage onOpenPrivacySettings={() => setIsPrivacyModalOpen(true)} />
              }
            />
            <Route path="/faq" element={<FaqPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/disclaimer" element={<DisclaimerPage />} />
            <Route path="/copyright" element={<CopyrightPolicyPage />} />
            <Route path="/accessibility" element={<AccessibilityPage />} />
            <Route path="/changelog" element={<ChangelogPage />} />
            <Route path="/sitemap" element={<HtmlSitemapPage />} />
            <Route
              path="/currently-reading"
              element={
                <CurrentlyReadingPage
                  books={allCurrentlyReadingBooks}
                  progressMap={progressMap}
                  badgeByBookId={uploadedBadges}
                  onSelectBook={(book) => cacheArchiveBook(book)}
                  onRemoveBook={(bookId) => void handleRemoveFromCurrentlyReading(bookId)}
                />
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </AppShell>

      <CookieConsentBanner
        visible={consent === null && !isPrivacyModalOpen}
        onAcceptAll={handleAcceptAllConsent}
        onRejectAll={handleRejectNonEssentialConsent}
        onOpenCustomise={() => setIsPrivacyModalOpen(true)}
      />

      {isPrivacyModalOpen && (
        <Suspense fallback={null}>
          <PrivacyPreferencesModal
            isOpen={isPrivacyModalOpen}
            currentConsent={consent}
            onSave={handleSaveCustomConsent}
            onAcceptAll={handleAcceptAllConsent}
            onRejectAll={handleRejectNonEssentialConsent}
            onLocalDataCleared={handleLocalDataCleared}
            onClose={() => setIsPrivacyModalOpen(false)}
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
    </ErrorBoundary>
  );
}
