import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { BookEntry, LastReadProgress } from '../types/book';
import { isDirectCorsCoverUrl } from '../three/coverImageCache';
import { EditorialCover } from './EditorialCover';

interface EditorialHeroProps {
  spotlightBooks: readonly BookEntry[];
  lastRead: LastReadProgress | null;
  onOpenBook?: (book: BookEntry) => void;
  onOpenPdf: () => void;
}

function getCircularOffset(index: number, currentIndex: number, total: number): number {
  if (total <= 1) return 0;
  let diff = index - currentIndex;
  const half = Math.floor(total / 2);
  if (diff > half) diff -= total;
  if (diff < -half) diff += total;
  return diff;
}

export function EditorialHero({
  spotlightBooks,
  lastRead,
  onOpenBook,
  onOpenPdf,
}: EditorialHeroProps) {
  const navigate = useNavigate();
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedCovers, setFailedCovers] = useState<Record<number, boolean>>({});
  const stageRef = useRef<HTMLDivElement>(null);
  const wheelAccumRef = useRef(0);
  const wheelCooldownRef = useRef(0);
  const pointerStartXRef = useRef<number | null>(null);
  const didDragRef = useRef(false);

  const safeBooks = spotlightBooks.length > 0 ? spotlightBooks : [];
  const total = safeBooks.length;
  const currentIndex = total > 0 ? ((activeIndex % total) + total) % total : 0;
  const activeBook = safeBooks[currentIndex];

  const handleStep = useCallback(
    (dir: -1 | 1) => {
      if (total <= 1) return;
      setActiveIndex((prev) => (prev + dir + total) % total);
    },
    [total]
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || total <= 1) return;

    const handleWheel = (event: WheelEvent) => {
      const primaryDelta =
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(primaryDelta) < 2) return;

      event.preventDefault();
      event.stopPropagation();

      const now = performance.now();
      if (now < wheelCooldownRef.current) return;

      wheelAccumRef.current += primaryDelta;
      if (Math.abs(wheelAccumRef.current) >= 24) {
        const dir: -1 | 1 = wheelAccumRef.current > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
        wheelCooldownRef.current = now + 210;
        handleStep(dir);
      }
    };

    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [handleStep, total]);

  if (!activeBook) return null;

  const isContinuing = lastRead !== null && lastRead.bookId === activeBook.id;

  return (
    <section
      aria-label="Featured 3D Coverflow Showcase"
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleStep(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleStep(1);
        }
      }}
      className="mb-5 border-b border-[#d0c4be]/40 pb-2 dark:border-[#322d27]"
    >
      {/* Top Website Overview Header — sits seamlessly on homepage background */}
      <div className="flex flex-col justify-between gap-3 border-b border-[#d0c4be]/40 pb-4 sm:flex-row sm:items-end dark:border-[#322d27]">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#9e472a]/10 px-3 py-0.5 text-[10px] font-bold tracking-[0.16em] uppercase text-[#8a341a] dark:bg-[#7d562d]/30 dark:text-[#ffdcbd]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#9e472a] dark:bg-[#f0bd8b]" />
            <span>
              {isContinuing
                ? 'Continue Reading'
                : 'Free 3D Public Library · Classics & Private PDFs'}
            </span>
          </div>
          <h1 className="font-editorial text-2xl leading-tight font-semibold tracking-tight text-[#1c1c18] sm:text-3xl lg:text-[34px] dark:text-[#f4efe6]">
            Read public-domain classics &amp; personal PDFs in interactive 3D.
          </h1>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/?tab=all-books&genre=Classics"
              className="rounded-full bg-[#1c1c18] px-5 py-2.5 text-sm font-semibold text-[#fdf9f3] hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
            >
              Browse free classics
            </Link>
            <button
              type="button"
              onClick={onOpenPdf}
              className="rounded-full border border-[#d0c4be] px-5 py-2.5 text-sm font-semibold text-[#1c1c18] hover:bg-[#f1ede7] dark:border-[#54493d] dark:text-[#f4efe6] dark:hover:bg-[#28241f]"
            >
              Open your PDF
            </button>
          </div>
        </div>
      </div>

      {/* 3D Animated Side-by-Side Coverflow Stage (Evenly spaced, unclipped sides) */}
      <div
        ref={stageRef}
        onPointerDown={(e) => {
          pointerStartXRef.current = e.clientX;
          didDragRef.current = false;
        }}
        onPointerUp={(e) => {
          if (pointerStartXRef.current === null) return;
          const delta = e.clientX - pointerStartXRef.current;
          pointerStartXRef.current = null;
          if (Math.abs(delta) > 36) {
            didDragRef.current = true;
            handleStep(delta < 0 ? 1 : -1);
          }
        }}
        onPointerCancel={() => {
          pointerStartXRef.current = null;
        }}
        style={{ perspective: '1300px', touchAction: 'pan-y' }}
        className="relative mx-auto mt-4 flex h-[296px] w-full max-w-6xl items-center justify-center overflow-x-clip overflow-y-visible select-none [--cf-step1:114px] [--cf-step2:204px] [--cf-step3:270px] sm:h-[348px] sm:[--cf-step1:184px] sm:[--cf-step2:332px] sm:[--cf-step3:440px]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-12 bottom-1 h-12 bg-[radial-gradient(ellipse_at_center,rgba(35,26,16,0.14)_0%,transparent_72%)] dark:bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.45)_0%,transparent_72%)]"
        />

        {safeBooks.map((book, idx) => {
          const offset = getCircularOffset(idx, currentIndex, total);
          const absOffset = Math.abs(offset);
          const isVisible = absOffset <= 2;
          const isStaging = absOffset === 3;
          if (!isVisible && !isStaging) return null;

          const isCenter = offset === 0;
          const showImage = Boolean(book.coverUrl) && !failedCovers[book.id];
          const sign = offset < 0 ? -1 : 1;

          const translateXCss =
            offset === 0
              ? '0px'
              : absOffset === 1
                ? `calc(${sign} * var(--cf-step1))`
                : absOffset === 2
                  ? `calc(${sign} * var(--cf-step2))`
                  : `calc(${sign} * var(--cf-step3))`;
          const translateZ =
            offset === 0 ? 52 : absOffset === 1 ? -16 : absOffset === 2 ? -56 : -92;
          const translateY = offset === 0 ? -6 : absOffset === 1 ? 6 : 16;
          const rotateY = offset === 0 ? 0 : offset < 0 ? 15 + absOffset * 4 : -(15 + absOffset * 4);
          const scale = offset === 0 ? 1.06 : absOffset === 1 ? 0.86 : absOffset === 2 ? 0.72 : 0.58;
          const opacity = offset === 0 ? 1 : absOffset === 1 ? 0.94 : absOffset === 2 ? 0.8 : 0;
          const zIndex = 30 - absOffset * 8;

          return (
            <button
              key={book.id}
              type="button"
              tabIndex={isVisible ? 0 : -1}
              aria-hidden={!isVisible}
              aria-label={
                isCenter
                  ? `Open ${book.title} by ${book.author}`
                  : `Focus ${book.title} by ${book.author}`
              }
              onClick={() => {
                if (didDragRef.current) {
                  didDragRef.current = false;
                  return;
                }
                if (isCenter) {
                  onOpenBook?.(book);
                  navigate(`/book/${book.id}`);
                } else {
                  setActiveIndex(idx);
                }
              }}
              style={{
                zIndex,
                opacity,
                transform: `translate3d(${translateXCss}, ${translateY}px, ${translateZ}px) rotateY(${rotateY}deg) scale(${scale})`,
                transformStyle: 'preserve-3d',
              }}
              className={`group absolute top-1/2 left-1/2 -ml-[69px] -mt-[114px] w-[138px] cursor-pointer text-left transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7d562d] sm:-ml-[89px] sm:-mt-[138px] sm:w-[178px] ${
                !isVisible ? 'pointer-events-none' : ''
              }`}
            >
              <div
                className={`relative aspect-[1/1.44] w-full overflow-hidden rounded-r-[6px] rounded-l-[2px] bg-[#ece8e1] transition-all duration-500 dark:bg-[#1c1917] ${
                  isCenter
                    ? 'shadow-[3px_1px_0_0_#ede8dd,5px_2px_0_0_#d8d1c4,0_28px_48px_-12px_rgba(20,15,10,0.42),0_12px_22px_-8px_rgba(20,15,10,0.22)] ring-1 ring-black/8 group-hover:-translate-y-1.5 dark:ring-white/12 dark:shadow-[3px_1px_0_0_#3a352e,5px_2px_0_0_#24201b,0_32px_54px_-12px_rgba(0,0,0,0.85)]'
                    : 'shadow-[2px_1px_0_0_#ece7dc,4px_2px_0_0_#d5cec0,0_18px_30px_-10px_rgba(25,20,15,0.3),0_8px_14px_-4px_rgba(25,20,15,0.16)] ring-1 ring-black/6 group-hover:-translate-y-1 dark:ring-white/10 dark:shadow-[2px_1px_0_0_#34302a,4px_2px_0_0_#201c18,0_18px_30px_-10px_rgba(0,0,0,0.7)]'
                }`}
                style={{
                  outline: '1px solid transparent',
                  backfaceVisibility: 'hidden',
                }}
              >
                {showImage ? (
                  <img
                    src={book.coverUrl}
                    alt={`${book.title} by ${book.author}`}
                    crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
                    draggable={false}
                    onLoad={(e) => {
                      if (e.currentTarget.naturalWidth <= 10) {
                        setFailedCovers((p) => ({ ...p, [book.id]: true }));
                      }
                    }}
                    onError={() => setFailedCovers((p) => ({ ...p, [book.id]: true }))}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <EditorialCover book={book} compact />
                )}

                {/* Smooth physical spine groove sheen blending natively with the cover color */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-[linear-gradient(90deg,rgba(0,0,0,0.28)_0%,rgba(255,255,255,0.18)_24%,rgba(0,0,0,0.08)_52%,transparent_100%)]"
                />
                {/* Crisp top & right subtle bevel sheen for smooth edge polish */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-r-[6px] rounded-l-[2px] ring-1 ring-inset ring-black/5 dark:ring-white/10"
                />

                {book.id > 0 && isCenter && (
                  <span className="absolute top-2.5 right-2.5 rounded bg-[#fdf9f3]/92 px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase text-[#2c1600] shadow-xs backdrop-blur-xs dark:bg-[#141210]/85 dark:text-[#ffdcbd]">
                    3D Vol
                  </span>
                )}
              </div>

              <div className="mt-3 text-center">
                <p
                  className={`truncate font-semibold text-[#1c1c18] dark:text-[#f4efe6] ${
                    isCenter ? 'text-xs' : 'text-[11px]'
                  }`}
                >
                  {book.title}
                </p>
                <p className="truncate text-[10px] text-[#7e7570] dark:text-[#a19589]">
                  {book.author}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
