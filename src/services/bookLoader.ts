import type { BookEntry, BookPage, LoadedBook } from '../types/book';
import { validateUploadedBookFile } from '../utils/fileValidation';
import { createLocalBookId, getUploadedBookData } from '../utils/uploadedBooksStorage';

const TARGET_WORDS_PER_PAGE = 220;
const MIN_WORDS_PER_PAGE = 185;
const MAX_WORDS_PER_PAGE = 245;

const bookCache = new Map<number, LoadedBook>();
const inFlightLoads = new Map<number, Promise<LoadedBook>>();

const CHAPTER_HEADING_PATTERN =
  /^(?:(?:CHAPTER|BOOK|PART|ACT|SCENE|LETTER|CANTO|SECTION|VOLUME|PROLOGUE|EPILOGUE|INTRODUCTION|PREFACE)\b[^\n]{0,70}|[IVXLCDM]{1,7}\.?)$/i;

export function getCachedBook(bookId: number): LoadedBook | undefined {
  return bookCache.get(bookId);
}

export function setCachedBook(bookId: number, loaded: LoadedBook): void {
  bookCache.set(bookId, loaded);
}

export function deleteCachedBook(bookId: number): void {
  bookCache.delete(bookId);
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

    const joined = blockLines.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) {
      normalizedBlocks.push(joined);
    }
  }

  return normalizedBlocks.join('\n\n').trim();
}

function stripHtmlToText(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, head').forEach((el) => el.remove());
  const raw = doc.body?.textContent ?? '';
  return stripGutenbergBoilerplate(raw);
}

function countWords(text: string): number {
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

export function paginateText(
  cleanText: string,
  book: Pick<BookEntry, 'id' | 'title' | 'author' | 'genre' | 'year' | 'summary'>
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

  const rawParagraphs = cleanText
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const paragraphs: string[] = [];
  for (const para of rawParagraphs) {
    if (countWords(para) > MAX_WORDS_PER_PAGE) {
      paragraphs.push(...splitOversizedParagraph(para, TARGET_WORDS_PER_PAGE));
    } else {
      paragraphs.push(para);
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

  for (const para of paragraphs) {
    const isHeading = para.length < 85 && CHAPTER_HEADING_PATTERN.test(para);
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
      text: cleanText || book.summary,
    });
  }

  pages.push({
    pageNumber: pages.length + 1,
    kind: 'colophon',
    chapterTitle: 'Colophon',
    text: `Finis\n\n${book.title}\n${book.author}`,
  });

  return pages;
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

async function resolveAndCacheBook(book: BookEntry): Promise<LoadedBook> {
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

    bookCache.set(book.id, loaded);
    return loaded;
  }

  try {
    const response = await fetchWithTimeout(`/api/gutenberg?bookId=${book.id}`, 15000);
    if (response.ok) {
      const raw = await response.text();
      const formatHeader = response.headers.get('X-Voluma-Format');
      const contentType = response.headers.get('Content-Type') ?? '';
      const isHtml = formatHeader === 'html' || contentType.includes('text/html');

      if (!isHtml && /^\s*<!doctype\s+html/i.test(raw) && !raw.includes('Gutenberg')) {
        throw new Error('Unexpected HTML error page from text archive');
      }

      const cleaned = isHtml ? stripHtmlToText(raw) : stripGutenbergBoilerplate(raw);
      if (cleaned.length >= 300) {
        const pages = paginateText(cleaned, book);
        const totalWords = pages.reduce((sum, page) => sum + countWords(page.text), 0);
        const loaded: LoadedBook = {
          bookId: book.id,
          title: book.title,
          author: book.author,
          pages,
          source: 'gutendex',
          totalWords,
        };
        bookCache.set(book.id, loaded);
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
  const cached = bookCache.get(book.id);
  if (cached) {
    return cached;
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let sharedPromise = inFlightLoads.get(book.id);
  if (!sharedPromise) {
    sharedPromise = resolveAndCacheBook(book).finally(() => {
      inFlightLoads.delete(book.id);
    });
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
