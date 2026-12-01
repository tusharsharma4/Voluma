import { Link } from 'react-router-dom';
import { BookOpen, HelpCircle, Home, Map } from 'lucide-react';
import { useSEO } from '../hooks/useSEO';

export function NotFoundPage({
  title = 'Folio Not Found',
  description = 'The page or book edition you requested could not be located in the Voluma archive.',
}: {
  title?: string;
  description?: string;
}) {
  useSEO({
    title: 'Page Not Found (404) — Voluma',
    description,
    canonicalPath: '/404',
    noindex: true,
    jsonLd: null,
  });

  return (
    <section
      aria-labelledby="not-found-heading"
      className="mx-auto flex max-w-2xl flex-col items-center justify-center px-4 py-20 text-center"
    >
      <p className="text-[11px] font-bold tracking-[0.22em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
        Archive Index 404
      </p>
      <h1
        id="not-found-heading"
        className="font-display mt-3 text-4xl font-medium tracking-tight text-[#1c1c18] sm:text-5xl dark:text-[#f4efe6]"
      >
        {title}
      </h1>
      <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
        {description}
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-full bg-[#1c1c18] px-5 py-2.5 text-xs font-semibold text-[#fdf9f3] transition hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
        >
          <Home className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Library Home</span>
        </Link>
        <Link
          to="/?tab=all-books"
          className="inline-flex items-center gap-2 rounded-full border border-[#d0c4be] bg-white px-5 py-2.5 text-xs font-semibold text-[#1c1c18] transition hover:bg-[#f7f3ed] dark:border-[#322d27] dark:bg-[#221f1b] dark:text-[#f4efe6] dark:hover:bg-[#28241f]"
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Browse All Books</span>
        </Link>
        <Link
          to="/sitemap"
          className="inline-flex items-center gap-2 rounded-full border border-[#d0c4be] px-4 py-2.5 text-xs font-medium text-[#4d4540] transition hover:text-[#1c1c18] dark:border-[#322d27] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]"
        >
          <Map className="h-3.5 w-3.5" aria-hidden="true" />
          <span>HTML Sitemap</span>
        </Link>
        <Link
          to="/help"
          className="inline-flex items-center gap-2 rounded-full border border-[#d0c4be] px-4 py-2.5 text-xs font-medium text-[#4d4540] transition hover:text-[#1c1c18] dark:border-[#322d27] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]"
        >
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Help &amp; Support</span>
        </Link>
      </div>
    </section>
  );
}
