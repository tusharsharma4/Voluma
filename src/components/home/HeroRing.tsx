import { useEffect, useRef, type CSSProperties } from 'react';
import type { BookEntry } from '../../types/book';
import { BookArtwork } from './BookArtwork';
import { bookPreviewSource, type OpenBookPreview } from '../bookPreviewSource';

interface HeroRingProps {
  books: readonly BookEntry[];
  paused: boolean;
  onOpen: OpenBookPreview;
}

interface Drag {
  id: number;
  startX: number;
  startY: number;
  x: number;
  time: number;
  moved: boolean;
}

export function HeroRing({ books, paused, onOpen }: HeroRingProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const live = useRef({ books, paused, onOpen, hover: false });
  const stepRef = useRef<(direction: number) => void>(() => {});
  const syncAnimationRef = useRef<() => void>(() => {});
  const suppressClick = useRef(false);
  const count = books.length;

  useEffect(() => {
    live.current = { ...live.current, books, paused, onOpen };
    syncAnimationRef.current();
  }, [books, paused, onOpen]);

  useEffect(() => {
    const stage = stageRef.current;
    const track = trackRef.current;
    if (!stage || !track || count === 0) return;

    const step = 360 / count;
    const baseSpeed = -16.5;
    let angle = 0;
    let velocity = 0;
    let last = 0;
    let animation = 0;
    let dragFrame = 0;
    let visible = false;
    let radius = 0;
    const lighting = new WeakMap<HTMLDivElement, number>();
    let drag: Drag | null = null;

    const draw = () => {
      track.style.transform = `translateZ(${-radius}px) rotateX(-7deg) rotateY(${angle}deg)`;
      for (let index = 0; index < count; index++) {
        const item = items.current[index];
        if (!item) continue;
        const facing = Math.cos((index * step + angle) * Math.PI / 180);
        const light = Math.round((facing + 1) * 20);
        if (lighting.get(item) !== light) {
          lighting.set(item, light);
          item.style.setProperty('--f', String(light / 40));
        }
        item.classList.toggle('is-front', facing > .93);
        const inert = facing < .15;
        if (item.inert !== inert) item.inert = inert;
      }
    };

    const flushDrag = () => {
      if (!dragFrame) return;
      window.cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      draw();
    };

    const positionItems = (width: number) => {
      const compact = window.matchMedia('(max-width: 760px)').matches;
      const nextRadius = compact
        ? width * .48
        : Math.max(width < 700 ? 210 : 300, Math.min(520, width * .34));
      if (nextRadius === radius) return;
      radius = nextRadius;
      track.style.setProperty('--ring-radius', `${radius}px`);
      draw();
    };

    stepRef.current = (direction) => {
      const previousFocus = document.activeElement;
      angle -= direction * step;
      velocity = 0;
      draw();
      if (previousFocus instanceof HTMLElement && previousFocus.closest('.ring-item')?.hasAttribute('inert')) {
        const center = ((Math.round(-angle / step) % count) + count) % count;
        items.current[center]?.querySelector('button')?.focus({ preventScroll: true });
      }
    };

    const hasKeyboardFocus = () => {
      const active = document.activeElement;
      return active !== null && stage.contains(active) && active.matches(':focus-visible');
    };

    const canAnimate = () =>
      visible && !document.hidden && !drag && !live.current.paused && !hasKeyboardFocus();
    const frame = (time: number) => {
      animation = 0;
      if (!canAnimate()) {
        last = 0;
        return;
      }
      // Keep the live books aligned with the outgoing theme snapshot.
      if (document.documentElement.classList.contains('bulb-transition')) {
        last = 0;
        animation = window.requestAnimationFrame(frame);
        return;
      }
      const elapsed = last ? Math.min(.05, (time - last) / 1000) : 0;
      last = time;
      const target = baseSpeed * (live.current.hover ? .22 : 1);
      velocity += (target - velocity) * (1 - Math.exp(-elapsed * 2.2));
      angle += velocity * elapsed;
      draw();
      animation = window.requestAnimationFrame(frame);
    };
    const syncAnimation = () => {
      if (canAnimate()) {
        if (!animation) animation = window.requestAnimationFrame(frame);
      } else {
        window.cancelAnimationFrame(animation);
        animation = 0;
        last = 0;
        if (live.current.paused || hasKeyboardFocus()) velocity = 0;
      }
    };
    syncAnimationRef.current = syncAnimation;

    const refreshVisibility = () => {
      const bounds = stage.getBoundingClientRect();
      visible = bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
      syncAnimation();
    };
    const resetDrag = () => {
      if (!drag) return;
      flushDrag();
      drag = null;
      velocity = 0;
      syncAnimation();
    };

    const down = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick.current = false;
      drag = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        x: event.clientX, time: performance.now(), moved: false,
      };
      velocity = 0;
      syncAnimation();
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      const total = event.clientX - drag.startX;
      if (!drag.moved && (Math.abs(total) <= 4 ||
        (event.pointerType === 'touch' && Math.abs(total) <= Math.abs(event.clientY - drag.startY)))) return;

      drag.moved = true;
      if (!stage.hasPointerCapture(event.pointerId)) stage.setPointerCapture(event.pointerId);
      const now = performance.now();
      const change = (event.clientX - drag.x) * .22;
      velocity = change / Math.max(.008, (now - drag.time) / 1000) * .5;
      angle += change;
      drag.time = now;
      drag.x = event.clientX;
      if (!dragFrame) {
        dragFrame = window.requestAnimationFrame(() => {
          dragFrame = 0;
          draw();
        });
      }
    };
    const up = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      const gesture = drag;
      flushDrag();
      drag = null;
      velocity = Math.max(-260, Math.min(260, velocity));
      syncAnimation();
      if (gesture.moved) {
        suppressClick.current = true;
        return;
      }

      // Explicit tap handling avoids losing the click after touch pointer capture.
      if (event.type !== 'pointerup' || event.pointerType !== 'touch' ||
        Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 12 ||
        performance.now() - gesture.time > 500) return;
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-ring-index]') : null;
      const book = target && !target.inert ? live.current.books[Number(target.dataset.ringIndex)] : undefined;
      const button = target?.querySelector('button');
      if (book && button) {
        suppressClick.current = true;
        live.current.onOpen(book, bookPreviewSource(button));
      }
    };
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (live.current.paused || hasKeyboardFocus()) {
        angle -= event.deltaX * .16;
        draw();
      } else {
        velocity -= event.deltaX * .6;
      }
    };

    const resize = new ResizeObserver(([entry]) => positionItems(entry.contentRect.width));
    resize.observe(stage);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      syncAnimation();
    });
    intersection.observe(stage);
    positionItems(stage.clientWidth);
    refreshVisibility();
    document.addEventListener('visibilitychange', refreshVisibility);
    window.addEventListener('pageshow', refreshVisibility);
    window.addEventListener('focus', refreshVisibility);
    window.addEventListener('blur', resetDrag);
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('pointerleave', up);
    stage.addEventListener('lostpointercapture', up);
    stage.addEventListener('wheel', wheel, { passive: true });

    return () => {
      window.cancelAnimationFrame(animation);
      window.cancelAnimationFrame(dragFrame);
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener('visibilitychange', refreshVisibility);
      window.removeEventListener('pageshow', refreshVisibility);
      window.removeEventListener('focus', refreshVisibility);
      window.removeEventListener('blur', resetDrag);
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
      stage.removeEventListener('pointercancel', up);
      stage.removeEventListener('pointerleave', up);
      stage.removeEventListener('lostpointercapture', up);
      stage.removeEventListener('wheel', wheel);
      stepRef.current = () => {};
      syncAnimationRef.current = () => {};
    };
  }, [count]);

  return (
    <div
      className="hero-ring"
      ref={stageRef}
      aria-label="Featured books carousel"
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') live.current.hover = true; }}
      onPointerLeave={() => { live.current.hover = false; }}
      onFocus={() => syncAnimationRef.current()}
      onBlur={() => queueMicrotask(() => syncAnimationRef.current())}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        stepRef.current(event.key === 'ArrowLeft' ? -1 : 1);
      }}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      }}
    >
      <div className="hero-ring-floor" aria-hidden="true" />
      <div className="hero-ring-track" ref={trackRef}>
        {books.map((book, index) => (
          <div
            className="ring-item"
            key={book.id}
            data-ring-index={index}
            ref={(element) => { items.current[index] = element; }}
            style={{ '--ring-angle': `${index * 360 / count}deg` } as CSSProperties}
          >
            <BookArtwork book={book} className="ring-book" eager onOpen={onOpen} />
            <span className="ring-label" aria-hidden="true">{book.title} <b>↗</b></span>
          </div>
        ))}
      </div>
    </div>
  );
}
