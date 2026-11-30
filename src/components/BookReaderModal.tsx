import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Book,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Lock,
  Maximize2,
  Moon,
  Move,
  RotateCcw,
  ScrollText,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getCachedBook, loadBookPages } from '../services/bookLoader';
import { Book3D } from '../three/Book3D';
import type { BookEntry, LastReadProgress, LoadedBook, ReadingTheme } from '../types/book';
import { pageRustleAudio } from '../utils/audioRustle';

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

const THEMES: readonly { id: ReadingTheme; label: string; icon: typeof Sun }[] = [
  { id: 'paper', label: 'Paper', icon: Sun },
  { id: 'sepia', label: 'Sepia', icon: ScrollText },
  { id: 'night', label: 'Night', icon: Moon },
];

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
  const [isClosedCover, setIsClosedCover] = useState(false);
  const [isFullView, setIsFullView] = useState(initialFullView);
  const [isViewLocked, setIsViewLocked] = useState(false);
  const [interactionMode, setInteractionMode] = useState<'orbit' | 'pan'>('orbit');
  const [isMuted, setIsMuted] = useState(() => pageRustleAudio.isMuted());
  const [resetCameraNonce, setResetCameraNonce] = useState(0);
  const initialSpreadAppliedRef = useRef(false);
  const initialSpreadRef = useRef(initialSpread);
  initialSpreadRef.current = initialSpread;
  const initialLoadedBookRef = useRef(initialLoadedBook);
  initialLoadedBookRef.current = initialLoadedBook;
  const sliderDebounceRef = useRef<number | null>(null);
  const sliderPreviewRef = useRef<number | null>(null);

  useEffect(() => {
    setIsFullView(initialFullView);
    setIsViewLocked(false);
    setInteractionMode('orbit');
    setSliderPreviewSpread(null);
    sliderPreviewRef.current = null;
  }, [book.id, initialFullView]);

  useEffect(() => {
    return () => {
      if (sliderDebounceRef.current !== null) {
        window.clearTimeout(sliderDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    initialSpreadAppliedRef.current = false;
    setLoadError(null);

    const prefetched = initialLoadedBookRef.current;
    if (prefetched && prefetched.bookId === book.id) {
      setLoadedBook(prefetched);
      setIsLoading(false);
      setCurrentSpread(initialSpreadRef.current);
      setIsClosedCover(false);
      initialSpreadAppliedRef.current = true;
      return;
    }

    const cached = getCachedBook(book.id);
    if (cached) {
      setLoadedBook(cached);
      setIsLoading(false);
      setCurrentSpread(initialSpreadRef.current);
      setIsClosedCover(false);
      initialSpreadAppliedRef.current = true;
      return;
    }

    const controller = new AbortController();
    setLoadedBook(null);
    setIsLoading(true);
    setCurrentSpread(initialSpreadRef.current);
    setIsClosedCover(false);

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
            err instanceof Error
              ? err.message
              : 'Unable to fetch the full book text.'
          );
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [book, retryNonce]);

  // Release PDF.js internal caches when closing reader
  useEffect(() => {
    const pdfDoc = loadedBook?.pdfDocument;
    return () => {
      if (pdfDoc) {
        void pdfDoc.cleanup();
      }
    };
  }, [loadedBook]);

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
    setCurrentSpread((prev) => {
      if (prev <= 0) return prev;
      pageRustleAudio.playFlip('backward');
      return prev - 1;
    });
  }, [loadedBook, isClosedCover]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isFullView) {
          setIsFullView(false);
          return;
        }
        onClose();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleFlipNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleFlipPrev();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isFullView, handleFlipNext, handleFlipPrev]);

  const handleToggleMute = () => {
    const nextMuted = pageRustleAudio.toggleMute();
    setIsMuted(nextMuted);
  };

  const totalPages = loadedBook?.pages.length ?? 0;
  const displayedSpread = sliderPreviewSpread ?? currentSpread;
  const activePageNumber =
    displayedSpread === 0 ? 1 : Math.min(totalPages, displayedSpread * 2);

  const pageReadout = isClosedCover
    ? 'Outer Cover'
    : totalPages > 0
      ? `Page ${activePageNumber} of ${totalPages}`
      : 'Loading…';

  const isNight = theme === 'night';
  const shellStyles =
    theme === 'night'
      ? 'bg-[#141311] text-[#F3F0EA] border-[#2A2825]'
      : theme === 'sepia'
        ? 'bg-[#C4B196] text-[#2B1B0E] border-[#AE9878]'
        : 'bg-[#CFC7BA] text-[#141414] border-[#B6AEA0]';

  const barBg =
    theme === 'night'
      ? 'bg-[#141311]/90 border-[#2A2825]'
      : theme === 'sepia'
        ? 'bg-[#C9B69A]/92 border-[#AE9878]'
        : 'bg-[#D6CEC2]/92 border-[#B7AEA1]';

  const mutedText =
    theme === 'night'
      ? 'text-[#9A958C]'
      : theme === 'sepia'
        ? 'text-[#5C4028]'
        : 'text-[#4A4640]';

  const subtleHover =
    theme === 'night'
      ? 'hover:bg-white/10 hover:text-white'
      : 'hover:bg-black/5 hover:text-[#141414]';

  return (
    <div
      data-lenis-prevent
      className={`fixed inset-0 z-40 flex h-[100dvh] w-screen flex-col overflow-hidden ${shellStyles}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${book.title}`}
    >
      {/* Whisper-Quiet Single-Row Top Bar */}
      <header
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 border-b px-3 py-2.5 backdrop-blur-md transition-all duration-300 sm:gap-4 sm:px-6 sm:py-3 ${barBg} ${
          isFullView ? 'pointer-events-none -translate-y-full opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full p-1.5 text-xs font-medium sm:px-2.5 sm:py-1 ${mutedText} ${subtleHover}`}
          >
            <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div className="min-w-0 flex-1">
            <h2 className="truncate font-display text-lg leading-none font-normal sm:text-2xl">
              {book.title}
            </h2>
            <p className={`mt-0.5 truncate text-[11px] ${mutedText}`}>{book.author}</p>
          </div>
        </div>

        {/* Minimal Right Controls */}
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
          {/* Theme Toggle */}
          <div role="group" aria-label="Reading theme" className="flex items-center gap-0.5">
            {THEMES.map((item) => {
              const Icon = item.icon;
              const active = theme === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTheme(item.id)}
                  aria-pressed={active}
                  title={item.label}
                  className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs sm:px-2.5 sm:py-1 ${
                    active
                      ? isNight
                        ? 'bg-white/15 font-medium text-white'
                        : 'bg-[#141414] font-medium text-white'
                      : `${mutedText} ${subtleHover}`
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className={`mx-1 hidden h-4 w-px sm:block ${isNight ? 'bg-[#2A2824]' : 'bg-[#D8D3C9]'}`} />

          {/* Pan / Move Book Mode (helpful when zoomed in to read top/bottom lines) */}
          <button
            type="button"
            disabled={isViewLocked}
            onClick={() =>
              setInteractionMode((prev) => (prev === 'pan' ? 'orbit' : 'pan'))
            }
            aria-pressed={interactionMode === 'pan' && !isViewLocked}
            title={
              isViewLocked
                ? 'Unlock view first to move book'
                : 'Drag to move book up/down/sideways (or Shift+drag / Arrow Up & Down)'
            }
            className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs sm:px-2.5 sm:py-1 ${
              isViewLocked
                ? `cursor-not-allowed opacity-40 ${mutedText}`
                : interactionMode === 'pan'
                  ? isNight
                    ? 'bg-white/15 font-medium text-white'
                    : 'bg-[#141414] font-medium text-white'
                  : `${mutedText} ${subtleHover}`
            }`}
          >
            <Move className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Move</span>
          </button>

          {/* Lock View Mode: freeze 3D angle & zoom, allow page flips & color modes */}
          <button
            type="button"
            onClick={() => setIsViewLocked((prev) => !prev)}
            aria-pressed={isViewLocked}
            title={
              isViewLocked
                ? 'Unlock 3D view to zoom & move book again'
                : 'Lock current 3D view (only page flips & color themes stay active)'
            }
            className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs sm:px-2.5 sm:py-1 ${
              isViewLocked
                ? 'bg-[#C85A32] font-medium text-white hover:bg-[#B24D27]'
                : `${mutedText} ${subtleHover}`
            }`}
          >
            {isViewLocked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{isViewLocked ? 'Locked' : 'Lock'}</span>
          </button>

          <div className={`mx-1 hidden h-4 w-px sm:block ${isNight ? 'bg-[#2A2824]' : 'bg-[#D8D3C9]'}`} />

          <button
            type="button"
            disabled={isViewLocked}
            onClick={() => {
              setIsClosedCover((prev) => !prev);
              pageRustleAudio.playFlip('backward');
            }}
            title={isClosedCover ? 'Open Book' : 'Close Cover'}
            className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs font-medium sm:px-2.5 sm:py-1 ${
              isViewLocked
                ? `cursor-not-allowed opacity-40 ${mutedText}`
                : isClosedCover
                  ? isNight
                    ? 'bg-white/15 text-white'
                    : 'bg-[#141414] text-white'
                  : `${mutedText} ${subtleHover}`
            }`}
          >
            {isClosedCover ? <BookOpen className="h-3.5 w-3.5" /> : <Book className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isClosedCover ? 'Open Book' : 'Close Cover'}</span>
          </button>

          {onToggleSave && book.id > 0 && (
            <button
              type="button"
              onClick={() => onToggleSave(book.id)}
              aria-pressed={isSaved}
              title={isSaved ? 'Saved' : 'Save to library'}
              className={`rounded-full p-1.5 ${
                isSaved ? 'text-[#C85A32]' : `${mutedText} ${subtleHover}`
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} />
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={isMuted ? 'Sound off' : 'Sound on'}
            title={isMuted ? 'Sound Off' : 'Sound On'}
            className={`rounded-full p-1.5 ${mutedText} ${subtleHover}`}
          >
            {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            disabled={isViewLocked}
            onClick={() => setResetCameraNonce((n) => n + 1)}
            aria-label="Reset view"
            title={isViewLocked ? 'Unlock view first to reset camera' : 'Reset View'}
            className={`rounded-full p-1.5 ${
              isViewLocked
                ? `cursor-not-allowed opacity-40 ${mutedText}`
                : `${mutedText} ${subtleHover}`
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setIsClosedCover(false);
              setIsFullView(true);
            }}
            aria-label="Enter Full Reading View"
            title="Full View"
            className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs font-medium sm:px-2.5 sm:py-1 ${mutedText} ${subtleHover}`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Full View</span>
          </button>
        </div>
      </header>

      {/* Floating Minimal Back Button in Full Reading View */}
      {isFullView && (
        <button
          type="button"
          onClick={() => setIsFullView(false)}
          aria-label="Exit Full Reading View"
          className={`fixed top-5 left-5 z-30 inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md transition-opacity ${
            isNight
              ? 'border-[#2A2825] bg-[#141311]/75 text-[#F3F0EA] hover:bg-[#141311]'
              : theme === 'sepia'
                ? 'border-[#AE9878]/70 bg-[#C9B69A]/75 text-[#2B1B0E] hover:bg-[#C9B69A]'
                : 'border-[#B7AEA1]/70 bg-[#D6CEC2]/75 text-[#141414] hover:bg-[#D6CEC2]'
          }`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
      )}

      {/* Main 3D Stage */}
      <div className="group relative h-full w-full flex-1 overflow-hidden">
        {loadedBook ? (
          <>
            <Book3D
              book={book}
              pages={loadedBook.pages}
              pdfDocument={loadedBook.pdfDocument}
              currentSpread={currentSpread}
              totalSpreads={totalSpreads}
              theme={theme}
              isClosedCover={isClosedCover}
              isFullView={isFullView}
              isViewLocked={isViewLocked}
              interactionMode={interactionMode}
              resetCameraNonce={resetCameraNonce}
              jumpNonce={jumpNonce}
              onFlipNext={handleFlipNext}
              onFlipPrev={handleFlipPrev}
              onOpenFromCover={() => {
                setIsClosedCover(false);
                pageRustleAudio.playFlip('forward');
              }}
            />

            <button
              type="button"
              onClick={handleFlipPrev}
              disabled={!isClosedCover && currentSpread === 0}
              aria-label="Previous page"
              className={`absolute top-1/2 left-2 z-10 -translate-y-1/2 rounded-full p-2.5 transition-opacity disabled:pointer-events-none sm:left-6 ${
                isFullView
                  ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0'
                  : 'disabled:opacity-20'
              } ${mutedText} ${subtleHover}`}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={handleFlipNext}
              disabled={!isClosedCover && currentSpread >= totalSpreads - 1}
              aria-label="Next page"
              className={`absolute top-1/2 right-2 z-10 -translate-y-1/2 rounded-full p-2.5 transition-opacity disabled:pointer-events-none sm:right-6 ${
                isFullView
                  ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0'
                  : 'disabled:opacity-20'
              } ${mutedText} ${subtleHover}`}
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            {isLoading ? (
              <>
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-60" />
                <p className={`mt-4 font-editorial text-lg italic ${mutedText}`}>
                  Preparing full edition…
                </p>
              </>
            ) : (
              <div className="max-w-md space-y-4">
                <h3 className="font-display text-3xl font-normal">
                  Could not load full text
                </h3>
                <p className={`text-sm ${mutedText}`}>
                  {loadError ?? 'The remote text mirror could not be reached.'}
                </p>
                <div className="flex items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className={`rounded-full px-5 py-2.5 text-xs font-medium transition-colors ${
                      isNight
                        ? 'bg-[#EBE7DF] text-[#141414] hover:bg-white'
                        : 'bg-[#141414] text-white hover:bg-[#2D2D2D]'
                    }`}
                  >
                    Retry Loading Full Text
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className={`rounded-full border px-4 py-2.5 text-xs font-medium ${mutedText}`}
                  >
                    Back
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Minimal Bottom Scrubber */}
      {loadedBook && (
        <footer
          className={`absolute inset-x-0 bottom-0 z-20 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md transition-all duration-300 sm:px-6 ${barBg} ${
            isFullView ? 'pointer-events-none translate-y-full opacity-0' : 'translate-y-0 opacity-100'
          }`}
        >
          <div className="mx-auto flex max-w-xl flex-col items-center gap-1.5">
            <div className="flex items-center gap-2 text-xs font-medium tabular-nums">
              <span className={mutedText}>{pageReadout}</span>
              {isViewLocked ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C85A32]">
                  <Lock className="h-3 w-3" />
                  View locked
                </span>
              ) : interactionMode === 'pan' ? (
                <span className={`inline-flex items-center gap-1 text-[11px] ${mutedText}`}>
                  · Move mode (drag or ↑↓)
                </span>
              ) : null}
            </div>
            <div className="relative flex h-7 w-full items-center sm:h-5">
              <div
                className={`pointer-events-none h-[2px] w-full rounded-full ${
                  isNight ? 'bg-[#2E2C27]' : 'bg-[#B5AEA1]'
                }`}
              />
              <input
                type="range"
                min={0}
                max={Math.max(0, totalSpreads - 1)}
                value={displayedSpread}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setIsClosedCover(false);
                  sliderPreviewRef.current = next;
                  setSliderPreviewSpread(next);
                  if (sliderDebounceRef.current !== null) {
                    window.clearTimeout(sliderDebounceRef.current);
                  }
                  sliderDebounceRef.current = window.setTimeout(() => {
                    jumpToSpread(next);
                  }, 150);
                }}
                onPointerUp={commitSliderPreview}
                onTouchEnd={commitSliderPreview}
                onKeyUp={commitSliderPreview}
                onBlur={commitSliderPreview}
                aria-label="Scrub through book pages"
                className={`absolute inset-0 h-7 w-full cursor-pointer appearance-none bg-transparent focus:outline-none sm:h-5 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 sm:[&::-moz-range-thumb]:h-3.5 sm:[&::-moz-range-thumb]:w-3.5 ${
                  isNight
                    ? '[&::-moz-range-thumb]:bg-[#EBE7DF] [&::-webkit-slider-thumb]:bg-[#EBE7DF]'
                    : '[&::-moz-range-thumb]:bg-[#141414] [&::-webkit-slider-thumb]:bg-[#141414]'
                } [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full sm:[&::-webkit-slider-thumb]:h-3.5 sm:[&::-webkit-slider-thumb]:w-3.5`}
              />
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
