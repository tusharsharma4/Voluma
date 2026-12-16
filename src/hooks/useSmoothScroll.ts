import { useCallback, useEffect, useRef } from 'react';
import Lenis from 'lenis';
import { useReloadScroll } from './useReloadScroll';

interface UseSmoothScrollOptions {
  isModalOpen: boolean;
  resetScrollKey?: string;
  restoreOnReload: boolean;
  reloadLayoutReady: boolean;
}

export function useSmoothScroll({ isModalOpen, resetScrollKey, restoreOnReload, reloadLayoutReady }: UseSmoothScrollOptions) {
  const lenisRef = useRef<Lenis | null>(null);
  const previousResetScrollKey = useRef(resetScrollKey);
  const isModalOpenRef = useRef(isModalOpen);
  isModalOpenRef.current = isModalOpen;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rafId = 0;

    const teardown = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (lenisRef.current) {
        lenisRef.current.destroy();
        lenisRef.current = null;
      }
    };

    const init = () => {
      teardown();
      if (motionQuery.matches) return;

      const lenis = new Lenis({
        duration: 1.1,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        allowNestedScroll: true,
        prevent: (node) => Boolean(node.closest('[data-lenis-prevent]')),
      });

      lenisRef.current = lenis;
      if (isModalOpenRef.current) {
        lenis.stop();
      }

      const raf = (time: number) => {
        lenis.raf(time);
        rafId = window.requestAnimationFrame(raf);
      };
      rafId = window.requestAnimationFrame(raf);
    };

    init();

    const handleMotionChange = () => init();
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      motionQuery.removeEventListener('change', handleMotionChange);
      teardown();
    };
  }, []);

  useEffect(() => {
    const lenis = lenisRef.current;
    if (!lenis) return;
    if (isModalOpen) {
      lenis.stop();
    } else {
      lenis.start();
    }
  }, [isModalOpen]);

  useEffect(() => {
    const previousKey = previousResetScrollKey.current;
    previousResetScrollKey.current = resetScrollKey;
    if (!resetScrollKey || previousKey === resetScrollKey) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true, force: true });
    }
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
  }, [resetScrollKey]);

  const restoreWindowScroll = useCallback((top: number) => {
    const lenis = lenisRef.current;
    if (lenis) {
      lenis.resize();
      lenis.scrollTo(top, { immediate: true, force: true });
    } else {
      window.scrollTo({ top, behavior: 'instant' });
    }
  }, []);
  useReloadScroll(undefined, restoreWindowScroll, restoreOnReload, reloadLayoutReady);

  const pauseScroll = useCallback(() => {
    lenisRef.current?.stop();
  }, []);

  const resumeScroll = useCallback(() => {
    lenisRef.current?.start();
  }, []);

  const scrollToTop = useCallback(() => {
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0);
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, []);

  return { pauseScroll, resumeScroll, scrollToTop };
}
