import type { BookEntry, BookPage, LoadedBook } from '../types/book';
import { validateUploadedBookFile } from '../utils/fileValidation';

const TARGET_WORDS_PER_PAGE = 220;
const MIN_WORDS_PER_PAGE = 185;
const MAX_WORDS_PER_PAGE = 245;

const bookCache = new Map<number, LoadedBook>();

interface GutendexBookResponse {
  id: number;
  title: string;
  formats?: Record<string, string>;
}

const CHAPTER_HEADING_PATTERN =
  /^(?:(?:CHAPTER|BOOK|PART|ACT|SCENE|LETTER|CANTO|SECTION|VOLUME|PROLOGUE|EPILOGUE|INTRODUCTION|PREFACE)\b[^\n]{0,70}|[IVXLCDM]{1,7}\.?)$/i;

export function getCachedBook(bookId: number): LoadedBook | undefined {
  return bookCache.get(bookId);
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
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function selectPreferredFormat(formats: Record<string, string> | undefined): {
  url: string;
  isHtml: boolean;
} | null {
  if (!formats) return null;

  const textKeys = [
    'text/plain; charset=utf-8',
    'text/plain',
    'text/plain; charset=us-ascii',
    'text/plain; charset=iso-8859-1',
  ];

  for (const key of textKeys) {
    const candidate = formats[key];
    if (candidate && !candidate.endsWith('.zip')) {
      return { url: candidate, isHtml: false };
    }
  }

  for (const [mime, candidate] of Object.entries(formats)) {
    if (mime.startsWith('text/plain') && candidate && !candidate.endsWith('.zip')) {
      return { url: candidate, isHtml: false };
    }
  }

  const htmlCandidate =
    formats['text/html; charset=utf-8'] ??
    formats['text/html'] ??
    Object.entries(formats).find(
      ([mime, val]) => mime.startsWith('text/html') && val && !val.endsWith('.zip')
    )?.[1];

  if (htmlCandidate) {
    return { url: htmlCandidate, isHtml: true };
  }

  return null;
}

function buildOfficialMirrorUrls(bookId: number): Array<{ url: string; isHtml: boolean }> {
  const s = String(bookId);
  const dir = s.length === 1 ? `0/${s}` : `${s.slice(0, -1).split('').join('/')}/${s}`;
  const base = `https://www.mirrorservice.org/sites/ftp.ibiblio.org/pub/docs/books/gutenberg/${dir}`;

  return [
    { url: `${base}/${s}-0.txt`, isHtml: false },
    { url: `${base}/${s}.txt`, isHtml: false },
    { url: `${base}/${s}-8.txt`, isHtml: false },
  ];
}

function toProxyEndpoints(targetUrl: string): string[] {
  const endpoints: string[] = [];

  try {
    const parsed = new URL(targetUrl);
    if (parsed.hostname === 'www.gutenberg.org' || parsed.hostname === 'gutenberg.org') {
      endpoints.push(`/api/gutenberg${parsed.pathname}${parsed.search}`);
    }
  } catch {
    // Ignore malformed URL
  }

  endpoints.push(`/api/gutenberg?url=${encodeURIComponent(targetUrl)}`);
  endpoints.push(`https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`);
  return [...new Set(endpoints)];
}

async function fetchTextViaEndpoint(
  endpoint: string,
  isHtml: boolean,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(endpoint, 8000, signal);
    if (!response.ok) return null;

    const raw = await response.text();
    if (!raw || raw.trim().length < 300) return null;

    if (!isHtml && /^\s*<!doctype html/i.test(raw) && !raw.includes('Gutenberg')) {
      return null;
    }

    const cleaned = isHtml ? stripHtmlToText(raw) : stripGutenbergBoilerplate(raw);
    return cleaned.length >= 300 ? cleaned : null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
      throw err;
    }
    return null;
  }
}

export async function loadBookPages(book: BookEntry, signal?: AbortSignal): Promise<LoadedBook> {
  const cached = bookCache.get(book.id);
  if (cached) {
    return cached;
  }

  const mirrorCandidates = buildOfficialMirrorUrls(book.id);

  // 1. Try fast official Project Gutenberg ibiblio mirror via Vite proxy first
  for (const candidate of mirrorCandidates) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    for (const endpoint of toProxyEndpoints(candidate.url)) {
      const cleaned = await fetchTextViaEndpoint(endpoint, candidate.isHtml, signal);
      if (cleaned) {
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
  }

  // 2. Fallback to Gutendex API metadata + Gutenberg proxy
  const gutendexCandidates: Array<{ url: string; isHtml: boolean }> = [];
  try {
    const metaRes = await fetchWithTimeout(`https://gutendex.com/books/${book.id}`, 6500, signal);
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as GutendexBookResponse;
      const preferred = selectPreferredFormat(meta.formats);
      if (preferred) {
        gutendexCandidates.push(preferred);
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
      throw err;
    }
  }

  gutendexCandidates.push(
    { url: `https://www.gutenberg.org/cache/epub/${book.id}/pg${book.id}.txt`, isHtml: false },
    { url: `https://www.gutenberg.org/ebooks/${book.id}.txt.utf-8`, isHtml: false }
  );

  for (const candidate of gutendexCandidates) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    for (const endpoint of toProxyEndpoints(candidate.url)) {
      const cleaned = await fetchTextViaEndpoint(endpoint, candidate.isHtml, signal);
      if (cleaned) {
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
  }

  throw new Error(
    `Unable to reach the remote text archive for "${book.title}". Please check your connection and retry.`
  );
}

export async function parseLocalTxtFile(
  file: File,
  metadata?: { title?: string; author?: string; accentColor?: string }
): Promise<{ book: BookEntry; loaded: LoadedBook }> {
  const verifiedKind = await validateUploadedBookFile(file);
  if (verifiedKind !== 'txt') {
    throw new Error('Expected a valid plain-text (.txt) file.');
  }
  const rawText = await file.text();
  const cleanText = stripGutenbergBoilerplate(rawText);
  const derivedTitle =
    metadata?.title?.trim() ||
    file.name.replace(/\.(txt|text)$/i, '').replace(/[_-]+/g, ' ').trim() ||
    'Untitled Manuscript';
  const derivedAuthor = metadata?.author?.trim() || 'Local Library Upload';
  const accentColor = metadata?.accentColor || '#C85A32';
  const localId = -Math.abs(Date.now());

  const book: BookEntry = {
    id: localId,
    title: derivedTitle,
    author: derivedAuthor,
    genre: 'Classics',
    year: new Date().getFullYear(),
    coverUrl: '',
    accentColor,
    summary: `Uploaded local manuscript (${file.name}), formatted and paginated for the Voluma 3D reader.`,
  };

  const pages = paginateText(cleanText || rawText, book);
  const totalWords = pages.reduce((sum, page) => sum + countWords(page.text), 0);

  const loaded: LoadedBook = {
    bookId: localId,
    title: derivedTitle,
    author: derivedAuthor,
    pages,
    source: 'local',
    totalWords,
  };

  return { book, loaded };
}
