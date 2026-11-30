import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

function resolveSiteUrl() {
  if (process.env.VITE_SITE_URL?.trim()) {
    return process.env.VITE_SITE_URL.trim().replace(/\/+$/, '');
  }
  for (const envFile of ['.env.local', '.env']) {
    try {
      const content = readFileSync(resolve(rootDir, envFile), 'utf8');
      const match = content.match(/^VITE_SITE_URL\s*=\s*(.+)$/m);
      if (match?.[1]) {
        const val = match[1].trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
        if (val) return val;
      }
    } catch {
      // Optional env file not present
    }
  }
  return 'https://voluma.app';
}

const siteUrl = resolveSiteUrl();
const booksSource = readFileSync(resolve(rootDir, 'src/data/top100Books.ts'), 'utf8');
const bookIds = [...booksSource.matchAll(/^\s*id:\s*(\d+)\s*,/gm)].map((m) => Number(m[1]));
const uniqueIds = [...new Set(bookIds)].filter((id) => Number.isInteger(id) && id > 0);

const today = new Date().toISOString().slice(0, 10);

const urls = [
  { loc: `${siteUrl}/`, changefreq: 'weekly', priority: '1.0' },
  ...uniqueIds.map((id) => ({
    loc: `${siteUrl}/book/${id}`,
    changefreq: 'monthly',
    priority: '0.8',
  })),
];

const xmlLines = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...urls.map(
    (u) =>
      `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
  ),
  '</urlset>',
  '',
];

writeFileSync(resolve(rootDir, 'public/sitemap.xml'), xmlLines.join('\n'), 'utf8');
writeFileSync(
  resolve(rootDir, 'public/robots.txt'),
  `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`,
  'utf8'
);

console.log(`Generated public/sitemap.xml with ${urls.length} URLs for ${siteUrl}`);
