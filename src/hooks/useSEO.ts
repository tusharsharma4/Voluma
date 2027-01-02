import { useEffect } from 'react';

const JSON_LD_ELEMENT_ID = 'voluma-seo-jsonld';
export const DEFAULT_PRODUCTION_SITE_URL = 'https://volumalibrary.vercel.app';

export function getSiteBaseUrl(): string {
  const raw = import.meta.env.VITE_SITE_URL?.trim();
  return (raw && raw.length > 0 ? raw : DEFAULT_PRODUCTION_SITE_URL).replace(/\/+$/, '');
}

export interface UseSEOOptions {
  title: string;
  description: string;
  canonicalPath?: string;
  ogType?: 'website' | 'book' | 'article';
  ogImage?: string;
  noindex?: boolean;
  jsonLd?: Record<string, unknown> | null;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function useSEO({
  title,
  description,
  canonicalPath = '/',
  ogType = 'website',
  ogImage,
  noindex = false,
  jsonLd = null,
}: UseSEOOptions): void {
  const jsonLdSerialized = jsonLd ? JSON.stringify(jsonLd) : null;

  useEffect(() => {
    const baseUrl = getSiteBaseUrl();
    const normalizedPath = canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`;
    const canonicalUrl = `${baseUrl}${normalizedPath}`;
    const resolvedOgImage = ogImage || `${baseUrl}/voluma-og.jpg`;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('name', 'robots', noindex ? 'noindex, follow' : 'index, follow');
    upsertCanonical(canonicalUrl);

    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:site_name', 'Voluma');
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:image', resolvedOgImage);
    upsertMeta('property', 'og:image:alt', `${title} preview card`);

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', resolvedOgImage);

    let scriptEl = document.getElementById(JSON_LD_ELEMENT_ID) as HTMLScriptElement | null;
    if (jsonLdSerialized) {
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = JSON_LD_ELEMENT_ID;
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = jsonLdSerialized;
    } else if (scriptEl) {
      scriptEl.remove();
    }
  }, [title, description, canonicalPath, ogType, ogImage, noindex, jsonLdSerialized]);
}
