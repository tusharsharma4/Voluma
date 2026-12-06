import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PageHighlightBox } from '../types/book';

interface Pdf2DPageCanvasProps {
  pdfDocument: PDFDocumentProxy;
  pageNumber: number;
  paperColor?: string;
  renderWidth?: number;
  lazy?: boolean;
  rootRef?: RefObject<HTMLDivElement | null>;
  highlights?: readonly PageHighlightBox[];
  className?: string;
}

/**
 * Renders a single PDF page onto a responsive high-DPI canvas, lazily painting when near the viewport.
 */
export function Pdf2DPageCanvas({
  pdfDocument,
  pageNumber,
  paperColor = '#FFFFFF',
  renderWidth = 680,
  lazy = true,
  rootRef,
  highlights,
  className = '',
}: Pdf2DPageCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shouldRender, setShouldRender] = useState(!lazy);
  const [aspectRatio, setAspectRatio] = useState<number>(0.707);
  const [isRendered, setIsRendered] = useState(false);

  useEffect(() => {
    if (!lazy) {
      setShouldRender(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldRender(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setShouldRender(visible);
      },
      {
        root: rootRef?.current ?? null,
        rootMargin: '850px 0px',
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, rootRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!shouldRender) {
      if (canvas.width > 0 || canvas.height > 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setIsRendered(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const paint = async () => {
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (cancelled || controller.signal.aborted) return;

        const viewport = page.getViewport({ scale: 1 });
        const ratio =
          viewport.width > 0 && viewport.height > 0 ? viewport.width / viewport.height : 0.707;
        setAspectRatio(ratio);

        const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
        const targetW = Math.max(320, Math.round(renderWidth * dpr));
        const targetH = Math.max(420, Math.round(targetW / ratio));

        canvas.width = targetW;
        canvas.height = targetH;

        const { renderPdfPageFlatToCanvas } = await import('../services/pdfLoader');
        if (cancelled || controller.signal.aborted) return;

        await renderPdfPageFlatToCanvas(
          pdfDocument,
          pageNumber,
          canvas,
          paperColor,
          controller.signal
        );
        if (!cancelled && !controller.signal.aborted) {
          setIsRendered(true);
        }
      } catch (err) {
        if (!cancelled && !controller.signal.aborted) {
          console.warn(`Unable to render 2D PDF page ${pageNumber}:`, err);
        }
      }
    };

    void paint();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [pdfDocument, pageNumber, paperColor, renderWidth, shouldRender]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full overflow-hidden rounded-lg border border-[#d0c4be]/45 bg-white shadow-xs dark:border-[#322d27] ${className}`}
      style={{ aspectRatio: String(aspectRatio) }}
    >
      <canvas
        ref={canvasRef}
        className={`block h-full w-full transition-opacity duration-200 ${
          isRendered ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {isRendered && highlights && highlights.length > 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {highlights.map((box, idx) => (
            <span
              key={`${pageNumber}-${idx}-${box.x.toFixed(3)}-${box.y.toFixed(3)}`}
              className={`absolute rounded-[2px] ${
                box.active
                  ? 'bg-amber-400/50 ring-1 ring-amber-600/80'
                  : 'bg-amber-300/35'
              }`}
              style={{
                left: `${box.x}%`,
                top: `${box.y}%`,
                width: `${box.w}%`,
                height: `${box.h}%`,
              }}
            />
          ))}
        </div>
      )}
      {!isRendered && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-[#f7f3ed] text-xs font-medium text-[#7e7570] dark:bg-[#1c1a17] dark:text-[#a19589]"
        >
          Loading page {pageNumber}…
        </div>
      )}
    </div>
  );
}

interface Pdf2DScrollViewerProps {
  pdfDocument: PDFDocumentProxy;
  totalPages: number;
  initialPage?: number;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
  onPageChange?: (page: number) => void;
  jumpRequest?: { page: number; nonce: number } | null;
  highlightsByPage?: ReadonlyMap<number, readonly PageHighlightBox[]>;
  hideToolbar?: boolean;
}

/**
 * Scrollable 2D PDF reader with lazy per-page canvas rendering, zoom, and page navigation.
 */
export function Pdf2DScrollViewer({
  pdfDocument,
  totalPages,
  initialPage = 1,
  scrollRootRef,
  zoom: controlledZoom,
  onZoomChange,
  onPageChange,
  jumpRequest,
  highlightsByPage,
  hideToolbar = false,
}: Pdf2DScrollViewerProps) {
  const safeTotalPages = Math.max(1, totalPages || pdfDocument.numPages || 1);
  const clampedInitial = Math.min(safeTotalPages, Math.max(1, initialPage));

  const [currentPage, setCurrentPage] = useState<number>(clampedInitial);
  const [pageInput, setPageInput] = useState<string>(String(clampedInitial));
  const [internalZoom, setInternalZoom] = useState<number>(1);
  const zoom = controlledZoom ?? internalZoom;
  const setZoom = useCallback(
    (updater: (prev: number) => number) => {
      if (onZoomChange) {
        onZoomChange(updater(zoom));
      } else {
        setInternalZoom(updater);
      }
    },
    [onZoomChange, zoom]
  );
  const pageRefs = useRef<Map<number, HTMLElement>>(new Map());

  const pageNumbers = useMemo(
    () => Array.from({ length: safeTotalPages }, (_, idx) => idx + 1),
    [safeTotalPages]
  );

  const registerPageRef = useCallback((pageNum: number, el: HTMLElement | null) => {
    if (el) {
      pageRefs.current.set(pageNum, el);
    } else {
      pageRefs.current.delete(pageNum);
    }
  }, []);

  const jumpToPage = useCallback(
    (target: number, behavior: ScrollBehavior = 'smooth') => {
      const clamped = Math.min(safeTotalPages, Math.max(1, target));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      onPageChange?.(clamped);
      const el = pageRefs.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior, block: 'start' });
      }
    },
    [onPageChange, safeTotalPages]
  );

  useEffect(() => {
    if (!jumpRequest) return;
    jumpToPage(jumpRequest.page);
  }, [jumpRequest, jumpToPage]);

  // Scroll to saved reading page on open when resuming beyond page 1
  useEffect(() => {
    if (clampedInitial <= 1) return;
    const rafId = window.requestAnimationFrame(() => {
      jumpToPage(clampedInitial, 'auto');
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [clampedInitial, jumpToPage]);

  // Track active page near middle of the scroll viewport
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (!visible) return;
        const pageNum = Number(visible.target.getAttribute('data-page-number'));
        if (Number.isFinite(pageNum) && pageNum >= 1) {
          setCurrentPage(pageNum);
          setPageInput(String(pageNum));
          onPageChange?.(pageNum);
        }
      },
      {
        root,
        rootMargin: '-35% 0px -55% 0px',
      }
    );

    pageRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [onPageChange, safeTotalPages, scrollRootRef]);

  const handleJumpSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      jumpToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const renderWidth = Math.round(620 * zoom);

  return (
    <div className="flex flex-col gap-6">
      {!hideToolbar && (
        <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d0c4be]/45 bg-[#fdf9f3]/95 px-3.5 py-2 shadow-xs backdrop-blur-md dark:border-[#322d27] dark:bg-[#1a1714]/95">
          <form onSubmit={handleJumpSubmit} className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[#4d4540] dark:text-[#b5aba0]">Page</span>
            <input
              type="number"
              min={1}
              max={safeTotalPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              aria-label="Jump to PDF page"
              className="w-14 rounded-md border border-[#d0c4be]/60 bg-white px-2 py-1 text-center font-medium text-[#1c1c18] tabular-nums focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6]"
            />
            <span className="text-[#7e7570] tabular-nums dark:text-[#a19589]">
              of {safeTotalPages}
            </span>
            <button
              type="submit"
              className="rounded-md bg-[#f1ede7] px-2 py-1 text-[11px] font-semibold text-[#1c1c18] transition hover:bg-[#e6dfd6] dark:bg-[#28241f] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
            >
              Go
            </button>
          </form>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
              disabled={zoom <= 0.75}
              aria-label="Zoom out PDF pages"
              className="rounded-md p-1.5 text-[#4d4540] transition hover:bg-[#f1ede7] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center text-[11px] font-semibold text-[#4d4540] tabular-nums dark:text-[#b5aba0]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
              disabled={zoom >= 1.5}
              aria-label="Zoom in PDF pages"
              className="rounded-md p-1.5 text-[#4d4540] transition hover:bg-[#f1ede7] disabled:opacity-40 dark:text-[#b5aba0] dark:hover:bg-[#28241f]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col items-center gap-6">
        {pageNumbers.map((pageNum) => (
          <article
            key={pageNum}
            ref={(el) => registerPageRef(pageNum, el)}
            data-page-number={pageNum}
            className="mx-auto flex flex-col items-center border-b border-[#d0c4be]/30 pb-6 last:border-b-0 dark:border-[#322d27]"
            style={{
              width: zoom <= 1 ? `${Math.round(zoom * 100)}%` : `${Math.round(620 * zoom)}px`,
              maxWidth: zoom <= 1 ? '620px' : 'none',
            }}
          >
            <Pdf2DPageCanvas
              pdfDocument={pdfDocument}
              pageNumber={pageNum}
              renderWidth={renderWidth}
              rootRef={scrollRootRef}
              highlights={highlightsByPage?.get(pageNum)}
            />
            <p className="mt-2.5 w-full text-right text-[11px] font-medium tabular-nums text-[#2b2926] dark:text-[#b5aba0]">
              Page {pageNum} of {safeTotalPages}
            </p>
          </article>
        ))}
      </div>
    </div>
  );
}
