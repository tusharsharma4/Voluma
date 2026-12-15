import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronUp, Search, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AmbienceControl } from './AmbienceControl';
import { Pdf2DScrollViewer } from './Pdf2DReader';
import { useBookContent } from './BookPreview';
import { useReloadScroll } from '../hooks/useReloadScroll';
import type { BookEntry, PageHighlightBox } from '../types/book';

interface SearchMatchItem {
  pageNumber: number;
  boxes?: readonly PageHighlightBox[];
}

function renderHighlightedText(
  text: string,
  query: string,
  isActivePage: boolean
): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  const lowerQuery = trimmed.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQuery ? (
      <mark
        key={idx}
        className={`rounded-[2px] px-0.5 ${
          isActivePage
            ? 'bg-amber-400/60 text-[#1c1c18] ring-1 ring-amber-600/60 dark:bg-amber-400/45 dark:text-[#f4efe6]'
            : 'bg-amber-300/45 text-inherit dark:bg-amber-300/25'
        }`}
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function QuickBookReader({ book, onClose }: { book: BookEntry; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const activeMotion = useRef<Animation | null>(null);
  const closing = useRef(false);
  const quickReadScrollRef = useRef<HTMLDivElement>(null);
  useReloadScroll(quickReadScrollRef);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const textPageRefs = useRef<Map<number, HTMLElement>>(new Map());

  const [showPages, setShowPages] = useState(false);
  const { loaded: prefetchedBook, error: quickReadError, retry } = useBookContent(book, showPages);

  const isPdf = Boolean(prefetchedBook?.pdfDocument);
  const bodyPages = useMemo(
    () => (prefetchedBook && !prefetchedBook.pdfDocument ? prefetchedBook.pages.filter((p) => p.kind === 'body') : []),
    [prefetchedBook]
  );

  const totalPages = useMemo(() => {
    if (!prefetchedBook) return 1;
    if (prefetchedBook.pdfDocument) {
      return Math.max(1, prefetchedBook.pdfDocument.numPages || prefetchedBook.pages.length || 1);
    }
    return Math.max(1, bodyPages.length || 1);
  }, [bodyPages.length, prefetchedBook]);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [pdfJumpRequest, setPdfJumpRequest] = useState<{ page: number; nonce: number } | null>(null);

  // Search state across all book formats (PDF, EPUB, TXT/HTML)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatchItem[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  useLayoutEffect(() => {
    const modal = dialog.current;
    const drawer = panel.current;
    if (!modal || !drawer) return;
    modal.showModal();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const entrance = drawer.animate(
      reduced ? [{ opacity: 0 }, { opacity: 1 }] : [
        { transform: 'translateX(2rem)', opacity: 0 },
        { transform: 'translateX(0)', opacity: 1 },
      ],
      { duration: reduced ? 100 : 280, easing: 'cubic-bezier(.22,.75,.2,1)' },
    );
    activeMotion.current = entrance;
    // Mount PDF canvases and long text only after the drawer has settled.
    void entrance.finished.then(() => setShowPages(true), () => {});
    return () => {
      activeMotion.current?.cancel();
      activeMotion.current = null;
      closing.current = false;
      modal.close();
    };
  }, []);

  const dismiss = useCallback(() => {
    const drawer = panel.current;
    if (!drawer || closing.current) return;
    closing.current = true;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { opacity, transform } = getComputedStyle(drawer);
    activeMotion.current?.cancel();
    const exit = drawer.animate(
      reduced ? [{ opacity }, { opacity: 0 }] : [
        { opacity, transform },
        { opacity: 0, transform: 'translateX(1.5rem)' },
      ],
      { duration: reduced ? 100 : 210, easing: 'ease-out', fill: 'forwards' },
    );
    activeMotion.current = exit;
    void exit.finished.then(onClose, () => {});
  }, [onClose]);

  const jumpToPage = useCallback(
    (targetPage: number, behavior: ScrollBehavior = 'smooth') => {
      const clamped = Math.min(totalPages, Math.max(1, targetPage));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (isPdf) {
        setPdfJumpRequest((prev) => ({ page: clamped, nonce: (prev?.nonce ?? 0) + 1 }));
      } else {
        const el = textPageRefs.current.get(clamped);
        if (el) {
          el.scrollIntoView({ behavior, block: 'start' });
        }
      }
    },
    [isPdf, totalPages]
  );

  // Track active page while scrolling non-PDF books
  useEffect(() => {
    if (!showPages || isPdf || bodyPages.length === 0) return;
    const root = quickReadScrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (!visible) return;
        const pageNum = Number(visible.target.getAttribute('data-page-number'));
        if (Number.isFinite(pageNum) && pageNum >= 1) {
          setCurrentPage(pageNum);
          setPageInput(String(pageNum));
        }
      },
      { root, rootMargin: '-30% 0px -60% 0px' }
    );

    textPageRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [bodyPages.length, isPdf, showPages]);

  // Keyboard shortcuts: Ctrl/Cmd+F opens search, Esc closes search first
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [searchOpen]);

  // Progressive full-book search (PDF & text/EPUB)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!searchOpen || !trimmed || !prefetchedBook) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      setIsSearching(false);
      return;
    }

    if (!prefetchedBook.pdfDocument) {
      const needle = trimmed.toLowerCase();
      const found: SearchMatchItem[] = [];
      bodyPages.forEach((page, idx) => {
        const hay = `${page.chapterTitle ?? ''}\n${page.text}`.toLowerCase();
        if (hay.includes(needle)) {
          found.push({ pageNumber: idx + 1 });
        }
      });
      setSearchMatches(found);
      setActiveMatchIdx(0);
      setIsSearching(false);
      if (found.length > 0) {
        jumpToPage(found[0]!.pageNumber);
      }
      return;
    }

    const pdfDoc = prefetchedBook.pdfDocument;
    const total = Math.max(1, pdfDoc.numPages || 1);
    const controller = new AbortController();
    let cancelled = false;
    setIsSearching(true);
    setSearchMatches([]);
    setActiveMatchIdx(0);

    const timer = window.setTimeout(async () => {
      try {
        const { extractPdfPageSearchIndex, findPdfPageHighlightBoxes } = await import(
          '../services/pdfLoader'
        );
        const collected: SearchMatchItem[] = [];
        let jumpedFirst = false;

        for (let pageNum = 1; pageNum <= total; pageNum++) {
          if (cancelled || controller.signal.aborted) return;
          const entries = await extractPdfPageSearchIndex(pdfDoc, pageNum);
          if (cancelled || controller.signal.aborted) return;
          const boxes = findPdfPageHighlightBoxes(entries, trimmed);
          if (boxes.length > 0) {
            collected.push({ pageNumber: pageNum, boxes });
            setSearchMatches([...collected]);
            if (!jumpedFirst) {
              jumpedFirst = true;
              jumpToPage(pageNum);
            }
          }
          if (pageNum % 6 === 0) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      } catch {
        // Ignore cancellation/abort errors
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [bodyPages, jumpToPage, prefetchedBook, searchOpen, searchQuery]);

  const stepSearchMatch = useCallback(
    (delta: 1 | -1) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(nextIdx);
      const target = searchMatches[nextIdx];
      if (target) {
        jumpToPage(target.pageNumber);
      }
    },
    [activeMatchIdx, jumpToPage, searchMatches]
  );

  const activeMatchPage = searchMatches[activeMatchIdx]?.pageNumber ?? null;

  const pdfHighlightsByPage = useMemo(() => {
    const map = new Map<number, readonly PageHighlightBox[]>();
    if (!isPdf || searchMatches.length === 0) return map;
    searchMatches.forEach((m, idx) => {
      if (!m.boxes || m.boxes.length === 0) return;
      const isAct = idx === activeMatchIdx;
      map.set(
        m.pageNumber,
        m.boxes.map((b) => ({ ...b, active: isAct }))
      );
    });
    return map;
  }, [activeMatchIdx, isPdf, searchMatches]);

  const handleJumpSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      jumpToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const minZoom = isPdf ? 0.75 : 0.85;
  const maxZoom = isPdf ? 1.5 : 1.45;
  const zoomStep = isPdf ? 0.15 : 0.1;

  const registerTextPageRef = useCallback((displayPageNum: number, el: HTMLElement | null) => {
    if (el) {
      textPageRefs.current.set(displayPageNum, el);
    } else {
      textPageRefs.current.delete(displayPageNum);
    }
  }, []);

  return (
    <dialog
      ref={dialog}
      className="voluma-quick-dialog folio-ui"
      aria-label={`2D Reader: ${book.title}`}
      onCancel={(event) => {
        event.preventDefault();
        if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
        } else {
          dismiss();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        ref={panel}
        className="voluma-dialog voluma-quick-reader flex h-full w-full max-w-2xl flex-col border-l shadow-2xl"
      >
        <div className="voluma-dialog-heading flex flex-col border-b">
          {/* Top title + author + Search & Close actions */}
          <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 sm:px-6">
            <div className="min-w-0 flex-1 pr-2">
              <h3 className="truncate">{book.title}</h3>
              <p className="mt-0.5 truncate text-xs text-[#4d4540] dark:text-[#b5aba0]">
                {book.author}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <AmbienceControl placement="down" variant="site" showLabel />
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((prev) => {
                    if (prev) setSearchQuery('');
                    return !prev;
                  });
                }}
                aria-expanded={searchOpen}
                aria-label="Search inside book"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-2 text-xs font-medium transition-colors active:scale-[0.97] ${
                  searchOpen
                    ? 'bg-[#1c1c18] text-[#fdf9f3] dark:bg-[#f4efe6] dark:text-[#141210]'
                    : 'text-[#4d4540] hover:bg-[#f1ede7] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]'
                }`}
              >
                <Search className="h-4 w-4" />
                <span className="hidden sm:inline">Search</span>
              </button>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Close 2D reader"
                className="rounded-full p-2 text-[#4d4540] transition-colors hover:bg-[#f1ede7] hover:text-[#1c1c18] active:scale-[0.97] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Integrated Page Jump & Zoom Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#d0c4be]/35 px-5 py-2.5 dark:border-[#322d27]/80 sm:px-6">
            <form onSubmit={handleJumpSubmit} className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#4d4540] dark:text-[#b5aba0]">Page</span>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                disabled={!prefetchedBook}
                aria-label="Jump to page"
                className="w-14 rounded-md border border-[#d0c4be]/60 bg-white px-2 py-1 text-center text-base font-medium text-[#1c1c18] tabular-nums focus:border-[#7d562d] focus:outline-none disabled:opacity-50 dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6] sm:text-xs"
              />
              <span className="text-[#7e7570] tabular-nums dark:text-[#a19589]">
                of {totalPages}
              </span>
              <button
                type="submit"
                disabled={!prefetchedBook}
                className="rounded-md bg-[#f1ede7] px-2.5 py-1 text-[11px] font-semibold text-[#1c1c18] transition-colors hover:bg-[#e6dfd6] active:scale-[0.97] disabled:opacity-50 dark:bg-[#28241f] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
              >
                Go
              </button>
            </form>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(minZoom, Number((z - zoomStep).toFixed(2))))
                }
                disabled={!prefetchedBook || zoom <= minZoom}
                aria-label={isPdf ? 'Zoom out PDF pages' : 'Decrease text size'}
                className="rounded-md p-1.5 text-[#4d4540] transition-colors hover:bg-[#f1ede7] active:scale-[0.97] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[44px] text-center text-[11px] font-semibold text-[#4d4540] tabular-nums dark:text-[#b5aba0]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(maxZoom, Number((z + zoomStep).toFixed(2))))
                }
                disabled={!prefetchedBook || zoom >= maxZoom}
                aria-label={isPdf ? 'Zoom in PDF pages' : 'Increase text size'}
                className="rounded-md p-1.5 text-[#4d4540] transition-colors hover:bg-[#f1ede7] active:scale-[0.97] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Expandable Search Bar */}
          {searchOpen && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#d0c4be]/35 px-5 py-2.5 dark:border-[#322d27]/80 sm:px-6">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7e7570] dark:text-[#a19589]" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      stepSearchMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                  placeholder="Search words in this book…"
                  aria-label="Search words in this book"
                  className="w-full rounded-md border border-[#d0c4be]/60 bg-white py-1.5 pr-2.5 pl-8 text-base text-[#1c1c18] placeholder:text-[#7e7570] focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6] dark:placeholder:text-[#a19589] sm:py-1 sm:text-xs"
                />
              </div>

              <span className="min-w-[68px] text-right text-[11px] font-medium text-[#4d4540] tabular-nums dark:text-[#b5aba0]">
                {searchQuery.trim()
                  ? isSearching
                    ? `${searchMatches.length}…`
                    : searchMatches.length > 0
                      ? `${activeMatchIdx + 1} / ${searchMatches.length}`
                      : 'No matches'
                  : 'Type to find'}
              </span>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => stepSearchMatch(-1)}
                  disabled={searchMatches.length === 0}
                  aria-label="Previous match"
                  className="rounded-md p-1.5 text-[#4d4540] transition-colors hover:bg-[#f1ede7] active:scale-[0.97] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepSearchMatch(1)}
                  disabled={searchMatches.length === 0}
                  aria-label="Next match"
                  className="rounded-md p-1.5 text-[#4d4540] transition-colors hover:bg-[#f1ede7] active:scale-[0.97] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div
          ref={quickReadScrollRef}
          data-lenis-prevent
          className="voluma-quick-prose flex-1 overflow-auto px-5 py-6 sm:px-10 sm:py-8"
        >
          <p className="voluma-restore-status" role="status">Restoring your place…</p>
          {showPages && prefetchedBook ? (
            prefetchedBook.pdfDocument ? (
              <Pdf2DScrollViewer
                pdfDocument={prefetchedBook.pdfDocument}
                totalPages={prefetchedBook.pages.length}
                scrollRootRef={quickReadScrollRef}
                zoom={zoom}
                onZoomChange={setZoom}
                onPageChange={(pageNum) => {
                  setCurrentPage(pageNum);
                  setPageInput(String(pageNum));
                }}
                jumpRequest={pdfJumpRequest}
                highlightsByPage={pdfHighlightsByPage}
                hideToolbar
              />
            ) : (
              <div className="space-y-10">
                {bodyPages.map((page, idx) => {
                  const displayNum = idx + 1;
                  const isMatchPage = activeMatchPage === displayNum;
                  return (
                    <article
                      key={page.pageNumber}
                      ref={(el) => registerTextPageRef(displayNum, el)}
                      data-page-number={displayNum}
                      className="border-b border-[#d0c4be]/35 pb-8 dark:border-[#322d27]"
                    >
                      {page.chapterTitle && (
                        <p className="mb-3 text-[11px] font-semibold tracking-[0.14em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                          {renderHighlightedText(page.chapterTitle, searchQuery, isMatchPage)}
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
                        <div
                          className="voluma-reader-text space-y-4 leading-[1.75]"
                          style={{ fontSize: `${(1.15 * zoom).toFixed(3)}rem` }}
                        >
                          {page.text.split(/\n\s*\n+/).map((para, pIdx) => (
                            <p key={pIdx}>
                              {renderHighlightedText(para, searchQuery, isMatchPage)}
                            </p>
                          ))}
                        </div>
                      )}
                      <p className="mt-4 text-right text-[11px] font-medium tabular-nums text-[#2b2926] dark:text-[#b5aba0]">
                        Page {displayNum} of {totalPages}
                      </p>
                    </article>
                  );
                })}
              </div>
            )
          ) : quickReadError ? (
            <div className="text-sm text-[#ba1a1a] dark:text-[#ff8a80]">
              <p role="alert">{quickReadError}</p>
              <button
                type="button"
                className="mt-2 underline"
                onClick={retry}
              >
                Retry loading
              </button>
            </div>
          ) : (
            <p role="status" className="text-sm text-[#4d4540] dark:text-[#b5aba0]">Loading full text…</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
