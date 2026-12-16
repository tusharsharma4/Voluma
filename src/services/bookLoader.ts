import { OL_BOOK_ID_OFFSET, type BookEntry, type BookPage, type LoadedBook } from '../types/book';
import { createEditorialPlateDataUrl } from '../utils/editorialPlates';
import { validateUploadedBookFile } from '../utils/fileValidation';
import { createLocalBookId, getUploadedBookData } from '../utils/uploadedBooksStorage';
import { fetchArchiveBookById } from './gutendexCatalog';

function cleanInternetArchiveText(rawText: string): string {
  return rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\f+/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

const TARGET_WORDS_PER_PAGE = 220;
const MIN_WORDS_PER_PAGE = 185;
const MAX_WORDS_PER_PAGE = 245;

const MAX_CACHED_BOOKS = 6;
const activeBooks = new WeakMap<LoadedBook, number>();
const queuedDisposals = new WeakSet<LoadedBook>();
const bookCache = new Map<number, LoadedBook>();
const inFlightLoads = new Map<number, Promise<LoadedBook>>();

const CHAPTER_HEADING_PATTERN =
  /^(?:(?:CHAPTER|BOOK|PART|ACT|SCENE|LETTER|CANTO|SECTION|VOLUME|PROLOGUE|EPILOGUE|INTRODUCTION|PREFACE)\b[^\n]{0,70}|[IVXLCDM]{1,7}\.?)$/i;

const ALLOWED_IMAGE_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|archive\.org)$/i;

const ILLUSTRATION_MARKER_PATTERN = /\[\s*Illustrations?(?:\s*:[^\]]*)?\s*\]/gi;

export type ParsedBlock =
  | { type: 'text'; text: string; isHeading?: boolean }
  | { type: 'illustration'; url: string; caption?: string };

function disposeInactiveBook(loaded: LoadedBook) {
  if (!loaded.pdfDocument || queuedDisposals.has(loaded)) return;
  queuedDisposals.add(loaded);
  // Give a reader or preview mounting in the same update time to retain the PDF.
  setTimeout(() => {
    queuedDisposals.delete(loaded);
    if (!activeBooks.has(loaded) && bookCache.get(loaded.bookId) !== loaded) {
      void loaded.pdfDocument?.loadingTask.destroy().catch(() => {});
    }
  }, 0);
}

export function retainLoadedBook(loaded: LoadedBook | null | undefined): (() => void) | undefined {
  if (!loaded?.pdfDocument) return;
  activeBooks.set(loaded, (activeBooks.get(loaded) ?? 0) + 1);
  return () => {
    const count = activeBooks.get(loaded) ?? 1;
    if (count > 1) activeBooks.set(loaded, count - 1);
    else {
      activeBooks.delete(loaded);
      disposeInactiveBook(loaded);
    }
  };
}

export function getCachedBook(bookId: number): LoadedBook | undefined {
  const cached = bookCache.get(bookId);
  if (cached) {
    bookCache.delete(bookId);
    bookCache.set(bookId, cached);
  }
  return cached;
}

export function setCachedBook(bookId: number, loaded: LoadedBook): void {
  const previous = bookCache.get(bookId);
  bookCache.delete(bookId);
  bookCache.set(bookId, loaded);
  if (previous && previous !== loaded) disposeInactiveBook(previous);
  if (bookCache.size > MAX_CACHED_BOOKS) {
    const oldestId = bookCache.keys().next().value;
    if (oldestId !== undefined) {
      const oldest = bookCache.get(oldestId)!;
      bookCache.delete(oldestId);
      disposeInactiveBook(oldest);
    }
  }
}

export function deleteCachedBook(bookId: number): void {
  const previous = bookCache.get(bookId);
  bookCache.delete(bookId);
  inFlightLoads.delete(bookId);
  if (previous) disposeInactiveBook(previous);
}

export function stripGutenbergBoilerplate(rawText: string): string {
  let text = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  const startPatterns = [
    /\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*{3}/i,
    /\*END\*THE SMALL PRINT! FOR PUBLIC DOMAIN ETEXTS[^\n]*\*/i,
    /START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*/i,
  ];

  for (const pattern of startPatterns) {
    const match = pattern.exec(text);
    if (match) {
      text = text.slice(match.index + match[0].length);
      break;
    }
  }

  const endPatterns = [
    /\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*{3}/i,
    /End of (?:the )?Project Gutenberg(?:'s)? E(?:Book|Text)[^\n]*/i,
    /\*{3}\s*END OF THE PROJECT GUTENBERG/i,
  ];

  for (const pattern of endPatterns) {
    const match = pattern.exec(text);
    if (match) {
      text = text.slice(0, match.index);
      break;
    }
  }

  const lines = text.split('\n');
  let startLineIdx = 0;
  for (let i = 0; i < Math.min(lines.length, 45); i++) {
    const trimmed = lines[i]?.trim() ?? '';
    if (
      /^Produced by\b/i.test(trimmed) ||
      /^Transcriber'?s Note/i.test(trimmed) ||
      /^Updated editions will replace/i.test(trimmed) ||
      /^This eBook is for the use/i.test(trimmed)
    ) {
      let j = i;
      while (j < lines.length && (lines[j]?.trim() ?? '') !== '') {
        j++;
      }
      startLineIdx = j + 1;
    }
  }
  if (startLineIdx > 0 && startLineIdx < lines.length - 10) {
    text = lines.slice(startLineIdx).join('\n');
  }

  const rawBlocks = text.split(/\n\s*\n+/);
  const normalizedBlocks: string[] = [];

  for (const block of rawBlocks) {
    const blockLines = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (blockLines.length === 0) continue;

    if (blockLines.length === 1) {
      normalizedBlocks.push(blockLines[0] ?? '');
      continue;
    }

    if (CHAPTER_HEADING_PATTERN.test(blockLines[0] ?? '')) {
      normalizedBlocks.push(blockLines[0] ?? '');
      const rest = blockLines.slice(1).join(' ').replace(/\s+/g, ' ').trim();
      if (rest) normalizedBlocks.push(rest);
      continue;
    }

    const joined = blockLines
      .join(' ')
      .replace(ILLUSTRATION_MARKER_PATTERN, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (joined) {
      normalizedBlocks.push(joined);
    }
  }

  return normalizedBlocks.join('\n\n').trim();
}

function cleanInlineText(raw: string): string {
  return raw
    .replace(ILLUSTRATION_MARKER_PATTERN, ' ')
    .replace(/\[\s*Pg\s+\d+\s*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCaption(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/^\s*\[?\s*Illustrations?(?:\s*:\s*)?/i, '')
    .replace(/\]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !cleaned ||
    cleaned.length < 3 ||
    /^(?:illustration|image|figure|cover|plate|frontispiece|title\s*page|[\w-]+\.(?:jpe?g|png|gif|webp))$/i.test(
      cleaned
    )
  ) {
    return undefined;
  }
  return cleaned.length > 180 ? `${cleaned.slice(0, 177).trim()}…` : cleaned;
}

function resolveIllustrationUrl(img: HTMLImageElement, baseUrl: string): string | null {
  const rawSrc = img.getAttribute('src')?.trim();
  if (!rawSrc || rawSrc.startsWith('data:')) return null;

  const classAttr = `${img.className || ''} ${img.parentElement?.className || ''}`;
  if (/\bdropcap\b/i.test(classAttr)) return null;

  const wAttr = Number(img.getAttribute('width'));
  const hAttr = Number(img.getAttribute('height'));
  if ((Number.isFinite(wAttr) && wAttr > 0 && wAttr < 40) || (Number.isFinite(hAttr) && hAttr > 0 && hAttr < 30)) {
    return null;
  }

  try {
    const resolved = new URL(rawSrc, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    if (!ALLOWED_IMAGE_HOST_PATTERN.test(resolved.hostname)) return null;

    const fileName = resolved.pathname.split('/').pop()?.toLowerCase() ?? '';
    if (!/\.(?:jpe?g|png|gif|webp)$/i.test(fileName)) return null;
    if (/\b(?:spacer|pixel|blank|dot|bullet|dropcap|pg-logo|logo|gutenberg)\b/i.test(fileName)) {
      return null;
    }

    return `/api/gutenberg?url=${encodeURIComponent(resolved.toString())}`;
  } catch {
    return null;
  }
}

function stripBoilersFromBlocks(blocks: ParsedBlock[]): ParsedBlock[] {
  let startIndex = 0;
  let endIndex = blocks.length;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b?.type !== 'text') continue;
    if (
      /\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i.test(b.text) ||
      /^\*END\*THE SMALL PRINT!/i.test(b.text)
    ) {
      startIndex = i + 1;
    }
    if (
      i > startIndex &&
      (/\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i.test(b.text) ||
        /^End of (?:the )?Project Gutenberg(?:'s)? E(?:Book|Text)/i.test(b.text))
    ) {
      endIndex = i;
      break;
    }
  }

  let sliced = blocks.slice(startIndex, endIndex);

  while (sliced.length > 0 && sliced[0]?.type === 'text') {
    const head = sliced[0].text;
    if (
      /^(?:Produced by|Transcriber'?s Note|Updated editions will replace|This eBook is for the use|E-text prepared by|Note: Project Gutenberg)/i.test(
        head
      )
    ) {
      sliced = sliced.slice(1);
    } else {
      break;
    }
  }

  // Drop trailing Gutenberg boilerplate / license paragraphs if present
  while (sliced.length > 0) {
    const tail = sliced[sliced.length - 1];
    if (
      tail?.type === 'text' &&
      /^(?:End of Project Gutenberg|Updated editions will replace|Section \d+\.\s+General Terms)/i.test(
        tail.text
      )
    ) {
      sliced = sliced.slice(0, -1);
    } else {
      break;
    }
  }

  return sliced;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NAV', 'HEAD', 'NOSCRIPT', 'SVG']);
const BLOCK_CHILD_SELECTOR =
  'div, p, h1, h2, h3, h4, h5, h6, figure, blockquote, pre, table, ul, ol, section, article';

export function parseHtmlToBlocks(html: string, baseUrl: string): ParsedBlock[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  doc
    .querySelectorAll(
      'script, style, nav, head, noscript, .pg-boilerplate, #pg-header, #pg-footer, .pagenum'
    )
    .forEach((el) => el.remove());

  const blocks: ParsedBlock[] = [];
  const emittedImages = new WeakSet<HTMLImageElement>();

  const pushImg = (img: HTMLImageElement, captionOverride?: string) => {
    if (emittedImages.has(img)) return;
    emittedImages.add(img);
    const url = resolveIllustrationUrl(img, baseUrl);
    if (!url) return;
    const caption = captionOverride ?? cleanCaption(img.getAttribute('alt') || img.getAttribute('title'));
    blocks.push({ type: 'illustration', url, caption });
  };

  const extractCleanElementText = (el: Element): string => {
    const clone = el.cloneNode(true) as Element;
    clone.querySelectorAll('.caption, .figcaption, figcaption').forEach((c) => c.remove());
    return cleanInlineText(clone.textContent ?? '');
  };

  const walk = (el: Element) => {
    if (SKIP_TAGS.has(el.tagName)) return;
    const idAndClass = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
    if (/\b(?:pg-boilerplate|pg-header|pg-footer|toc)\b/i.test(idAndClass) && el.tagName !== 'BODY') {
      // Only skip explicit boilerplate sections; keep TOC only if short or skip pg-* noise
      if (/\b(?:pg-boilerplate|pg-header|pg-footer)\b/i.test(idAndClass)) return;
    }

    if (el.tagName === 'IMG') {
      pushImg(el as HTMLImageElement);
      return;
    }

    if (
      el.tagName === 'FIGURE' ||
      /\b(?:fig(?:center|left|right|ure)?|illustration|plate)\b/i.test(idAndClass)
    ) {
      const imgs = Array.from(el.querySelectorAll('img'));
      if (imgs.length > 0) {
        const captionEl = el.querySelector('figcaption, .caption, .figcaption');
        const rawCaption = captionEl?.textContent ?? extractCleanElementText(el);
        const caption = cleanCaption(rawCaption);
        for (const img of imgs) {
          pushImg(img, caption);
        }
        return;
      }
    }

    if (/^H[1-6]$/.test(el.tagName)) {
      const imgs = Array.from(el.querySelectorAll('img'));
      for (const img of imgs) pushImg(img);
      const text = cleanInlineText(el.textContent ?? '');
      if (text) {
        blocks.push({
          type: 'text',
          text,
          isHeading: el.tagName !== 'H6' && text.length < 95,
        });
      }
      return;
    }

    if (el.tagName === 'P' || el.tagName === 'BLOCKQUOTE' || el.tagName === 'PRE' || el.tagName === 'LI') {
      const imgs = Array.from(el.querySelectorAll('img'));
      for (const img of imgs) pushImg(img);
      const text = extractCleanElementText(el);
      if (text) {
        blocks.push({ type: 'text', text });
      }
      return;
    }

    if (el.tagName === 'DIV' || el.tagName === 'SECTION' || el.tagName === 'ARTICLE') {
      if (!el.querySelector(BLOCK_CHILD_SELECTOR)) {
        const imgs = Array.from(el.querySelectorAll('img'));
        for (const img of imgs) pushImg(img);
        const text = extractCleanElementText(el);
        if (text) {
          blocks.push({ type: 'text', text });
        }
        return;
      }
    }

    for (const child of Array.from(el.children)) {
      walk(child);
    }
  };

  if (doc.body) {
    walk(doc.body);
  }

  return stripBoilersFromBlocks(blocks);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function splitOversizedParagraph(paragraph: string, maxWords: number): string[] {
  const words = paragraph.split(/\s+/);
  if (words.length <= maxWords) return [paragraph];

  const sentences = paragraph.match(/[^.!?]+(?:[.!?]+["'”’)]*)?(?:\s+|$)/g);
  if (!sentences || sentences.length <= 1) {
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += TARGET_WORDS_PER_PAGE) {
      chunks.push(words.slice(i, i + TARGET_WORDS_PER_PAGE).join(' '));
    }
    return chunks;
  }

  const chunks: string[] = [];
  let current = '';
  let currentWords = 0;

  for (const sentence of sentences) {
    const cleanSentence = sentence.trim();
    if (!cleanSentence) continue;
    const sentenceWords = countWords(cleanSentence);

    if (currentWords > 0 && currentWords + sentenceWords > maxWords) {
      chunks.push(current.trim());
      current = cleanSentence;
      currentWords = sentenceWords;
    } else {
      current = current ? `${current} ${cleanSentence}` : cleanSentence;
      currentWords += sentenceWords;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
}

type PaginatableBook = Pick<
  BookEntry,
  'id' | 'title' | 'author' | 'genre' | 'year' | 'summary'
> & {
  coverUrl?: string;
};

function injectEditorialPlatesIfMissing(
  pages: BookPage[],
  book: PaginatableBook
): BookPage[] {
  if (pages.some((p) => Boolean(p.illustrationUrl))) {
    return pages;
  }

  const bodyStartIdx = pages.findIndex((p) => p.kind === 'body');
  if (bodyStartIdx === -1) return pages;

  const colophonIdx = pages.findIndex((p) => p.kind === 'colophon');
  const bodyEndExclusive = colophonIdx === -1 ? pages.length : colophonIdx;
  const bodyCount = bodyEndExclusive - bodyStartIdx;
  if (bodyCount <= 0) return pages;

  const frontispieceUrl =
    book.coverUrl && book.coverUrl.trim().length > 0
      ? book.coverUrl.startsWith('http')
        ? `/api/gutenberg?url=${encodeURIComponent(book.coverUrl)}`
        : book.coverUrl
      : createEditorialPlateDataUrl({
          genre: book.genre,
          plateIndex: 0,
          contextHint: `${book.title} ${book.summary}`,
        });

  const result: BookPage[] = [];
  for (let i = 0; i < bodyStartIdx; i++) {
    result.push(pages[i]!);
  }

  // Page 2 (left side of Spread 1): full-page Frontispiece plate facing Chapter 1
  result.push({
    pageNumber: 0,
    kind: 'body',
    chapterTitle: 'Frontispiece',
    text: `Frontispiece — ${book.title}`,
    illustrationUrl: frontispieceUrl,
    illustrationCaption: `Frontispiece — ${book.title}`,
  });

  // Determine chapter plate insertion indices evenly spaced through body pages
  const desiredInteriorPlates =
    bodyCount >= 90 ? 4 : bodyCount >= 45 ? 3 : bodyCount >= 18 ? 2 : bodyCount >= 6 ? 1 : 0;

  const insertBeforeBodyOffset = new Map<number, number>();
  if (desiredInteriorPlates > 0) {
    for (let k = 1; k <= desiredInteriorPlates; k++) {
      const idealOffset = Math.round((bodyCount * k) / (desiredInteriorPlates + 1));
      let chosenOffset = Math.max(2, Math.min(bodyCount - 1, idealOffset));

      // Prefer snapping to the start of a nearby chapter within +-5 pages
      for (let delta = 0; delta <= 5; delta++) {
        for (const candidate of [idealOffset - delta, idealOffset + delta]) {
          if (candidate < 2 || candidate >= bodyCount) continue;
          const prevPage = pages[bodyStartIdx + candidate - 1];
          const currPage = pages[bodyStartIdx + candidate];
          if (
            currPage?.chapterTitle &&
            currPage.chapterTitle !== prevPage?.chapterTitle &&
            !insertBeforeBodyOffset.has(candidate)
          ) {
            chosenOffset = candidate;
            delta = 99;
            break;
          }
        }
      }

      if (!insertBeforeBodyOffset.has(chosenOffset)) {
        insertBeforeBodyOffset.set(chosenOffset, k);
      }
    }
  }

  for (let offset = 0; offset < bodyCount; offset++) {
    const page = pages[bodyStartIdx + offset]!;
    const plateOrdinal = insertBeforeBodyOffset.get(offset);
    if (plateOrdinal !== undefined) {
      const contextHint = `${book.title} ${page.chapterTitle ?? ''} ${page.text.slice(0, 220)}`;
      const caption = page.chapterTitle && page.chapterTitle !== 'Text'
        ? page.chapterTitle
        : `${book.title} — Plate ${plateOrdinal}`;
      result.push({
        pageNumber: 0,
        kind: 'body',
        chapterTitle: page.chapterTitle ?? 'Illustration',
        text: caption,
        illustrationUrl: createEditorialPlateDataUrl({
          genre: book.genre,
          plateIndex: plateOrdinal,
          contextHint,
        }),
        illustrationCaption: caption,
      });
    }
    result.push(page);
  }

  for (let i = bodyEndExclusive; i < pages.length; i++) {
    result.push(pages[i]!);
  }

  return result.map((p, idx) => ({
    ...p,
    pageNumber: idx + 1,
  }));
}

export function paginateBlocks(
  blocks: readonly ParsedBlock[],
  book: PaginatableBook
): BookPage[] {
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);
  const pages: BookPage[] = [
    {
      pageNumber: 1,
      kind: 'cover-page',
      chapterTitle: 'Title Page',
      text: `${book.title}\nby ${book.author}\n\n${book.genre} • ${yearLabel}\n\n${book.summary}`,
    },
  ];

  const hasNonCoverIllustration = blocks.some(
    (b) =>
      b.type === 'illustration' &&
      !/(?:%2F|\/)cover\.(?:jpe?g|png|gif|webp)$/i.test(b.url)
  );

  const expandedBlocks: ParsedBlock[] = [];
  let seenChapterOrBody = false;

  for (const block of blocks) {
    if (block.type === 'illustration') {
      // Skip redundant cover image before body text starts only if interior plates exist
      if (
        hasNonCoverIllustration &&
        !seenChapterOrBody &&
        /(?:%2F|\/)cover\.(?:jpe?g|png|gif|webp)$/i.test(block.url)
      ) {
        continue;
      }
      expandedBlocks.push(block);
      continue;
    }

    const clean = block.text.trim();
    if (!clean) continue;

    // Skip duplicate book title heading right at top of body HTML
    if (
      !seenChapterOrBody &&
      block.isHeading &&
      clean.toLowerCase() === book.title.toLowerCase()
    ) {
      continue;
    }

    seenChapterOrBody = true;

    if (countWords(clean) > MAX_WORDS_PER_PAGE) {
      for (const chunk of splitOversizedParagraph(clean, TARGET_WORDS_PER_PAGE)) {
        expandedBlocks.push({ type: 'text', text: chunk });
      }
    } else {
      expandedBlocks.push({
        type: 'text',
        text: clean,
        isHeading: block.isHeading,
      });
    }
  }

  let currentBlocks: string[] = [];
  let currentWordCount = 0;
  let activeChapter: string | undefined;
  let pageHeading: string | undefined;

  const flushPage = () => {
    if (currentBlocks.length === 0) return;
    pages.push({
      pageNumber: pages.length + 1,
      kind: 'body',
      chapterTitle: pageHeading ?? activeChapter,
      text: currentBlocks.join('\n\n'),
    });
    currentBlocks = [];
    currentWordCount = 0;
    pageHeading = undefined;
  };

  for (const block of expandedBlocks) {
    if (block.type === 'illustration') {
      if (currentWordCount >= 35) {
        flushPage();
      }
      pages.push({
        pageNumber: pages.length + 1,
        kind: 'body',
        chapterTitle: activeChapter ?? 'Illustration',
        text: block.caption ?? '',
        illustrationUrl: block.url,
        illustrationCaption: block.caption,
      });
      continue;
    }

    const para = block.text;
    const isHeading =
      para.length < 85 && (CHAPTER_HEADING_PATTERN.test(para) || Boolean(block.isHeading));
    if (isHeading) {
      if (currentWordCount >= 100) {
        flushPage();
      }
      activeChapter = para.replace(/\s+/g, ' ').trim();
      pageHeading = activeChapter;
      continue;
    }

    const paraWords = countWords(para);
    if (
      currentWordCount > 0 &&
      (currentWordCount + paraWords > MAX_WORDS_PER_PAGE ||
        (currentWordCount >= MIN_WORDS_PER_PAGE &&
          Math.abs(TARGET_WORDS_PER_PAGE - (currentWordCount + paraWords)) >
            Math.abs(TARGET_WORDS_PER_PAGE - currentWordCount)))
    ) {
      flushPage();
    }

    currentBlocks.push(para);
    currentWordCount += paraWords;
  }

  flushPage();

  if (pages.length === 1) {
    pages.push({
      pageNumber: 2,
      kind: 'body',
      chapterTitle: 'Text',
      text: book.summary,
    });
  }

  pages.push({
    pageNumber: pages.length + 1,
    kind: 'colophon',
    chapterTitle: 'Colophon',
    text: `Finis\n\n${book.title}\n${book.author}`,
  });

  return injectEditorialPlatesIfMissing(pages, book);
}

export function paginateText(
  cleanText: string,
  book: PaginatableBook
): BookPage[] {
  const blocks: ParsedBlock[] = cleanText
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((text) => ({ type: 'text', text }));

  return paginateBlocks(blocks, book);
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export function loadTxtFromContent(rawText: string, book: BookEntry): LoadedBook {
  const cleanText = stripGutenbergBoilerplate(rawText);
  const pages = paginateText(cleanText || rawText, book);
  const totalWords = pages.reduce((sum, page) => sum + countWords(page.text), 0);

  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    pages,
    source: 'local',
    totalWords,
  };
}

async function resolveBook(book: BookEntry): Promise<LoadedBook> {
  if (book.contentUrl) {
    const looksLikePdf =
      book.contentType === 'pdf' || /\.pdf(?:$|\?)/i.test(book.contentUrl);

    // Prefer HTTP Range streaming via PDF.js so multi-hundred-page PDFs open on page 1
    // immediately without waiting for the entire document buffer to download.
    if (looksLikePdf) {
      try {
        const { loadPdfFromUrl } = await import('./pdfLoader');
        const streamedPdf = await loadPdfFromUrl(book.contentUrl, book);

        return streamedPdf;
      } catch {
        // Fall back to direct buffer fetch if CORS/Range headers prevent streaming
      }
    }

    const res = await fetchWithTimeout(book.contentUrl, 25000);
    if (!res.ok) {
      throw new Error(
        `Unable to load "${book.title}" (HTTP ${res.status}). Verify external PDF/text delivery settings.`
      );
    }

    const contentType = res.headers.get('Content-Type') ?? '';
    const isPdf = looksLikePdf || contentType.includes('application/pdf');

    if (isPdf) {
      const buffer = await res.arrayBuffer();
      const { loadPdfFromBuffer } = await import('./pdfLoader');
      const loadedPdf = await loadPdfFromBuffer(buffer, book);

      return loadedPdf;
    }

    const isEpub =
      book.contentType === 'epub' ||
      /\.epub(?:$|\?)/i.test(book.contentUrl) ||
      contentType.includes('application/epub+zip');

    if (isEpub) {
      const buffer = await res.arrayBuffer();
      const { loadEpubFromBuffer } = await import('./epubLoader');
      const loadedEpub = await loadEpubFromBuffer(buffer, book);

      return loadedEpub;
    }

    const rawText = await res.text();
    if (!rawText.trim()) {
      throw new Error(`Received empty text content for "${book.title}".`);
    }
    const loadedTxt = loadTxtFromContent(rawText, book);

    return loadedTxt;
  }

  if (book.id < 0) {
    const stored = await getUploadedBookData(book.id);
    if (!stored) {
      throw new Error(`"${book.title}" is no longer saved in this browser's local storage.`);
    }

    let loaded: LoadedBook;
    if (stored.kind === 'pdf' && stored.pdfData) {
      const { loadPdfFromBuffer } = await import('./pdfLoader');
      loaded = await loadPdfFromBuffer(stored.pdfData, stored.book);
    } else if (stored.kind === 'txt' && typeof stored.txtContent === 'string') {
      loaded = loadTxtFromContent(stored.txtContent, stored.book);
    } else {
      throw new Error(`Saved data for "${book.title}" is incomplete or corrupted.`);
    }

    return loaded;
  }

  // Handle Open Library / Internet Archive Open-Access books (ebook_access:public)
  if (book.iaId || (book.iaIds && book.iaIds.length > 0) || book.id >= OL_BOOK_ID_OFFSET) {
    let resolvedIaIds: string[] =
      book.iaIds && book.iaIds.length > 0
        ? [...book.iaIds]
        : book.iaId
          ? [book.iaId]
          : [];
    if (resolvedIaIds.length === 0 && book.id >= OL_BOOK_ID_OFFSET) {
      const meta = await fetchArchiveBookById(book.id);
      if (meta?.iaIds && meta.iaIds.length > 0) {
        resolvedIaIds = [...meta.iaIds];
      } else if (meta?.iaId) {
        resolvedIaIds = [meta.iaId];
      }
    }

    if (resolvedIaIds.length > 0) {
      const params = new URLSearchParams({
        iaIds: resolvedIaIds.slice(0, 5).join(','),
        title: book.title,
        author: book.author,
      });
      const iaRes = await fetchWithTimeout(`/api/gutenberg?${params.toString()}`, 22000);
      if (iaRes.ok) {
        const formatHeader = iaRes.headers.get('X-Voluma-Format');
        const contentType = iaRes.headers.get('Content-Type') ?? '';
        if (formatHeader === 'pdf' || contentType.includes('application/pdf')) {
          const buffer = await iaRes.arrayBuffer();
          const { loadPdfFromBuffer } = await import('./pdfLoader');
          const loadedPdf = await loadPdfFromBuffer(buffer, book);

          return loadedPdf;
        }

        const rawText = await iaRes.text();
        const cleaned = cleanInternetArchiveText(rawText);
        if (cleaned.length >= 250) {
          const pages = paginateText(cleaned, book);
          const totalWords = pages.reduce((sum, page) => sum + countWords(page.text), 0);
          const loaded: LoadedBook = {
            bookId: book.id,
            title: book.title,
            author: book.author,
            pages,
            source: 'openlibrary',
            totalWords,
          };

          return loaded;
        }
      }
    }

    throw new Error(
      `No readable open-access full text could be extracted for "${book.title}".`
    );
  }

  try {
    // The proxy can spend just over 20 seconds trying its mirrors and metadata fallback.
    const response = await fetchWithTimeout(`/api/gutenberg?bookId=${book.id}`, 25000);
    if (response.ok) {
      const raw = await response.text();
      const formatHeader = response.headers.get('X-Voluma-Format');
      const baseUrlHeader = response.headers.get('X-Voluma-Base-Url');
      const contentType = response.headers.get('Content-Type') ?? '';
      const isHtml = formatHeader === 'html' || contentType.includes('text/html');

      if (!isHtml && /^\s*<!doctype\s+html/i.test(raw) && !raw.includes('Gutenberg')) {
        throw new Error('Unexpected HTML error page from text archive');
      }

      let pages: BookPage[] | null = null;
      if (isHtml) {
        const baseUrl =
          baseUrlHeader || `https://www.gutenberg.org/cache/epub/${book.id}/pg${book.id}-images.html`;
        const blocks = parseHtmlToBlocks(raw, baseUrl);
        const textLen = blocks.reduce(
          (sum, b) => sum + (b.type === 'text' ? b.text.length : 0),
          0
        );
        if (textLen >= 300) {
          pages = paginateBlocks(blocks, book);
        } else {
          const doc = new DOMParser().parseFromString(raw, 'text/html');
          doc.querySelectorAll('script, style, nav, head').forEach((el) => el.remove());
          const cleaned = stripGutenbergBoilerplate(doc.body?.textContent ?? '');
          if (cleaned.length >= 300) {
            pages = paginateText(cleaned, book);
          }
        }
      } else {
        const cleaned = stripGutenbergBoilerplate(raw);
        if (cleaned.length >= 300) {
          pages = paginateText(cleaned, book);
        }
      }

      if (pages) {
        const totalWords = pages.reduce((sum, page) => sum + countWords(page.text), 0);
        const loaded: LoadedBook = {
          bookId: book.id,
          title: book.title,
          author: book.author,
          pages,
          source: 'gutendex',
          totalWords,
        };

        return loaded;
      }
    }
  } catch {
    // Fall through to user-friendly error below
  }

  throw new Error(
    `Unable to reach the remote text archive for "${book.title}". Please check your connection and retry.`
  );
}

export async function loadBookPages(book: BookEntry, signal?: AbortSignal): Promise<LoadedBook> {
  const cached = getCachedBook(book.id);
  if (cached) {
    return cached;
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let sharedPromise = inFlightLoads.get(book.id);
  if (!sharedPromise) {
    const load = resolveBook(book).then((loaded) => {
      if (inFlightLoads.get(book.id) !== load) {
        disposeInactiveBook(loaded);
        throw new DOMException('Book load was cancelled', 'AbortError');
      }
      setCachedBook(book.id, loaded);
      return loaded;
    }).finally(() => {
      if (inFlightLoads.get(book.id) === load) inFlightLoads.delete(book.id);
    });
    sharedPromise = load;
    inFlightLoads.set(book.id, sharedPromise);
  }

  return raceWithSignal(sharedPromise, signal);
}

export async function parseLocalTxtFile(
  file: File,
  metadata?: { title?: string; author?: string; accentColor?: string }
): Promise<{ book: BookEntry; loaded: LoadedBook; rawText: string }> {
  const verifiedKind = await validateUploadedBookFile(file);
  if (verifiedKind !== 'txt') {
    throw new Error('Expected a valid plain-text (.txt) file.');
  }
  const rawText = await file.text();
  const derivedTitle =
    metadata?.title?.trim() ||
    file.name.replace(/\.(txt|text)$/i, '').replace(/[_-]+/g, ' ').trim() ||
    'Untitled Manuscript';
  const derivedAuthor = metadata?.author?.trim() || 'Local Library Upload';
  const accentColor = metadata?.accentColor || '#C85A32';
  const localId = createLocalBookId();

  const book: BookEntry = {
    id: localId,
    title: derivedTitle,
    author: derivedAuthor,
    genre: 'Classics',
    year: new Date().getFullYear(),
    coverUrl: '',
    accentColor,
    summary: `Uploaded local manuscript (${file.name}), saved in your browser for 3D reading.`,
  };

  const loaded = loadTxtFromContent(rawText, book);

  return { book, loaded, rawText };
}
