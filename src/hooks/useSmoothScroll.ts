import { useCallback, useEffect, useRef } from 'react';
import Lenis from 'lenis';
import { ensureGsap, gsap, MOTION, ScrollTrigger } from '../lib/motion';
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
    ensureGsap();

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let tickFn: ((time: number) => void) | null = null;

    const teardown = () => {
      if (tickFn) {
        gsap.ticker.remove(tickFn);
        tickFn = null;
      }
      if (lenisRef.current) {
        lenisRef.current.off('scroll', ScrollTrigger.update);
        lenisRef.current.destroy();
        lenisRef.current = null;
      }
    };

    const init = () => {
      teardown();
      if (motionQuery.matches) return;

      const lenis = new Lenis({
        lerp: MOTION.lenisLerp,
        smoothWheel: true,
        allowNestedScroll: true,
        prevent: (node) => Boolean(node.closest('[data-lenis-prevent]')),
      });

      lenisRef.current = lenis;
      lenis.on('scroll', ScrollTrigger.update);
      if (isModalOpenRef.current) {
        lenis.stop();
      }

      tickFn = (time: number) => {
        lenis.raf(time * 1000);
      };
      gsap.ticker.add(tickFn);
      gsap.ticker.lagSmoothing(0);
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
    window.scrollTo({ top, behavior: 'instant' });
    const lenis = lenisRef.current;
    if (lenis) {
      lenis.resize();
      lenis.scrollTo(top, { immediate: true, force: true });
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
