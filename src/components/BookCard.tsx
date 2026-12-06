import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import type { BookEntry } from '../types/book';
import { isDirectCorsCoverUrl } from '../three/coverImageCache';
import { EditorialCover } from './EditorialCover';
import { useBookPreviewLink } from './bookPreviewSource';

interface BookCardProps {
  book: BookEntry;
  badge?: string;
  progressLabel?: string;
  onSelect?: (book: BookEntry) => void;
  onRemove?: (bookId: number) => void;
}

export function BookCard({ book, badge, progressLabel, onSelect, onRemove }: BookCardProps) {
  const [tilt, setTilt] = useState({ rotateX: 0, rotateY: 0, active: false });
  const [coverFailed, setCoverFailed] = useState(false);
  const openPreview = useBookPreviewLink(book, onSelect);

  const handleMouseMove = (event: MouseEvent<HTMLAnchorElement>) => {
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
    <div className="group relative mx-auto flex w-full max-w-[144px] flex-col items-stretch">
      <Link
        to={book.id < 0 ? '#' : `/book/${book.id}`}
        onClick={openPreview}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        data-book-id={book.id}
        className="flex flex-col items-stretch text-left focus:outline-none"
        style={{ perspective: '950px' }}
      >
        <div
          data-preview-cover
          className="relative aspect-[1/1.5] w-full overflow-hidden rounded-r-[4px] rounded-l-[2px] bg-[#f1ede7] transition-all duration-300 ease-out group-hover:-translate-y-1.5 group-focus-visible:ring-2 group-focus-visible:ring-[#1c1c18] dark:bg-[#221f1b] dark:group-focus-visible:ring-[#f4efe6]"
          style={{
            transform: tilt.active
              ? `rotateX(${tilt.rotateX.toFixed(2)}deg) rotateY(${tilt.rotateY.toFixed(2)}deg)`
              : 'rotateX(0deg) rotateY(0deg)',
            transformStyle: 'preserve-3d',
            boxShadow: tilt.active
              ? '0 22px 34px -10px rgba(28, 25, 23, 0.34)'
              : '0 10px 22px -6px rgba(28, 25, 23, 0.22)',
          }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-black/30 via-white/10 to-transparent"
          />

          {badge && (
            <span
              className={`absolute top-2 right-2 z-20 rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase backdrop-blur-xs ${badge === '3D'
                ? 'bg-[#ffdcbd] text-[#2c1600]'
                : 'bg-[#fdf9f3]/90 text-[#1c1c18] dark:bg-[#1c1a17]/90 dark:text-[#f4efe6]'
                }`}
            >
              {badge}
            </span>
          )}

          {showImage ? (
            <img
              src={book.coverUrl}
              alt={`${book.title} by ${book.author} book cover`}
              crossOrigin={isDirectCorsCoverUrl(book.coverUrl) ? 'anonymous' : undefined}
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

        <h3 className="mt-3 line-clamp-1 text-[13px] font-semibold leading-snug text-[#1c1c18] transition-colors group-hover:text-[#7d562d] dark:text-[#f4efe6] dark:group-hover:text-[#f0bd8b]">
          {book.title}
        </h3>
        <p className="mt-0.5 line-clamp-1 text-xs text-[#7e7570] dark:text-[#a19589]">
          {book.author}
        </p>
        {progressLabel && (
          <p className="mt-1 text-[11px] font-semibold text-[#7d562d] tabular-nums dark:text-[#f0bd8b]">
            {progressLabel}
          </p>
        )}
      </Link>

      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove(book.id);
          }}
          aria-label={`Remove ${book.title}`}
          title={`Remove ${book.title}`}
          className="absolute top-2 left-2 z-20 rounded-full bg-white/90 p-1.5 text-[#4d4540] opacity-90 shadow-xs backdrop-blur-xs transition-all hover:bg-[#ba1a1a] hover:text-white sm:opacity-0 sm:group-hover:opacity-100 dark:bg-[#1c1a17]/90 dark:text-[#b5aba0]"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
