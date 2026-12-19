import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ensureGsap, gsap, MOTION, ScrollTrigger, SplitText, useGSAP } from '../../lib/motion';

export function HomeMotion({ children, paused }: { children: ReactNode; paused: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [scrolling, setScrolling] = useState(false);

  useGSAP(() => {
    if (paused || !root.current) return;
    ensureGsap();
    const mm = gsap.matchMedia();

    mm.add({
      isDesktop: '(min-width: 761px) and (prefers-reduced-motion: no-preference)',
      isMobile: '(max-width: 760px) and (prefers-reduced-motion: no-preference)',
    }, (context) => {
      const { isDesktop } = context.conditions ?? {};
      const splits: ReturnType<typeof SplitText.create>[] = [];

      // Bookshelf sections: sequential reveal with subtle 3D tilt on desktop.
      ScrollTrigger.batch('.voluma-home-shelves section', {
        start: 'top 86%',
        once: true,
        onEnter: (batch) => {
          gsap.fromTo(batch, {
            y: isDesktop ? 28 : 16,
            autoAlpha: 0,
            rotationX: isDesktop ? 4 : 0,
            transformPerspective: 900,
          }, {
            y: 0,
            autoAlpha: 1,
            rotationX: 0,
            duration: MOTION.duration.reveal,
            stagger: MOTION.stagger.card,
            ease: MOTION.ease.default,
            clearProps: 'transform,opacity,visibility',
          });
        },
      });

      // FAQ heading masked reveal.
      const faqHeading = root.current?.querySelector('#home-faq-heading');
      if (faqHeading) {
        splits.push(SplitText.create(faqHeading, {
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
              scrollTrigger: { trigger: faqHeading, start: 'top 88%', once: true },
            });
          },
        }));
      }

      // Subtle footer reveal.
      const footer = document.querySelector('.site-footer');
      if (footer) {
        gsap.from(footer.children, {
          y: 20,
          autoAlpha: 0,
          duration: MOTION.duration.reveal,
          stagger: 0.08,
          ease: MOTION.ease.default,
          clearProps: 'transform,opacity,visibility',
          scrollTrigger: { trigger: footer, start: 'top 92%', once: true },
        });
      }

      return () => {
        for (const s of splits) s.revert();
      };
    });

    return () => mm.revert();
  }, { scope: root, dependencies: [paused], revertOnUpdate: true });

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

  return <div ref={root} data-scroll-active={scrolling ? '' : undefined}>{children}</div>;
}
