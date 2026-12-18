import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';

const ids = JSON.parse(await readFile('src/data/verifiedGutenbergIds.json', 'utf8'));
const paths = ['/', '/about', '/faq', ...ids.map(id => `/book/${id}`)];
const server = await preview({configFile: false, preview: { host: '127.0.0.1', port: 0, open: false }});
try {
  const titles = new Set();
  const descriptions = new Set();
  for (const path of paths) {
    const file = path === '/' ? 'dist/index.html' : `dist${path}.html`;
    const disk = await readFile(file, 'utf8');
    const response = await fetch(`http://127.0.0.1:${server.httpServer.address().port}${path}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), disk);
    assert.equal([...disk.matchAll(/rel="canonical"/g)].length, 1);
    assert.equal(new URL(disk.match(/rel="canonical" href="([^"]+)"/)[1]).pathname, path);
    assert.equal((disk.match(/<footer\b/g) ?? []).length, 1);
    assert.match(disk, /<h1\b[^>]*>[^<]+/);
    for (const href of ['/about','/faq','/help','/?tab=all-books']) assert.ok(disk.includes(`href="${href}"`));
    const title = disk.match(/<title>(.*?)<\/title>/)[1];
    const description = disk.match(/<meta name="description"\s+content="([^"]+)"/)[1];
    assert.ok(!titles.has(title) && !descriptions.has(description));
    titles.add(title);
    descriptions.add(description);
    if (path === '/') for (const id of ids) assert.ok(disk.includes(`href="/book/${id}"`));
    if (path.startsWith('/book/')) {
      assert.ok(disk.includes(`href="https://www.gutenberg.org/ebooks/${path.split('/').pop()}"`));
      assert.match(disk, /Public domain in the United States/);
      assert.ok(disk.includes(`<p>${description}</p>`));
    }
    if (path === '/book/158') assert.match(disk, /<h1>Emma<\/h1><p>By Jane Austen/);
    console.log('Verified file and HTTP response', path);
  }
} finally { await server.close(); }
