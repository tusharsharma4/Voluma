import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Pdf2DScrollViewer } from './Pdf2DReader';
import { useBookContent } from './BookPreview';
import type { BookEntry } from '../types/book';

export default function QuickBookReader({ book, onClose }: { book: BookEntry; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const activeMotion = useRef<Animation | null>(null);
  const closing = useRef(false);
  const quickReadScrollRef = useRef<HTMLDivElement>(null);
  const [showPages, setShowPages] = useState(false);
  const { loaded: prefetchedBook, error: quickReadError, retry } = useBookContent(book, showPages);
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

  const dismiss = () => {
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
  };

  return (
    <dialog
      ref={dialog}
      className="voluma-quick-dialog folio-ui"
      aria-label={`2D Reader: ${book.title}`}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div ref={panel} className="voluma-dialog voluma-quick-reader flex h-full w-full max-w-2xl flex-col border-l shadow-2xl">
        <div className="voluma-dialog-heading flex items-center justify-between border-b px-6 py-4">
          <div className="min-w-0 pr-4">
            <h3 className="truncate">
              {book.title}
            </h3>
            <p className="text-xs text-[#4d4540] dark:text-[#b5aba0]">{book.author}</p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close 2D reader"
            className="rounded-full p-2 text-[#4d4540] transition-colors hover:bg-[#f1ede7] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          ref={quickReadScrollRef}
          data-lenis-prevent
          className="voluma-quick-prose flex-1 overflow-auto px-5 py-6 sm:px-10 sm:py-8"
        >
          {showPages && prefetchedBook ? (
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
                        <div className="voluma-reader-text space-y-4 leading-[1.75]">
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
