import { defineConfig, type Plugin, type Connect } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import gutenbergHandler from './api/gutenberg';

function volumaGutenbergProxy(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/gutenberg')) {
      next();
      return;
    }
    void gutenbergHandler(req, res);
  };

  return {
    name: 'voluma-gutenberg-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), volumaGutenbergProxy()],
});
