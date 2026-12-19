import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Eye, Feather, Globe, Lightbulb, Sparkles } from 'lucide-react';
import type { BookEntry } from '../../types/book';
import { ensureGsap, gsap, MOTION, SplitText, useGSAP } from '../../lib/motion';
import { CoverArtwork } from './BookArtwork';
import { bookPreviewSource, type OpenBookPreview } from '../bookPreviewSource';

const tints = ['#dfe8f1', '#ebe3d6', '#e5e3f0', '#f1e0e4', '#e0ebdf', '#f3ead1', '#e3edee', '#efe2d6'];
const icons = [Eye, BookOpen, Feather, Globe, Lightbulb, Sparkles];

interface DiscoverBooksProps {
  books: readonly BookEntry[];
  paused: boolean;
  onOpen: OpenBookPreview;
}

function stride(track: HTMLElement) {
  const card = track.querySelector<HTMLElement>('.idea-card');
  return card ? card.offsetWidth + (Number.parseFloat(getComputedStyle(track).columnGap) || 0) : Math.max(1, track.clientWidth);
}

export function tiltBook(event: PointerEvent<HTMLElement>, paused: boolean) {
  if (paused || event.pointerType === 'touch') return;
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  event.currentTarget.style.setProperty('--rx', `${(y - .5) * -9}deg`);
  event.currentTarget.style.setProperty('--ry', `${(x - .5) * 11}deg`);
  event.currentTarget.style.setProperty('--gx', `${x * 100}%`);
}

export function resetTilt(event: PointerEvent<HTMLElement>) {
  for (const key of ['--rx', '--ry', '--gx']) event.currentTarget.style.removeProperty(key);
}

export function DiscoverBooks({ books, paused, onOpen }: DiscoverBooksProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; left: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const [pages, setPages] = useState(1);
  const [active, setActive] = useState(0);

  useGSAP(() => {
    if (paused || !sectionRef.current) return;
    ensureGsap();
    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const heading = sectionRef.current?.querySelector('#voluma-discover-title');
      let split: ReturnType<typeof SplitText.create> | undefined;
      if (heading) {
        split = SplitText.create(heading, {
          type: 'lines',
          mask: 'lines',
          autoSplit: true,
          onSplit(self) {
            return gsap.from(self.lines, {
              yPercent: 105,
              autoAlpha: 0,
              duration: MOTION.duration.reveal,
              stagger: MOTION.stagger.line,
              ease: MOTION.ease.default,
              scrollTrigger: {
                trigger: heading,
                start: 'top 86%',
                once: true,
              },
            });
          },
        });
      }

      gsap.from('.idea-card', {
        y: 34,
        rotation: (i) => (i % 2 === 0 ? -1.4 : 1.4),
        autoAlpha: 0,
        duration: MOTION.duration.reveal,
        stagger: MOTION.stagger.card,
        ease: MOTION.ease.default,
        clearProps: 'transform,opacity,visibility',
        scrollTrigger: {
          trigger: '.ideas-track',
          start: 'top 85%',
          once: true,
        },
      });

      return () => split?.revert();
    });

    return () => mm.revert();
  }, { scope: sectionRef, dependencies: [paused], revertOnUpdate: true });

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const measure = () => {
      const pageWidth = stride(track);
      const last = Math.max(0, Math.ceil((track.scrollWidth - track.clientWidth) / pageWidth));
      setPages(last + 1);
      const atEnd = track.scrollWidth - track.clientWidth - track.scrollLeft < 2;
      setActive(atEnd ? last : Math.min(last, Math.round(track.scrollLeft / pageWidth)));
    };
    const resize = new ResizeObserver(measure);
    resize.observe(track);
    measure();
    track.addEventListener('scroll', measure, { passive: true });
    return () => {
      resize.disconnect();
      track.removeEventListener('scroll', measure);
    };
  }, [books.length]);

  const go = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: Math.max(0, Math.min(pages - 1, index)) * stride(track), behavior: paused ? 'instant' : 'smooth' });
  };

  return (
    <section ref={sectionRef} className="discover section-pad" id="ideas" data-scroll-anchor="discover" aria-labelledby="voluma-discover-title">
      <div className="discover-head" data-reveal>
        <div><span className="eyebrow accent-eyebrow">The big ideas</span><h2 id="voluma-discover-title">Discover a <em>book.</em></h2></div>
        <p>Follow an idea, discover an author, and find your next read.</p>
        <div className="discover-arrows">
          <button type="button" className="round-arrow" aria-label="Previous ideas" disabled={active <= 0} onClick={() => go(active - 1)}><ArrowLeft size={18} /></button>
          <button type="button" className="round-arrow" aria-label="Next ideas" disabled={active >= pages - 1} onClick={() => go(active + 1)}><ArrowRight size={18} /></button>
        </div>
      </div>
      <div
        className="idea-track"
        ref={trackRef}
        onPointerDown={(event) => {
          skipClick.current = false;
          if (event.pointerType !== 'mouse' || event.button !== 0) return;
          drag.current = { id: event.pointerId, x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
        }}
        onPointerMove={(event) => {
          const gesture = drag.current;
          if (!gesture || gesture.id !== event.pointerId) return;
          const offset = event.clientX - gesture.x;
          if (!gesture.moved && Math.abs(offset) <= 5) return;
          if (!gesture.moved) event.currentTarget.setPointerCapture(event.pointerId);
          gesture.moved = true;
          event.currentTarget.classList.add('dragging');
          event.currentTarget.scrollLeft = gesture.left - offset;
        }}
        onPointerUp={(event) => {
          skipClick.current = Boolean(drag.current?.moved);
          drag.current = null;
          event.currentTarget.classList.remove('dragging');
        }}
        onPointerCancel={(event) => {
          drag.current = null;
          event.currentTarget.classList.remove('dragging');
        }}
        onPointerLeave={(event) => {
          if (drag.current && !event.currentTarget.hasPointerCapture(drag.current.id)) drag.current = null;
        }}
        onClickCapture={(event) => {
          if (!skipClick.current || event.detail === 0) return;
          event.stopPropagation();
          event.preventDefault();
          skipClick.current = false;
        }}
      >
        {books.map((book, index) => {
          const Icon = icons[index % icons.length] ?? Eye;
          return (
            <button
              key={book.id}
              type="button"
              className="idea-card"
              style={{ '--tint': tints[index % tints.length], '--accent': '#e2483d' } as CSSProperties}
              onPointerMove={(event) => tiltBook(event, paused || Boolean(drag.current?.moved))}
              onPointerLeave={resetTilt}
              onClick={(event) => onOpen(book, bookPreviewSource(event.currentTarget))}
              aria-label={`Open ${book.title} by ${book.author}`}
            >
              <span className="idea-glare" aria-hidden="true" />
              <span className="idea-icon"><Icon size={19} strokeWidth={1.8} /></span>
              <span className="idea-quote">{book.summary}</span>
              <span className="idea-foot">
                <CoverArtwork key={book.coverUrl} book={book} />
                <span><b>{book.title}</b><small>{book.author}</small></span>
                <span className="idea-go"><ArrowUpRight size={16} /></span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="idea-dots" role="group" aria-label="Idea pages">
        {Array.from({ length: pages }, (_, index) => (
          <button key={index} type="button" aria-pressed={index === active} aria-label={`Show ideas page ${index + 1}`}
            className={index === active ? 'active' : ''} onClick={() => go(index)} />
        ))}
      </div>
    </section>
  );
}
