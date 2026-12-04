import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';

export const HomeScrollingContext = createContext(false);

export function HomeMotion({ children, paused }: { children: ReactNode; paused: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [scrolling, setScrolling] = useState(false);

  useEffect(() => {
    if (paused) return;
    let idleTimer: number | undefined;
    const onScroll = () => {
      if (idleTimer === undefined) setScrolling(true);
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        idleTimer = undefined;
        setScrolling(false);
      }, 120);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(idleTimer);
      setScrolling(false);
    };
  }, [paused]);

  useEffect(() => {
    const section = root.current;
    if (!section) return;
    const pending = section.querySelectorAll('[data-reveal]:not(.in)');
    if (paused) {
      for (const item of pending) item.classList.add('in');
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: .08 });
    for (const item of pending) observer.observe(item);

    const animatedSections = section.querySelectorAll('[data-viewport-motion]');
    const viewportObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        entry.target.toggleAttribute('data-motion-visible', entry.isIntersecting);
      }
    });
    for (const item of animatedSections) viewportObserver.observe(item);

    let frame = 0;
    let current: HTMLElement | null = null;
    const reset = () => {
      current?.style.removeProperty('--mx');
      current?.style.removeProperty('--my');
      current = null;
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || section.hasAttribute('data-scroll-active')) return;
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.magnetic') : null;
      if (target !== current) {
        reset();
        current = target;
      }
      window.cancelAnimationFrame(frame);
      if (target) {
        frame = window.requestAnimationFrame(() => {
          const bounds = target.getBoundingClientRect();
          target.style.setProperty('--mx', `${((event.clientX - bounds.left) / bounds.width - .5) * Math.min(14, bounds.width * .12)}px`);
          target.style.setProperty('--my', `${((event.clientY - bounds.top) / bounds.height - .5) * Math.min(10, bounds.height * .3)}px`);
        });
      }
    };
    section.addEventListener('pointermove', move, { passive: true });
    section.addEventListener('pointerleave', reset);
    return () => {
      observer.disconnect();
      viewportObserver.disconnect();
      for (const item of animatedSections) item.removeAttribute('data-motion-visible');
      window.cancelAnimationFrame(frame);
      section.removeEventListener('pointermove', move);
      section.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [paused]);

  return (
    <HomeScrollingContext.Provider value={scrolling}>
      <div ref={root} data-scroll-active={scrolling ? '' : undefined}>{children}</div>
    </HomeScrollingContext.Provider>
  );
}
