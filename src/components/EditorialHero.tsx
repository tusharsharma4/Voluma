import { ArrowUpRight, BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BookEntry, LastReadProgress } from '../types/book';
import { HeroRing } from './home/HeroRing';
import { HomeMarquee } from './home/HomeMarquee';
import type { OpenBookPreview } from './bookPreviewSource';

interface EditorialHeroProps {
  spotlightBooks: readonly BookEntry[];
  lastRead: LastReadProgress | null;
  onOpenBook: OpenBookPreview;
  onOpenPdf: () => void;
  onBrowse: () => void;
  motionPaused: boolean;
  previewOpen: boolean;
}

const marqueeLines = [
  'Free classics. Open shelves.',
  'One more chapter? Always.',
  'Give your PDF a place on the shelf.',
  'Read in 3D, at your own pace.',
];

export function EditorialHero({
  spotlightBooks, lastRead, onOpenBook, onOpenPdf, onBrowse,
  motionPaused, previewOpen,
}: EditorialHeroProps) {
  const featured = spotlightBooks[0];
  const resume = featured && lastRead?.bookId === featured.id ? lastRead : null;

  return (
    <>
      <section className="hero voluma-arch-hero" id="home" data-scroll-anchor="hero" aria-labelledby="voluma-hero-title">
        <HeroRing books={spotlightBooks} paused={motionPaused || previewOpen} onOpen={onOpenBook} />

        <div className="arch-hero-copy">
          <h1 id="voluma-hero-title">
            <span className="sr-only">Voluma — </span>
            Your Shelf, in 3D
          </h1>
          <p className="arch-hero-description">
            Free classics and your own PDFs, in 2D and 3D.
          </p>
          <div className="arch-hero-ctas">
            <button type="button" className="button ink-button magnetic" onClick={onBrowse}>
              Browse books <ArrowUpRight size={16} />
            </button>
            <button type="button" className="button outline arch-cta-secondary" onClick={onOpenPdf}>
              <BookOpen size={15} /> Open PDF
            </button>
          </div>
          {resume && featured && (
            <Link className="underlined arch-hero-resume" to={`/read/${featured.id}?page=${Math.max(1, resume.currentPage)}`}>
              Continue reading {featured.title}
            </Link>
          )}
        </div>
      </section>
      <HomeMarquee lines={marqueeLines} />
    </>
  );
}
