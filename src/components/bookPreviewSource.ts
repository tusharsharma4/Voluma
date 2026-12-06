import { createContext, useContext, type MouseEvent } from 'react';
import type { BookEntry } from '../types/book';

export interface BookPreviewSource {
  trigger: HTMLElement;
  bounds: DOMRect | null;
  measure: () => DOMRect | null;
  hide: (hidden: boolean) => void;
  image?: HTMLImageElement | null;
  angle?: number;
}

export type OpenBookPreview = (book: BookEntry, source?: BookPreviewSource) => void;
export const BookPreviewContext = createContext<OpenBookPreview | null>(null);
export const BookPreviewActiveContext = createContext(false);

export function visibleBookBounds(element: HTMLElement): DOMRect | null {
  if (!element.isConnected || element.closest('[inert]')) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  let left = Math.max(0, rect.left);
  let right = Math.min(innerWidth, rect.right);
  let top = Math.max(0, rect.top);
  let bottom = Math.min(innerHeight, rect.bottom);
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const clip = parent.getBoundingClientRect();
    if (overflowX !== 'visible') { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
    if (overflowY !== 'visible') { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
  }
  // Keep the full frame for the flight. The viewport clips the part below the fold.
  return right - left >= 4 && bottom - top >= 4 ? rect : null;
}

export function bookPreviewSource(trigger: HTMLElement, visual?: HTMLElement | null): BookPreviewSource {
  const cover = visual ?? trigger.querySelector<HTMLElement>('[data-preview-cover], .book-front, .voluma-cover-artwork');
  if (!cover) return { trigger, bounds: null, measure: () => visibleBookBounds(trigger), hide: () => {} };
  const image = cover.querySelector('img') ??
    (cover.hasAttribute('data-current-spine') ? trigger.querySelector<HTMLImageElement>('[data-current-cover] img') : null);
  const visualBook = cover.closest('.book-object') ?? cover;
  return {
    trigger, bounds: visibleBookBounds(cover),
    image: image?.complete && image.naturalWidth > 10 && getComputedStyle(image).opacity !== '0' ? image : null,
    measure: () => visibleBookBounds(cover),
    hide: (hidden) => visualBook.toggleAttribute('data-preview-source-hidden', hidden),
  };
}

export function useBookPreviewLink(book: BookEntry, onSelect?: (book: BookEntry) => void) {
  const open = useContext(BookPreviewContext);
  return (event: MouseEvent<HTMLAnchorElement>) => {
    onSelect?.(book);
    if (!open || event.defaultPrevented) return;
    if (book.id > 0 && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    open(book, bookPreviewSource(event.currentTarget));
  };
}
