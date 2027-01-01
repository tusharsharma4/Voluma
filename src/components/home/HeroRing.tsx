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

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function HeroRing({ books, paused, onOpen }: HeroRingProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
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
    const wheelEl = wheelRef.current;
    if (!stage || !wheelEl || count === 0) return;

    const baseSpeed = 10.8; // brisk, smooth clockwise rotation in degrees/sec
    let step = 24; // sweet-spot spacing: rich arch with clean inner-corner gaps
    let angle = 0;
    let velocity = 0;
    let last = 0;
    let animation = 0;
    let dragFrame = 0;
    let visible = false;
    let radius = 0;
    let drag: Drag | null = null;
    const lightCache = new WeakMap<HTMLDivElement, number>();

    const draw = () => {
      // Wrap across count * step so all books cycle seamlessly while keeping wide 32° spacing.
      const span = count * step;
      for (let index = 0; index < count; index++) {
        const item = items.current[index];
        if (!item) continue;
        // Normalize angle to [-span/2, span/2] where 0 is straight up (top-center apex).
        const raw = ((index * step + angle) % span + span * 1.5) % span - span * 0.5;
        const abs = Math.abs(raw);
        const fadeOut = 1 - smoothstep(68, 102, abs);
        if (fadeOut <= 0.01) {
          if (item.style.visibility !== 'hidden') {
            item.style.visibility = 'hidden';
            item.style.opacity = '0';
          }
          if (!item.inert) item.inert = true;
          item.classList.remove('is-front');
          continue;
        }

        const rad = raw * Math.PI / 180;
        const x = Math.sin(rad) * radius;
        const y = -Math.cos(rad) * radius;
        // Exact circular arc with pure radial orientation and uniform scale.
        const isApex = abs < step * 0.5;

        item.style.visibility = 'visible';
        item.style.opacity = fadeOut.toFixed(3);
        item.style.zIndex = String(Math.round(100 - abs));
        item.style.transform =
          `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0px) ` +
          `rotateZ(${raw.toFixed(2)}deg)`;

        const shade = Math.round(clamp01(1 - abs / 110) * 40);
        if (lightCache.get(item) !== shade) {
          lightCache.set(item, shade);
          item.style.setProperty('--f', String(shade / 40));
        }

        item.classList.toggle('is-front', isApex);
        const inert = fadeOut < 0.2;
        if (item.inert !== inert) item.inert = inert;
      }
    };

    const flushDrag = () => {
      if (!dragFrame) return;
      window.cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      draw();
    };

    const measure = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (!width || !height) return;
      const sampleBook = items.current[0];
      const bookW = sampleBook?.offsetWidth || Math.min(126, width * 0.085);
      const bookH = sampleBook?.offsetHeight || Math.round(bookW * 1.48);
      const topPadding = width <= 640 ? 14 : 22;
      let nextRadius: number;
      if (width <= 640) {
        // Mobile renders the arch in its own upper band above the copy; keep 5-7 smaller books framed cleanly.
        nextRadius = Math.max(152, Math.min(220, width * 0.435));
      } else if (width <= 1040) {
        const maxByHeight = height - topPadding - bookH * 0.5 - 32;
        nextRadius = Math.max(265, Math.min(375, width * 0.35, maxByHeight));
      } else {
        const maxByHeight = height - topPadding - bookH * 0.5 - 32;
        nextRadius = Math.max(370, Math.min(475, width * 0.34, maxByHeight));
      }
      // Sweet-spot inner-corner gap: closer and richer than 32°, yet never touching.
      const innerR = Math.max(80, nextRadius - bookH * 0.5);
      const targetGap = width <= 640 ? 8 : 34;
      const minStepDeg = (2 * Math.asin(Math.min(0.95, (bookW + targetGap) / (2 * innerR)))) * 180 / Math.PI;
      const nextStep = Math.max(width <= 640 ? 28 : 24, Math.ceil(minStepDeg));

      const pivotY = topPadding + nextRadius + bookH * 0.5;
      wheelEl.style.top = `${pivotY.toFixed(1)}px`;
      radius = nextRadius;
      step = nextStep;
      draw();
    };

    stepRef.current = (direction) => {
      const previousFocus = document.activeElement;
      angle -= direction * step;
      velocity = 0;
      draw();
      if (previousFocus instanceof HTMLElement && previousFocus.closest('.arch-item')?.hasAttribute('inert')) {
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
      const elapsed = last ? Math.min(0.05, (time - last) / 1000) : 0;
      last = time;
      const target = baseSpeed * (live.current.hover ? 0.38 : 1);
      velocity += (target - velocity) * (1 - Math.exp(-elapsed * 2.4));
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
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        time: performance.now(),
        moved: false,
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
      const change = (event.clientX - drag.x) * 0.19;
      velocity = change / Math.max(0.008, (now - drag.time) / 1000) * 0.45;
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
      velocity = Math.max(-140, Math.min(140, velocity));
      syncAnimation();
      if (gesture.moved) {
        suppressClick.current = true;
        return;
      }

      if (event.type !== 'pointerup' || event.pointerType !== 'touch' ||
        Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 12 ||
        performance.now() - gesture.time > 500) return;
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-arch-index]') : null;
      const book = target && !target.inert ? live.current.books[Number(target.dataset.archIndex)] : undefined;
      const button = target?.querySelector('button');
      if (book && button) {
        suppressClick.current = true;
        live.current.onOpen(book, bookPreviewSource(button));
      }
    };

    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (live.current.paused || hasKeyboardFocus()) {
        angle -= event.deltaX * 0.12;
        draw();
      } else {
        velocity -= event.deltaX * 0.4;
      }
    };

    const resize = new ResizeObserver(measure);
    resize.observe(stage);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      syncAnimation();
    });
    intersection.observe(stage);
    measure();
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
      className="hero-arch"
      ref={stageRef}
      aria-label="Featured books semicircle carousel"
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
      <div className="hero-arch-wheel" ref={wheelRef}>
        {books.map((book, index) => (
          <div
            className="arch-item"
            key={book.id}
            data-arch-index={index}
            ref={(element) => { items.current[index] = element; }}
            style={{ '--arch-index': index } as CSSProperties}
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') live.current.hover = true; }}
            onPointerLeave={() => { live.current.hover = false; }}
          >
            <BookArtwork book={book} className="arch-book" eager={index < 5 || index > count - 4} onOpen={onOpen} />
            <span className="arch-label" aria-hidden="true">{book.title} <b>↗</b></span>
          </div>
        ))}
      </div>
      <div className="hero-arch-fade" aria-hidden="true" />
    </div>
  );
}
