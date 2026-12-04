import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, MoveRight } from 'lucide-react';
import type { BookEntry, BookGenre } from '../../types/book';
import { BookArtwork } from './BookArtwork';
import { resetTilt, tiltBook } from './DiscoverBooks';

interface LibraryShowcaseProps {
  books: readonly BookEntry[];
  onOpen: (book: BookEntry) => void;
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

export function LibraryShowcase({ books, onOpen, onBrowse, paused }: LibraryShowcaseProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);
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

  return (
    <section className="showcase" aria-labelledby="voluma-showcase-title">
      <div
        className={`showcase-stage ${landed || paused ? 'landed' : ''}`}
        ref={stage}
        onPointerMove={(event) => {
          if (paused || event.pointerType === 'touch') return;
          const bounds = event.currentTarget.getBoundingClientRect();
          event.currentTarget.style.setProperty('--px', `${(event.clientX - bounds.left) / bounds.width - .5}`);
          event.currentTarget.style.setProperty('--py', `${(event.clientY - bounds.top) / bounds.height - .5}`);
        }}
        onPointerLeave={(event) => {
          event.currentTarget.style.removeProperty('--px');
          event.currentTarget.style.removeProperty('--py');
        }}
      >
        <div className="showcase-watermark" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => <span key={row}>OPEN SHELVES OPEN SHELVES</span>)}
        </div>
        <div className="shelf-scene">
          <div className="shelf-books">
            {books.slice(0, 7).map((book, index) => (
              <div className="shelf-slot" key={book.id} style={{ '--i': index } as CSSProperties}>
                <BookArtwork book={book} className="shelf-standing" onOpen={onOpen} />
                <span className="shelf-tag" aria-hidden="true"><b>{book.title}</b><small>Open book ↗</small></span>
              </div>
            ))}
          </div>
          <div className="shelf-board" aria-hidden="true"><span className="shelf-top" /><span className="shelf-front" /></div>
          <div className="shelf-brackets" aria-hidden="true"><i /><i /><i /><i /></div>
        </div>
        <div className="showcase-copy">
          <span className="showcase-kicker">From the library shelves</span>
          <h2 id="voluma-showcase-title">Something will catch your eye.</h2>
          <button type="button" className="button navy magnetic" onClick={() => onBrowse()}>Explore the shelves <ArrowUpRight size={18} /></button>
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


export function DimensionalRail({ books, onOpen, paused }: Pick<LibraryShowcaseProps, 'books' | 'onOpen' | 'paused'>) {
  const titles = books.slice(0, 8);
  if (titles.length === 0) return null;
  return (
    <section className={`voluma-book-rail ${paused ? 'is-paused' : ''}`} aria-label="Explore the dimensional book rail" data-viewport-motion>
      <div className="hero-rail">
        <div className="rail-track">
          {[0, 1].map((copy) => (
            <div key={copy} className="rail-group" inert={copy === 1} aria-hidden={copy === 1 || undefined}>
              {titles.map((book) => (
                <div key={book.id} className="hero-book-wrap">
                  <BookArtwork book={book} className="hero-book" onOpen={onOpen} />
                  <span className="hero-hover" aria-hidden="true">{book.title}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ReadingRoom({ book, onOpen, onRead, paused }: {
  book: BookEntry;
  onOpen: (book: BookEntry) => void;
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
          <button type="button" className="underlined" onClick={() => onOpen(book)}>Book details <ArrowUpRight size={16} /></button>
        </div>
        <div className="feature-foot"><Link to="/currently-reading" className="underlined">Currently reading <MoveRight size={16} /></Link></div>
      </div>
    </section>
  );
}
