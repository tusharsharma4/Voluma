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
  return 'https://volumalibrary.vercel.app';
}

const siteUrl = resolveSiteUrl();
const booksSource = readFileSync(resolve(rootDir, 'src/data/top100Books.ts'), 'utf8');
let customBooksSource = '';
try {
  customBooksSource = readFileSync(resolve(rootDir, 'src/data/customBooks.ts'), 'utf8');
} catch {
  // Optional custom books catalog not present
}
const bookIds = [...`${booksSource}\n${customBooksSource}`.matchAll(/^\s*id:\s*(\d+)\s*,/gm)].map((m) => Number(m[1]));
const uniqueIds = [...new Set(bookIds)].filter((id) => Number.isInteger(id) && id > 0);

const today = new Date().toISOString().slice(0, 10);

const staticRoutes = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/about', changefreq: 'monthly', priority: '0.7' },
  { path: '/faq', changefreq: 'monthly', priority: '0.7' },
  { path: '/help', changefreq: 'monthly', priority: '0.7' },
  { path: '/contact', changefreq: 'monthly', priority: '0.6' },
  { path: '/accessibility', changefreq: 'monthly', priority: '0.6' },
  { path: '/changelog', changefreq: 'monthly', priority: '0.5' },
  { path: '/sitemap', changefreq: 'weekly', priority: '0.6' },
  { path: '/privacy', changefreq: 'monthly', priority: '0.5' },
  { path: '/terms', changefreq: 'monthly', priority: '0.5' },
  { path: '/cookies', changefreq: 'monthly', priority: '0.5' },
  { path: '/copyright', changefreq: 'monthly', priority: '0.5' },
  { path: '/disclaimer', changefreq: 'monthly', priority: '0.4' },
];

const urls = [
  ...staticRoutes.map((route) => ({
    loc: `${siteUrl}${route.path}`,
    changefreq: route.changefreq,
    priority: route.priority,
  })),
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

const robotsLines = [
  '# Voluma Robots Policy',
  'User-agent: *',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /read/',
  '',
  '# Allow AI Search & User-Requested Retrieval Crawlers',
  'User-agent: OAI-SearchBot',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /read/',
  '',
  'User-agent: PerplexityBot',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /read/',
  '',
  'User-agent: ChatGPT-User',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /read/',
  '',
  '# Disallow AI Foundation Model Training Scrapers',
  'User-agent: GPTBot',
  'Disallow: /',
  '',
  'User-agent: ClaudeBot',
  'Disallow: /',
  '',
  'User-agent: Google-Extended',
  'Disallow: /',
  '',
  'User-agent: CCBot',
  'Disallow: /',
  '',
  `Sitemap: ${siteUrl}/sitemap.xml`,
  '',
];

writeFileSync(resolve(rootDir, 'public/sitemap.xml'), xmlLines.join('\n'), 'utf8');
writeFileSync(resolve(rootDir, 'public/robots.txt'), robotsLines.join('\n'), 'utf8');

console.log(`Generated public/sitemap.xml (${urls.length} URLs) and public/robots.txt for ${siteUrl}`);
