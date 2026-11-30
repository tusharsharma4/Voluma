import { useState, type MouseEvent } from 'react';
import type { BookEntry } from '../types/book';
import { EditorialCover } from './EditorialCover';

interface BookCardProps {
  book: BookEntry;
  onSelect: (book: BookEntry) => void;
}

export function BookCard({ book, onSelect }: BookCardProps) {
  const [tilt, setTilt] = useState({ rotateX: 0, rotateY: 0, active: false });
  const [coverFailed, setCoverFailed] = useState(false);

  const handleMouseMove = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    setTilt({
      rotateX: (0.5 - y) * 8,
      rotateY: (x - 0.5) * 10,
      active: true,
    });
  };

  const handleMouseLeave = () => {
    setTilt({ rotateX: 0, rotateY: 0, active: false });
  };

  const showImage = Boolean(book.coverUrl) && !coverFailed;

  return (
    <button
      type="button"
      onClick={() => onSelect(book)}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      data-book-id={book.id}
      className="group flex flex-col items-stretch text-left focus:outline-none"
      style={{ perspective: '950px' }}
    >
      {/* Physical 2:3 Book Volume */}
      <div
        className="relative aspect-[2/3] w-full overflow-hidden rounded-r-[3px] rounded-l-[1px] bg-[#F4F1EA] transition-all duration-300 ease-out group-hover:-translate-y-1.5 group-focus-visible:ring-2 group-focus-visible:ring-[#141414] dark:bg-[#1C1B19] dark:group-focus-visible:ring-[#F3F0EA]"
        style={{
          transform: tilt.active
            ? `rotateX(${tilt.rotateX.toFixed(2)}deg) rotateY(${tilt.rotateY.toFixed(2)}deg)`
            : 'rotateX(0deg) rotateY(0deg)',
          transformStyle: 'preserve-3d',
          boxShadow: tilt.active
            ? '0 24px 36px -12px rgba(0, 0, 0, 0.34)'
            : '0 18px 30px -10px rgba(0, 0, 0, 0.24)',
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-black/22 via-black/6 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-2.5 z-10 w-px bg-white/40"
        />

        {showImage ? (
          <img
            src={book.coverUrl}
            alt={`${book.title} cover`}
            loading="lazy"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth <= 10 || img.naturalHeight <= 10) {
                setCoverFailed(true);
              }
            }}
            onError={() => setCoverFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <EditorialCover book={book} compact />
        )}
      </div>

      {/* Radically Uncluttered Title & Author */}
      <div className="mt-3.5 px-0.5">
        <h2 className="text-[14px] leading-snug font-medium text-[#141414] line-clamp-2 transition-colors group-hover:text-[#C85A32] dark:text-[#F3F0EA] dark:group-hover:text-[#D9774A]">
          {book.title}
        </h2>
        <p className="mt-0.5 text-[12px] text-[#73716C] line-clamp-1 dark:text-[#9A958C]">
          {book.author}
        </p>
      </div>
    </button>
  );
}
