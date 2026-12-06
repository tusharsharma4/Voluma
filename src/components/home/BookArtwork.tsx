import { useState, type CSSProperties } from 'react';
import type { BookEntry } from '../../types/book';
import { isDirectCorsCoverUrl } from '../../three/coverImageCache';
import { EditorialCover } from '../EditorialCover';
import { bookPreviewSource, type OpenBookPreview } from '../bookPreviewSource';

export function CoverArtwork({ book, eager = false }: { book: BookEntry; eager?: boolean }) {
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed'>('pending');
  return (
    <span className="voluma-cover-artwork">
      {status !== 'ready' && <EditorialCover book={book} compact />}
      {book.coverUrl && status !== 'failed' && (
        <img
          src={book.coverUrl}
          alt=""
          draggable={false}
          loading={eager ? 'eager' : 'lazy'}
          crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
          onLoad={({ currentTarget }) => {
            setStatus(currentTarget.naturalWidth > 10 && currentTarget.naturalHeight > 10 ? 'ready' : 'failed');
          }}
          onError={() => setStatus('failed')}
          style={{ opacity: status === 'ready' ? 1 : 0 }}
        />
      )}
    </span>
  );
}

interface BookArtworkProps {
  book: BookEntry;
  className?: string;
  eager?: boolean;
  onOpen: OpenBookPreview;
}

export function BookArtworkFaces({ book, eager }: { book: BookEntry; eager?: boolean }) {
  return (
    <>
      <span className="book-pages" aria-hidden="true" />
      <span className="book-top" aria-hidden="true" />
      <span className="book-back" aria-hidden="true"><span>{book.title}</span><b>V.</b></span>
      <span className="book-spine" aria-hidden="true"><span>{book.title}</span><b>V.</b></span>
      <span className="book-front" aria-hidden="true">
        <CoverArtwork key={book.coverUrl} book={book} eager={eager} />
        <span className="book-sheen" />
      </span>
    </>
  );
}

export function BookArtwork({ book, eager, className = '', onOpen }: BookArtworkProps) {
  return (
    <button
      type="button"
      className={`book-object ${className}`}
      style={{ '--book-color': book.accentColor } as CSSProperties}
      onClick={(event) => onOpen(book, bookPreviewSource(event.currentTarget))}
      aria-label={`Open ${book.title} by ${book.author}`}
    >
      <BookArtworkFaces book={book} eager={eager} />
    </button>
  );
}
