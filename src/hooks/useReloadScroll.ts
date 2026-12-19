import { useLayoutEffect, useRef, type RefObject } from 'react';

function pickSkeletonVariant(anchorName?: string): string {
  const path = window.location.pathname;
  const search = window.location.search;
  if (path === '/currently-reading') return 'currently-reading';
  if (path.startsWith('/book/')) return 'book';
  if (/^\/(about|privacy|terms|cookies|faq|help|contact|disclaimer|copyright|accessibility|changelog|sitemap)\/?$/.test(path)) {
    return 'doc';
  }
  if (path === '/' && /[?&](tab|q|genre|subject)=/.test(search)) return 'catalog';
  if (anchorName === 'discover') return 'discover';
  if (anchorName === 'currently-reading' || anchorName === 'library-shelves' ||
      anchorName === 'essential-classics' || anchorName === 'nonfiction' || anchorName === 'adventure-fantasy') {
    return 'shelves';
  }
  if (anchorName === 'harry-potter-shelf' || anchorName === 'genre-cards') return 'showcase';
  if (anchorName === 'reading-room') return 'reading-room';
  if (anchorName === 'faq') return 'faq';
  return 'hero';
}

function pickScrollAnchor(): { name: string; top: number } | undefined {
  const sightline = window.innerHeight / 2;
  let best: { el: HTMLElement; name: string; top: number; height: number; coversMid: boolean } | undefined;
  for (const el of document.querySelectorAll<HTMLElement>('[data-scroll-anchor]')) {
    const name = el.dataset.scrollAnchor;
    if (!name) continue;
    const { top, bottom } = el.getBoundingClientRect();
    if (top > window.innerHeight * 0.7 || bottom <= 0) continue;
    const height = bottom - top;
    const coversMid = top <= sightline && bottom > sightline;
    if (!best) {
      best = { el, name, top, height, coversMid };
      continue;
    }
    const isChild = typeof best.el.contains === 'function' ? best.el.contains(el) : height < best.height;
    const isParent = typeof el.contains === 'function' ? el.contains(best.el) : height > best.height;
    if (isChild) {
      best = { el, name, top, height, coversMid };
    } else if (!isParent && (coversMid && !best.coversMid || coversMid === best.coversMid && Math.abs(top) < Math.abs(best.top))) {
      best = { el, name, top, height, coversMid };
    }
  }
  return best ? { name: best.name, top: best.top } : undefined;
}

export function useReloadScroll(
  scrollRootRef?: RefObject<HTMLElement | null>,
  scrollWindow?: (top: number) => void,
  enabled = true,
  layoutReady = true,
) {
  const ready = useRef(layoutReady);
  const retryRestore = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    ready.current = layoutReady;
    if (layoutReady) retryRestore.current?.();
  }, [layoutReady]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const key = scrollRootRef ? 'volumaReaderScroll' : 'volumaWindowScroll';
    const initialUrl = window.location.href;
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const savedOffset: unknown = history.state?.[key];
    const restoreOffset = navigation?.type === 'reload' && typeof savedOffset === 'number' &&
      Number.isFinite(savedOffset) && savedOffset > 0 ? savedOffset : null;
    const savedAnchor = scrollRootRef ? undefined : history.state?.volumaScrollAnchor;
    const findAnchor = () => typeof savedAnchor?.name === 'string' && Number.isFinite(savedAnchor.top)
      ? [...document.querySelectorAll<HTMLElement>('[data-scroll-anchor]')]
        .find((element) => element.dataset.scrollAnchor === savedAnchor.name) : undefined;
    let previousRestoration = !scrollRootRef && restoreOffset !== null ? history.scrollRestoration : undefined;
    if (previousRestoration) history.scrollRestoration = 'manual';
    let pending = restoreOffset !== null;
    let restored = false;
    let observedAnchor: HTMLElement | undefined;
    let timeout: number | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let contentObserver: MutationObserver | undefined;
    const scrollRoot = scrollRootRef ? scrollRootRef.current : document.scrollingElement;
    const loadingRoot = scrollRootRef ? scrollRoot : document.documentElement;

    function cancelRestore() {
      pending = false;
      retryRestore.current = undefined;
      window.clearTimeout(timeout);
      resizeObserver?.disconnect();
      contentObserver?.disconnect();
      loadingRoot?.removeAttribute('data-restoring-scroll');
      if (previousRestoration && history.scrollRestoration === 'manual') {
        history.scrollRestoration = previousRestoration;
      }
      previousRestoration = undefined;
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
      if (!force && !ready.current) return;

      const anchor = findAnchor();
      if (anchor?.isConnected && anchor !== observedAnchor) {
        observedAnchor = anchor;
        resizeObserver?.observe(anchor);
      }
      const top = anchor?.isConnected
        ? Math.max(0, window.scrollY + anchor.getBoundingClientRect().top - savedAnchor.top)
        : restoreOffset;
      const maxOffset = scrollRoot ? scrollRoot.scrollHeight - scrollRoot.clientHeight : 0;
      // Reader content and catalog results may arrive after the route has mounted.
      if (!force && maxOffset < top - 1) return;

      if (scrollRootRef) scrollRoot?.scrollTo({ top, behavior: 'instant' });
      else if (Math.abs(window.scrollY - top) > 1) scrollWindow?.(top);
      if (!anchor?.isConnected || force) {
        cancelRestore();
      } else if (!restored) {
        restored = true;
        loadingRoot?.removeAttribute('data-restoring-scroll');
        // Keep the same section in view as fonts and shelves above it finish loading.
        window.clearTimeout(timeout);
        timeout = window.setTimeout(cancelRestore, 2000);
      }
    }

    function save() {
      const stillRestoring = pending && window.location.href === initialUrl;
      const offset = stillRestoring ? restoreOffset
        : scrollRootRef ? scrollRootRef.current?.scrollTop : window.scrollY;
      if (offset == null) return;
      const state = { ...history.state, [key]: offset };
      if (!scrollRootRef && !stillRestoring) {
        delete state.volumaScrollAnchor;
        const chosen = pickScrollAnchor();
        if (chosen) state.volumaScrollAnchor = chosen;
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem('voluma:skeleton-variant', JSON.stringify({
              path: window.location.pathname + window.location.search,
              variant: pickSkeletonVariant(chosen?.name),
            }));
          }
        } catch {
          // Skeleton preference storage is optional.
        }
      }
      try {
        history.replaceState(state, '');
      } catch {
        // Scroll restoration is optional if the browser disallows history writes.
      }
    }

    window.addEventListener('pagehide', save);
    if (pending) restore();
    if (pending) {
      retryRestore.current = () => restore();
      if (!restored) loadingRoot?.setAttribute('data-restoring-scroll', '');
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
        const anchor = findAnchor();
        if (anchor) {
          observedAnchor = anchor;
          resizeObserver.observe(anchor);
        }
      }
      if (pending && !restored) {
        // An offline profile should not keep the homepage behind the restore status indefinitely.
        timeout = window.setTimeout(() => restore(true), ready.current ? 15_000 : 4_000);
      }
    }

    return () => {
      cancelRestore();
      window.removeEventListener('pagehide', save);
    };
  }, [enabled, scrollRootRef, scrollWindow]);
}
