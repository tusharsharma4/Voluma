import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|openlibrary\.org|archive\.org|gutendex\.com)$/i;

const MAX_RESPONSE_BYTES = 15 * 1024 * 1024; // 15 MB safety cap
const OL_BOOK_ID_OFFSET = 1_000_000_000;
const USER_AGENT = 'Voluma/1.0 (+https://volumalibrary.vercel.app; tusharsharmabs05@gmail.com)';
const CDN_CACHE_HEADER =
  'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400';
const SEARCH_CACHE_HEADER =
  'public, max-age=300, s-maxage=86400, stale-while-revalidate=3600';

const ALLOWED_CORS_ORIGIN =
  /^(?:https:\/\/volumalibrary\.vercel\.app|https:\/\/voluma-[a-z0-9-]+\.vercel\.app|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)$/i;

interface ResolvedBookPayload {
  buffer: Buffer;
  contentType: string;
  isHtml: boolean;
  resolvedUrl: string;
}

function setSecurityAndCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const origin = req.headers.origin;
  if (origin && ALLOWED_CORS_ORIGIN.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'X-Voluma-Format, X-Voluma-Base-Url');
}

function isHostAllowed(hostname: string): boolean {
  return ALLOWED_HOST_PATTERN.test(hostname);
}

const MAX_REDIRECT_HOPS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

class ProxyRequestError extends Error {
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }

  readonly status: number;
}

async function fetchAllowedUpstream(url: string, options: RequestInit): Promise<Response> {
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    if ((target.protocol !== 'https:' && target.protocol !== 'http:') ||
        target.username || target.password || !isHostAllowed(target.hostname)) {
      throw new ProxyRequestError('Host not permitted', 403);
    }
    const response = await fetch(target, { ...options, redirect: 'manual' });
    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    await response.body?.cancel();
    if (hop === MAX_REDIRECT_HOPS) throw new ProxyRequestError('Too many upstream redirects', 502);
    target = new URL(location, target);
  }
}

async function readUpstreamBody(response: Response): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new ProxyRequestError('Upstream resource too large', 413);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ProxyRequestError('Upstream resource too large', 413);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } finally {
    reader.releaseLock();
  }
}

function buildMirrorDir(bookId: number): string {
  const s = String(bookId);
  return s.length === 1 ? `0/${s}` : `${s.slice(0, -1).split('').join('/')}/${s}`;
}

async function fetchCandidate(
  url: string,
  isHtml: boolean,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<ResolvedBookPayload> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const upstream = await fetchAllowedUpstream(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });

    if (!upstream.ok) {
      await upstream.body?.cancel();
      throw new Error(`HTTP ${upstream.status}`);
    }

    const buffer = await readUpstreamBody(upstream);
    if (buffer.byteLength > MAX_RESPONSE_BYTES || buffer.byteLength < 300) {
      throw new Error('Invalid response size');
    }

    const contentType = upstream.headers.get('content-type') || 'text/plain; charset=utf-8';
    const sample = buffer.subarray(0, 1024).toString('utf8');
    if (isHtml) {
      if (/<title>\s*(?:404|error|not found)\b/i.test(sample)) {
        throw new Error('Unexpected HTML error page');
      }
    } else if (/^\s*<!doctype\s+html/i.test(sample) || /^\s*<html\b/i.test(sample)) {
      if (!sample.includes('Gutenberg')) {
        throw new Error('Unexpected HTML error page');
      }
    }

    return { buffer, contentType, isHtml, resolvedUrl: upstream.url };
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

async function raceCandidates(
  candidates: ReadonlyArray<{ url: string; isHtml: boolean }>,
  timeoutMs: number
): Promise<ResolvedBookPayload> {
  const groupController = new AbortController();
  try {
    const result = await Promise.any(
      candidates.map((c) => fetchCandidate(c.url, c.isHtml, timeoutMs, groupController.signal))
    );
    groupController.abort();
    return result;
  } catch (err) {
    groupController.abort();
    throw err;
  }
}

function selectGutendexFormat(
  formats: Record<string, string> | undefined
): { url: string; isHtml: boolean } | null {
  if (!formats) return null;

  // Prefer illustrated HTML editions so embedded plates/figures are preserved
  const htmlKeys = ['text/html; charset=utf-8', 'text/html'];
  for (const key of htmlKeys) {
    const val = formats[key];
    if (val && !val.endsWith('.zip')) return { url: val, isHtml: true };
  }
  for (const [mime, val] of Object.entries(formats)) {
    if (mime.startsWith('text/html') && val && !val.endsWith('.zip')) {
      return { url: val, isHtml: true };
    }
  }

  const preferredKeys = [
    'text/plain; charset=utf-8',
    'text/plain',
    'text/plain; charset=us-ascii',
    'text/plain; charset=iso-8859-1',
  ];
  for (const key of preferredKeys) {
    const val = formats[key];
    if (val && !val.endsWith('.zip')) return { url: val, isHtml: false };
  }
  for (const [mime, val] of Object.entries(formats)) {
    if (mime.startsWith('text/plain') && val && !val.endsWith('.zip')) {
      return { url: val, isHtml: false };
    }
  }
  return null;
}

async function resolveBookById(bookId: number): Promise<ResolvedBookPayload | null> {
  const s = String(bookId);
  const dir = buildMirrorDir(bookId);
  const mirrorBase = `https://www.mirrorservice.org/sites/ftp.ibiblio.org/pub/docs/books/gutenberg/${dir}`;
  const pglafBase = `https://gutenberg.pglaf.org/${dir}`;

  // Tier 1: Illustrated HTML editions raced concurrently (preserves original plates & figures)
  try {
    return await raceCandidates(
      [
        { url: `https://www.gutenberg.org/cache/epub/${s}/pg${s}-images.html`, isHtml: true },
        { url: `${mirrorBase}/${s}-h/${s}-h.htm`, isHtml: true },
        { url: `${mirrorBase}/${s}-h/${s}-h.html`, isHtml: true },
        { url: `https://www.gutenberg.org/files/${s}/${s}-h/${s}-h.htm`, isHtml: true },
        { url: `https://www.gutenberg.org/files/${s}/${s}-h/${s}-h.html`, isHtml: true },
        { url: `https://www.gutenberg.org/ebooks/${s}.html.images`, isHtml: true },
      ],
      8000
    );
  } catch {
    // Fall through to plain-text mirrors
  }

  // Tier 2: Fastest primary text mirrors raced concurrently
  try {
    return await raceCandidates(
      [
        { url: `${mirrorBase}/${s}-0.txt`, isHtml: false },
        { url: `https://www.gutenberg.org/cache/epub/${s}/pg${s}.txt`, isHtml: false },
        { url: `https://www.gutenberg.org/ebooks/${s}.txt.utf-8`, isHtml: false },
      ],
      4500
    );
  } catch {
    // Fall through to Tier 3
  }

  // Tier 3: Alternate filenames & PGLAF mirror
  try {
    return await raceCandidates(
      [
        { url: `${pglafBase}/${s}-h/${s}-h.htm`, isHtml: true },
        { url: `${mirrorBase}/${s}.txt`, isHtml: false },
        { url: `${mirrorBase}/${s}-8.txt`, isHtml: false },
        { url: `${pglafBase}/${s}-0.txt`, isHtml: false },
        { url: `${pglafBase}/${s}.txt`, isHtml: false },
      ],
      2800
    );
  } catch {
    // Fall through to Tier 4
  }

  // Tier 4: Gutendex metadata fallback
  const metaController = new AbortController();
  const metaTimer = setTimeout(() => metaController.abort(), 2000);
  try {
    const metaRes = await fetchAllowedUpstream(`https://gutendex.com/books/${s}`, {
      signal: metaController.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (metaRes.ok) {
      const meta = JSON.parse((await readUpstreamBody(metaRes)).toString('utf8')) as { formats?: Record<string, string> };
      const chosen = selectGutendexFormat(meta.formats);
      if (chosen) {
        return await fetchCandidate(chosen.url, chosen.isHtml, 3000);
      }
    }
  } catch {
    // All mirrors exhausted
  } finally {
    clearTimeout(metaTimer);
  }

  return null;
}

interface CatalogSearchBook {
  id: number;
  title: string;
  authors: Array<{ name: string; birth_year?: number | null; death_year?: number | null }>;
  subjects?: string[];
  bookshelves?: string[];
  summaries?: string[];
  formats?: Record<string, string>;
  archiveSource?: 'gutenberg' | 'openlibrary';
  openLibraryKey?: string;
  iaId?: string;
  iaIds?: string[];
  publicScan?: boolean;
  firstPublishYear?: number;
}

interface CatalogSearchResponse {
  count: number;
  nextPage: number | null;
  results: CatalogSearchBook[];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJsonWithTimeout<T>(url: string, budget: number | AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timer = typeof budget === 'number' ? setTimeout(() => controller.abort(), budget) : undefined;
  try {
    const res = await fetchAllowedUpstream(url, {
      signal: typeof budget === 'number' ? controller.signal : budget,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    return JSON.parse((await readUpstreamBody(res)).toString('utf8')) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, budget: number | AbortSignal): Promise<string> {
  const controller = new AbortController();
  const timer = typeof budget === 'number' ? setTimeout(() => controller.abort(), budget) : undefined;
  try {
    const res = await fetchAllowedUpstream(url, {
      signal: typeof budget === 'number' ? controller.signal : budget,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    return (await readUpstreamBody(res)).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

const SEARCH_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'your',
  'about',
  'book',
  'books',
]);

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function filterAndRankResults(
  results: CatalogSearchBook[],
  query: string
): CatalogSearchBook[] {
  const normalizedQuery = query.toLowerCase().replace(/\s+/g, ' ').trim();
  const rawTokens = normalizedQuery
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const significantTokens = rawTokens.filter((t) => t.length >= 3 && !SEARCH_STOPWORDS.has(t));
  const tokens = significantTokens.length > 0 ? significantTokens : rawTokens;
  if (tokens.length === 0) return results;

  const minTitleAuthorRequired =
    tokens.length <= 2 ? tokens.length : Math.max(2, Math.ceil(tokens.length * 0.6));

  const scored: Array<{ book: CatalogSearchBook; score: number }> = [];
  for (const book of results) {
    const titleText = (book.title || '').toLowerCase();
    const authorText = (book.authors || []).map((a) => a.name || '').join(' ').toLowerCase();
    const titleAuthor = `${titleText} ${authorText}`;

    let matchedCount = 0;
    let score = 0;

    if (normalizedQuery.length >= 3 && titleText.includes(normalizedQuery)) {
      score += 40;
    }

    for (const token of tokens) {
      const escaped = escapeRegex(token);
      const exactWordRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
      const prefixWordRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}`);

      if (exactWordRegex.test(titleText)) {
        matchedCount++;
        score += 12;
      } else if (exactWordRegex.test(authorText)) {
        matchedCount++;
        score += 9;
      } else if (token.length >= 5 && prefixWordRegex.test(titleAuthor)) {
        matchedCount++;
        score += 4;
      }
    }

    if (matchedCount >= minTitleAuthorRequired) {
      if (book.archiveSource !== 'openlibrary') {
        score += 4;
      }
      if (book.publicScan) {
        score += 3;
      }
      scored.push({ book, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.book.title.length - b.book.title.length;
  });

  return scored.map((entry) => entry.book);
}

async function searchViaGutendex(query: string, page: number, timeoutMs: AbortSignal): Promise<CatalogSearchResponse> {
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(query)}&page=${page}`;
  const data = await fetchJsonWithTimeout<{
    count?: number;
    next?: string | null;
    results?: CatalogSearchBook[];
  }>(url, timeoutMs);

  const rawResults = Array.isArray(data.results) ? data.results : [];
  const results = filterAndRankResults(rawResults, query);
  return {
    count:
      results.length > 0 && typeof data.count === 'number'
        ? Math.max(results.length, data.count)
        : results.length,
    nextPage: results.length > 0 && data.next ? page + 1 : null,
    results,
  };
}

async function searchViaGutenbergHtml(query: string, page: number, timeoutMs: AbortSignal): Promise<CatalogSearchResponse> {
  const startIndex = (page - 1) * 25 + 1;
  const url = `https://www.gutenberg.org/ebooks/search/?query=${encodeURIComponent(query)}&start_index=${startIndex}`;
  const html = await fetchTextWithTimeout(url, timeoutMs);

  const rawResults: CatalogSearchBook[] = [];
  const seen = new Set<number>();
  const itemRegex = /<li\b[^>]*class=["'][^"']*\bbooklink\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(html)) !== null) {
    const block = match[1] ?? '';
    const hrefMatch = /href=["']\/ebooks\/(\d+)["']/i.exec(block);
    if (!hrefMatch) continue;
    const id = Number(hrefMatch[1]);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);

    const titleMatch = /<span\b[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const authorMatch = /<span\b[^>]*class=["'][^"']*\bsubtitle\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1] ?? '') : `Book #${id}`;
    const authorName = authorMatch ? decodeHtmlEntities(authorMatch[1] ?? '') : '';

    rawResults.push({
      id,
      title: title || `Book #${id}`,
      authors: authorName ? [{ name: authorName }] : [],
      formats: {
        'image/jpeg': `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
        'text/html': `https://www.gutenberg.org/ebooks/${id}.html.images`,
      },
    });
  }

  const results = filterAndRankResults(rawResults, query);
  const nextStart = startIndex + 25;
  const hasNext = results.length > 0 && new RegExp(`start_index=${nextStart}\\b`, 'i').test(html);
  const countMatch = /Displaying\s+results\s+\d+\s*[–-]\s*\d+\s+of\s+(\d+)/i.exec(html);
  const parsedCount = countMatch ? Number(countMatch[1]) : undefined;

  return {
    count:
      results.length > 0 && parsedCount && Number.isFinite(parsedCount)
        ? parsedCount
        : results.length,
    nextPage: hasNext ? page + 1 : null,
    results,
  };
}

interface OpenLibrarySearchDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  author_key?: string[];
  first_publish_year?: number;
  cover_i?: number;
  ebook_access?: string;
  public_scan_b?: boolean;
  ia?: string[];
  id_project_gutenberg?: string[];
  subject?: string[];
  first_sentence?: string[];
}

function mapOpenLibraryDocToCatalogBook(
  doc: OpenLibrarySearchDoc,
  seenIds: Set<number>
): CatalogSearchBook | null {
  const pgIds = Array.isArray(doc.id_project_gutenberg) ? doc.id_project_gutenberg : [];
  const validPgId = pgIds.map((v) => Number(v)).find((n) => Number.isInteger(n) && n > 0 && n < OL_BOOK_ID_OFFSET);

  if (validPgId) {
    if (seenIds.has(validPgId)) return null;
    seenIds.add(validPgId);

    const birthEstimate =
      typeof doc.first_publish_year === 'number' && Number.isFinite(doc.first_publish_year)
        ? doc.first_publish_year - 35
        : undefined;

    return {
      id: validPgId,
      title: doc.title?.trim() || `Archive Edition #${validPgId}`,
      authors: Array.isArray(doc.author_name)
        ? doc.author_name.slice(0, 2).map((name) => ({
            name,
            birth_year: birthEstimate,
          }))
        : [],
      subjects: Array.isArray(doc.subject) ? doc.subject.slice(0, 6) : [],
      summaries: Array.isArray(doc.first_sentence) ? doc.first_sentence.slice(0, 1) : undefined,
      archiveSource: 'gutenberg',
      openLibraryKey: doc.key,
      firstPublishYear: doc.first_publish_year,
      formats: {
        'image/jpeg': doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`
          : `https://www.gutenberg.org/cache/epub/${validPgId}/pg${validPgId}.cover.medium.jpg`,
        'text/html': `https://www.gutenberg.org/ebooks/${validPgId}.html.images`,
      },
    };
  }

  // Open Library ebook_access:public items backed by Internet Archive scans/texts
  const workMatch = doc.key ? /^\/works\/OL(\d+)W$/.exec(doc.key) : null;
  if (!workMatch || doc.ebook_access !== 'public') return null;

  const workNum = Number(workMatch[1]);
  if (!Number.isInteger(workNum) || workNum <= 0) return null;
  const syntheticId = OL_BOOK_ID_OFFSET + workNum;
  if (seenIds.has(syntheticId)) return null;

  const candidateIaIds = Array.isArray(doc.ia)
    ? doc.ia
        .filter(
          (item): item is string =>
            typeof item === 'string' &&
            /^[a-zA-Z0-9._-]{2,140}$/.test(item) &&
            !/librivox|_audio|_mp3/i.test(item)
        )
        .slice(0, 6)
    : [];
  const cleanIa = candidateIaIds[0];
  if (!cleanIa) return null;

  seenIds.add(syntheticId);
  const birthEstimate =
    typeof doc.first_publish_year === 'number' && Number.isFinite(doc.first_publish_year)
      ? doc.first_publish_year - 35
      : undefined;

  return {
    id: syntheticId,
    title: doc.title?.trim() || `Open Archive Edition #${workNum}`,
    authors: Array.isArray(doc.author_name)
      ? doc.author_name.slice(0, 2).map((name) => ({
          name,
          birth_year: birthEstimate,
        }))
      : [],
    subjects: Array.isArray(doc.subject) ? doc.subject.slice(0, 6) : [],
    summaries: Array.isArray(doc.first_sentence) ? doc.first_sentence.slice(0, 1) : undefined,
    archiveSource: 'openlibrary',
    openLibraryKey: doc.key,
    iaId: cleanIa,
    iaIds: candidateIaIds,
    publicScan: doc.public_scan_b === true,
    firstPublishYear: doc.first_publish_year,
    formats: {
      'image/jpeg': doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`
        : `https://archive.org/services/img/${encodeURIComponent(cleanIa)}`,
      'text/plain': `https://archive.org/download/${encodeURIComponent(cleanIa)}`,
    },
  };
}

async function searchViaOpenLibraryByTitle(
  query: string,
  page: number,
  timeoutMs: AbortSignal,
): Promise<CatalogSearchResponse> {
  const safeQuery = query.replace(/[():[\]{}~*?\\/^"']/g, ' ').replace(/\s+/g, ' ').trim();
  if (!safeQuery) return { count: 0, nextPage: null, results: [] };
  const pageLimit = 30;
  const url = `https://openlibrary.org/search.json?title=${encodeURIComponent(
    safeQuery
  )}&q=${encodeURIComponent('ebook_access:public')}&fields=key,title,author_name,author_key,first_publish_year,cover_i,ebook_access,public_scan_b,ia,id_project_gutenberg,subject,first_sentence&limit=${pageLimit}&page=${page}`;
  const data = await fetchJsonWithTimeout<{
    numFound?: number;
    docs?: OpenLibrarySearchDoc[];
  }>(url, timeoutMs);

  const docs = Array.isArray(data.docs) ? data.docs : [];
  const rawResults: CatalogSearchBook[] = [];
  const seen = new Set<number>();
  for (const doc of docs) {
    const mapped = mapOpenLibraryDocToCatalogBook(doc, seen);
    if (mapped) rawResults.push(mapped);
  }

  const results = filterAndRankResults(rawResults, query);
  const totalFound = typeof data.numFound === 'number' ? data.numFound : 0;
  const hasMoreUpstream =
    docs.length >= pageLimit || (totalFound > 0 && page * pageLimit < totalFound);

  return {
    count: Math.max(results.length, totalFound > 0 && results.length > 0 ? totalFound : results.length),
    nextPage: hasMoreUpstream ? page + 1 : null,
    results,
  };
}

async function searchViaOpenLibrary(
  query: string,
  page: number,
  subjectMode = false,
  timeoutMs: number | AbortSignal = 6000
): Promise<CatalogSearchResponse> {
  const safeQuery = query.replace(/[():[\]{}~*?\\/^"']/g, ' ').replace(/\s+/g, ' ').trim();
  const solrQuery = subjectMode
    ? `subject:"${safeQuery}" AND ebook_access:public`
    : safeQuery
      ? `(${safeQuery}) AND ebook_access:public`
      : 'ebook_access:public';
  const pageLimit = 40;
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(
    solrQuery
  )}&fields=key,title,author_name,author_key,first_publish_year,cover_i,ebook_access,public_scan_b,ia,id_project_gutenberg,subject,first_sentence&limit=${pageLimit}&page=${page}`;
  const data = await fetchJsonWithTimeout<{
    numFound?: number;
    docs?: OpenLibrarySearchDoc[];
  }>(url, timeoutMs);

  const docs = Array.isArray(data.docs) ? data.docs : [];
  const rawResults: CatalogSearchBook[] = [];
  const seen = new Set<number>();

  for (const doc of docs) {
    const mapped = mapOpenLibraryDocToCatalogBook(doc, seen);
    if (mapped) rawResults.push(mapped);
  }

  const results = subjectMode ? rawResults : filterAndRankResults(rawResults, query);
  const totalFound = typeof data.numFound === 'number' ? data.numFound : 0;
  const hasMoreUpstream =
    docs.length >= pageLimit || (totalFound > 0 && page * pageLimit < totalFound);

  return {
    count: Math.max(results.length, totalFound > 0 && results.length > 0 ? totalFound : results.length),
    nextPage: hasMoreUpstream ? page + 1 : null,
    results,
  };
}

async function searchArchiveCatalog(
  query: string,
  page: number
): Promise<CatalogSearchResponse | null> {
  const group = new AbortController();
  const deadline = setTimeout(() => group.abort(), 3500);
  const optional = AbortSignal.any([group.signal, AbortSignal.timeout(1500)]);
  let grace: ReturnType<typeof setTimeout> | undefined;
  const providers = [
    searchViaGutendex(query, page, group.signal),
    searchViaGutenbergHtml(query, page, optional),
    searchViaOpenLibraryByTitle(query, page, optional),
    searchViaOpenLibrary(query, page, false, optional),
  ];
  const [gutendexRes, gutenbergHtmlRes, openLibraryTitleRes, openLibraryRes] =
    await Promise.allSettled(providers.map(async (provider) => {
      const result = await provider;
      if (result.results.length && grace === undefined) {
        // Collect near-simultaneous hits without holding matches for a slow provider.
        grace = setTimeout(() => group.abort(), 120);
      }
      return result;
    })).finally(() => {
      clearTimeout(deadline);
      clearTimeout(grace);
    });

  const gutenbergPrimary =
    gutendexRes.status === 'fulfilled' && gutendexRes.value.results.length > 0
      ? gutendexRes.value
      : gutenbergHtmlRes.status === 'fulfilled' && gutenbergHtmlRes.value.results.length > 0
        ? gutenbergHtmlRes.value
        : null;

  const olTitleVal =
    openLibraryTitleRes.status === 'fulfilled' ? openLibraryTitleRes.value : null;
  const olGeneralVal = openLibraryRes.status === 'fulfilled' ? openLibraryRes.value : null;

  // Combine title-specific Open Library hits + general Open Library hits (both filtered by title/author)
  const combinedOlResults: CatalogSearchBook[] = [];
  const olSeenIds = new Set<number>();
  for (const source of [olTitleVal, olGeneralVal]) {
    if (!source) continue;
    for (const item of source.results) {
      if (!olSeenIds.has(item.id)) {
        olSeenIds.add(item.id);
        combinedOlResults.push(item);
      }
    }
  }
  const openLibraryPublic: CatalogSearchResponse | null =
    combinedOlResults.length > 0 || olTitleVal?.nextPage || olGeneralVal?.nextPage
      ? {
          count: Math.max(
            combinedOlResults.length,
            olTitleVal?.count ?? 0,
            olGeneralVal?.count ?? 0
          ),
          nextPage: olTitleVal?.nextPage ?? olGeneralVal?.nextPage ?? null,
          results: filterAndRankResults(combinedOlResults, query),
        }
      : null;

  if (gutenbergPrimary && openLibraryPublic) {
    const seenIds = new Set(gutenbergPrimary.results.map((b) => b.id));
    const seenTitleAuthor = new Set(
      gutenbergPrimary.results.map(
        (b) => `${b.title.toLowerCase()}::${(b.authors[0]?.name ?? '').toLowerCase()}`
      )
    );
    const merged = [...gutenbergPrimary.results];
    for (const item of openLibraryPublic.results) {
      const sig = `${item.title.toLowerCase()}::${(item.authors[0]?.name ?? '').toLowerCase()}`;
      if (!seenIds.has(item.id) && !seenTitleAuthor.has(sig)) {
        seenIds.add(item.id);
        seenTitleAuthor.add(sig);
        merged.push(item);
      }
    }
    return {
      count: Math.max(merged.length, gutenbergPrimary.count, openLibraryPublic.count),
      nextPage: openLibraryPublic.nextPage ?? gutenbergPrimary.nextPage ?? null,
      results: merged,
    };
  }

  if (gutenbergPrimary) {
    return {
      ...gutenbergPrimary,
      nextPage: gutenbergPrimary.nextPage ?? openLibraryPublic?.nextPage ?? null,
    };
  }
  if (openLibraryPublic) return openLibraryPublic;
  if (gutendexRes.status === 'fulfilled') return gutendexRes.value;
  if (gutenbergHtmlRes.status === 'fulfilled') return gutenbergHtmlRes.value;
  if (openLibraryRes.status === 'fulfilled') return openLibraryRes.value;
  if (openLibraryTitleRes.status === 'fulfilled') return openLibraryTitleRes.value;
  return null;
}

function extractOlTextField(val: unknown): string | undefined {
  if (typeof val === 'string') return val.trim() || undefined;
  if (val && typeof val === 'object' && 'value' in val) {
    const inner = (val as { value?: unknown }).value;
    if (typeof inner === 'string') return inner.trim() || undefined;
  }
  return undefined;
}

async function resolveOpenLibraryDetails(params: {
  workKey?: string;
  title?: string;
  author?: string;
}): Promise<{
  workKey: string;
  description?: string;
  firstSentence?: string;
  subjects: string[];
  subjectPlaces?: string[];
  author?: {
    name: string;
    bio?: string;
    birthDate?: string;
    deathDate?: string;
    wikipedia?: string;
  };
} | null> {
  let workKey = params.workKey?.trim() || '';
  let authorKey = '';
  let fallbackFirstSentence: string | undefined;

  if (!/^\/works\/OL\d+W$/i.test(workKey)) {
    const cleanTitle = (params.title ?? '').replace(/[():[\]{}~*?\\/^"']/g, ' ').trim();
    const cleanAuthor = (params.author ?? '').replace(/[():[\]{}~*?\\/^"']/g, ' ').trim();
    if (!cleanTitle) return null;
    const searchRes = await fetchJsonWithTimeout<{ docs?: OpenLibrarySearchDoc[] }>(
      `https://openlibrary.org/search.json?title=${encodeURIComponent(
        cleanTitle
      )}${cleanAuthor ? `&author=${encodeURIComponent(cleanAuthor)}` : ''}&fields=key,author_key,first_sentence&limit=1`,
      4500
    ).catch(() => null);
    const firstDoc = searchRes?.docs?.[0];
    if (!firstDoc?.key || !/^\/works\/OL\d+W$/i.test(firstDoc.key)) {
      return null;
    }
    workKey = firstDoc.key;
    authorKey = firstDoc.author_key?.[0] ? `/authors/${firstDoc.author_key[0]}` : '';
    fallbackFirstSentence = firstDoc.first_sentence?.[0];
  }

  const workJson = await fetchJsonWithTimeout<{
    description?: unknown;
    first_sentence?: unknown;
    subjects?: string[];
    subject_places?: string[];
    authors?: Array<{ author?: { key?: string } }>;
  }>(`https://openlibrary.org${workKey}.json`, 4500).catch(() => null);

  if (!workJson) return null;

  if (!authorKey) {
    const rawAuthorKey = workJson.authors?.[0]?.author?.key;
    if (rawAuthorKey && /^\/authors\/OL\d+A$/i.test(rawAuthorKey)) {
      authorKey = rawAuthorKey;
    }
  }

  const authorJson = authorKey
    ? await fetchJsonWithTimeout<{
        name?: string;
        bio?: unknown;
        birth_date?: string;
        death_date?: string;
        wikipedia?: string;
      }>(`https://openlibrary.org${authorKey}.json`, 4200).catch(() => null)
    : null;

  const cleanSubjects = Array.isArray(workJson.subjects)
    ? workJson.subjects
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 42 && !/accessible book|protected daisy|in library/i.test(s))
        .slice(0, 10)
    : [];

  return {
    workKey,
    description: extractOlTextField(workJson.description),
    firstSentence: extractOlTextField(workJson.first_sentence) ?? fallbackFirstSentence,
    subjects: cleanSubjects,
    subjectPlaces: Array.isArray(workJson.subject_places)
      ? workJson.subject_places.slice(0, 5)
      : undefined,
    author: authorJson?.name
      ? {
          name: authorJson.name,
          bio: extractOlTextField(authorJson.bio),
          birthDate: authorJson.birth_date,
          deathDate: authorJson.death_date,
          wikipedia:
            authorJson.wikipedia && /^https?:\/\//i.test(authorJson.wikipedia)
              ? authorJson.wikipedia
              : undefined,
        }
      : undefined,
  };
}

function stripMarkupToReadableText(rawMarkup: string, isXml: boolean): string {
  const cleaned = isXml
    ? rawMarkup
        .replace(/<\/(?:PARAGRAPH|P|LINE|PAGE)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    : rawMarkup
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<\/(?:p|div|h[1-6]|li|br\s*\/?)>/gi, '\n\n')
        .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(cleaned.replace(/\n{3,}/g, '\n\n'));
}

async function resolveSingleIaIdentifier(iaId: string): Promise<{
  buffer: Buffer;
  contentType: string;
  format: 'ia-text' | 'pdf';
  resolvedUrl: string;
} | null> {
  // Query full /metadata/{iaId} (not /files sub-path) and also accept .result if wrapped
  const meta = await fetchJsonWithTimeout<{
    files?: Array<{ name?: string; format?: string; size?: string | number; private?: boolean | string }>;
    result?: Array<{ name?: string; format?: string; size?: string | number; private?: boolean | string }>;
  }>(`https://archive.org/metadata/${encodeURIComponent(iaId)}`, 6500).catch(() => null);

  const files = Array.isArray(meta?.files)
    ? meta.files
    : Array.isArray(meta?.result)
      ? meta.result
      : [];

  const maxPdfBytes = process.env.VERCEL ? 4.2 * 1024 * 1024 : MAX_RESPONSE_BYTES - 256_000;
  const candidates: Array<{
    name: string;
    format: 'ia-text' | 'pdf' | 'xml-text' | 'html-text';
    priority: number;
  }> = [];

  for (const f of files) {
    const name = f.name ?? '';
    const isPrivate = f.private === true || f.private === 'true';
    const size = Number(f.size ?? 0);
    if (!name || isPrivate || name.startsWith('_')) continue;

    if (/\.txt$/i.test(name) && !/_hocr|_meta|_files/i.test(name)) {
      if (size > 0 && size > MAX_RESPONSE_BYTES - 256_000) continue;
      const isDjvuTxt = /_djvu\.txt$/i.test(name);
      candidates.push({ name, format: 'ia-text', priority: isDjvuTxt ? 2 : 1 });
    } else if (/_djvu\.xml$/i.test(name)) {
      if (size > 0 && size > MAX_RESPONSE_BYTES - 256_000) continue;
      candidates.push({ name, format: 'xml-text', priority: 3 });
    } else if (/\.html?$/i.test(name) && !/_hocr\.html?$/i.test(name)) {
      if (size > 0 && size > MAX_RESPONSE_BYTES - 256_000) continue;
      candidates.push({ name, format: 'html-text', priority: 4 });
    } else if (/\.pdf$/i.test(name) && !/_text\.pdf$/i.test(name)) {
      if (size > 0 && size > maxPdfBytes) continue;
      candidates.push({ name, format: 'pdf', priority: /_bw\.pdf$/i.test(name) ? 6 : 5 });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);

  for (const cand of candidates.slice(0, 4)) {
    const encodedPath = cand.name.split('/').map((seg) => encodeURIComponent(seg)).join('/');
    const downloadUrl = `https://archive.org/download/${encodeURIComponent(iaId)}/${encodedPath}`;
    try {
      const payload = await fetchCandidate(downloadUrl, cand.format === 'html-text', 11000);
      if (cand.format === 'xml-text' || cand.format === 'html-text') {
        const plain = stripMarkupToReadableText(
          payload.buffer.toString('utf8'),
          cand.format === 'xml-text'
        );
        if (plain.length < 300) continue;
        return {
          buffer: Buffer.from(plain, 'utf8'),
          contentType: 'text/plain; charset=utf-8',
          format: 'ia-text',
          resolvedUrl: payload.resolvedUrl,
        };
      }
      return {
        buffer: payload.buffer,
        contentType:
          cand.format === 'pdf' ? 'application/pdf' : 'text/plain; charset=utf-8',
        format: cand.format,
        resolvedUrl: payload.resolvedUrl,
      };
    } catch {
      // Try next file candidate
    }
  }

  return null;
}

async function resolveInternetArchiveBook(
  iaIds: readonly string[],
  fallbackTitle?: string,
  fallbackAuthor?: string
): Promise<{
  buffer: Buffer;
  contentType: string;
  format: 'ia-text' | 'pdf';
  resolvedUrl: string;
} | null> {
  const uniqueIds = [...new Set(iaIds)].slice(0, 5);
  for (const id of uniqueIds) {
    const resolved = await resolveSingleIaIdentifier(id);
    if (resolved) return resolved;
  }

  // Fallback: query Archive.org open downloadable texts matching title/author
  const cleanTitle = (fallbackTitle ?? '')
    .replace(/[():[\]{}~*?\\/^"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanTitle.length >= 3) {
    const cleanAuthor = (fallbackAuthor ?? '')
      .replace(/[():[\]{}~*?\\/^"']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const advQuery = cleanAuthor
      ? `title:("${cleanTitle}") AND creator:(${cleanAuthor.split(' ')[0]}) AND mediatype:texts AND NOT collection:inlibrary`
      : `title:("${cleanTitle}") AND mediatype:texts AND NOT collection:inlibrary`;
    const advRes = await fetchJsonWithTimeout<{
      response?: { docs?: Array<{ identifier?: string }> };
    }>(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
        advQuery
      )}&fl[]=identifier&rows=3&output=json`,
      5000
    ).catch(() => null);

    const extraIds = (advRes?.response?.docs ?? [])
      .map((d) => d.identifier)
      .filter(
        (id): id is string =>
          typeof id === 'string' &&
          /^[a-zA-Z0-9._-]{2,140}$/.test(id) &&
          !uniqueIds.includes(id)
      );

    for (const extraId of extraIds.slice(0, 3)) {
      const resolved = await resolveSingleIaIdentifier(extraId);
      if (resolved) return resolved;
    }
  }

  return null;
}

async function fetchArchiveMetadataById(bookId: number): Promise<CatalogSearchBook | null> {
  if (bookId >= OL_BOOK_ID_OFFSET) {
    const workId = `OL${bookId - OL_BOOK_ID_OFFSET}W`;
    const olRes = await fetchJsonWithTimeout<{ docs?: OpenLibrarySearchDoc[] }>(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(
        `key:"/works/${workId}" AND ebook_access:public`
      )}&fields=key,title,author_name,author_key,first_publish_year,cover_i,ebook_access,ia,id_project_gutenberg,subject,first_sentence&limit=1`,
      5500
    );
    if (!Array.isArray(olRes.docs)) throw new Error('Invalid Open Library lookup response');
    const first = olRes.docs[0];
    if (!first) return null;
    const mapped = mapOpenLibraryDocToCatalogBook(first, new Set<number>());
    if (mapped) {
      mapped.id = bookId;
      return mapped;
    }
    return null;
  }

  const [gutendexRes, htmlRes] = await Promise.allSettled([
    fetchJsonWithTimeout<CatalogSearchBook>(`https://gutendex.com/books/${bookId}`, 4500),
    fetchTextWithTimeout(`https://www.gutenberg.org/ebooks/${bookId}`, 5000),
  ]);

  if (gutendexRes.status === 'fulfilled' && gutendexRes.value?.id) {
    return gutendexRes.value;
  }

  if (htmlRes.status === 'fulfilled') {
    const html = htmlRes.value;
    const titleMeta =
      /<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(html) ??
      /<h1[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    if (titleMeta) {
      const rawTitle = decodeHtmlEntities(titleMeta[1] ?? '');
      const bySplit = rawTitle.split(/\s+by\s+/i);
      const cleanTitle = bySplit[0]?.trim() || `Archive Edition #${bookId}`;
      const creatorMatch = /<a[^>]*itemprop="creator"[^>]*>([\s\S]*?)<\/a>/i.exec(html);
      const authorName = creatorMatch
        ? decodeHtmlEntities(creatorMatch[1] ?? '')
        : bySplit[1]?.trim() || '';

      const subjectMatches = [...html.matchAll(/<td[^>]*property="dcterms:subject"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/gi)]
        .map((m) => decodeHtmlEntities(m[1] ?? ''))
        .filter(Boolean)
        .slice(0, 4);

      return {
        id: bookId,
        title: cleanTitle,
        authors: authorName ? [{ name: authorName }] : [],
        subjects: subjectMatches,
        formats: {
          'image/jpeg': `https://www.gutenberg.org/cache/epub/${bookId}/pg${bookId}.cover.medium.jpg`,
          'text/html': `https://www.gutenberg.org/ebooks/${bookId}.html.images`,
        },
      };
    }
  }

  if (htmlRes.status === 'rejected' && htmlRes.reason instanceof Error && htmlRes.reason.message === 'HTTP 404') {
    return null;
  }
  throw new Error('Could not resolve book metadata from the archive');
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  setSecurityAndCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }

  try {
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    const rawSearch = requestUrl.searchParams.get('search');
    if (rawSearch !== null) {
      const trimmed = rawSearch.trim();
      if (trimmed.length > 120) {
        res.statusCode = 400;
        res.end('Search query too long');
        return;
      }
      if (trimmed.length < 2) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ count: 0, nextPage: null, results: [] }));
        return;
      }
      const rawPage = Number(requestUrl.searchParams.get('page') ?? '1');
      const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 200 ? rawPage : 1;
      const result = await searchArchiveCatalog(trimmed, page);
      if (!result) {
        res.statusCode = 502;
        res.setHeader('Cache-Control', 'no-store');
        res.end('All catalog search backends unavailable');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', SEARCH_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(JSON.stringify(result));
      return;
    }

    const rawSubject = requestUrl.searchParams.get('subject');
    if (rawSubject !== null) {
      const trimmedSubject = rawSubject.trim();
      if (trimmedSubject.length < 2 || trimmedSubject.length > 80) {
        res.statusCode = 400;
        res.end('Invalid subject parameter');
        return;
      }
      const rawPage = Number(requestUrl.searchParams.get('page') ?? '1');
      const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 100 ? rawPage : 1;
      const subjectResult = await searchViaOpenLibrary(trimmedSubject, page, true);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', SEARCH_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(JSON.stringify(subjectResult));
      return;
    }

    if (requestUrl.searchParams.get('olDetails') === '1') {
      const workKey = requestUrl.searchParams.get('workKey') ?? undefined;
      const title = requestUrl.searchParams.get('title') ?? undefined;
      const author = requestUrl.searchParams.get('author') ?? undefined;
      const details = await resolveOpenLibraryDetails({ workKey, title, author });
      if (!details) {
        res.statusCode = 404;
        res.setHeader('Cache-Control', 'no-store');
        res.end('Open Library work details not found');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', CDN_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(JSON.stringify(details));
      return;
    }

    const rawIaIds = requestUrl.searchParams.get('iaIds') ?? requestUrl.searchParams.get('iaId');
    if (rawIaIds !== null) {
      const iaIds = rawIaIds
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9._-]{2,140}$/.test(s));
      if (iaIds.length === 0) {
        res.statusCode = 400;
        res.end('Invalid iaId parameter');
        return;
      }
      const fallbackTitle = requestUrl.searchParams.get('title') ?? undefined;
      const fallbackAuthor = requestUrl.searchParams.get('author') ?? undefined;
      const resolvedIa = await resolveInternetArchiveBook(iaIds, fallbackTitle, fallbackAuthor);
      if (!resolvedIa) {
        res.statusCode = 502;
        res.setHeader('Cache-Control', 'no-store');
        res.end('No readable open-access text or PDF available for this edition');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', resolvedIa.contentType);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");
      res.setHeader('X-Voluma-Format', resolvedIa.format);
      res.setHeader('X-Voluma-Base-Url', resolvedIa.resolvedUrl);
      res.setHeader('Cache-Control', CDN_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(resolvedIa.buffer);
      return;
    }

    const rawMetaBookId = requestUrl.searchParams.get('metaBookId');
    if (rawMetaBookId !== null) {
      if (!/^\d+$/.test(rawMetaBookId) || Number(rawMetaBookId) <= 0) {
        res.statusCode = 400;
        res.end('Invalid metaBookId parameter');
        return;
      }
      const metaBook = await fetchArchiveMetadataById(Number(rawMetaBookId));
      if (!metaBook) {
        res.statusCode = 404;
        res.setHeader('Cache-Control', 'no-store');
        res.end('Book metadata not found');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', SEARCH_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(JSON.stringify(metaBook));
      return;
    }

    const rawBookId = requestUrl.searchParams.get('bookId');

    if (rawBookId !== null) {
      if (!/^\d+$/.test(rawBookId)) {
        res.statusCode = 400;
        res.end('Invalid bookId parameter');
        return;
      }
      const bookId = Number(rawBookId);
      if (bookId <= 0) {
        res.statusCode = 400;
        res.end('bookId must be positive');
        return;
      }

      const resolved = await resolveBookById(bookId);
      if (!resolved) {
        res.statusCode = 502;
        res.setHeader('Cache-Control', 'no-store');
        res.end('All book text mirrors unavailable');
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', resolved.contentType);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");
      res.setHeader('X-Voluma-Format', resolved.isHtml ? 'html' : 'text');
      res.setHeader('X-Voluma-Base-Url', resolved.resolvedUrl);
      res.setHeader('Cache-Control', CDN_CACHE_HEADER);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(resolved.buffer);
      return;
    }

    const rawQueryTarget = requestUrl.searchParams.get('url');
    const rewrittenPath = requestUrl.searchParams.get('path');

    let target: URL;
    if (rawQueryTarget) {
      target = new URL(rawQueryTarget);
    } else if (rewrittenPath) {
      const cleanPath = rewrittenPath.replace(/^\/+/, '');
      target = new URL(`https://www.gutenberg.org/${cleanPath}`);
    } else {
      const subPath = requestUrl.pathname.replace(/^\/api\/gutenberg\/?/, '');
      if (!subPath) {
        res.statusCode = 400;
        res.end('Missing bookId, url parameter, or path');
        return;
      }
      target = new URL(`https://www.gutenberg.org/${subPath}${requestUrl.search}`);
    }

    if (
      (target.protocol !== 'https:' && target.protocol !== 'http:') ||
      !isHostAllowed(target.hostname)
    ) {
      res.statusCode = 403;
      res.end('Host not permitted');
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);

    try {
      const upstream = await fetchAllowedUpstream(target.toString(), {
        method: req.method,
          signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });

      const buffer = await readUpstreamBody(upstream);
      res.statusCode = upstream.status;
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");

      if (upstream.ok) {
        res.setHeader('Cache-Control', CDN_CACHE_HEADER);
      } else {
        res.setHeader('Cache-Control', 'no-store');
      }

      res.end(req.method === 'HEAD' ? undefined : buffer);
    } finally {
      clearTimeout(timeout);
    }
  } catch (error) {
    res.statusCode = error instanceof ProxyRequestError ? error.status : 502;
    res.setHeader('Cache-Control', 'no-store');
    res.end(error instanceof Error ? error.message : 'Upstream fetch failed');
  }
}
