import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin, type Connect } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ALLOWED_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*(?:gutenberg\.org|mirrorservice\.org|ibiblio\.org|pglaf\.org|openlibrary\.org|archive\.org)$/i;

function createProxyHandler(): Connect.NextHandleFunction {
  return async (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    if (!req.url || !req.url.startsWith('/api/gutenberg')) {
      next();
      return;
    }

    try {
      const requestUrl = new URL(req.url, 'http://localhost');
      const rawQueryTarget = requestUrl.searchParams.get('url');

      let target: URL;
      if (rawQueryTarget) {
        target = new URL(rawQueryTarget);
      } else {
        // Support path-based /api/gutenberg/... -> https://www.gutenberg.org/...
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
      const timeout = setTimeout(() => controller.abort(), 18000);
      try {
        const upstream = await fetch(target.toString(), {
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

        res.statusCode = upstream.status;
        const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');

        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.end(buffer);
      } finally {
        clearTimeout(timeout);
      }
    } catch (error) {
      res.statusCode = 502;
      res.end(error instanceof Error ? error.message : 'Upstream fetch failed');
    }
  };
}

function volumaGutenbergProxy(): Plugin {
  const handler = createProxyHandler();
  return {
    name: 'voluma-gutenberg-proxy',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), volumaGutenbergProxy()],
});
