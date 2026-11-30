import { defineConfig, type Plugin, type Connect, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import gutenbergHandler from './api/gutenberg';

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
  plugins: [react(), tailwindcss(), volumaGutenbergProxy()],
});
