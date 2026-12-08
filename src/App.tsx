import { Suspense, lazy, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { stopAmbience } from './services/ambienceAudio';
import {
  Link,
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
  type Location,
} from 'react-router-dom';
import { AppShell, type ShellNavKey } from './components/AppShell';
import { BackToTopButton } from './components/BackToTopButton';
import { BookPreview } from './components/BookPreview';
import QuickBookReader from './components/QuickBookReader';
import { BookPreviewActiveContext, BookPreviewContext, type BookPreviewSource } from './components/bookPreviewSource';
import './book-preview.css';
import { BookshelfRow, CatalogShelves } from './components/BookshelfRow';
import { CatalogGrid } from './components/CatalogGrid';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { CurrentlyReadingShelf } from './components/CurrentlyReadingShelf';
import { EditorialHero } from './components/EditorialHero';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FilterBar, type GenreFilter } from './components/FilterBar';
import { HomeFaqSection } from './components/HomeFaqSection';
import { DiscoverBooks } from './components/home/DiscoverBooks';
import { HomeMotion } from './components/home/HomeMotion';
import { HomeMarquee } from './components/home/HomeMarquee';
import { LibraryShowcase, ReadingRoom } from './components/home/LibraryShowcase';
import { SiteFooter } from './components/SiteFooter';
import { useAuth } from './context/AuthContext';
import { CUSTOM_BOOKS } from './data/customBooks';
import { HARRY_POTTER_BOOKS } from './data/harryPotterBooks';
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
  writeLastProgress,
  writeProgressMap,
  writeSavedBookIds,
} from './utils/readingStorage';
import {
  applyConsentPreferences,
  readStoredConsent,
  saveConsentPreferences,
  type CookieConsentPreferences,
} from './utils/consent';
import {
  deleteUploadedBook,
  getUploadedBookData,
  listUploadedBooks,
  saveUploadedBook,
  type UploadedBookSummary,
} from './utils/uploadedBooksStorage';

const harryPotterSeries = HARRY_POTTER_BOOKS.slice(1);
const catalogBooks = [...TOP_100_BOOKS, ...harryPotterSeries];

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

function BookPreviewSEO({ book }: { book: BookEntry | null }) {
  const numericId = book?.id;
  const siteBaseUrl = getSiteBaseUrl();
  const showcaseEdition = HARRY_POTTER_BOOKS.some((edition) => edition.id === numericId);

  const yearLabel = book
    ? book.year < 0
      ? `${Math.abs(book.year)} BCE`
      : String(book.year)
    : '';

  useSEO({
    title: book
      ? showcaseEdition ? `${book.title} — Voluma` : `Read ${book.title} by ${book.author} Free Online — Voluma 3D`
      : 'Voluma — Free Books Online | Interactive 3D Ebook Library',
    description: book
      ? showcaseEdition ? book.summary : `Read ${book.title} (${yearLabel}) by ${book.author} free online in an interactive 3D hardcover reader. ${book.summary.slice(0, 120)}`
      : 'Read the top 100 best books of all time free online in a realistic 3D page-flipping reader.',
    canonicalPath: book && book.id > 0 ? `/book/${book.id}` : '/',
    ogType: book ? 'book' : 'website',
    ogImage: book?.coverUrl || undefined,
    noindex: !book || book.id < 0 || showcaseEdition,
    jsonLd:
      book && book.id > 0 && !showcaseEdition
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

  return null;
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
      <div className="folio-ui">
        <UnresolvedEdition status={status} retry={retry} local={numericId < 0} />
      </div>
    );
  }

  const routeState = location.state as { fromUpload?: boolean; fromPreview?: boolean } | null;
  const closeReader = () => {
    prefetchedRef.current = null;
    if (routeState?.fromPreview) navigate(-1);
    else if (routeState?.fromUpload || book.id < 0) navigate('/');
    else navigate(`/book/${book.id}`);
  };

  if (searchParams.get('mode') === '2d') {
    return <QuickBookReader key={book.id} book={book} onClose={closeReader} />;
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

  return (
    <Suspense
      fallback={
        <div className="voluma-reader-opening fixed inset-0 z-40 flex items-center justify-center" role="status">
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
        onClose={closeReader}
      />
    </Suspense>
  );
}

interface PreviewSession {
  book: BookEntry;
  background: Location;
  source?: BookPreviewSource;
  focus: HTMLElement | null;
  scrollRestoration: ScrollRestoration;
  entryKey?: string;
  arrived: boolean;
}

const browseLocation: Location = { pathname: '/', search: '?tab=all-books', hash: '', key: 'preview-browse', state: null };

export default function App() {
  const motionPaused = useLibraryMotion();
  const { user, authNotice, clearAuthNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [, setSearchParams] = useSearchParams();
  const isReadRoute = Boolean(useMatch('/read/:bookId'));
  useEffect(() => {
    if (!isReadRoute) {
      stopAmbience(true);
    }
  }, [isReadRoute]);
  useEffect(() => () => stopAmbience(true), []);
  const isQuickReaderRoute = isReadRoute && new URLSearchParams(location.search).get('mode') === '2d';
  const detailsMatch = useMatch('/book/:bookId');
  const [preview, setPreview] = useState<PreviewSession | null>(null);
  const [directClosing, setDirectClosing] = useState(false);
  const closingKey = useRef<string | null>(null);
  const localPreview = (location.state as { localPreview?: number } | null)?.localPreview;
  const rawPreviewId = detailsMatch?.params.bookId ?? '';
  const previewId = detailsMatch ? (/^-?[1-9]\d*$/.test(rawPreviewId) ? Number(rawPreviewId) : NaN) : localPreview;
  const inPagePreview = Boolean(preview && (preview.entryKey
    ? preview.entryKey === location.key
    : previewId === preview.book.id && location.key !== preview.background.key));
  const isReturning = Boolean(preview?.entryKey && !inPagePreview && location.key === preview.background.key);
  const keepPreviewBackground = Boolean(preview && (inPagePreview || isReturning || isReadRoute));
  const pageLocation = keepPreviewBackground ? preview!.background : detailsMatch || isQuickReaderRoute ? browseLocation : location;
  const searchParams = useMemo(() => new URLSearchParams(pageLocation.search), [pageLocation.search]);

  useLayoutEffect(() => {
    if (inPagePreview && preview) preview.entryKey = location.key;
  }, [inPagePreview, location.key, preview]);

  useLayoutEffect(() => {
    if (preview?.entryKey && !keepPreviewBackground) setPreview(null);
    if (!isReturning && closingKey.current && closingKey.current !== location.key) {
      closingKey.current = null;
      setDirectClosing(false);
    }
  }, [isReturning, keepPreviewBackground, location.key, preview]);

  useLayoutEffect(() => {
    if (!preview) return;
    history.scrollRestoration = 'manual';
    return () => { history.scrollRestoration = preview.scrollRestoration; };
  }, [preview?.scrollRestoration]);

  const [isUploadOpen, setIsUploadOpen] = useState(false);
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

  const searchQuery = searchParams.get('q') ?? '';
  const selectedSubject = (searchParams.get('subject') ?? '').trim();
  const selectedGenre: GenreFilter =
    parseGenreParam(searchParams.get('genre'));
  const sortBy: SortOption =
    parseSortParam(searchParams.get('sort'));

  const rawTab = searchParams.get('tab');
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
  const [catalogSearchRequest, setCatalogSearchRequest] = useState(0);
  const [pendingDeleteBook, setPendingDeleteBook] = useState<BookEntry | null>(null);
  const hasMountedRef = useRef(false);
  useEffect(() => {
    hasMountedRef.current = true;
  }, []);

  const isScrollModalOpen = Boolean(isReadRoute || detailsMatch || inPagePreview || isReturning || isUploadOpen || isPrivacyModalOpen);
  const scrollViewKey = `${pageLocation.pathname}:${activeNav}`;
  const { scrollToTop } = useSmoothScroll({
    isModalOpen: isScrollModalOpen,
    resetScrollKey: !isReadRoute || keepPreviewBackground
      ? activeNav === 'all-books' ? scrollViewKey : `${scrollViewKey}:${selectedGenre}:${selectedSubject}`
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

  const handleOpenCatalogSearch = useCallback(() => {
    setCatalogSearchRequest((count) => count + 1);
    if (location.pathname !== '/' || activeNav !== 'all-books') {
      startTransition(() => {
        updateLibraryParams({ tab: 'all-books' });
      });
    } else if (window.scrollY > 0) {
      scrollToTop();
    }
  }, [activeNav, location.pathname, scrollToTop, updateLibraryParams]);

  // Restore locally uploaded PDF/TXT editions from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    listUploadedBooks().then(async (items) => {
      if (cancelled) return;
      setUploadedBooks(items);
      setUploadedBooksReady(true);

      const missingCovers = items.filter(
        (item) =>
          item.kind === 'pdf' &&
          !item.book.coverUrl &&
          item.book.flipbookConfig?.coverTheme !== 'cloth'
      );
      if (missingCovers.length === 0) return;

      try {
        const { loadPdfFromBuffer, loadPdfFromUrl, renderPdfCoverDataUrl } = await import('./services/pdfLoader');
        for (const summary of missingCovers) {
          if (cancelled) return;
          const record = await getUploadedBookData(summary.id);
          if (!record || cancelled) continue;

          const loaded = record.pdfData
            ? await loadPdfFromBuffer(record.pdfData, record.book).catch(() => null)
            : record.book.contentUrl
              ? await loadPdfFromUrl(record.book.contentUrl, record.book).catch(() => null)
              : null;
          if (!loaded?.pdfDocument || cancelled) continue;

          const coverUrl = await renderPdfCoverDataUrl(loaded.pdfDocument).catch(() => '');
          if (!coverUrl || cancelled) continue;

          const updatedBook = { ...record.book, coverUrl };
          await saveUploadedBook({ ...record, book: updatedBook });
          if (!cancelled) {
            setUploadedBooks((prev) =>
              prev.map((entry) =>
                entry.id === summary.id ? { ...entry, book: updatedBook } : entry
              )
            );
          }
        }
      } catch {
        // Non-fatal: fallback editorial cover remains visible if PDF cover hydration fails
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
      return TOP_100_BOOKS.find((b) => b.id === id)
        ?? HARRY_POTTER_BOOKS.find((b) => b.id === id)
        ?? getCachedArchiveBook(id);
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
      const match = findBookById(lastRead.bookId);
      if (match) return match;
    }
    return TOP_100_BOOKS[0]!;
  }, [lastRead, findBookById]);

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

    const basePool: BookEntry[] = [...catalogBooks];
    if (activeSection === 'saved') {
      // Keep the alternate first-book edition available to readers who already saved it.
      basePool.push(...HARRY_POTTER_BOOKS.slice(0, 1));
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
  const carouselOrder = useRef({ locationKey: pageLocation.key, books: spotlightBooks });
  if (carouselOrder.current.locationKey !== pageLocation.key) {
    carouselOrder.current = { locationKey: pageLocation.key, books: spotlightBooks };
  }
  const heroBooks = carouselOrder.current.books;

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

  const footerPileBooks = useMemo(
    () => [...heroBooks, ...essentialClassicsShelf],
    [heroBooks, essentialClassicsShelf]
  );

  const nonfictionShelf = useMemo(() => {
    const genres = nonfictionFilter === 'All' ? NONFICTION_FILTERS : [nonfictionFilter];
    return TOP_100_BOOKS.filter((book) => genres.some((genre) => genre === book.genre)).slice(0, 6);
  }, [nonfictionFilter]);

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

  const directEdition = useResolvedBook(keepPreviewBackground ? NaN : previewId ?? NaN, findBookById, uploadedBooksReady);
  const openBookDetails = useCallback((book: BookEntry, source?: BookPreviewSource) => {
    if (preview || detailsMatch || isReturning || directClosing) return;
    cacheArchiveBook(book);
    const focus = source?.trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const scrollRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    setPreview({ book, source, background: location, focus, scrollRestoration, arrived: false });
    if (book.id > 0) navigate(`/book/${book.id}`);
    else navigate(`${location.pathname}${location.search}${location.hash}`, { state: { localPreview: book.id } });
  }, [detailsMatch, directClosing, isReturning, location, navigate, preview]);

  const previewBook = keepPreviewBackground ? preview?.book : directEdition.book;

  const closePreview = () => {
    if (isReturning || directClosing || closingKey.current === location.key) return;
    closingKey.current = location.key;
    if (inPagePreview) navigate(-1);
    else setDirectClosing(true);
  };
  const finishPreview = () => {
    closingKey.current = null;
    if (preview && isReturning) {
      const focus = preview.focus;
      setPreview(null);
      requestAnimationFrame(() => {
        if (focus?.isConnected && (!preview.source || preview.source.measure())) focus.focus({ preventScroll: true });
        else {
          document.getElementById('main-content')?.focus({ preventScroll: true });
        }
      });
    } else if (directClosing) {
      setDirectClosing(false);
      navigate('/?tab=all-books', { replace: true });
      requestAnimationFrame(() => document.getElementById('main-content')?.focus({ preventScroll: true }));
    }
  };
  const readFromPreview = (book: BookEntry, mode: '3d' | '2d', loaded?: LoadedBook) => {
    if (isReturning || directClosing || closingKey.current === location.key) return;
    if (preview) preview.arrived = true;
    prefetchedRef.current = loaded ?? null;
    const savedPage = progressMap[String(book.id)]?.currentPage ??
      (lastRead?.bookId === book.id ? lastRead.currentPage : 1);
    const search = mode === '2d' ? 'mode=2d' : `page=${Math.max(1, savedPage)}`;
    navigate(`/read/${book.id}?${search}`, { state: { fromPreview: true } });
  };

  const libraryHomeElement = (
    <div className="w-full">
      {showShelvesHome ? (
        <HomeMotion key={pageLocation.key} paused={motionPaused}>
          <EditorialHero
            spotlightBooks={heroBooks}
            onOpenPdf={() => setIsUploadOpen(true)}
            lastRead={lastRead}
            onOpenBook={openBookDetails}
            onBrowse={() => updateLibraryParams({ tab: 'all-books', genre: 'All', q: '', subject: '' })}
            motionPaused={motionPaused}
            previewOpen={keepPreviewBackground}
          />
          <DiscoverBooks books={CUSTOM_BOOKS.slice(0, 8)} paused={motionPaused} onOpen={openBookDetails} />

          <section className="collection section-pad voluma-home-shelves" aria-label="Library shelves">
            <div className="collection-tools">
              <div className="genre-tabs" role="group" aria-label="Browse by genre">
                <button type="button" className="active" onClick={() => updateLibraryParams({ tab: 'all-books', genre: 'All', subject: '', q: '' })}>
                  All books<sup>{catalogBooks.length}</sup>
                </button>
                {BOOK_GENRES.map((genre) => (
                  <button key={genre} type="button" onClick={() => updateLibraryParams({ tab: 'all-books', genre, subject: '', q: '' })}>
                    {genre}
                  </button>
                ))}
              </div>
              <label className="voluma-mobile-genres">
                <span className="sr-only">Browse by genre</span>
                <select
                  value=""
                  onChange={(event) => {
                    const genre = BOOK_GENRES.find((entry) => entry === event.target.value) ?? 'All';
                    updateLibraryParams({ tab: 'all-books', genre, subject: '', q: '' });
                  }}
                >
                  <option value="" disabled>Browse by genre</option>
                  <option value="All">All books ({catalogBooks.length})</option>
                  {BOOK_GENRES.map((genre) => <option key={genre} value={genre}>{genre}</option>)}
                </select>
              </label>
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
            shelfBooks={harryPotterSeries}
            onOpen={openBookDetails}
            paused={motionPaused}
            onBrowse={(genre) => updateLibraryParams({ tab: 'all-books', genre: genre ?? 'All', subject: '', q: '' })}
          />
          <HomeMarquee lines={[
            'Pick up where you left off.',
            'Discover your next favorite classic.',
            'Save the books you want to come back to.',
            'Bring your own book to the library.',
            'Turn the page in 3D.',
          ]} />
          <ReadingRoom
            book={featuredBook}
            onOpen={openBookDetails}
            onRead={() => handleLaunch3D(featuredBook)}
            paused={motionPaused}
          />
          <div className="section-pad voluma-home-faq"><HomeFaqSection /></div>
        </HomeMotion>
      ) : (
        <div key={activeNav} className="voluma-catalog-view" data-enter={hasMountedRef.current ? '' : undefined}>
          <header className="section-title voluma-catalog-heading">
            <div>
              <span className="eyebrow">The library</span>
              <h1>{activeNav === 'my-library' ? 'My Library' : activeNav === 'saved' ? 'Saved books' : trimmedQuery ? 'Search results' : 'All Books'}</h1>
            </div>
            {activeNav === 'my-library' && (
              <button type="button" className="button ink-button" onClick={() => setIsUploadOpen(true)}>
                Upload PDF / TXT
              </button>
            )}
          </header>

          {(activeNav === 'my-library' || (activeNav !== 'all-books' && filteredUploadedBooks.length > 0)) && (
              <section aria-label="Your uploaded editions" className="mb-8">
                {filteredUploadedBooks.length > 0 ? (
                  <CatalogShelves
                    books={filteredUploadedBooks.map((item) => item.book)}
                    badgeByBookId={uploadedBadges}
                    progressMap={progressMap}
                    onRemoveBook={(id) => {
                      const target = uploadedBooks.find((item) => item.id === id)?.book;
                      if (target) setPendingDeleteBook(target);
                    }}
                  />
                ) : activeNav === 'my-library' ? (
                  uploadedBooksReady ? (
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
                      className="button ink-button mt-6"
                    >
                      Upload PDF / TXT
                    </button>
                  </div>
                  ) : (
                    <div className="min-h-[260px]" aria-hidden="true" />
                  )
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
                  onSelectGenre={(genre) => updateLibraryParams({
                    genre,
                    subject: '',
                    tab: activeNav === 'all-books' ? 'all-books' : undefined,
                  })}
                  sortBy={sortBy}
                  onSortChange={(sort) => updateLibraryParams({ sort })}
                  searchQuery={searchQuery}
                  onSearchChange={(q) => updateLibraryParams({ q })}
                  count={activeSection === 'saved' ? savedSet.size : catalogBooks.length}
                  searchOpenRequest={catalogSearchRequest}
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
                    savedSet={savedSet}
                    onToggleSave={handleToggleSave}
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
                    savedSet={savedSet}
                    onToggleSave={handleToggleSave}
                    />
                    {subjectResults?.nextPage && (
                      <button
                        type="button"
                        onClick={handleLoadMoreSubject}
                        disabled={subjectResults.isLoadingMore}
                        className="button outline mt-4"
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
                    savedSet={savedSet}
                    onToggleSave={handleToggleSave}
                        />
                      </>
                    )}
                    {archiveResult?.nextPage && (
                      <button
                        type="button"
                        onClick={() => void archiveSearch.loadMore()}
                        disabled={archiveResult.isLoadingMore}
                        className="button outline mt-4"
                      >
                        {archiveResult.error ? 'Retry loading more' : 'Load more editions'}
                      </button>
                    )}
                  </section>
                )}
              </>
            )}
        </div>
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
      beforeLinks={pageLocation.pathname === '/' && showShelvesHome && (
        <Suspense fallback={<div className="falling-books-placeholder" aria-hidden="true" />}>
          <FallingBooks books={footerPileBooks} onOpen={openBookDetails} paused={motionPaused} frozen={keepPreviewBackground} />
        </Suspense>
      )}
    />
  );

  return (
    <ErrorBoundary>
      <BookPreviewContext.Provider value={openBookDetails}>
      <BookPreviewActiveContext.Provider value={keepPreviewBackground}>
      {(!isReadRoute || keepPreviewBackground || isQuickReaderRoute) && <div inert={isReadRoute} data-preview-reader-background={isReadRoute ? '' : undefined}>
      <AppShell
        pagePath={pageLocation.pathname}
        activeNav={activeNav}
        onSelectNav={(nav) => {
          setCatalogSearchRequest(0);
          startTransition(() => {
            if (nav === 'home') {
              updateLibraryParams({ tab: 'home', genre: 'All', sort: 'popular', q: '' });
            } else if (nav === 'all-books') {
              updateLibraryParams({ tab: 'all-books' });
            } else if (nav === 'my-library') {
              updateLibraryParams({ tab: 'my-library', genre: 'All' });
            } else if (nav === 'saved') {
              updateLibraryParams({ tab: 'saved' });
            }
          });
        }}
        onOpenSearch={handleOpenCatalogSearch}
        onOpenUpload={() => setIsUploadOpen(true)}
        savedCount={savedSet.size}
        motionPaused={motionPaused}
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
          <Routes location={pageLocation}>
            <Route
              path="/"
              element={
                <>
                  {!detailsMatch && !inPagePreview && !isReadRoute && <RouteSEO {...homeSeoProps} />}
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
                  isLoading={!uploadedBooksReady}
                  onSelectBook={(book) => cacheArchiveBook(book)}
                  onRemoveBook={(bookId) => void handleRemoveFromCurrentlyReading(bookId)}
                />
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </AppShell>
      </div>}
      {isReadRoute ? (
        <Routes>
          <Route path="/read/:bookId" element={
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
          } />
        </Routes>
      ) : !isReturning && (detailsMatch || inPagePreview) && <BookPreviewSEO book={previewBook ?? null} />}
      {previewBook && (!isReadRoute || keepPreviewBackground) && (
        <BookPreview
          key={previewBook.id}
          book={previewBook}
          source={keepPreviewBackground ? preview?.source : undefined}
          arrived={Boolean(keepPreviewBackground && preview?.arrived)}
          closing={isReturning || directClosing}
          suspended={isReadRoute}
          reducedMotion={motionPaused}
          saved={savedSet.has(previewBook.id)}
          knownPages={previewBook.contentType === 'txt' ? undefined : progressMap[String(previewBook.id)]?.totalPages}
          onArrive={() => { if (preview) preview.arrived = true; }}
          onClose={closePreview}
          onExited={finishPreview}
          onSave={() => handleToggleSave(previewBook.id)}
          onRead={(mode, loaded) => readFromPreview(previewBook, mode, loaded)}
        />
      )}
      {!isReadRoute && detailsMatch && !previewBook && (
        <div className="voluma-preview-unresolved folio-ui">
          <UnresolvedEdition status={directEdition.status} retry={directEdition.retry} local={Boolean(previewId && previewId < 0)} />
          <Link to="/?tab=all-books" replace>Browse the shelves</Link>
        </div>
      )}
      </BookPreviewActiveContext.Provider>
      </BookPreviewContext.Provider>


      <CookieConsentBanner
        visible={!isReadRoute && consent === null && !isPrivacyModalOpen}
        onAcceptAll={handleAcceptAllConsent}
        onRejectAll={handleRejectNonEssentialConsent}
        onOpenCustomise={() => setIsPrivacyModalOpen(true)}
      />

      {!isReadRoute && isPrivacyModalOpen && (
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

      {!isReadRoute && isUploadOpen && (
        <Suspense fallback={null}>
          <UploadBookModal
            isOpen={isUploadOpen}
            onClose={() => setIsUploadOpen(false)}
            onLoaded={handleOpenUploadedBook}
          />
        </Suspense>
      )}

      {pendingDeleteBook && (
        <div
          className="voluma-overlay fixed inset-0 flex items-center justify-center p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-book-title"
          onClick={() => setPendingDeleteBook(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPendingDeleteBook(null);
          }}
        >
          <div
            className="voluma-dialog w-full max-w-sm rounded-2xl border p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-book-title" className="font-editorial text-xl font-semibold text-[var(--ink)]">
              Delete &ldquo;{pendingDeleteBook.title}&rdquo;?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
              This will permanently remove the uploaded book and its local reading progress from your browser.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                autoFocus
                onClick={() => setPendingDeleteBook(null)}
                className="rounded-full px-4 py-2 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingDeleteBook.id;
                  setPendingDeleteBook(null);
                  void handleDeleteUploadedBook(id);
                }}
                className="rounded-full bg-[#a9301e] px-4 py-2 text-xs font-medium text-white transition-transform hover:bg-[#8e2617] active:scale-[0.97]"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </ErrorBoundary>
  );
}
