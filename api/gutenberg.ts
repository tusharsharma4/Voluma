import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|openlibrary\.org|archive\.org|gutendex\.com)$/i;

const MAX_RESPONSE_BYTES = 15 * 1024 * 1024; // 15 MB safety cap
const USER_AGENT = 'VolumaReader/1.0 (+https://volumalibrary.vercel.app)';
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
    const upstream = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });

    if (!upstream.ok) {
      throw new Error(`HTTP ${upstream.status}`);
    }

    const resolvedHost = new URL(upstream.url).hostname;
    if (!isHostAllowed(resolvedHost)) {
      throw new Error('Redirected host not permitted');
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_RESPONSE_BYTES) {
      throw new Error('Upstream resource too large');
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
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
    const metaRes = await fetch(`https://gutendex.com/books/${s}`, {
      signal: metaController.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { formats?: Record<string, string> };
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

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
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

function filterAndRankResults(
  results: CatalogSearchBook[],
  query: string
): CatalogSearchBook[] {
  const rawTokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const significantTokens = rawTokens.filter((t) => t.length >= 3 && !SEARCH_STOPWORDS.has(t));
  const tokens = significantTokens.length > 0 ? significantTokens : rawTokens;
  if (tokens.length === 0) return results;

  const minRequired = Math.min(tokens.length, Math.max(1, Math.ceil(tokens.length * 0.5)));

  const scored: Array<{ book: CatalogSearchBook; titleAuthorHits: number; totalHits: number }> = [];
  for (const book of results) {
    const titleText = (book.title || '').toLowerCase();
    const authorText = (book.authors || []).map((a) => a.name || '').join(' ').toLowerCase();
    const subjectText = (book.subjects || []).join(' ').toLowerCase();
    const titleAuthor = `${titleText} ${authorText}`;
    const fullHaystack = `${titleAuthor} ${subjectText}`;

    let titleAuthorHits = 0;
    let totalHits = 0;
    for (const token of tokens) {
      if (titleAuthor.includes(token)) titleAuthorHits++;
      if (fullHaystack.includes(token)) totalHits++;
    }

    if (totalHits >= minRequired) {
      scored.push({ book, titleAuthorHits, totalHits });
    }
  }

  scored.sort((a, b) => {
    if (b.titleAuthorHits !== a.titleAuthorHits) return b.titleAuthorHits - a.titleAuthorHits;
    if (b.totalHits !== a.totalHits) return b.totalHits - a.totalHits;
    return a.book.title.length - b.book.title.length;
  });

  return scored.map((entry) => entry.book);
}

async function searchViaGutendex(query: string, page: number): Promise<CatalogSearchResponse> {
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(query)}&page=${page}`;
  const data = await fetchJsonWithTimeout<{
    count?: number;
    next?: string | null;
    results?: CatalogSearchBook[];
  }>(url, 5500);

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

async function searchViaGutenbergHtml(query: string, page: number): Promise<CatalogSearchResponse> {
  const startIndex = (page - 1) * 25 + 1;
  const url = `https://www.gutenberg.org/ebooks/search/?query=${encodeURIComponent(query)}&start_index=${startIndex}`;
  const html = await fetchTextWithTimeout(url, 4500);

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

async function searchViaOpenLibrary(query: string, page: number): Promise<CatalogSearchResponse> {
  const safeQuery = query.replace(/[():[\]{}~*?\\/^"']/g, ' ').replace(/\s+/g, ' ').trim();
  const solrQuery = safeQuery ? `(${safeQuery}) AND id_project_gutenberg:*` : 'id_project_gutenberg:*';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(
    solrQuery
  )}&fields=title,author_name,first_publish_year,cover_i,id_project_gutenberg,subject&limit=32&page=${page}`;
  const data = await fetchJsonWithTimeout<{
    numFound?: number;
    docs?: Array<{
      title?: string;
      author_name?: string[];
      first_publish_year?: number;
      cover_i?: number;
      id_project_gutenberg?: string[];
      subject?: string[];
    }>;
  }>(url, 4800);

  const docs = Array.isArray(data.docs) ? data.docs : [];
  const rawResults: CatalogSearchBook[] = [];
  const seen = new Set<number>();

  for (const doc of docs) {
    const pgIds = Array.isArray(doc.id_project_gutenberg) ? doc.id_project_gutenberg : [];
    const firstValid = pgIds.map((v) => Number(v)).find((n) => Number.isInteger(n) && n > 0);
    if (!firstValid || seen.has(firstValid)) continue;
    seen.add(firstValid);

    const birthEstimate =
      typeof doc.first_publish_year === 'number' && Number.isFinite(doc.first_publish_year)
        ? doc.first_publish_year - 35
        : undefined;

    rawResults.push({
      id: firstValid,
      title: doc.title?.trim() || `Archive Edition #${firstValid}`,
      authors: Array.isArray(doc.author_name)
        ? doc.author_name.slice(0, 2).map((name) => ({
            name,
            birth_year: birthEstimate,
          }))
        : [],
      subjects: Array.isArray(doc.subject) ? doc.subject.slice(0, 5) : [],
      formats: {
        'image/jpeg': doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`
          : `https://www.gutenberg.org/cache/epub/${firstValid}/pg${firstValid}.cover.medium.jpg`,
        'text/html': `https://www.gutenberg.org/ebooks/${firstValid}.html.images`,
      },
    });
  }

  const results = filterAndRankResults(rawResults, query);
  const totalMatches =
    typeof data.numFound === 'number' && results.length > 0 ? data.numFound : results.length;

  return {
    count: Math.max(results.length, Math.min(totalMatches, results.length + (docs.length >= 32 ? 25 : 0))),
    nextPage: docs.length >= 32 && results.length > 0 ? page + 1 : null,
    results,
  };
}

async function searchArchiveCatalog(
  query: string,
  page: number
): Promise<CatalogSearchResponse | null> {
  // Query Gutendex, Gutenberg HTML search, and Open Library Gutenberg index concurrently
  const [gutendexRes, gutenbergHtmlRes, openLibraryRes] = await Promise.allSettled([
    searchViaGutendex(query, page),
    searchViaGutenbergHtml(query, page),
    searchViaOpenLibrary(query, page),
  ]);

  if (gutendexRes.status === 'fulfilled' && gutendexRes.value.results.length > 0) {
    return gutendexRes.value;
  }
  if (gutenbergHtmlRes.status === 'fulfilled' && gutenbergHtmlRes.value.results.length > 0) {
    return gutenbergHtmlRes.value;
  }
  if (openLibraryRes.status === 'fulfilled' && openLibraryRes.value.results.length > 0) {
    return openLibraryRes.value;
  }

  if (gutendexRes.status === 'fulfilled') return gutendexRes.value;
  if (gutenbergHtmlRes.status === 'fulfilled') return gutenbergHtmlRes.value;
  if (openLibraryRes.status === 'fulfilled') return openLibraryRes.value;
  return null;
}

async function fetchArchiveMetadataById(bookId: number): Promise<CatalogSearchBook | null> {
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

  return null;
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
      const upstream = await fetch(target.toString(), {
        method: req.method,
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });

      const resolvedHost = new URL(upstream.url).hostname;
      if (!isHostAllowed(resolvedHost)) {
        res.statusCode = 403;
        res.end('Redirected host not permitted');
        return;
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      if (contentLengthHeader && Number(contentLengthHeader) > MAX_RESPONSE_BYTES) {
        res.statusCode = 413;
        res.end('Upstream resource too large');
        return;
      }

      res.statusCode = upstream.status;
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");

      if (upstream.ok) {
        res.setHeader('Cache-Control', CDN_CACHE_HEADER);
      } else {
        res.setHeader('Cache-Control', 'no-store');
      }

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.byteLength > MAX_RESPONSE_BYTES) {
        res.statusCode = 413;
        res.end('Upstream resource too large');
        return;
      }

      res.end(buffer);
    } finally {
      clearTimeout(timeout);
    }
  } catch (error) {
    res.statusCode = 502;
    res.setHeader('Cache-Control', 'no-store');
    res.end(error instanceof Error ? error.message : 'Upstream fetch failed');
  }
}
