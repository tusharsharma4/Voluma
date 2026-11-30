import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|openlibrary\.org|archive\.org|gutendex\.com)$/i;

const MAX_RESPONSE_BYTES = 15 * 1024 * 1024; // 15 MB safety cap
const USER_AGENT = 'VolumaReader/1.0 (+https://voluma-gamma.vercel.app)';
const CDN_CACHE_HEADER =
  'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400';

interface ResolvedBookPayload {
  buffer: Buffer;
  contentType: string;
  isHtml: boolean;
  resolvedUrl: string;
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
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

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  setCorsHeaders(res);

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
