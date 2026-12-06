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
    </div>
  );
}

export function LibraryShowcase({ books, shelfBooks, onOpen, onBrowse, paused }: LibraryShowcaseProps) {
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const watermark = useRef<HTMLDivElement>(null);
  const tiltFrame = useRef<number | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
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

  function moveShelf(event: PointerEvent<HTMLDivElement>) {
    if (paused || event.pointerType !== 'mouse') return;
    pointer.current.x = event.clientX;
    pointer.current.y = event.clientY;
    if (tiltFrame.current !== null) return;

    tiltFrame.current = requestAnimationFrame(() => {
      tiltFrame.current = null;
      if (!stage.current || !scene.current || !watermark.current) return;
      const bounds = stage.current.getBoundingClientRect();
      const x = (pointer.current.x - bounds.left) / bounds.width - .5;
      const y = (pointer.current.y - bounds.top) / bounds.height - .5;
      scene.current.style.transform = `rotateX(${y * -5}deg) rotateY(${x * 7}deg)`;
      watermark.current.style.transform = `translate(${x * -36}px, ${y * -22}px)`;
    });
  }

  useEffect(() => {
    const shelf = scene.current;
    const backdrop = watermark.current;
    const resetShelfTilt = () => {
      if (tiltFrame.current !== null) cancelAnimationFrame(tiltFrame.current);
      tiltFrame.current = null;
      shelf?.style.removeProperty('transform');
      backdrop?.style.removeProperty('transform');
    };
    const target = stage.current;
    target?.addEventListener('pointerleave', resetShelfTilt);
    return () => {
      target?.removeEventListener('pointerleave', resetShelfTilt);
      resetShelfTilt();
    };
  }, [paused]);

  return (
    <section className="showcase" aria-labelledby="voluma-showcase-title">
      <div
        className={`showcase-stage ${landed || paused ? 'landed' : ''}`}
        ref={stage}
        onPointerMove={moveShelf}
      >
        <div ref={watermark} className="showcase-watermark" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => <span key={row}>OPEN SHELVES OPEN SHELVES</span>)}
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
          <div className="shelf-brackets" aria-hidden="true"><i /><i /><i /><i /></div>
        </div>
        <div className="showcase-copy">
          <span className="showcase-kicker">From the library shelves</span>
          <h2 id="voluma-showcase-title">Something will catch your eye.</h2>
          <button type="button" className="button ink-button magnetic" onClick={() => onBrowse()}>Explore the shelves <ArrowUpRight size={18} /></button>
        </div>
      </div>
      <div className="promo-grid">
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
    <section className="featured section-pad" aria-labelledby="voluma-reading-title">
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
