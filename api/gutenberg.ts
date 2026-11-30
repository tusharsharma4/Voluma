import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|openlibrary\.org|archive\.org)$/i;

const MAX_RESPONSE_BYTES = 15 * 1024 * 1024; // 15 MB safety cap

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }

  try {
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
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
        res.end('Missing url parameter or path');
        return;
      }
      target = new URL(`https://www.gutenberg.org/${subPath}${requestUrl.search}`);
    }

    if (
      (target.protocol !== 'https:' && target.protocol !== 'http:') ||
      !ALLOWED_HOST_PATTERN.test(target.hostname)
    ) {
      res.statusCode = 403;
      res.end('Host not permitted');
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const upstream = await fetch(target.toString(), {
        method: req.method,
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'VolumaReader/1.0 (+https://gutendex.com)',
        },
      });

      const resolvedHost = new URL(upstream.url).hostname;
      if (!ALLOWED_HOST_PATTERN.test(resolvedHost)) {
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
        // Cache each public-domain volume on Vercel Edge CDN for 30 days
        res.setHeader(
          'Cache-Control',
          'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400'
        );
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
    res.end(error instanceof Error ? error.message : 'Upstream fetch failed');
  }
}
