import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createServer } from 'vite';

const template = await readFile('dist/index.html', 'utf8');
await writeFile('dist/app.html', template);
const server = await createServer({
  configFile: false, appType: 'custom', mode: 'production',
  resolve: { alias: { 'react-router-dom': 'react-router' } },
  optimizeDeps: { noDiscovery: true, include: [] },
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
});
const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
try {
  const { renderPages } = await server.ssrLoadModule('/scripts/static-pages.tsx');
  for (const page of renderPages()) {
    let html = template.replace(/<title>.*?<\/title>/, () => `<title>${escape(page.title)}</title>`)
      .replace(/<link rel="canonical" href="[^"]*"/, () => `<link rel="canonical" href="${escape(page.canonical)}"`)
      .replace('<div id="root"></div>', () => `<div id="root">${page.html}</div>`);
    for (const [key, value] of Object.entries({description: page.description, 'og:title': page.title, 'twitter:title': page.title, 'og:description': page.description, 'twitter:description': page.description, 'og:url': page.canonical, 'og:type': page.path.startsWith('/book/') ? 'book' : 'website'})) {
      html = html.replace(new RegExp(`(<meta (?:name|property)="${key}"\\s+content=")[^"]*"`), (_, start) => start + escape(value) + '"');
    }
    const file = join('dist', page.path === '/' ? 'index.html' : page.path.slice(1) + '.html');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
  }
} finally {
  await server.close();
}
