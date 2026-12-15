import { useLayoutEffect, type RefObject } from 'react';

export function useReloadScroll(
  scrollRootRef?: RefObject<HTMLElement | null>,
  scrollWindow?: (top: number) => void,
  enabled = true,
) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const key = scrollRootRef ? 'volumaReaderScroll' : 'volumaWindowScroll';
    const initialUrl = window.location.href;
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const savedOffset: unknown = history.state?.[key];
    const restoreOffset = navigation?.type === 'reload' && typeof savedOffset === 'number' &&
      Number.isFinite(savedOffset) && savedOffset > 0 ? savedOffset : null;
    let pending = restoreOffset !== null;
    let timeout: number | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let contentObserver: MutationObserver | undefined;
    const scrollRoot = scrollRootRef ? scrollRootRef.current : document.scrollingElement;
    const loadingRoot = scrollRootRef ? scrollRoot : document.documentElement;

    function cancelRestore() {
      pending = false;
      window.clearTimeout(timeout);
      resizeObserver?.disconnect();
      contentObserver?.disconnect();
      loadingRoot?.removeAttribute('data-restoring-scroll');
      window.removeEventListener('pointerdown', cancelRestore, true);
      window.removeEventListener('wheel', cancelRestore, true);
      window.removeEventListener('keydown', cancelRestore, true);
      window.removeEventListener('popstate', cancelRestore);
    }

    function restore(force = false) {
      if (window.location.href !== initialUrl || restoreOffset === null) {
        cancelRestore();
        return;
      }

      const maxOffset = scrollRoot ? scrollRoot.scrollHeight - scrollRoot.clientHeight : 0;
      // Reader content and catalog results may arrive after the route has mounted.
      if (!force && maxOffset < restoreOffset - 1) return;

      if (scrollRootRef) scrollRoot?.scrollTo({ top: restoreOffset, behavior: 'instant' });
      else scrollWindow?.(restoreOffset);
      cancelRestore();
    }

    function save() {
      const offset = pending && window.location.href === initialUrl ? restoreOffset
        : scrollRootRef ? scrollRootRef.current?.scrollTop : window.scrollY;
      if (offset == null) return;
      try {
        history.replaceState({ ...history.state, [key]: offset }, '');
      } catch {
        // Scroll restoration is optional if the browser disallows history writes.
      }
    }

    window.addEventListener('pagehide', save);
    if (pending) restore();
    if (pending) {
      loadingRoot?.setAttribute('data-restoring-scroll', '');
      window.addEventListener('pointerdown', cancelRestore, { capture: true, passive: true });
      window.addEventListener('wheel', cancelRestore, { capture: true, passive: true });
      window.addEventListener('keydown', cancelRestore, true);
      window.addEventListener('popstate', cancelRestore);
      resizeObserver = new ResizeObserver(() => restore());
      if (scrollRootRef && scrollRoot) {
        const observeReaderContent = () => {
          if (!pending) return;
          resizeObserver?.disconnect();
          resizeObserver?.observe(scrollRoot);
          for (const child of scrollRoot.children) resizeObserver?.observe(child);
          restore();
        };
        contentObserver = new MutationObserver(observeReaderContent);
        contentObserver.observe(scrollRoot, { childList: true });
        observeReaderContent();
      } else {
        resizeObserver.observe(document.body);
      }
      if (pending) timeout = window.setTimeout(() => restore(true), 15_000);
    }

    return () => {
      cancelRestore();
      window.removeEventListener('pagehide', save);
    };
  }, [enabled, scrollRootRef, scrollWindow]);
}
