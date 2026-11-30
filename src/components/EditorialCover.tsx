import type { BookEntry } from '../types/book';

interface EditorialCoverProps {
  book: BookEntry;
  compact?: boolean;
}

export function EditorialCover({ book, compact = false }: EditorialCoverProps) {
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);

  return (
    <div
      className="relative flex h-full w-full flex-col justify-between overflow-hidden bg-[#F4F1EA] text-[#141414] select-none"
      style={{
        backgroundImage:
          'radial-gradient(rgba(20,20,20,0.035) 1px, transparent 0)',
        backgroundSize: '14px 14px',
      }}
    >
      {/* Left physical spine crease & paper edge highlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-black/15 via-black/5 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-2.5 z-10 w-px bg-white/70"
      />

      {/* Top Accent Hairline */}
      <div
        className="h-1.5 w-full shrink-0"
        style={{ backgroundColor: book.accentColor }}
      />

      {/* Inner Editorial Grid Container */}
      <div
        className={`flex flex-1 flex-col justify-between ${
          compact ? 'p-3.5 pl-4' : 'p-4 pl-5 sm:p-5 sm:pl-6'
        }`}
      >
        {/* Top Metadata Line */}
        <div className="flex items-center justify-between border-b border-[#DCD7CE] pb-2 text-[9px] font-medium tracking-[0.16em] uppercase text-[#73716C]">
          <span className="truncate pr-2">{book.genre}</span>
          <span className="shrink-0 tabular-nums">{yearLabel}</span>
        </div>

        {/* Typographic Title & Author Block */}
        <div className="my-auto py-3">
          <h3
            className={`font-display leading-[1.06] font-normal tracking-tight text-[#141414] line-clamp-4 ${
              compact ? 'text-xl' : 'text-[22px] sm:text-2xl'
            }`}
          >
            {book.title}
          </h3>
          <div className="mt-2.5 h-px w-8 bg-[#C85A32]" />
          <p
            className={`mt-2 font-editorial italic text-[#5E5B55] line-clamp-2 ${
              compact ? 'text-xs' : 'text-[13px]'
            }`}
          >
            {book.author}
          </p>
        </div>

        {/* Bottom Publisher Mark */}
        <div className="flex items-end justify-between border-t border-[#DCD7CE] pt-2.5">
          <div className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-xs"
              style={{ backgroundColor: book.accentColor }}
            />
            <span className="text-[9px] font-semibold tracking-[0.18em] uppercase text-[#141414]">
              Voluma Editions
            </span>
          </div>
          <span className="text-[9px] tabular-nums text-[#73716C]">
            {book.id > 0 ? `#${book.id}` : 'LOCAL'}
          </span>
        </div>
      </div>
    </div>
  );
}
