import { ArrowDown, ArrowUpRight, BookOpen } from 'lucide-react';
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
      <section className="hero" id="home" data-scroll-anchor="hero" aria-labelledby="voluma-hero-title">
        <div className="hero-copy">
          <div className="eyebrow"><span className="red-dot" /> Free classics · Your own PDFs and TXT files</div>
          <p className="hero-script">Where books</p>
          <h1 id="voluma-hero-title"><span className="sr-only">Voluma Library — Where books </span>COME TO LIFE.</h1>
          <p className="hero-description">
            Over 100 free classics, plus a shelf for your own books.<br />{' '}
            Open a PDF or TXT and read it in an interactive 3D book.
          </p>
          <div className="hero-ctas">
            <button type="button" className="button ink-button magnetic" onClick={onBrowse}>
              Find your next chapter <ArrowUpRight size={17} />
            </button>
            <button type="button" className="underlined" onClick={onOpenPdf}>
              Or open your PDF <BookOpen size={16} />
            </button>
          </div>
        </div>
        <div className="hero-meta" aria-hidden="true">
          <span>GOOD BOOKS.<br />UNEXPECTED PLACES.</span>
          <span>DRAG THE RING · EXPLORE THE LIBRARY <ArrowDown size={14} /></span>
        </div>
        <HeroRing books={spotlightBooks} paused={motionPaused || previewOpen} onOpen={onOpenBook} />
        <div className="hero-bottom">
          {resume && featured ? (
            <Link className="underlined" to={`/read/${featured.id}?page=${Math.max(1, resume.currentPage)}`}>
              Continue reading {featured.title}
            </Link>
          ) : <span>CURATED WITH CURIOSITY. READ WITH FEELING.</span>}
        </div>
      </section>
      <HomeMarquee lines={marqueeLines} />
    </>
  );
}
