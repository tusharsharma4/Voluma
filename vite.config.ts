import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type Connect, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import gutenbergHandler from './api/gutenberg';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PDFJS_ASSET_DIRS = new Set(['cmaps', 'standard_fonts', 'iccs', 'wasm']);

function getPdfjsMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.json') return 'application/json';
  return 'application/octet-stream';
}

function pdfjsAssetsPlugin(): Plugin {
  const pdfjsRoot = path.join(ROOT_DIR, 'node_modules', 'pdfjs-dist');

  const servePdfjsAsset: Connect.NextHandleFunction = (req, res, next) => {
    const rawUrl = req.url?.split('?')[0];
    if (!rawUrl || !rawUrl.startsWith('/pdfjs/')) {
      next();
      return;
    }

    const relPath = decodeURIComponent(rawUrl.slice('/pdfjs/'.length));
    const [topDir] = relPath.split('/');
    if (!topDir || !PDFJS_ASSET_DIRS.has(topDir)) {
      next();
      return;
    }

    const resolved = path.resolve(pdfjsRoot, relPath);
    const allowedPrefix = path.resolve(pdfjsRoot, topDir) + path.sep;
    if (!resolved.startsWith(allowedPrefix)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    fs.stat(resolved, (err, stat) => {
      if (err || !stat.isFile()) {
        next();
        return;
      }
      res.setHeader('Content-Type', getPdfjsMimeType(resolved));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      fs.createReadStream(resolved).pipe(res);
    });
  };

  return {
    name: 'voluma-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use(servePdfjsAsset);
    },
    configurePreviewServer(server) {
      server.middlewares.use(servePdfjsAsset);
    },
    writeBundle(outputOptions) {
      const outDir = outputOptions.dir ?? path.join(ROOT_DIR, 'dist');
      for (const dirName of PDFJS_ASSET_DIRS) {
        const srcDir = path.join(pdfjsRoot, dirName);
        const destDir = path.join(outDir, 'pdfjs', dirName);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, destDir, { recursive: true });
        }
      }
    },
  };
}

function volumaGutenbergProxy(): Plugin {
  let devServer: ViteDevServer | null = null;

  const devMiddleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/gutenberg')) {
      next();
      return;
    }
    if (devServer) {
      void devServer
        .ssrLoadModule('/api/gutenberg.ts')
        .then((mod) => {
          const fn = (mod.default ?? gutenbergHandler) as typeof gutenbergHandler;
          return fn(req, res);
        })
        .catch(() => gutenbergHandler(req, res));
      return;
    }
    void gutenbergHandler(req, res);
  };

  const previewMiddleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/gutenberg')) {
      next();
      return;
    }
    void gutenbergHandler(req, res);
  };

  return {
    name: 'voluma-gutenberg-proxy',
    configureServer(server) {
      devServer = server;
      server.middlewares.use(devMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(previewMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), volumaGutenbergProxy(), pdfjsAssetsPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('node_modules/three') ||
              id.includes('node_modules/@react-three/')
            ) {
              return 'three-vendor';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase/')) {
              return 'firebase-vendor';
            }
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/react-router')
            ) {
              return 'react-vendor';
            }
          }
          return undefined;
        },
      },
    },
  },
});
