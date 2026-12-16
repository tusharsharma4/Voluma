import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, MoveRight } from 'lucide-react';
import type { BookEntry, BookGenre } from '../../types/book';
import { BookArtwork, BookArtworkFaces } from './BookArtwork';
import { resetTilt, tiltBook } from './DiscoverBooks';
import { bookPreviewSource, type OpenBookPreview } from '../bookPreviewSource';

interface LibraryShowcaseProps {
  books: readonly BookEntry[];
  shelfBooks: readonly BookEntry[];
  onOpen: OpenBookPreview;
  onBrowse: (genre?: BookGenre) => void;
  paused: boolean;
}

const promos: ReadonlyArray<{
  lines: [string, string]; surface: string; button: string; genre: BookGenre;
}> = [
  { lines: ['Essential', 'Classics'], surface: '#d9382f', button: '#a8211b', genre: 'Classics' },
  { lines: ['Big', 'Ideas'], surface: '#5fb89a', button: '#256b57', genre: 'Nonfiction' },
  { lines: ['New', 'Worlds'], surface: '#1d3a78', button: '#2f6be0', genre: 'Fantasy' },
];

function ShowcaseShelfBoard({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`shelf-board ${compact ? 'shelf-board-compact' : 'shelf-board-wide'}`} aria-hidden="true">
      <span className="shelf-top" />
      <span className="shelf-front" />
      <div className="shelf-brackets"><i /><i /><i /><i /></div>
    </div>
  );
}

export function LibraryShowcase({ books, shelfBooks, onOpen, onBrowse, paused }: LibraryShowcaseProps) {
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const watermark = useRef<HTMLDivElement>(null);
  const tiltFrame = useRef<number | null>(null);
  const boundsRef = useRef<DOMRect | null>(null);
  const targetTilt = useRef({ x: 0, y: 0 });
  const currentTilt = useRef({ x: 0, y: 0 });
  const [landed, setLanded] = useState(false);
  const shelfRows = [shelfBooks.slice(0, 4), shelfBooks.slice(4, 8)];
  useEffect(() => {
    const target = stage.current;
    if (!target || paused) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setLanded(true);
        observer.disconnect();
      }
    }, { threshold: .35 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [paused]);

  function startShelfTracking(event: PointerEvent<HTMLDivElement>) {
    if (paused || event.pointerType !== 'mouse' || !stage.current) return;
    boundsRef.current = stage.current.getBoundingClientRect();
    if (scene.current) scene.current.style.transition = 'none';
    if (watermark.current) watermark.current.style.transition = 'none';
  }

  function moveShelf(event: PointerEvent<HTMLDivElement>) {
    if (paused || event.pointerType !== 'mouse' || !stage.current) return;
    const bounds = boundsRef.current ?? (boundsRef.current = stage.current.getBoundingClientRect());
    if (!bounds.width || !bounds.height) return;
    targetTilt.current.x = Math.max(-0.5, Math.min(0.5, (event.clientX - bounds.left) / bounds.width - .5));
    targetTilt.current.y = Math.max(-0.5, Math.min(0.5, (event.clientY - bounds.top) / bounds.height - .5));
    if (tiltFrame.current !== null) return;

    const step = () => {
      tiltFrame.current = null;
      const shelf = scene.current;
      const backdrop = watermark.current;
      if (!shelf || !backdrop) return;
      const dx = targetTilt.current.x - currentTilt.current.x;
      const dy = targetTilt.current.y - currentTilt.current.y;
      const settled = Math.abs(dx) < 0.0008 && Math.abs(dy) < 0.0008;
      if (settled) {
        currentTilt.current.x = targetTilt.current.x;
        currentTilt.current.y = targetTilt.current.y;
      } else {
        currentTilt.current.x += dx * 0.18;
        currentTilt.current.y += dy * 0.18;
      }
      const { x, y } = currentTilt.current;
      shelf.style.transform = `translateZ(64px) scale(0.962) rotateX(${(y * -5).toFixed(3)}deg) rotateY(${(x * 7).toFixed(3)}deg)`;
      backdrop.style.transform = `translate3d(${(x * -36).toFixed(2)}px, ${(y * -22).toFixed(2)}px, 0)`;
      if (!settled) {
        tiltFrame.current = requestAnimationFrame(step);
      }
    };
    tiltFrame.current = requestAnimationFrame(step);
  }

  useEffect(() => {
    const shelf = scene.current;
    const backdrop = watermark.current;
    const resetShelfTilt = () => {
      if (tiltFrame.current !== null) cancelAnimationFrame(tiltFrame.current);
      tiltFrame.current = null;
      boundsRef.current = null;
      targetTilt.current.x = 0;
      targetTilt.current.y = 0;
      currentTilt.current.x = 0;
      currentTilt.current.y = 0;
      shelf?.style.removeProperty('transition');
      backdrop?.style.removeProperty('transition');
      shelf?.style.removeProperty('transform');
      backdrop?.style.removeProperty('transform');
    };
    const clearBounds = () => { boundsRef.current = null; };
    const target = stage.current;
    target?.addEventListener('pointerleave', resetShelfTilt);
    window.addEventListener('resize', clearBounds, { passive: true });
    return () => {
      target?.removeEventListener('pointerleave', resetShelfTilt);
      window.removeEventListener('resize', clearBounds);
      resetShelfTilt();
    };
  }, [paused]);

  return (
    <section className="showcase" aria-labelledby="voluma-showcase-title">
      <div
        className={`showcase-stage ${landed || paused ? 'landed' : ''}`}
        data-scroll-anchor="harry-potter-shelf"
        ref={stage}
        onPointerEnter={startShelfTracking}
        onPointerMove={moveShelf}
      >
        <div ref={watermark} className="showcase-watermark" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => <span key={row}>HARRY POTTER HARRY POTTER</span>)}
        </div>
        <div ref={scene} className="shelf-scene">
          <div className="shelf-books" style={{ '--showcase-book-count': shelfBooks.length } as CSSProperties}>
            {shelfRows.map((row, rowIndex) => (
              <div
                className="showcase-shelf-row"
                key={rowIndex}
                data-short={row.length < 4 ? '' : undefined}
                style={{ '--showcase-row-count': row.length } as CSSProperties}
              >
                {row.map((book, index) => (
                  <div className="shelf-slot" key={book.id} style={{ '--i': rowIndex * 4 + index } as CSSProperties}>
                    <button
                      type="button"
                      className="shelf-book-trigger"
                      aria-label={`Open ${book.title} by ${book.author}`}
                      onClick={(event) => onOpen(book, bookPreviewSource(event.currentTarget))}
                    >
                      <span className="book-object" style={{ '--book-color': book.accentColor } as CSSProperties}>
                        <BookArtworkFaces book={book} />
                      </span>
                    </button>
                    <span className="shelf-tag" aria-hidden="true"><b>{book.title}</b><small>Open book ↗</small></span>
                  </div>
                ))}
                <ShowcaseShelfBoard compact />
              </div>
            ))}
          </div>
          <ShowcaseShelfBoard />
        </div>
        <div className="showcase-copy">
          <span className="showcase-kicker">From the library shelves</span>
          <h2 id="voluma-showcase-title">Something will catch your eye.</h2>
          <button type="button" className="button ink-button magnetic" onClick={() => onBrowse()}>Explore the shelves <ArrowUpRight size={18} /></button>
        </div>
      </div>
      <div className="promo-grid" data-scroll-anchor="genre-cards">
        {promos.map(({ lines, surface, button, genre }, index) => {
          const book = books.find((item) => item.genre === genre);
          return (
            <article key={genre} className="promo" data-reveal
              style={{ '--promo': surface, '--promo-button': button, '--d': index } as CSSProperties}
              onPointerMove={(event) => tiltBook(event, paused)} onPointerLeave={resetTilt}
            >
              <div className="promo-copy">
                <h3>{lines[0]}<br />{lines[1]}</h3>
                <button type="button" className="promo-button" onClick={() => onBrowse(genre)}>Browse books <ArrowUpRight size={16} /></button>
              </div>
              {book && <div className="promo-book"><BookArtwork book={book} className="promo-object" onOpen={onOpen} /></div>}
              <span className="promo-shine" aria-hidden="true" />
            </article>
          );
        })}
      </div>
    </section>
  );
}
export function ReadingRoom({ book, onOpen, onRead, paused }: {
  book: BookEntry;
  onOpen: OpenBookPreview;
  onRead: () => void;
  paused: boolean;
}) {
  return (
    <section className="featured section-pad" data-scroll-anchor="reading-room" aria-labelledby="voluma-reading-title">
      <div className="featured-art tilt" data-reveal onPointerMove={(event) => tiltBook(event, paused)} onPointerLeave={resetTilt}>
        <span className="eyebrow">The reading room</span>
        <div className="feature-circle" aria-hidden="true" />
        <div className="feature-scribble" aria-hidden="true">a closer look</div>
        <BookArtwork book={book} onOpen={onOpen} />
        <span className="feature-caption">{book.author}</span>
      </div>
      <div className="featured-copy" data-reveal>
        <span className="eyebrow">In the spotlight</span>
        <h2 id="voluma-reading-title">Slow down.<br />Look closer.<br /><em>Turn a page.</em></h2>
        <h3>{book.title}</h3>
        <p className="featured-author">By {book.author}</p>
        <p>{book.summary}</p>
        <div className="feature-actions">
          <button type="button" className="button ink-button magnetic" onClick={onRead}>Read in 3D <BookOpen size={17} /></button>
          <button type="button" className="underlined" onClick={(event) => {
            const artwork = event.currentTarget.closest('.featured')?.querySelector<HTMLElement>('.book-front');
            onOpen(book, bookPreviewSource(event.currentTarget, artwork));
          }}>Book details <ArrowUpRight size={16} /></button>
        </div>
        <div className="feature-foot"><Link to="/currently-reading" className="underlined">Currently reading <MoveRight size={16} /></Link></div>
      </div>
    </section>
  );
}
