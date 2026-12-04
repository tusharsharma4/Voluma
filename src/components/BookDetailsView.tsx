import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  Bookmark,
  Box,
  ChevronDown,
  ChevronRight,
  Feather,
  Globe,
  Heart,
  Library,
  Quote,
  Rotate3d,
  Share2,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { TOP_100_BOOKS } from '../data/top100Books';
import { getCachedBook, loadBookPages } from '../services/bookLoader';
import { fetchOpenLibraryDetails } from '../services/gutendexCatalog';
import { isDirectCorsCoverUrl, preloadCoverImage } from '../three/coverImageCache';
import type {
  BookEntry,
  LastReadProgress,
  LoadedBook,
  OpenLibraryWorkDetails,
} from '../types/book';
import { EditorialCover } from './EditorialCover';
import { Pdf2DScrollViewer } from './Pdf2DReader';

function formatOpenLibraryProse(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface BookDetailsViewProps {
  book: BookEntry;
  isSaved: boolean;
  savedProgress: LastReadProgress | null;
  onToggleSave: (bookId: number) => void;
  onDeleteLocal?: (bookId: number) => void;
  onOpen3D: (book: BookEntry, prefetched?: LoadedBook | null, pageOverride?: number) => void;
  onQuickReadOpenChange?: (open: boolean) => void;
  onSelectBook?: (book: BookEntry) => void;
  onExploreGenre?: (genre: BookEntry['genre']) => void;
  onExploreSubject?: (subject: string) => void;
  onBack: () => void;
}

interface ChapterEntry {
  roman: string;
  title: string;
  startPage: number;
  endPage: number;
  minutes: number;
}

const ROMAN_LIST = [
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX',
];

function extractChapters(loaded: LoadedBook | null): ChapterEntry[] {
  if (!loaded) return [];
  const bodyPages = loaded.pages.filter((p) => p.kind === 'body' && !p.illustrationUrl);
  if (bodyPages.length === 0) return [];

  const chapters: Array<{ title: string; startPage: number; endPage: number; words: number }> = [];
  for (const page of bodyPages) {
    const label = page.chapterTitle?.trim() || 'Opening Section';
    if (label === 'Frontispiece' || label === 'Illustration') continue;
    const words = page.text.trim() ? page.text.trim().split(/\s+/).length : 0;
    const prev = chapters[chapters.length - 1];
    if (!prev || prev.title !== label) {
      chapters.push({
        title: label,
        startPage: page.pageNumber,
        endPage: page.pageNumber,
        words,
      });
    } else {
      prev.endPage = page.pageNumber;
      prev.words += words;
    }
  }

  return chapters.slice(0, 24).map((ch, idx) => ({
    roman: ROMAN_LIST[idx] ?? String(idx + 1),
    title: ch.title,
    startPage: ch.startPage,
    endPage: ch.endPage,
    minutes: Math.max(1, Math.round(ch.words / 220)),
  }));
}

function extractOpeningQuote(loaded: LoadedBook | null, fallback: string): {
  quote: string;
  pageLabel: string;
} {
  if (!loaded) {
    return { quote: fallback, pageLabel: 'Curator’s Excerpt' };
  }
  const firstProsePage = loaded.pages.find(
    (p) => p.kind === 'body' && !p.illustrationUrl && p.text.trim().length > 60
  );
  if (!firstProsePage) {
    return { quote: fallback, pageLabel: 'Archival Edition' };
  }

  const firstPara = firstProsePage.text
    .split(/\n\s*\n+/)
    .find((para) => para.trim().length > 45)
    ?.trim();
  const raw = (firstPara ?? firstProsePage.text).replace(/\s+/g, ' ').trim();
  const sentenceMatch = /^(.{40,210}?[.!?]["”’)]?)(?:\s|$)/.exec(raw);
  const snippet = sentenceMatch
    ? sentenceMatch[1]!
    : raw.length > 185
      ? `${raw.slice(0, 182).trim()}…`
      : raw;

  return {
    quote: `“${snippet.replace(/^["“]+|["”]+$/g, '')}”`,
    pageLabel: `Opening Passage • Page ${firstProsePage.pageNumber}`,
  };
}

export function BookDetailsView({
  book,
  isSaved,
  savedProgress,
  onToggleSave,
  onDeleteLocal,
  onOpen3D,
  onQuickReadOpenChange,
  onSelectBook,
  onExploreGenre,
  onExploreSubject,
  onBack,
}: BookDetailsViewProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [coverTilt, setCoverTilt] = useState({ rx: 0, ry: 0, active: false });
  const [prefetchedBook, setPrefetchedBook] = useState<LoadedBook | null>(
    () => getCachedBook(book.id) ?? null
  );
  const [olDetails, setOlDetails] = useState<OpenLibraryWorkDetails | null>(null);
  const [isQuickReadOpen, setIsQuickReadOpen] = useState(false);
  const [quickReadError, setQuickReadError] = useState<string | null>(null);
  const [quickReadAttempt, setQuickReadAttempt] = useState(0);
  const [activeTab, setActiveTab] = useState<'overview' | 'typography' | 'controls'>('overview');
  const [showAllChapters, setShowAllChapters] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const quickReadScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setImgFailed(false);
    setIsQuickReadOpen(false);
    setActiveTab('overview');
    setShowAllChapters(false);

    // Pre-decode WebGL-ready cover image while user inspects details so 3D cover loads instantly
    void preloadCoverImage(book);
  }, [book]);

  useEffect(() => {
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
  }, [book, quickReadAttempt]);

  useEffect(() => {
    if (book.id < 0) {
      setOlDetails(null);
      return;
    }
    setOlDetails(null);
    const controller = new AbortController();
    fetchOpenLibraryDetails(book, controller.signal)
      .then((details) => {
        if (!controller.signal.aborted) {
          setOlDetails(details);
        }
      })
      .catch(() => {});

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

  const chapters = useMemo(() => extractChapters(prefetchedBook), [prefetchedBook]);
  const visibleChapters = showAllChapters ? chapters : chapters.slice(0, 5);
  const totalMinutes = useMemo(() => {
    if (!prefetchedBook) return null;
    if (isPdfUpload) return null;
    return Math.max(5, Math.round(prefetchedBook.totalWords / 220));
  }, [prefetchedBook, isPdfUpload]);

  const readingDurationLabel = useMemo(() => {
    if (!totalMinutes) return null;
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }, [totalMinutes]);

  const { quote, pageLabel } = useMemo(
    () => extractOpeningQuote(prefetchedBook, book.summary),
    [prefetchedBook, book.summary]
  );

  const spineDepthMm = useMemo(() => {
    const pages = prefetchedBook?.pages.length ?? 220;
    return (Math.min(48, Math.max(12, pages * 0.085))).toFixed(1);
  }, [prefetchedBook]);

  const relatedBooks = useMemo(() => {
    const sameGenre = TOP_100_BOOKS.filter(
      (b) => b.id !== book.id && b.genre === book.genre
    );
    const pool =
      sameGenre.length >= 4
        ? sameGenre
        : [...sameGenre, ...TOP_100_BOOKS.filter((b) => b.id !== book.id && b.genre !== book.genre)];
    return pool.slice(0, 4);
  }, [book.id, book.genre]);

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // Ignore clipboard permission denial
    }
  };

  const handleCoverMove = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    setCoverTilt({
      rx: (0.5 - y) * 14,
      ry: (x - 0.5) * 18,
      active: true,
    });
  };

  const lengthLabel = prefetchedBook
    ? isPdfUpload
      ? `${prefetchedBook.pages.length} PDF pages`
      : `${prefetchedBook.pages.length} p. (${prefetchedBook.totalWords.toLocaleString()} words)`
    : 'Loading manuscript…';

  const catalogNumber = isLocalUpload ? 'LOCAL' : `VOL-${book.id}`;

  return (
    <section aria-label={`Details for ${book.title}`} className="relative flex w-full flex-col">
      {/* Subtle Ambient Glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-20 right-16 -z-10 h-80 w-80 rounded-full bg-[#ffdcbd]/30 blur-3xl dark:bg-[#7d562d]/15"
      />

      {/* Top Breadcrumb & Utility Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 py-2">
        <nav className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[#4d4540] dark:text-[#b5aba0]">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
          >
            <Library className="h-4 w-4" />
            <span>Library</span>
          </button>
          <span className="text-[#d0c4be] dark:text-[#473f36]">/</span>
          <button
            type="button"
            onClick={() => onExploreGenre?.(book.genre)}
            className="transition-colors hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
          >
            {book.genre}
          </button>
          <span className="text-[#d0c4be] dark:text-[#473f36]">/</span>
          <span className="max-w-[220px] truncate text-[#1c1c18] sm:max-w-xs dark:text-[#f4efe6]">
            {book.title}
          </span>
        </nav>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f1ede7] px-2.5 py-1 text-[10px] font-bold tracking-widest uppercase text-[#7d562d] dark:bg-[#28241f] dark:text-[#f0bd8b]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#7d562d] dark:bg-[#f0bd8b]" />
            Catalog No. {catalogNumber}
          </span>
          <button
            type="button"
            onClick={() => void handleShare()}
            title="Copy book link"
            aria-label="Share book link"
            className="relative flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#4d4540] shadow-xs transition-colors hover:text-[#1c1c18] dark:bg-[#1c1a17] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]"
          >
            <Share2 className="h-4 w-4" />
            {copiedShare && (
              <span className="absolute -bottom-7 left-1/2 -translate-x-1/2 rounded bg-[#1c1c18] px-2 py-0.5 text-[10px] whitespace-nowrap text-white dark:bg-[#f4efe6] dark:text-[#141210]">
                Copied!
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleSave(book.id)}
            title={isSaved ? 'Remove from saved' : 'Save book'}
            aria-label={isSaved ? 'Remove from saved' : 'Save book'}
            className={`flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-xs transition-colors dark:bg-[#1c1a17] ${
              isSaved
                ? 'text-[#ba1a1a] dark:text-[#ff8a80]'
                : 'text-[#4d4540] hover:text-[#ba1a1a] dark:text-[#b5aba0]'
            }`}
          >
            <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main 12-Column Editorial Split */}
      <div className="grid grid-cols-12 items-start gap-7 lg:gap-8">
        {/* Left Column: Physical Showcase & Action Cluster */}
        <div className="col-span-12 flex flex-col gap-5 lg:col-span-5">
          {/* Hardcover Presentation Card */}
          <div className="relative flex flex-col items-center overflow-hidden rounded-xl bg-[#f7f3ed] p-6 shadow-xs sm:p-8 dark:bg-[#221f1b]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-white/75 via-transparent to-transparent dark:from-white/5"
            />

            <div className="z-10 mb-7 flex w-full items-center justify-between">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#7d562d] shadow-xs backdrop-blur-xs dark:bg-[#1c1a17]/90 dark:text-[#f0bd8b]">
                <Box className="h-3.5 w-3.5" />
                <span>3D Digitize Ready</span>
              </div>
              <div className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#1c1c18] shadow-xs backdrop-blur-xs dark:bg-[#1c1a17]/90 dark:text-[#f4efe6]">
                <Star className="h-3.5 w-3.5 fill-amber-600 text-amber-600" />
                <span>4.96</span>
              </div>
            </div>

            {/* Interactive 3D Tilting Hardcover Volume */}
            <div
              onMouseMove={handleCoverMove}
              onMouseLeave={() => setCoverTilt({ rx: 0, ry: 0, active: false })}
              onClick={() => onOpen3D(book, prefetchedBook)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpen3D(book, prefetchedBook);
                }
              }}
              aria-label={`Inspect and open ${book.title} in 3D viewer`}
              className="group relative my-2 cursor-pointer focus:outline-none"
              style={{ perspective: '1000px' }}
            >
              <div className="absolute -bottom-7 left-1/2 h-9 w-48 -translate-x-1/2 rounded-full bg-[#1c1c18]/25 blur-xl transition-all duration-300 group-hover:w-56 group-hover:bg-[#1c1c18]/35 dark:bg-black/60" />

              <div
                className="relative flex aspect-[2/3] w-56 overflow-hidden rounded-r-lg rounded-l-xs shadow-2xl transition-transform duration-300 ease-out sm:w-64"
                style={{
                  transform: coverTilt.active
                    ? `rotateX(${coverTilt.rx.toFixed(2)}deg) rotateY(${coverTilt.ry.toFixed(2)}deg) translateY(-6px)`
                    : 'rotateX(0deg) rotateY(0deg)',
                  transformStyle: 'preserve-3d',
                }}
              >
                <div className="z-20 h-full w-3.5 shrink-0 bg-gradient-to-r from-stone-950 via-stone-800/80 to-transparent opacity-80" />
                <div className="relative -ml-3.5 h-full w-full overflow-hidden bg-stone-900">
                  {showImage ? (
                    <img
                      src={book.coverUrl}
                      alt={`${book.title} by ${book.author}`}
                      crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
                      onLoad={(e) => {
                        if (e.currentTarget.naturalWidth <= 10) setImgFailed(true);
                      }}
                      onError={() => setImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <EditorialCover book={book} />
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-amber-200/15 to-transparent mix-blend-overlay" />
                  <div className="pointer-events-none absolute top-0 right-0 bottom-0 w-[2px] bg-white/25" />
                </div>
              </div>

              <div className="absolute right-3 bottom-3 flex items-center gap-1.5 rounded-full bg-[#1c1c18] px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase text-white opacity-90 shadow-lg transition-opacity group-hover:opacity-100 dark:bg-[#f4efe6] dark:text-[#141210]">
                <Rotate3d className="h-3.5 w-3.5" />
                <span>Open 3D</span>
              </div>
            </div>

            <div className="z-10 mt-6 flex flex-wrap items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#f1ede7] px-2.5 py-0.5 text-[11px] font-semibold text-[#4d4540] dark:bg-[#28241f] dark:text-[#d8cfc3]">
                <BadgeCheck className="h-3.5 w-3.5 text-[#7d562d] dark:text-[#f0bd8b]" />
                Archival Quality
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#f1ede7] px-2.5 py-0.5 text-[11px] font-semibold text-[#4d4540] dark:bg-[#28241f] dark:text-[#d8cfc3]">
                <Globe className="h-3.5 w-3.5 text-[#7d562d] dark:text-[#f0bd8b]" />
                {isLocalUpload ? 'Local Storage' : 'Public Domain'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#f1ede7] px-2.5 py-0.5 text-[11px] font-semibold text-[#4d4540] dark:bg-[#28241f] dark:text-[#d8cfc3]">
                <Sparkles className="h-3.5 w-3.5 text-[#7d562d] dark:text-[#f0bd8b]" />
                Justified Serif
              </span>
            </div>
          </div>

          {/* Primary Action Cluster */}
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => onOpen3D(book, prefetchedBook)}
              className="group flex w-full items-center justify-center gap-3 rounded-full bg-[#1c1c18] px-6 py-4 text-[13px] font-semibold tracking-wider uppercase text-white shadow-md transition-all hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
            >
              <Box className="h-5 w-5 text-[#ffdcbd] transition-transform group-hover:rotate-12 dark:text-[#7d562d]" />
              <span>
                {isResuming
                  ? `Resume 3D Viewer · Page ${savedProgress.currentPage}`
                  : 'Enter 3D Book Viewer'}
              </span>
              <ArrowRight className="h-4 w-4 opacity-75 transition-transform group-hover:translate-x-1" />
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIsQuickReadOpen(true)}
                className="flex items-center justify-center gap-2 rounded-full bg-[#ffdcbd]/60 px-4 py-2.5 text-[13px] font-semibold text-[#2c1600] transition-colors hover:bg-[#ffdcbd] dark:bg-[#7d562d]/40 dark:text-[#ffdcbd] dark:hover:bg-[#7d562d]/60"
              >
                <BookOpen className="h-4 w-4" />
                <span>Standard Reader</span>
              </button>

              {isLocalUpload && onDeleteLocal ? (
                <button
                  type="button"
                  onClick={() => onDeleteLocal(book.id)}
                  className="flex items-center justify-center gap-2 rounded-full bg-[#f1ede7] px-4 py-2.5 text-[13px] font-semibold text-[#ba1a1a] transition-colors hover:bg-[#ffdad6] dark:bg-[#28241f] dark:text-[#ff8a80] dark:hover:bg-[#3f201e]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Remove Local</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggleSave(book.id)}
                  className={`flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-semibold transition-colors ${
                    isSaved
                      ? 'bg-[#1c1c18] text-white dark:bg-[#f4efe6] dark:text-[#141210]'
                      : 'bg-[#f1ede7] text-[#1c1c18] hover:bg-[#ebe8e2] dark:bg-[#28241f] dark:text-[#f4efe6] dark:hover:bg-[#322d27]'
                  }`}
                >
                  <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
                  <span>{isSaved ? 'On Your Shelf' : 'Add to Shelf'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Bibliographic Data Card */}
          <div className="flex flex-col gap-3 rounded-xl bg-white p-5 shadow-xs dark:bg-[#1c1a17]">
            <div className="flex items-center justify-between pb-1">
              <h3 className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                Bibliographic Data
              </h3>
              <Feather className="h-4 w-4 text-[#7e7570] dark:text-[#a19589]" />
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-left">
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  First Edition
                </span>
                <span className="text-sm font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {yearLabel}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Length
                </span>
                <span className="text-sm font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {lengthLabel}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Archive Source
                </span>
                <span className="text-sm font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {isLocalUpload ? 'Local Manuscript' : 'Project Gutenberg'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Category
                </span>
                <span className="text-sm font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {book.genre}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Digitization
                </span>
                <span className="text-sm font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  Voluma 3D WebGL
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Preservation
                </span>
                <span className="text-sm font-medium text-[#7d562d] dark:text-[#f0bd8b]">
                  {isPdfUpload ? 'Original Scan' : 'Restored Typography'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Editorial Depth, Pull-Quote, Tabs, Specs, Table of Contents */}
        <div className="col-span-12 flex flex-col gap-7 lg:col-span-7">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-full bg-[#ffdcbd] px-2.5 py-0.5 text-[10px] font-bold tracking-widest uppercase text-[#2c1600] dark:bg-[#7d562d]/45 dark:text-[#ffdcbd]">
                Archival Volume
              </span>
              <span className="text-[13px] font-semibold text-[#7e7570] dark:text-[#a19589]">
                {book.genre} · {yearLabel}
              </span>
            </div>

            <h1 className="font-editorial mt-1 text-4xl leading-[1.06] font-semibold tracking-tight text-[#1c1c18] sm:text-5xl lg:text-[52px] dark:text-[#f4efe6]">
              {book.title}
            </h1>

            <p className="font-editorial text-[18px] italic text-[#7d562d] dark:text-[#f0bd8b]">
              Illustrated &amp; Typeset Edition for Interactive 3D Reading
            </p>

            <div className="mt-1 flex flex-wrap items-center gap-2.5 text-sm text-[#4d4540] dark:text-[#b5aba0]">
              <span>
                By <strong className="font-semibold text-[#1c1c18] dark:text-[#f4efe6]">{book.author}</strong>
              </span>
              <span className="text-[#d0c4be] dark:text-[#473f36]">•</span>
              <span>Published {yearLabel}</span>
              {readingDurationLabel && (
                <>
                  <span className="text-[#d0c4be] dark:text-[#473f36]">•</span>
                  <span>~{readingDurationLabel} read</span>
                </>
              )}
            </div>
          </div>

          {/* Literary Excerpt Pull-Quote Card */}
          <div className="relative overflow-hidden rounded-xl bg-[#f7f3ed] p-6 shadow-xs dark:bg-[#221f1b]">
            <Quote
              aria-hidden="true"
              className="pointer-events-none absolute -top-2 -left-2 h-20 w-20 text-[#e6e2dc]/70 dark:text-[#322d27]/70"
            />
            <div className="relative z-10 flex flex-col gap-3">
              <p className="font-editorial text-xl leading-relaxed italic text-[#1c1c18] sm:text-2xl dark:text-[#f4efe6]">
                {quote}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[10px] font-bold tracking-widest uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                  {pageLabel}
                </span>
                {!isPdfUpload && (
                  <button
                    type="button"
                    onClick={() => setIsQuickReadOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7d562d] hover:underline dark:text-[#f0bd8b]"
                  >
                    <span>Read Original Manuscript</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Editorial Tabs */}
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-5 border-b border-[#d0c4be]/30 pb-1 dark:border-[#322d27]">
              {(
                [
                  { id: 'overview', label: "Curator's Overview" },
                  { id: 'typography', label: 'Edition & Typography' },
                  { id: 'controls', label: '3D Controls' },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`font-editorial border-b-2 pb-1.5 text-[17px] transition-colors ${
                      active
                        ? 'border-[#1c1c18] font-semibold text-[#1c1c18] dark:border-[#f4efe6] dark:text-[#f4efe6]'
                        : 'border-transparent text-[#7e7570] hover:text-[#1c1c18] dark:text-[#a19589] dark:hover:text-[#f4efe6]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeTab === 'overview' && (
              <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-[#1c1c18] dark:text-[#f4efe6]">
                <p className="whitespace-pre-line">
                  {olDetails?.description
                    ? formatOpenLibraryProse(olDetails.description)
                    : book.summary}
                </p>

                {olDetails?.author?.bio && (
                  <div className="rounded-xl border border-[#d0c4be]/40 bg-[#f7f3ed]/80 p-4 dark:border-[#322d27] dark:bg-[#221f1b]/75">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[11px] font-bold tracking-wider uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                        About {olDetails.author.name}
                      </span>
                      {(olDetails.author.birthDate || olDetails.author.deathDate) && (
                        <span className="text-[11px] text-[#7e7570] dark:text-[#a19589]">
                          {olDetails.author.birthDate ?? '?'} – {olDetails.author.deathDate ?? ''}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 line-clamp-4 text-xs leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                      {formatOpenLibraryProse(olDetails.author.bio)}
                    </p>
                  </div>
                )}

                {olDetails && olDetails.subjects.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                      Subjects:
                    </span>
                    {olDetails.subjects.slice(0, 7).map((subj) => (
                      <button
                        key={subj}
                        type="button"
                        onClick={() => onExploreSubject?.(subj)}
                        className="cursor-pointer rounded-full border border-[#d0c4be]/55 bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#4d4540] transition hover:border-[#7d562d] hover:text-[#7d562d] dark:border-[#322d27] dark:bg-[#1c1a17] dark:text-[#b5aba0] dark:hover:border-[#f0bd8b] dark:hover:text-[#f0bd8b]"
                      >
                        {subj}
                      </button>
                    ))}
                  </div>
                )}

                <p className="text-sm text-[#4d4540] dark:text-[#b5aba0]">
                  Set across calibrated spread margins with natural paper grain, arched gutter
                  curvature, and crisp archival layout, this Voluma edition restores the calm
                  physical rhythm of reading a hardcover volume in 3D.
                </p>
              </div>
            )}

            {activeTab === 'typography' && (
              <div className="flex flex-col gap-3 text-sm leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
                <p>
                  <strong className="text-[#1c1c18] dark:text-[#f4efe6]">Typesetting:</strong>{' '}
                  Full justified Lora serif body blocks (~185–245 words per page) paired with
                  Playfair &amp; Newsreader running headers and indented paragraph openings.
                </p>
                <p>
                  <strong className="text-[#1c1c18] dark:text-[#f4efe6]">Illustrations &amp; Paper:</strong>{' '}
                  Original Gutenberg woodcuts and engravings blend directly into 80 gsm laid cream
                  stock via multiply compositing, with automatic editorial frontispieces for
                  unillustrated text editions.
                </p>
              </div>
            )}

            {activeTab === 'controls' && (
              <div className="grid grid-cols-1 gap-2.5 text-sm sm:grid-cols-2">
                <div className="rounded-lg bg-[#f7f3ed] p-3.5 dark:bg-[#221f1b]">
                  <p className="text-xs font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                    Orbit &amp; Zoom
                  </p>
                  <p className="mt-1 text-xs text-[#4d4540] dark:text-[#b5aba0]">
                    Drag to tilt the book, scroll to zoom into typography, or toggle Move / Lock in
                    the studio toolbar.
                  </p>
                </div>
                <div className="rounded-lg bg-[#f7f3ed] p-3.5 dark:bg-[#221f1b]">
                  <p className="text-xs font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                    Page Turning &amp; Scrubber
                  </p>
                  <p className="mt-1 text-xs text-[#4d4540] dark:text-[#b5aba0]">
                    Click pages, press ← / → keys, or drag the bottom scrubber for a multi-leaf
                    riffle jump.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Physical Volume Architecture Bento */}
          <div className="flex flex-col gap-4 rounded-xl bg-[#f1ede7] p-5 shadow-xs sm:p-6 dark:bg-[#28241f]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-[#7d562d] dark:text-[#f0bd8b]" />
                <h3 className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  Physical Volume Architecture
                </h3>
              </div>
              <span className="text-[10px] font-bold tracking-wider uppercase text-[#4d4540] dark:text-[#b5aba0]">
                Studio Binding Specs
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-white p-3.5 shadow-xs dark:bg-[#1c1a17]">
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Spine Depth
                </span>
                <span className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  {spineDepthMm} mm
                </span>
                <span className="mt-0.5 block text-xs text-[#4d4540] dark:text-[#b5aba0]">
                  Dynamic stack proportion
                </span>
              </div>
              <div className="rounded-lg bg-white p-3.5 shadow-xs dark:bg-[#1c1a17]">
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Paper Weight
                </span>
                <span className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  80 gsm
                </span>
                <span className="mt-0.5 block text-xs text-[#4d4540] dark:text-[#b5aba0]">
                  Munken Cream archival laid
                </span>
              </div>
              <div className="rounded-lg bg-white p-3.5 shadow-xs dark:bg-[#1c1a17]">
                <span className="block text-[10px] font-bold tracking-wider uppercase text-[#7e7570] dark:text-[#a19589]">
                  Binding Type
                </span>
                <span className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  Smyth-Sewn
                </span>
                <span className="mt-0.5 block text-xs text-[#4d4540] dark:text-[#b5aba0]">
                  Linen boards &amp; ribbon
                </span>
              </div>
            </div>
          </div>

          {/* Live Table of Contents */}
          {chapters.length > 0 && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-editorial text-[18px] font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  Table of Contents
                </h3>
                <span className="text-[11px] font-semibold text-[#4d4540] dark:text-[#b5aba0]">
                  {chapters.length} Sections
                  {readingDurationLabel ? ` • Est. ${readingDurationLabel} Reading` : ''}
                </span>
              </div>

              <div className="flex flex-col overflow-hidden rounded-xl bg-white shadow-xs dark:bg-[#1c1a17]">
                {visibleChapters.map((ch, idx) => (
                  <button
                    key={`${ch.roman}-${ch.startPage}`}
                    type="button"
                    onClick={() => onOpen3D(book, prefetchedBook, ch.startPage)}
                    className={`group flex w-full items-center justify-between gap-3 p-3.5 text-left transition-colors hover:bg-[#f7f3ed] dark:hover:bg-[#28241f] ${
                      idx % 2 === 1 ? 'bg-[#f7f3ed]/50 dark:bg-[#221f1b]/45' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f1ede7] text-[10px] font-bold text-[#7d562d] dark:bg-[#28241f] dark:text-[#f0bd8b]">
                        {ch.roman}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-[#1c1c18] transition-colors group-hover:text-[#7d562d] dark:text-[#f4efe6] dark:group-hover:text-[#f0bd8b]">
                          {ch.title}
                        </p>
                        <p className="text-xs text-[#4d4540] dark:text-[#b5aba0]">
                          Jump straight to Page {ch.startPage} in 3D
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3 text-[11px] font-semibold tabular-nums">
                      <span className="text-[#7e7570] dark:text-[#a19589]">
                        pp. {ch.startPage}–{ch.endPage}
                      </span>
                      <span className="hidden text-[#4d4540] sm:inline dark:text-[#b5aba0]">
                        {ch.minutes} min
                      </span>
                      <ChevronRight className="h-4 w-4 text-[#7e7570] group-hover:text-[#1c1c18] dark:text-[#a19589] dark:group-hover:text-[#f4efe6]" />
                    </div>
                  </button>
                ))}
              </div>

              {chapters.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllChapters((prev) => !prev)}
                  className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#f1ede7] py-2.5 text-[13px] font-semibold text-[#4d4540] transition-colors hover:bg-[#ebe8e2] hover:text-[#1c1c18] dark:bg-[#28241f] dark:text-[#b5aba0] dark:hover:bg-[#322d27] dark:hover:text-[#f4efe6]"
                >
                  <span>
                    {showAllChapters
                      ? 'Collapse Chapter List'
                      : `Show Remaining Sections (${chapters.length - 5} more)`}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showAllChapters ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Physical Oak Bookshelf: Adjacent Curations */}
      {relatedBooks.length > 0 && (
        <div className="mt-16 flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold tracking-widest uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                Adjacent Curations
              </p>
              <h2 className="font-editorial text-3xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                From the {book.genre} Shelf
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onExploreGenre?.(book.genre)}
              className="group inline-flex items-center gap-1 text-[13px] font-semibold text-[#7d562d] transition-colors hover:text-[#1c1c18] dark:text-[#f0bd8b] dark:hover:text-[#f4efe6]"
            >
              <span>Explore Full Shelf</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </button>
          </div>

          <div className="relative px-4 pt-4 pb-2 sm:px-6">
            <div className="relative z-10 grid grid-cols-2 items-end gap-6 md:grid-cols-4">
              {relatedBooks.map((rel) => (
                <Link
                  key={rel.id}
                  to={`/book/${rel.id}`}
                  onClick={() => onSelectBook?.(rel)}
                  className="group flex flex-col items-center focus:outline-none"
                >
                  <div className="relative flex h-52 w-36 overflow-hidden rounded shadow-md transition-transform duration-300 group-hover:-translate-y-2">
                    <div className="z-10 h-full w-3 shrink-0 bg-black/35" />
                    {rel.coverUrl ? (
                      <img
                        src={rel.coverUrl}
                        alt={`${rel.title} cover`}
                        loading="lazy"
                        className="-ml-3 h-full w-full object-cover"
                      />
                    ) : (
                      <div className="-ml-3 h-full w-full">
                        <EditorialCover book={rel} compact />
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                  </div>
                  <div className="mt-1 h-2 w-32 rounded-full bg-[#1c1c18]/25 blur-[2px] dark:bg-black/55" />
                  <div className="mt-3 max-w-[160px] text-center">
                    <h4 className="font-editorial truncate text-[16px] font-semibold text-[#1c1c18] transition-colors group-hover:text-[#7d562d] dark:text-[#f4efe6] dark:group-hover:text-[#f0bd8b]">
                      {rel.title}
                    </h4>
                    <p className="truncate text-xs text-[#4d4540] dark:text-[#b5aba0]">
                      {rel.author} ({rel.year < 0 ? `${Math.abs(rel.year)} BCE` : rel.year})
                    </p>
                  </div>
                </Link>
              ))}
            </div>

            <div className="relative z-0 mt-2 w-full">
              <div className="h-2 w-full rounded-t-xs bg-gradient-to-r from-[#ffdcbd] via-[#f0bd8b] to-[#ffdcbd] shadow-xs dark:from-[#3d3124] dark:via-[#52402d] dark:to-[#3d3124]" />
              <div className="h-4 w-full rounded-b-xs bg-gradient-to-b from-[#C89565] to-[#B07D4F] shadow-md dark:from-[#5c452f] dark:to-[#443121]" />
              <div className="h-4 w-full bg-gradient-to-b from-[#1c1c18]/20 to-transparent blur-xs dark:from-black/45" />
            </div>
          </div>
        </div>
      )}

      {/* Clean 2D Standard Reader Drawer */}
      {isQuickReadOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#1c1c18]/45 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Standard Reader: ${book.title}`}
          onClick={() => setIsQuickReadOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col border-l border-[#d0c4be]/40 bg-[#fdf9f3] shadow-2xl dark:border-[#322d27] dark:bg-[#141210]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#d0c4be]/40 px-6 py-4 dark:border-[#322d27]">
              <div className="min-w-0 pr-4">
                <h3 className="font-editorial truncate text-2xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                  {book.title}
                </h3>
                <p className="text-xs text-[#4d4540] dark:text-[#b5aba0]">{book.author}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsQuickReadOpen(false)}
                aria-label="Close 2D reader"
                className="rounded-full p-2 text-[#4d4540] transition-colors hover:bg-[#f1ede7] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              ref={quickReadScrollRef}
              data-lenis-prevent
              className="flex-1 overflow-auto px-5 py-6 sm:px-10 sm:py-8"
            >
              {prefetchedBook ? (
                prefetchedBook.pdfDocument ? (
                  <Pdf2DScrollViewer
                    pdfDocument={prefetchedBook.pdfDocument}
                    totalPages={prefetchedBook.pages.length}
                    scrollRootRef={quickReadScrollRef}
                  />
                ) : (
                  <div className="space-y-10">
                    {prefetchedBook.pages
                      .filter((p) => p.kind === 'body')
                      .map((page) => (
                        <article
                          key={page.pageNumber}
                          className="border-b border-[#d0c4be]/35 pb-8 dark:border-[#322d27]"
                        >
                          {page.chapterTitle && (
                            <p className="mb-3 text-[11px] font-semibold tracking-[0.14em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                              {page.chapterTitle}
                            </p>
                          )}
                          {page.illustrationUrl ? (
                            <figure className="my-4 flex flex-col items-center">
                              <img
                                src={page.illustrationUrl}
                                alt={page.illustrationCaption || `${book.title} illustration`}
                                loading="lazy"
                                className="max-h-[420px] w-auto rounded-lg border border-[#d0c4be]/45 object-contain dark:border-[#322d27] dark:bg-[#EAE5DA] dark:p-2"
                              />
                              {page.illustrationCaption && (
                                <figcaption className="mt-3 text-center font-serif text-sm italic text-[#4d4540] dark:text-[#b5aba0]">
                                  {page.illustrationCaption}
                                </figcaption>
                              )}
                            </figure>
                          ) : (
                            <div className="space-y-4 text-justify font-serif text-[16px] font-medium leading-[1.75] text-black dark:text-[#f5f2eb]">
                              {page.text.split(/\n\s*\n+/).map((para, idx) => (
                                <p key={idx}>{para}</p>
                              ))}
                            </div>
                          )}
                          <p className="mt-4 text-right text-[11px] font-medium tabular-nums text-[#2b2926] dark:text-[#b5aba0]">
                            Page {page.pageNumber}
                          </p>
                        </article>
                      ))}
                  </div>
                )
              ) : quickReadError ? (
                <div className="text-sm text-[#ba1a1a] dark:text-[#ff8a80]">
                  <p role="alert">{quickReadError}</p>
                  <button
                    type="button"
                    className="mt-2 underline"
                    onClick={() => setQuickReadAttempt((attempt) => attempt + 1)}
                  >
                    Retry loading
                  </button>
                </div>
              ) : (
                <p role="status" className="text-sm text-[#4d4540] dark:text-[#b5aba0]">Loading full text…</p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
