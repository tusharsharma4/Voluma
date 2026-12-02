import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Book,
  Bookmark,
  BookOpen,
  Camera,
  ChevronLeft,
  ChevronRight,
  List,
  Lock,
  Maximize2,
  Minimize2,
  Moon,
  Move,
  RotateCcw,
  ScrollText,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getCachedBook, loadBookPages } from '../services/bookLoader';
import { Book3D } from '../three/Book3D';
import { preloadCoverImage } from '../three/coverImageCache';
import { ErrorBoundary } from './ErrorBoundary';
import { Pdf2DPageCanvas } from './Pdf2DReader';
import type { BookEntry, LastReadProgress, LoadedBook, ReadingTheme } from '../types/book';
import { pageRustleAudio } from '../utils/audioRustle';

function hasWebGLSupport(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
      (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
    );
  } catch {
    return false;
  }
}

interface BookReaderModalProps {
  book: BookEntry;
  initialLoadedBook?: LoadedBook | null;
  initialSpread?: number;
  initialFullView?: boolean;
  isSaved?: boolean;
  onToggleSave?: (bookId: number) => void;
  onProgressChange?: (progress: LastReadProgress) => void;
  onUrlStateChange?: (page: number, isFullView: boolean) => void;
  onClose: () => void;
}

interface ChapterSection {
  id: string;
  title: string;
  startPage: number;
  endPage: number;
  spreadIndex: number;
}

const THEMES: readonly { id: ReadingTheme; label: string; icon: typeof Sun }[] = [
  { id: 'paper', label: 'Paper', icon: Sun },
  { id: 'sepia', label: 'Sepia', icon: ScrollText },
  { id: 'night', label: 'Night', icon: Moon },
];

const MIN_FONT_SCALE = 0.84;
const MAX_FONT_SCALE = 1.24;
const FONT_SCALE_STEP = 0.08;

function extractChapters(loadedBook: LoadedBook | null): ChapterSection[] {
  if (!loadedBook || loadedBook.pages.length === 0) return [];
  const pages = loadedBook.pages;
  const sections: ChapterSection[] = [];
  let lastTitle = '';

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (!p) continue;
    const rawTitle =
      p.kind === 'cover-page'
        ? 'Title Leaf'
        : p.kind === 'colophon'
          ? 'Colophon'
          : (p.chapterTitle?.trim() || '');

    if (rawTitle && rawTitle !== lastTitle) {
      if (sections.length > 0) {
        sections[sections.length - 1]!.endPage = p.pageNumber - 1;
      }
      sections.push({
        id: `${i}-${rawTitle}`,
        title: rawTitle,
        startPage: p.pageNumber,
        endPage: pages.length,
        spreadIndex: Math.floor(p.pageNumber / 2),
      });
      lastTitle = rawTitle;
    }
  }

  // If the text lacked explicit section headers (e.g. long PDF or plain essay), create clean landmark parts
  if (sections.length <= 2 && pages.length >= 12) {
    const landmarkCount = Math.min(8, Math.max(4, Math.ceil(pages.length / 20)));
    const stride = Math.max(2, Math.floor(pages.length / landmarkCount));
    const synthetic: ChapterSection[] = [
      {
        id: 'sec-title',
        title: pages[0]?.kind === 'cover-page' ? 'Title Leaf' : 'Opening Leaf',
        startPage: 1,
        endPage: Math.min(pages.length, stride),
        spreadIndex: 0,
      },
    ];
    let part = 1;
    for (let start = stride + 1; start <= pages.length; start += stride) {
      const end = Math.min(pages.length, start + stride - 1);
      const explicitTitle = pages[start - 1]?.chapterTitle?.trim();
      synthetic.push({
        id: `part-${start}`,
        title: explicitTitle && explicitTitle !== 'Title Page' ? explicitTitle : `Folio Section ${part}`,
        startPage: start,
        endPage: end,
        spreadIndex: Math.floor(start / 2),
      });
      part += 1;
    }
    return synthetic;
  }

  return sections;
}

export function BookReaderModal({
  book,
  initialLoadedBook,
  initialSpread = 0,
  initialFullView = false,
  isSaved = false,
  onToggleSave,
  onProgressChange,
  onUrlStateChange,
  onClose,
}: BookReaderModalProps) {
  const [loadedBook, setLoadedBook] = useState<LoadedBook | null>(
    () => initialLoadedBook ?? getCachedBook(book.id) ?? null
  );
  const [isLoading, setIsLoading] = useState(
    () => !initialLoadedBook && !getCachedBook(book.id)
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [currentSpread, setCurrentSpread] = useState(initialSpread);
  const [sliderPreviewSpread, setSliderPreviewSpread] = useState<number | null>(null);
  const [jumpNonce, setJumpNonce] = useState(0);
  const [theme, setTheme] = useState<ReadingTheme>('paper');
  const [fontScale, setFontScale] = useState(1);
  const [isClosedCover, setIsClosedCover] = useState(() => initialSpread === 0);
  const [isFullView, setIsFullView] = useState(initialFullView);
  const [isViewLocked, setIsViewLocked] = useState(false);
  const [cameraView, setCameraView] = useState<'desk' | 'angled'>('desk');
  const [interactionMode, setInteractionMode] = useState<'orbit' | 'pan'>('orbit');
  const [isMuted, setIsMuted] = useState(() => pageRustleAudio.isMuted());
  const [resetCameraNonce, setResetCameraNonce] = useState(0);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [isStudioMenuOpen, setIsStudioMenuOpen] = useState(false);
  const [goToPageValue, setGoToPageValue] = useState('1');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const initialSpreadAppliedRef = useRef(false);
  const initialSpreadRef = useRef(initialSpread);
  initialSpreadRef.current = initialSpread;
  const initialLoadedBookRef = useRef(initialLoadedBook);
  initialLoadedBookRef.current = initialLoadedBook;
  const sliderDebounceRef = useRef<number | null>(null);
  const sliderPreviewRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const studioMenuRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    setIsFullView(initialFullView);
    setIsViewLocked(false);
    setInteractionMode('orbit');
    setSliderPreviewSpread(null);
    setIsTocOpen(false);
    setIsStudioMenuOpen(false);
    sliderPreviewRef.current = null;
  }, [book.id, initialFullView]);

  useEffect(() => {
    return () => {
      if (sliderDebounceRef.current !== null) {
        window.clearTimeout(sliderDebounceRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isStudioMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (studioMenuRef.current && !studioMenuRef.current.contains(event.target as Node)) {
        setIsStudioMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [isStudioMenuOpen]);

  useEffect(() => {
    initialSpreadAppliedRef.current = false;
    setLoadError(null);
    void preloadCoverImage(book);

    const prefetched = initialLoadedBookRef.current;
    if (prefetched && prefetched.bookId === book.id) {
      setLoadedBook(prefetched);
      setIsLoading(false);
      setCurrentSpread(initialSpreadRef.current);
      setIsClosedCover(initialSpreadRef.current === 0);
      initialSpreadAppliedRef.current = true;
      return;
    }

    const cached = getCachedBook(book.id);
    if (cached) {
      setLoadedBook(cached);
      setIsLoading(false);
      setCurrentSpread(initialSpreadRef.current);
      setIsClosedCover(initialSpreadRef.current === 0);
      initialSpreadAppliedRef.current = true;
      return;
    }

    const controller = new AbortController();
    setLoadedBook(null);
    setIsLoading(true);
    setCurrentSpread(initialSpreadRef.current);
    setIsClosedCover(initialSpreadRef.current === 0);

    loadBookPages(book, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setLoadedBook(result);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to fetch the full book text.'
          );
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [book, retryNonce]);

  const totalSpreads = useMemo(() => {
    const count = loadedBook?.pages.length ?? 1;
    return Math.max(1, Math.ceil((count + 1) / 2));
  }, [loadedBook?.pages.length]);

  useEffect(() => {
    if (!isLoading && loadedBook && !initialSpreadAppliedRef.current) {
      initialSpreadAppliedRef.current = true;
      if (initialSpreadRef.current > 0) {
        setCurrentSpread(Math.min(initialSpreadRef.current, totalSpreads - 1));
      }
    }
  }, [isLoading, loadedBook, totalSpreads]);

  useEffect(() => {
    setCurrentSpread((prev) => Math.min(prev, totalSpreads - 1));
  }, [totalSpreads]);

  useEffect(() => {
    if (!loadedBook || !initialSpreadAppliedRef.current) return;
    const currentPage =
      currentSpread === 0 ? 1 : Math.min(loadedBook.pages.length, currentSpread * 2);

    onUrlStateChange?.(currentPage, isFullView);

    if (onProgressChange) {
      onProgressChange({
        bookId: book.id,
        currentSpread,
        totalSpreads,
        currentPage,
        totalPages: loadedBook.pages.length,
        updatedAt: Date.now(),
      });
    }
  }, [book.id, currentSpread, totalSpreads, isFullView, loadedBook, onProgressChange, onUrlStateChange]);

  const jumpToSpread = useCallback(
    (targetSpread: number) => {
      const clamped = Math.max(0, Math.min(totalSpreads - 1, targetSpread));
      if (sliderDebounceRef.current !== null) {
        window.clearTimeout(sliderDebounceRef.current);
        sliderDebounceRef.current = null;
      }
      sliderPreviewRef.current = null;
      setSliderPreviewSpread(null);
      setIsClosedCover(false);
      setJumpNonce((n) => n + 1);
      setCurrentSpread((prev) => {
        if (prev !== clamped) {
          pageRustleAudio.playFlip(clamped > prev ? 'forward' : 'backward');
        }
        return clamped;
      });
    },
    [totalSpreads]
  );

  const commitSliderPreview = useCallback(() => {
    if (sliderPreviewRef.current !== null) {
      jumpToSpread(sliderPreviewRef.current);
    }
  }, [jumpToSpread]);

  const handleFlipNext = useCallback(() => {
    if (!loadedBook) return;
    if (isClosedCover) {
      setIsClosedCover(false);
      pageRustleAudio.playFlip('forward');
      return;
    }
    setCurrentSpread((prev) => {
      if (prev >= totalSpreads - 1) return prev;
      pageRustleAudio.playFlip('forward');
      return prev + 1;
    });
  }, [loadedBook, isClosedCover, totalSpreads]);

  const handleFlipPrev = useCallback(() => {
    if (!loadedBook || isClosedCover) return;
    if (currentSpread <= 0) {
      setIsClosedCover(true);
      pageRustleAudio.playFlip('backward');
      return;
    }
    setCurrentSpread((prev) => {
      if (prev <= 0) return prev;
      pageRustleAudio.playFlip('backward');
      return prev - 1;
    });
  }, [loadedBook, isClosedCover, currentSpread]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if (event.key === 'Escape') {
        if (isTocOpen) {
          setIsTocOpen(false);
          return;
        }
        if (isStudioMenuOpen) {
          setIsStudioMenuOpen(false);
          return;
        }
        if (isFullView) {
          setIsFullView(false);
          return;
        }
        onClose();
        return;
      }

      if (isTyping) return;

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleFlipNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleFlipPrev();
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        setIsFullView((v) => !v);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isFullView, isTocOpen, isStudioMenuOpen, handleFlipNext, handleFlipPrev]);

  const handleToggleMute = () => {
    const nextMuted = pageRustleAudio.toggleMute();
    setIsMuted(nextMuted);
    showToast(nextMuted ? 'Page rustle audio muted' : 'Page rustle audio enabled');
  };

  const handleAdjustFontScale = (delta: number) => {
    if (loadedBook?.source === 'pdf') {
      showToast('Typography scaling applies to archival text volumes');
      return;
    }
    setFontScale((prev) => {
      const next = Number(
        Math.max(MIN_FONT_SCALE, Math.min(MAX_FONT_SCALE, prev + delta)).toFixed(2)
      );
      if (next !== prev) {
        showToast(`Typography scale set to ${Math.round(next * 100)}%`);
      }
      return next;
    });
  };

  const chapters = useMemo(() => extractChapters(loadedBook), [loadedBook]);
  const totalPages = loadedBook?.pages.length ?? 0;
  const displayedSpread = sliderPreviewSpread ?? currentSpread;
  const activePageNumber =
    displayedSpread === 0 ? 1 : Math.min(totalPages, displayedSpread * 2);
  const spreadRightPage =
    displayedSpread === 0 ? 1 : Math.min(totalPages, displayedSpread * 2 + 1);

  useEffect(() => {
    setGoToPageValue(String(activePageNumber));
  }, [activePageNumber]);

  const activeChapter = useMemo(() => {
    if (chapters.length === 0) return null;
    for (let i = chapters.length - 1; i >= 0; i--) {
      if (activePageNumber >= chapters[i]!.startPage) {
        return chapters[i]!;
      }
    }
    return chapters[0] ?? null;
  }, [chapters, activePageNumber]);

  const minsRemainingInChapter = useMemo(() => {
    if (!activeChapter || totalPages === 0) return 0;
    const remainingPages = Math.max(0, activeChapter.endPage - spreadRightPage);
    return Math.max(1, Math.round(remainingPages * 1.15));
  }, [activeChapter, spreadRightPage, totalPages]);

  const progressPercent = useMemo(() => {
    if (totalPages <= 1) return 100;
    return Math.min(100, Math.round((spreadRightPage / totalPages) * 100));
  }, [spreadRightPage, totalPages]);

  const sliderPercent =
    totalSpreads > 1 ? (displayedSpread / (totalSpreads - 1)) * 100 : 0;

  const spreadShortLabel = isClosedCover
    ? 'Closed Cover'
    : totalPages === 0
      ? 'Loading…'
      : displayedSpread === 0
        ? 'Title Leaf • P. 1'
        : activePageNumber === spreadRightPage
          ? `P. ${activePageNumber}`
          : `Pp. ${activePageNumber}–${spreadRightPage}`;

  const handleGoToSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (totalPages === 0) return;
    const parsed = Number.parseInt(goToPageValue, 10);
    if (Number.isNaN(parsed)) {
      setGoToPageValue(String(activePageNumber));
      return;
    }
    const clampedPage = Math.max(1, Math.min(totalPages, parsed));
    const targetSpread = Math.floor(clampedPage / 2);
    jumpToSpread(targetSpread);
    showToast(`Turned to folio page ${clampedPage}`);
  };

  const handleBookmarkClick = () => {
    if (!onToggleSave) return;
    onToggleSave(book.id);
    showToast(
      !isSaved
        ? `Bookmarked page ${activePageNumber} to Saved Archive`
        : 'Removed from Saved Archive'
    );
  };

  const isNight = theme === 'night';
  const isPaper = theme === 'paper';
  const chamberBg =
    theme === 'night'
      ? 'bg-[#0D0E12] text-[#F4EFE6]'
      : theme === 'sepia'
        ? 'bg-[#211912] text-[#2A1D12]'
        : 'bg-[#E5E5E5] text-[#1D1C16]';

  const modalBackdrop =
    theme === 'night'
      ? 'radial-gradient(circle at 50% 48%, #181920 0%, #0D0E12 64%, #07080B 100%)'
      : theme === 'sepia'
        ? 'radial-gradient(circle at 50% 48%, #362A1F 0%, #211912 60%, #130E09 100%)'
        : 'radial-gradient(circle at 50% 48%, #EBEBEB 0%, #E5E5E5 65%, #DEDEDE 100%)';

  const hudSurface =
    theme === 'night'
      ? 'bg-[#1A1917]/92 border-white/12 text-[#F4EFE6]'
      : theme === 'sepia'
        ? 'bg-[#F5E9D3]/95 border-[#DFC69A]/75 text-[#2A1D12]'
        : 'bg-[#FEF9F0]/95 border-white/65 text-[#1D1C16]';

  const pillControlSurface =
    theme === 'night'
      ? 'bg-white/8 border-white/12 text-[#E5E0D5] hover:bg-white/14 hover:text-white'
      : theme === 'sepia'
        ? 'bg-[#E9DAC0]/80 border-[#B79D73]/30 text-[#2A1D12] hover:bg-[#FFFFFF]/80'
        : 'bg-white/75 border-[#1D1C16]/12 text-[#1D1C16] hover:bg-white';

  const mutedInk =
    theme === 'night'
      ? 'text-[#A29C90]'
      : theme === 'sepia'
        ? 'text-[#6A5138]'
        : 'text-[#6A6358]';

  const accentInk = theme === 'night' ? 'text-[#E87A61]' : 'text-[#AA361E]';
  const folioNumberLabel = String(Math.abs(book.id)).slice(-4).padStart(2, '0');
  const isPdfBook = loadedBook?.source === 'pdf';
  const webglAvailable = useMemo(() => hasWebGLSupport(), []);
  const leftFallbackPage =
    loadedBook && displayedSpread > 0 ? loadedBook.pages[displayedSpread * 2 - 1] ?? null : null;
  const rightFallbackPage =
    loadedBook ? loadedBook.pages[displayedSpread * 2] ?? null : null;

  const fallbackPaperColor = theme === 'sepia' ? '#F1E6CE' : '#FFFFFF';

  const fallback2DReader = (
    <div className="mx-auto flex h-full max-w-5xl items-center justify-center px-4 pt-24 pb-28 sm:px-8">
      <div className="grid max-h-full w-full grid-cols-1 gap-4 overflow-y-auto rounded-2xl border border-[#DFC69A]/40 bg-[#FBF7EE] p-6 text-[#1D1C16] shadow-2xl md:grid-cols-2 md:gap-8 md:p-8">
        <div>
          <p className="mb-3 text-[11px] font-bold tracking-widest uppercase text-[#AA361E]">
            {leftFallbackPage ? `Page ${leftFallbackPage.pageNumber}` : '2D Fallback Reader'}
          </p>
          {loadedBook?.pdfDocument && leftFallbackPage?.pdfPageNumber ? (
            <Pdf2DPageCanvas
              pdfDocument={loadedBook.pdfDocument}
              pageNumber={leftFallbackPage.pdfPageNumber}
              paperColor={fallbackPaperColor}
              renderWidth={480}
              lazy={false}
            />
          ) : (
            <p className="whitespace-pre-line font-serif text-sm leading-relaxed sm:text-base">
              {leftFallbackPage?.text ||
                (displayedSpread === 0
                  ? `${book.title}\nby ${book.author}\n\n3D WebGL acceleration is unavailable in this browser session, so pages are shown in clean 2D mode.`
                  : 'Endpaper leaf')}
            </p>
          )}
        </div>
        <div className="border-t border-[#1D1C16]/10 pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-8">
          <p className="mb-3 text-[11px] font-bold tracking-widest uppercase text-[#AA361E]">
            {rightFallbackPage ? `Page ${rightFallbackPage.pageNumber}` : 'End of Volume'}
          </p>
          {loadedBook?.pdfDocument && rightFallbackPage?.pdfPageNumber ? (
            <Pdf2DPageCanvas
              pdfDocument={loadedBook.pdfDocument}
              pageNumber={rightFallbackPage.pdfPageNumber}
              paperColor={fallbackPaperColor}
              renderWidth={480}
              lazy={false}
            />
          ) : (
            <p className="whitespace-pre-line font-serif text-sm leading-relaxed sm:text-base">
              {rightFallbackPage?.text || book.summary}
            </p>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div
      data-lenis-prevent
      className={`fixed inset-0 z-40 flex h-[100dvh] w-screen flex-col overflow-hidden select-none transition-colors duration-500 ${chamberBg}`}
      style={{ background: modalBackdrop }}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${book.title}`}
    >
      {/* Floating Frosted Parchment Top Bar */}
      <header
        className={`pointer-events-none fixed inset-x-0 top-3 z-30 flex justify-center px-3 transition-all duration-500 sm:top-5 sm:px-6 ${isFullView ? '-translate-y-28 opacity-0' : 'translate-y-0 opacity-100'
          }`}
      >
        <div
          className={`pointer-events-auto flex w-full max-w-[1360px] items-center justify-between gap-2 rounded-2xl border px-3 py-2 shadow-[0_20px_50px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors duration-300 sm:gap-3 sm:rounded-full sm:px-4 sm:py-2 ${hudSurface}`}
        >
          {/* Left: Back to Library + Archival Folio Label */}
          <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={onClose}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-xs transition-all sm:px-3.5 sm:text-[13px] ${pillControlSurface}`}
              aria-label="Back to Library"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Library</span>
            </button>

            <span
              aria-hidden="true"
              className={`hidden h-4 w-px xl:block ${isNight ? 'bg-white/15' : 'bg-[#1D1C16]/12'
                }`}
            />

            <div
              className={`hidden items-center gap-1.5 font-sans text-[11px] font-semibold uppercase tracking-[0.14em] xl:flex ${mutedInk}`}
            >
              <Book className="h-3.5 w-3.5 opacity-80" />
              <span>Archival Folio No. {folioNumberLabel}</span>
            </div>
          </div>

          {/* Center: Book Title, Author & Active Chapter Readout */}
          <div className="min-w-0 flex-1 px-1 text-center sm:px-3">
            <h1 className="truncate font-serif text-sm font-medium leading-tight sm:text-base md:text-[1.12rem]">
              {book.title}{' '}
              <span className={`hidden font-normal italic sm:inline ${mutedInk}`}>
                — {book.author}
              </span>
            </h1>
            <p
              className={`mt-0.5 truncate font-sans text-[9.5px] font-semibold uppercase tracking-[0.12em] sm:text-[10.5px] ${mutedInk}`}
            >
              <span className={accentInk}>
                {activeChapter?.title ?? book.genre}
              </span>
              <span className="mx-1.5 opacity-50">•</span>
              <span>{spreadShortLabel}</span>
            </p>
          </div>

          {/* Right: Theme Switcher, Typography A-/A+, Audio, Camera Studio, Close Cover & Zen Fullscreen */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Theme Selector (Desktop Segmented Pill) */}
            <div
              role="group"
              aria-label="Reading theme"
              className={`hidden items-center rounded-full border p-0.5 md:flex ${isNight
                ? 'border-white/10 bg-white/6'
                : 'border-[#1D1C16]/10 bg-[#ECE5D8]/85'
                }`}
            >
              {THEMES.map((item) => {
                const active = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    className={`cursor-pointer rounded-full px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.1em] transition-all ${active
                      ? isNight
                        ? 'bg-[#FEF9F0] text-[#1D1C16] shadow-xs'
                        : 'bg-[#1D1C16] text-[#FEF9F0] shadow-xs'
                      : `${mutedInk} hover:opacity-100`
                      }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Compact Theme Cycle Button (Mobile / Small Tablets) */}
            <button
              type="button"
              onClick={() => {
                const idx = THEMES.findIndex((t) => t.id === theme);
                const next = THEMES[(idx + 1) % THEMES.length]!;
                setTheme(next.id);
              }}
              className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all md:hidden ${pillControlSurface}`}
              aria-label={`Switch reading theme (current: ${theme})`}
              title={`Theme: ${theme}`}
            >
              {theme === 'night' ? (
                <Moon className="h-3.5 w-3.5" />
              ) : theme === 'sepia' ? (
                <ScrollText className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Typography Scale (A- / A+) */}
            <div
              className={`flex items-center rounded-full border p-0.5 ${isNight
                ? 'border-white/12 bg-white/6'
                : 'border-[#1D1C16]/10 bg-white/75'
                }`}
              title={
                isPdfBook
                  ? 'Typography scale unavailable for scanned PDF pages'
                  : `Typography scale (${Math.round(fontScale * 100)}%)`
              }
            >
              <button
                type="button"
                onClick={() => handleAdjustFontScale(-FONT_SCALE_STEP)}
                disabled={!isPdfBook && fontScale <= MIN_FONT_SCALE + 0.001}
                className={`cursor-pointer rounded-full px-2 py-1 font-serif text-xs font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-35 ${isNight ? 'hover:bg-white/10' : 'hover:bg-black/5'
                  }`}
                aria-label="Decrease typography size"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => handleAdjustFontScale(FONT_SCALE_STEP)}
                disabled={!isPdfBook && fontScale >= MAX_FONT_SCALE - 0.001}
                className={`cursor-pointer rounded-full px-2 py-1 font-serif text-sm font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-35 ${isNight ? 'hover:bg-white/10' : 'hover:bg-black/5'
                  }`}
                aria-label="Increase typography size"
              >
                A+
              </button>
            </div>

            {/* Sound Mute Toggle */}
            <button
              type="button"
              onClick={handleToggleMute}
              className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all ${pillControlSurface}`}
              aria-label={isMuted ? 'Unmute page rustle audio' : 'Mute page rustle audio'}
              title={isMuted ? 'Sound muted' : 'Sound enabled'}
            >
              {isMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Studio Camera Controls Popover (Orbit / Pan / Lock / Reset) */}
            <div ref={studioMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setIsStudioMenuOpen((o) => !o)}
                className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all ${isViewLocked
                  ? 'border-[#AA361E]/40 bg-[#AA361E]/15 text-[#AA361E]'
                  : pillControlSurface
                  }`}
                aria-label="Camera and studio controls"
                title="Camera & view controls"
              >
                {isViewLocked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
              </button>

              {isStudioMenuOpen && (
                <div
                  className={`absolute right-0 top-11 z-50 w-56 rounded-2xl border p-2 shadow-2xl backdrop-blur-xl ${hudSurface}`}
                >
                  <p
                    className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${mutedInk}`}
                  >
                    Framing Preset
                  </p>
                  <div className="mt-1 mb-2 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCameraView('desk');
                        setIsStudioMenuOpen(false);
                      }}
                      className={`flex cursor-pointer items-center justify-center rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${cameraView === 'desk'
                        ? isNight
                          ? 'bg-[#FEF9F0] text-[#1D1C16]'
                          : 'bg-[#1D1C16] text-[#FEF9F0]'
                        : pillControlSurface
                        }`}
                    >
                      Desk Flat
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCameraView('angled');
                        setIsStudioMenuOpen(false);
                      }}
                      className={`flex cursor-pointer items-center justify-center rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${cameraView === 'angled'
                        ? isNight
                          ? 'bg-[#FEF9F0] text-[#1D1C16]'
                          : 'bg-[#1D1C16] text-[#FEF9F0]'
                        : pillControlSurface
                        }`}
                    >
                      3D Tilt
                    </button>
                  </div>

                  <p
                    className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${mutedInk}`}
                  >
                    Camera Stage
                  </p>
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setInteractionMode('orbit');
                        setIsStudioMenuOpen(false);
                      }}
                      className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${interactionMode === 'orbit'
                        ? isNight
                          ? 'bg-[#FEF9F0] text-[#1D1C16]'
                          : 'bg-[#1D1C16] text-[#FEF9F0]'
                        : pillControlSurface
                        }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Orbit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInteractionMode('pan');
                        setIsStudioMenuOpen(false);
                      }}
                      className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${interactionMode === 'pan'
                        ? isNight
                          ? 'bg-[#FEF9F0] text-[#1D1C16]'
                          : 'bg-[#1D1C16] text-[#FEF9F0]'
                        : pillControlSurface
                        }`}
                    >
                      <Move className="h-3.5 w-3.5" />
                      <span>Pan</span>
                    </button>
                  </div>

                  <div className="mt-1.5 flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsViewLocked((v) => {
                          showToast(!v ? 'Camera view locked' : 'Camera view unlocked');
                          return !v;
                        });
                        setIsStudioMenuOpen(false);
                      }}
                      className={`flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${pillControlSurface}`}
                    >
                      <span className="flex items-center gap-2">
                        {isViewLocked ? (
                          <Lock className="h-3.5 w-3.5 text-[#AA361E]" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                        {isViewLocked ? 'Unlock Camera' : 'Lock Camera'}
                      </span>
                      <span className={`text-[10px] ${mutedInk}`}>
                        {isViewLocked ? 'Fixed' : 'Free'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setResetCameraNonce((n) => n + 1);
                        setIsStudioMenuOpen(false);
                        showToast('Camera angle restored');
                      }}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${pillControlSurface}`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset Camera Angle</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Close / Open Cover Toggle */}
            <button
              type="button"
              onClick={() => {
                setIsClosedCover((c) => !c);
                pageRustleAudio.playFlip(isClosedCover ? 'forward' : 'backward');
              }}
              className={`hidden cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all sm:inline-flex ${isClosedCover
                ? 'border-[#AA361E] bg-[#AA361E] text-white'
                : pillControlSurface
                }`}
              title={isClosedCover ? 'Open Folio' : 'Close Cover'}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{isClosedCover ? 'Open Book' : 'Close Cover'}</span>
            </button>

            {/* Zen Fullscreen Toggle */}
            <button
              type="button"
              onClick={() => setIsFullView(true)}
              className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all ${pillControlSurface}`}
              aria-label="Enter Zen Full View"
              title="Full View (Press F)"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Exit Zen Full View Floating Button */}
      <button
        type="button"
        onClick={() => setIsFullView(false)}
        className={`fixed right-5 top-5 z-40 inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-2xl backdrop-blur-xl transition-all duration-300 ${hudSurface} ${isFullView
          ? 'pointer-events-auto translate-y-0 opacity-100'
          : 'pointer-events-none -translate-y-4 opacity-0'
          }`}
        aria-label="Exit Full View"
      >
        <Minimize2 className="h-3.5 w-3.5" />
        <span>Exit Zen</span>
        <span className={`text-[10px] font-normal ${mutedInk}`}>(Esc / F)</span>
      </button>

      {/* Main 3D Exhibition Stage */}
      <main
        className={`relative h-full w-full flex-1 overflow-hidden ${isFullView ? 'pt-0 pb-0' : 'pt-[70px] pb-[64px]'}`}
      >
        {isLoading && (
          <div
            className={`flex h-full w-full flex-col items-center justify-center px-6 text-center ${isPaper ? 'text-[#1D1C16]' : 'text-[#FEF9F0]'
              }`}
          >
            <div
              className={`h-12 w-12 animate-spin rounded-full border-2 ${isPaper
                ? 'border-[#1D1C16]/15 border-t-[#AA361E]'
                : 'border-[#FEF9F0]/20 border-t-[#DFC69A]'
                }`}
            />
            <p className="mt-5 font-serif text-2xl">Preparing Archival Folio</p>
            <p className={`mt-1.5 text-sm ${isPaper ? 'text-[#5A544A]' : 'text-[#CEC4B3]'}`}>
              Typesetting plates and binding signatures for{' '}
              <span className="italic">{book.title}</span>…
            </p>
          </div>
        )}

        {!isLoading && loadError && (
          <div
            className={`flex h-full w-full flex-col items-center justify-center px-6 text-center ${isPaper ? 'text-[#1D1C16]' : 'text-[#FEF9F0]'
              }`}
          >
            <p className="font-serif text-2xl">Unable to open folio</p>
            <p className={`mt-2 max-w-md text-sm ${isPaper ? 'text-[#5A544A]' : 'text-[#CEC4B3]'}`}>
              {loadError}
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="cursor-pointer rounded-full bg-[#1D1C16] px-5 py-2.5 text-sm font-semibold text-[#FEF9F0] shadow-lg transition hover:opacity-90"
              >
                Retry Loading
              </button>
              <button
                type="button"
                onClick={onClose}
                className={`cursor-pointer rounded-full border px-5 py-2.5 text-sm font-medium transition ${isPaper
                  ? 'border-[#1D1C16]/20 text-[#1D1C16] hover:bg-black/5'
                  : 'border-white/20 text-[#FEF9F0] hover:bg-white/10'
                  }`}
              >
                Return to Library
              </button>
            </div>
          </div>
        )}

        {!isLoading && !loadError && loadedBook && (
          <>
            {webglAvailable ? (
              <ErrorBoundary fallback={fallback2DReader}>
                <Book3D
                  book={book}
                  pages={loadedBook.pages}
                  pdfDocument={loadedBook.pdfDocument}
                  currentSpread={currentSpread}
                  totalSpreads={totalSpreads}
                  theme={theme}
                  fontScale={fontScale}
                  cameraView={cameraView}
                  isClosedCover={isClosedCover}
                  isFullView={isFullView}
                  isViewLocked={isViewLocked}
                  interactionMode={interactionMode}
                  resetCameraNonce={resetCameraNonce}
                  jumpNonce={jumpNonce}
                  onFlipNext={handleFlipNext}
                  onFlipPrev={handleFlipPrev}
                  onCloseToCover={() => {
                    setIsClosedCover(true);
                    pageRustleAudio.playFlip('backward');
                  }}
                  onOpenFromCover={() => {
                    setIsClosedCover(false);
                    pageRustleAudio.playFlip('forward');
                  }}
                />
              </ErrorBoundary>
            ) : (
              fallback2DReader
            )}

            {/* Left Floating Turn Trigger */}
            {!isClosedCover && (
              <div className="pointer-events-none fixed left-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-2 sm:left-5 lg:left-7">
                <button
                  type="button"
                  onClick={handleFlipPrev}
                  aria-label={displayedSpread <= 0 ? 'Close front cover' : 'Previous spread'}
                  className={`pointer-events-auto group flex h-20 w-10 cursor-pointer items-center justify-center rounded-2xl border shadow-xl backdrop-blur-md transition-all duration-300 hover:scale-105 active:scale-95 sm:h-28 sm:w-12 ${isPaper
                    ? 'border-black/10 bg-white/70 text-[#1D1C16]/80 hover:bg-white hover:text-[#1D1C16]'
                    : 'border-white/12 bg-black/35 text-white/80 hover:bg-black/60 hover:text-white'
                    }`}
                >
                  <ChevronLeft className="h-6 w-6 transition-transform group-hover:-translate-x-0.5" />
                </button>
                <span
                  className={`hidden font-sans text-[9.5px] font-semibold uppercase tracking-[0.18em] sm:block ${isPaper ? 'text-[#1D1C16]/45' : 'text-white/35'
                    }`}
                >
                  [ ← KEY ]
                </span>
              </div>
            )}

            {/* Right Floating Turn Trigger */}
            <div className="pointer-events-none fixed right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-2 sm:right-5 lg:right-7">
              <button
                type="button"
                onClick={handleFlipNext}
                disabled={!isClosedCover && displayedSpread >= totalSpreads - 1}
                aria-label={isClosedCover ? 'Open cover' : 'Next spread'}
                className={`pointer-events-auto group flex h-20 w-10 cursor-pointer items-center justify-center rounded-2xl border shadow-xl backdrop-blur-md transition-all duration-300 hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-25 sm:h-28 sm:w-12 ${isPaper
                  ? 'border-black/10 bg-white/70 text-[#1D1C16]/80 hover:bg-white hover:text-[#1D1C16]'
                  : 'border-white/12 bg-black/35 text-white/80 hover:bg-black/60 hover:text-white'
                  }`}
              >
                <ChevronRight className="h-6 w-6 transition-transform group-hover:translate-x-0.5" />
              </button>
              <span
                className={`hidden font-sans text-[9.5px] font-semibold uppercase tracking-[0.18em] sm:block ${isPaper ? 'text-[#1D1C16]/45' : 'text-white/35'
                  }`}
              >
                [ KEY → ]
              </span>
            </div>

            {/* Subtle Tactile Interaction Hint (Closed Cover Only) */}
            {!isFullView && isClosedCover && (
              <div className="pointer-events-none fixed inset-x-0 top-22 z-10 flex justify-center sm:top-24 sm:justify-end sm:pr-12 lg:pr-24">
                <span
                  className={`font-sans text-[9.5px] font-medium uppercase tracking-[0.2em] ${isPaper ? 'text-[#1D1C16]/45' : 'text-white/38'
                    }`}
                >
                </span>
              </div>
            )}
          </>
        )}
      </main>

      {/* Non-intrusive Reading Chamber Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-[#1C1B1A]/95 px-4 py-2 text-xs font-medium tracking-wide text-[#FEF9F0] shadow-2xl backdrop-blur-md"
        >
          {toastMessage}
        </div>
      )}

      {/* Floating Frosted Parchment Bottom Reading HUD */}
      {!isLoading && !loadError && loadedBook && (
        <footer
          className={`pointer-events-none fixed inset-x-0 bottom-3.5 z-30 flex justify-center px-3 transition-all duration-500 sm:bottom-5 sm:px-6 ${isFullView ? 'translate-y-28 opacity-0' : 'translate-y-0 opacity-100'
            }`}
        >
          <div
            className={`pointer-events-auto flex w-full max-w-[980px] flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border px-4 py-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.52)] backdrop-blur-xl transition-colors duration-300 md:flex-nowrap md:rounded-full md:px-5 md:py-2.5 ${hudSurface}`}
          >
            {/* Bookmark / Save Action */}
            {onToggleSave && (
              <button
                type="button"
                onClick={handleBookmarkClick}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all ${isSaved
                  ? 'border-[#AA361E] bg-[#AA361E] text-white shadow-xs'
                  : pillControlSurface
                  }`}
                aria-pressed={isSaved}
                aria-label={isSaved ? 'Bookmarked in archive' : 'Bookmark book'}
              >
                <Bookmark
                  className="h-3.5 w-3.5"
                  fill={isSaved ? 'currentColor' : 'none'}
                />
                <span className="hidden sm:inline">
                  {isSaved ? 'Saved' : 'Bookmark'}
                </span>
              </button>
            )}

            {/* Spread Progress + Remaining Time Readout */}
            <div className="shrink-0 leading-tight">
              <div className="flex items-center gap-1.5 text-xs font-medium sm:text-[13px]">
                <span>
                  {isClosedCover
                    ? 'Cover'
                    : displayedSpread === 0
                      ? 'Page 1'
                      : activePageNumber === spreadRightPage
                        ? `Page ${activePageNumber}`
                        : `Pages ${activePageNumber}–${spreadRightPage}`}
                </span>
                <span className={mutedInk}>of {totalPages}</span>
                <span className={`font-semibold tabular-nums ${accentInk}`}>
                  ({progressPercent}%)
                </span>
              </div>
              <p className={`hidden text-[10.5px] sm:block ${mutedInk}`}>
                {activeChapter
                  ? `~${minsRemainingInChapter} min left in ${activeChapter.title.length > 26
                    ? `${activeChapter.title.slice(0, 24)}…`
                    : activeChapter.title
                  }`
                  : `${book.genre} Folio`}
              </p>
            </div>

            {/* Scrubber Rail with Live Chapter Tick Marks */}
            <div className="relative order-last flex h-7 w-full items-center md:order-none md:min-w-[180px] md:flex-1">
              <div
                aria-hidden="true"
                className={`relative h-1.5 w-full rounded-full ${isNight ? 'bg-white/12' : 'bg-[#D6CFC3]'
                  }`}
              >
                <div
                  className="h-full rounded-full bg-[#AA361E] transition-[width] duration-75"
                  style={{ width: `${sliderPercent}%` }}
                />

                {/* Chapter Tick Marks */}
                {totalSpreads > 2 &&
                  chapters.slice(1, 20).map((ch) => {
                    const tickPct =
                      (Math.min(totalSpreads - 1, ch.spreadIndex) / (totalSpreads - 1)) * 100;
                    return (
                      <span
                        key={ch.id}
                        title={`${ch.title} (P. ${ch.startPage})`}
                        className={`pointer-events-none absolute top-1/2 h-2 w-0.5 -translate-y-1/2 rounded-full ${isNight ? 'bg-white/35' : 'bg-[#1D1C16]/25'
                          }`}
                        style={{ left: `${tickPct}%` }}
                      />
                    );
                  })}
              </div>

              <input
                type="range"
                min={0}
                max={Math.max(0, totalSpreads - 1)}
                step={1}
                value={displayedSpread}
                onChange={(event) => {
                  const nextSpread = Number(event.target.value);
                  sliderPreviewRef.current = nextSpread;
                  setSliderPreviewSpread(nextSpread);
                  if (sliderDebounceRef.current !== null) {
                    window.clearTimeout(sliderDebounceRef.current);
                  }
                  sliderDebounceRef.current = window.setTimeout(() => {
                    commitSliderPreview();
                  }, 140);
                }}
                onPointerUp={commitSliderPreview}
                onKeyUp={commitSliderPreview}
                aria-label="Scrub through spreads"
                className="voluma-scrubber absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent"
              />
            </div>

            {/* Quick-Jump Go To Page Form + Contents Trigger */}
            <div className="flex shrink-0 items-center gap-2">
              <form
                onSubmit={handleGoToSubmit}
                className="flex items-center gap-1.5 text-xs"
              >
                <label
                  htmlFor="reader-goto-page"
                  className={`hidden font-medium lg:inline ${mutedInk}`}
                >
                  Go to
                </label>
                <input
                  id="reader-goto-page"
                  type="number"
                  min={1}
                  max={Math.max(1, totalPages)}
                  value={goToPageValue}
                  onChange={(e) => setGoToPageValue(e.target.value)}
                  onBlur={() => {
                    const parsed = Number.parseInt(goToPageValue, 10);
                    if (
                      !Number.isNaN(parsed) &&
                      parsed >= 1 &&
                      parsed <= totalPages &&
                      parsed !== activePageNumber
                    ) {
                      jumpToSpread(Math.floor(parsed / 2));
                    } else {
                      setGoToPageValue(String(activePageNumber));
                    }
                  }}
                  aria-label="Jump to page number"
                  className={`w-12 rounded-full border px-2 py-1 text-center font-mono text-xs font-semibold outline-none transition focus:border-[#AA361E] ${isNight
                    ? 'border-white/15 bg-white/8 text-white'
                    : 'border-[#1D1C16]/15 bg-white text-[#1D1C16]'
                    }`}
                />
                <span className={`font-mono text-[11px] ${mutedInk}`}>
                  / {totalPages}
                </span>
              </form>

              <button
                type="button"
                onClick={() => setIsTocOpen(true)}
                className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-all ${pillControlSurface}`}
                aria-label="Open Folio Contents"
                title="Table of Contents"
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Slide-Over Table of Contents Drawer ("Folio Contents") */}
      {isTocOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs transition-opacity"
          onClick={() => setIsTocOpen(false)}
        >
          <aside
            className={`flex h-full w-full max-w-[390px] flex-col border-l shadow-2xl ${isNight
              ? 'border-white/10 bg-[#181716] text-[#F4EFE6]'
              : theme === 'sepia'
                ? 'border-[#DFC69A]/70 bg-[#F5E9D3] text-[#2A1D12]'
                : 'border-[#1D1C16]/10 bg-[#FEF9F0] text-[#1D1C16]'
              }`}
            onClick={(e) => e.stopPropagation()}
            aria-label="Folio Table of Contents"
          >
            <div
              className={`flex items-start justify-between border-b px-6 py-5 ${isNight ? 'border-white/10' : 'border-[#1D1C16]/10'
                }`}
            >
              <div>
                <p
                  className={`font-sans text-[10px] font-bold uppercase tracking-[0.18em] ${accentInk}`}
                >
                  Archival Index
                </p>
                <h2 className="mt-1 font-serif text-2xl font-medium">
                  Folio Contents
                </h2>
                <p className={`mt-0.5 text-xs ${mutedInk}`}>
                  {chapters.length} {chapters.length === 1 ? 'section' : 'sections'} •{' '}
                  {totalPages} pages
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTocOpen(false)}
                className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition ${pillControlSurface}`}
                aria-label="Close Table of Contents"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
              {chapters.length === 0 ? (
                <p className={`px-2 py-8 text-center text-sm ${mutedInk}`}>
                  No section landmarks detected in this folio.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {chapters.map((ch, idx) => {
                    const isActive = activeChapter?.id === ch.id;
                    return (
                      <li key={ch.id}>
                        <button
                          type="button"
                          onClick={() => {
                            jumpToSpread(ch.spreadIndex);
                            setIsTocOpen(false);
                            showToast(`Jumped to ${ch.title}`);
                          }}
                          className={`group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${isActive
                            ? isNight
                              ? 'border-[#E87A61]/50 bg-[#E87A61]/14 text-white'
                              : 'border-[#AA361E]/35 bg-[#AA361E]/10 text-[#1D1C16]'
                            : isNight
                              ? 'border-transparent hover:border-white/10 hover:bg-white/6'
                              : 'border-transparent hover:border-[#1D1C16]/10 hover:bg-white/75'
                            }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-mono text-[10px] font-bold uppercase ${isActive ? accentInk : mutedInk
                                  }`}
                              >
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="truncate font-serif text-[15px] font-medium">
                                {ch.title}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[11px] tabular-nums ${isActive ? `${accentInk} font-semibold` : mutedInk
                              }`}
                          >
                            P. {ch.startPage}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Scrubber Thumb Styling */}
      <style>{`
        .voluma-scrubber::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 14px;
          height: 14px;
          border-radius: 9999px;
          background: #aa361e;
          border: 2px solid #fef9f0;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
          cursor: pointer;
          transition: transform 0.12s ease;
        }
        .voluma-scrubber::-webkit-slider-thumb:hover {
          transform: scale(1.18);
        }
        .voluma-scrubber::-moz-range-thumb {
          width: 14px;
          height: 14px;
          border-radius: 9999px;
          background: #aa361e;
          border: 2px solid #fef9f0;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
          cursor: pointer;
          transition: transform 0.12s ease;
        }
      `}</style>
    </div>
  );
}
