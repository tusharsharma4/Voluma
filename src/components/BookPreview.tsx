import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Bookmark, BookOpen, Box, X } from 'lucide-react';
import { getCachedBook, loadBookPages, retainLoadedBook } from '../services/bookLoader';
import { isDirectCorsCoverUrl } from '../three/coverImageCache';
import type { BookEntry, LoadedBook } from '../types/book';
import { EditorialCover } from './EditorialCover';
import type { BookPreviewSource } from './bookPreviewSource';
import { featuredQuotes, frontMatter, selectPreviewQuote } from './bookPreviewQuote';

export function useBookContent(book: BookEntry, enabled = true) {
  const [loaded, setLoaded] = useState(() => getCachedBook(book.id));
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => retainLoadedBook(loaded), [loaded]);
  useEffect(() => {
    if (loaded || !enabled) return;
    const controller = new AbortController();
    setError(null);
    loadBookPages(book, controller.signal).then(
      (edition) => { if (!controller.signal.aborted) setLoaded(edition); },
      (reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Unable to load this edition.');
      },
    );
    return () => controller.abort();
  }, [book, enabled, loaded, attempt]);
  return { loaded, error, retry: () => setAttempt((value) => value + 1) };
}

let webGLAvailable: boolean | undefined;
export function supportsPreview3D() {
  if (webGLAvailable !== undefined) return webGLAvailable;
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    webGLAvailable = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webGLAvailable = false;
  }
  return webGLAvailable;
}

function* previewTextPages(loaded: LoadedBook) {
  let checked = 0;
  for (const page of loaded.pages) {
    if (page.kind !== 'body' || page.illustrationUrl || frontMatter.test(page.chapterTitle?.trim() ?? '')) continue;
    yield page.text;
    if (++checked === 24) break;
  }
}

interface BookPreviewProps {
  book: BookEntry;
  source?: BookPreviewSource;
  arrived: boolean;
  closing: boolean;
  suspended?: boolean;
  reducedMotion: boolean;
  saved: boolean;
  knownPages?: number;
  onArrive: () => void;
  onClose: () => void;
  onExited: () => void;
  onSave: () => void;
  onRead: (mode: '3d' | '2d', loaded?: LoadedBook) => void;
}

const duration = 770;
const travelEnd = .8;
const easeOut = 'cubic-bezier(.24,.7,.22,1)';
const rested = 'translate(0px, 0px) rotate(0rad) scale(1, 1)';
const closedCover = 'rotateY(0deg)';
const openedCover = 'rotateY(-180deg)';

function bookPosition(stage: HTMLElement) {
  const spread = stage.getBoundingClientRect();
  return new DOMRect(spread.left + spread.width / 2, spread.top, spread.width / 2, spread.height);
}

function containPreviewFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]')]
    .filter((element) => !element.closest('[inert]') && element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden');
  const first = controls[0];
  const last = controls.at(-1);
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function flightTransform(origin: DOMRect, destination: DOMRect, angle = 0) {
  const halfWidth = origin.width / 2;
  const halfHeight = origin.height / 2;
  const x = origin.left - destination.left + halfWidth * (1 - Math.cos(angle)) + halfHeight * Math.sin(angle);
  const y = origin.top - destination.top + halfHeight * (1 - Math.cos(angle)) - halfWidth * Math.sin(angle);
  return `translate(${x}px, ${y}px) rotate(${angle}rad) scale(${origin.width / destination.width}, ${origin.height / destination.height})`;
}

const resolvedQuotes = new Map<number, string>();

export function BookPreview({
  book, source, arrived, closing, suspended, reducedMotion, saved, knownPages, onArrive, onClose, onExited, onSave, onRead,
}: BookPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const composition = useRef<HTMLDivElement>(null);
  const bookObject = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLElement>(null);
  const excerptRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(arrived);
  const [supports3D, setSupports3D] = useState(webGLAvailable);
  const [imageFailed, setImageFailed] = useState(false);
  // Start loading content immediately so quotes resolve while the opening animation runs.
  const { loaded, error: loadError } = useBookContent(book, !suspended);
  const [extractedQuote, setExtractedQuote] = useState<{ id: number; quote: string } | null>(null);
  const [pdfScanDoneId, setPdfScanDoneId] = useState<number | null>(null);
  const featuredQuote = featuredQuotes[book.id] ?? resolvedQuotes.get(book.id);
  const excerpt = useMemo(() => {
    if (featuredQuote) return featuredQuote;
    if (loaded && !loaded.pdfDocument) {
      const picked = selectPreviewQuote(previewTextPages(loaded));
      if (picked) {
        resolvedQuotes.set(book.id, picked);
        return picked;
      }
    }
    return extractedQuote?.id === book.id ? extractedQuote.quote : null;
  }, [featuredQuote, loaded, extractedQuote, book.id]);
  const isPdfScanning = Boolean(loaded?.pdfDocument) && !excerpt && pdfScanDoneId !== book.id && !loadError;
  const isQuoteLoading = !excerpt && !loadError && (!loaded || isPdfScanning);
  const fallbackExcerpt = !excerpt && !isQuoteLoading && book.summary?.trim() ? book.summary.trim() : null;
  useEffect(() => {
    if (!ready || closing || suspended) return;
    const probe = window.setTimeout(() => setSupports3D(supportsPreview3D()), 0);
    return () => window.clearTimeout(probe);
  }, [ready, closing, suspended]);
  useEffect(() => {
    const pdf = loaded?.pdfDocument;
    if (closing || suspended || !pdf || featuredQuote || extractedQuote?.id === book.id) return;
    let cancelled = false;
    async function readQuote() {
      if (!pdf) return;
      for (let number = 1; number <= Math.min(16, pdf.numPages) && !cancelled; number++) {
        const page = await pdf.getPage(number);
        if (cancelled) return;
        const { items } = await page.getTextContent();
        if (cancelled) return;
        const text = items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
        const quote = selectPreviewQuote([text]);
        if (quote) {
          resolvedQuotes.set(book.id, quote);
          setExtractedQuote({ id: book.id, quote });
          setPdfScanDoneId(book.id);
          return;
        }
      }
      if (!cancelled) setPdfScanDoneId(book.id);
    }
    void readQuote().catch(() => {
      if (!cancelled) setPdfScanDoneId(book.id);
    });
    return () => { cancelled = true; };
  }, [loaded, closing, suspended, featuredQuote, extractedQuote, book.id]);
  // Local file records may have a synthetic upload year and omit their content type.
  const isLocal = book.id < 0;
  const publicationYear = isLocal ? 0 : book.year;
  const author = isLocal && ['Local Library Upload', 'Uploaded PDF Document', 'Remote PDF Edition'].includes(book.author)
    ? '' : book.author;
  const pageCount = loaded?.pdfDocument?.numPages ??
    (!isLocal && book.contentType !== 'txt' ? knownPages ?? loaded?.pages.length : undefined);
  const imageUrl = source?.image ? source.image.currentSrc || source.image.src : book.coverUrl;
  const crossOrigin = source?.image ? (source.image.crossOrigin === 'anonymous' ? 'anonymous' : undefined) :
    (isDirectCorsCoverUrl(imageUrl) ? 'anonymous' : undefined);
  const callbacks = useRef({ onArrive, onExited });
  callbacks.current = { onArrive, onExited };
  const motion = useRef<{ tracks: Animation[]; destination?: DOMRect; hidden: boolean; closed: boolean } | null>(null);
  const shouldClose = useRef(closing);
  shouldClose.current = closing;
  // Preserve arrival if the dialog is suspended by a reader or its motion settings change.
  const wasOpen = useRef(arrived);
  if (arrived) wasOpen.current = true;

  useLayoutEffect(() => {
    if (suspended) return;
    const modal = dialog.current;
    const visual = bookObject.current;
    const bookStage = stage.current;
    const front = cover.current;
    const shade = backdrop.current;
    const card = details.current;
    const prose = excerptRef.current;
    const content = composition.current;
    if (!modal || !visual || !bookStage || !front || !shade || !card || !prose || !content) return;
    const animation = { tracks: [] as Animation[], destination: undefined as DOMRect | undefined, hidden: false, closed: false };
    motion.current = animation;
    modal.toggleAttribute('data-preparing', Boolean(source?.bounds && !reducedMotion && !wasOpen.current));
    modal.showModal();
    const completeArrival = () => {
      wasOpen.current = true;
      setReady(true);
      callbacks.current.onArrive();
    };
    const begin = () => {
      if (motion.current !== animation || shouldClose.current) return;
      const origin = wasOpen.current ? source?.measure() : source?.bounds;
      const destination = bookPosition(bookStage);
      if (source) {
        source.hide(true);
        animation.hidden = true;
      }
      if (source && !reducedMotion) {
        if (origin && destination.width && destination.height) {
          animation.destination = destination;
          const start = flightTransform(origin, destination, source.angle);
          const startTime = document.timeline.currentTime;
          const track = (node: HTMLElement, keys: Keyframe[]) => {
            const entry = node.animate(keys, { duration, fill: 'both' });
            if (startTime !== null) entry.startTime = startTime;
            return entry;
          };
          animation.tracks = [
            track(visual, [{ transform: start, easing: easeOut }, { transform: rested, offset: travelEnd }, { transform: rested }]),
            track(front, [{ transform: closedCover }, { transform: closedCover, offset: .28, easing: 'cubic-bezier(.37,0,.27,1)' }, { transform: openedCover, offset: .94 }, { transform: openedCover }]),
            track(shade, [{ opacity: 0, easing: 'ease-out' }, { opacity: 1, offset: .68 }, { opacity: 1 }]),
            ...[card, prose].map((node) => track(node, [
              { opacity: 0, transform: 'translateY(6px)' },
              { opacity: 0, transform: 'translateY(6px)', offset: .68, easing: easeOut },
              { opacity: 1, transform: 'translateY(0)' },
            ])),
          ];
          if (wasOpen.current) {
            for (const track of animation.tracks) track.finish();
          }
          modal.removeAttribute('data-preparing');
          void animation.tracks[0]?.finished.then(() => {
            if (!animation.closed) completeArrival();
          }, () => {});
          return;
        }
      }
      modal.removeAttribute('data-preparing');
      if (!wasOpen.current) {
        const fadeDuration = reducedMotion ? 120 : 220;
        animation.tracks = [
          content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeDuration, easing: 'ease-out' }),
          shade.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeDuration, easing: 'ease-out' }),
        ];
        void animation.tracks[0].finished.then(() => {
          if (!animation.closed) completeArrival();
        }, () => {});
        return;
      }
      completeArrival();
    };
    begin();
    return () => {
      motion.current = null;
      animation.tracks.forEach((track) => track.cancel());
      if (animation.hidden) source?.hide(false);
      modal.close();
    };
  }, [source, reducedMotion, suspended]);

  useLayoutEffect(() => {
    const state = motion.current;
    const panel = composition.current;
    const shade = backdrop.current;
    if (!closing || !state || !panel || !shade || state.closed) return;
    state.closed = true;
    const finish = () => {
      if (motion.current !== state) return;
      if (state.hidden) source?.hide(false);
      dialog.current?.close();
      callbacks.current.onExited();
    };
    const current = source?.measure();
    const destination = state.destination && stage.current
      ? bookPosition(stage.current)
      : state.destination;
    const travel = state.tracks[0];
    const visual = bookObject.current;
    if (current && destination && visual && travel?.effect instanceof KeyframeEffect) {
      const position = Math.min(travelEnd, Math.max(0, Number(travel.currentTime) / duration));
      const start = flightTransform(current, destination, source?.angle);
      // Keep the sampled pose on interruption, with the first keyframe retargeted to the live slot.
      const samples: Keyframe[] = [{ transform: start, offset: 0, easing: easeOut }];
      if (position > 0 && position < travelEnd) {
        samples.push({ transform: getComputedStyle(visual).transform, offset: position });
      }
      samples.push({ transform: rested, offset: travelEnd }, { transform: rested, offset: 1 });
      travel.effect.setKeyframes(samples);
      for (const track of state.tracks) {
        track.updatePlaybackRate(-1.04);
        track.play();
      }
      void Promise.all(state.tracks.map((track) => track.finished)).then(finish, () => {});
      return;
    }
    const fades = [panel, shade].map((node) => node.animate(
      [{ opacity: getComputedStyle(node).opacity }, { opacity: 0 }],
      { duration: reducedMotion ? 120 : 220, fill: 'forwards', easing: 'ease-out' },
    ));
    state.tracks.push(...fades);
    void Promise.all(fades.map((fade) => fade.finished)).then(finish, () => {});
  }, [closing, reducedMotion, source]);

  return (
    <dialog
      ref={dialog}
      className="voluma-preview-dialog folio-ui"
      aria-labelledby={`voluma-preview-title-${book.id}`}
      data-rested={ready && !closing ? '' : undefined}
      data-lenis-prevent
      onKeyDown={containPreviewFocus}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div className="voluma-preview-backdrop" ref={backdrop} aria-hidden="true" onClick={onClose} />
      <div className="voluma-preview-layout" ref={composition} inert={closing}>
        <div className="voluma-preview-book-stage" ref={stage}>
          <div className="voluma-preview-book" ref={bookObject}>
            <div className="voluma-preview-paper">
              <div className="voluma-preview-excerpt" ref={excerptRef}>
                {excerpt ? (
                  <blockquote><p>{excerpt}</p></blockquote>
                ) : isQuoteLoading ? (
                  <div className="voluma-preview-excerpt-skel" role="status" aria-label="Loading excerpt">
                    <div className="voluma-skeleton" style={{ width: '100%' }} />
                    <div className="voluma-skeleton" style={{ width: '92%' }} />
                    <div className="voluma-skeleton" style={{ width: '64%' }} />
                  </div>
                ) : fallbackExcerpt ? (
                  <p className="voluma-preview-summary">{fallbackExcerpt}</p>
                ) : null}
              </div>
            </div>
            <div className="voluma-preview-cover" ref={cover} aria-hidden="true">
              <div className="voluma-preview-cover-front">
                <EditorialCover book={book} compact />
                {imageUrl && !imageFailed && (
                  <img src={imageUrl} alt="" draggable={false}
                    crossOrigin={crossOrigin} onError={() => setImageFailed(true)} />
                )}
              </div>
              <div className="voluma-preview-cover-lining">
                <div className="voluma-preview-bookplate">
                  <EditorialCover book={book} compact />
                  {imageUrl && !imageFailed && <img src={imageUrl} crossOrigin={crossOrigin} alt="" draggable={false} />}
                </div>
              </div>
            </div>
          </div>
        </div>
        <section ref={details} className="voluma-preview-details">
          <h2 id={`voluma-preview-title-${book.id}`}>{book.title}</h2>
          <p className="voluma-preview-author">{author || 'Not available'}</p>
          <dl>
            <div><dt>Total pages</dt><dd>{pageCount && pageCount > 0 ? pageCount.toLocaleString() : 'Not available'}</dd></div>
            <div><dt>Publication date</dt><dd>{publicationYear < 0 ? `${-publicationYear} BCE` : publicationYear || 'Not available'}</dd></div>
          </dl>
          <div className="voluma-preview-actions">
            <button type="button" className="button ink-button" disabled={supports3D === false} onClick={() => {
              if (supportsPreview3D()) onRead('3d', loaded);
              else setSupports3D(false);
            }}>
              <Box size={17} /> 3D Book Mode{supports3D === false && <small>Unavailable on this device</small>}
            </button>
            <button type="button" className={supports3D === false ? 'button ink-button' : 'button outline'} onClick={() => onRead('2d', loaded)}>
              <BookOpen size={17} /> 2D Reader
            </button>
            <button type="button" className="button outline" aria-pressed={saved} onClick={onSave}>
              <Bookmark size={17} fill={saved ? 'currentColor' : 'none'} /> {saved ? 'Saved Book' : 'Save Book'}
            </button>
          </div>
        </section>
      </div>
      <button className="voluma-preview-close icon-button" aria-label="Close preview" type="button" autoFocus onClick={onClose}>
        <X size={20} />
      </button>
    </dialog>
  );
}
