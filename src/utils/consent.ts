import { syncFirebaseAnalyticsConsent } from '../lib/firebase';

export const CONSENT_STORAGE_KEY = 'voluma:cookie-consent';
export const CONSENT_VERSION = 1;
const CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

export interface CookieConsentPreferences {
  version: number;
  updatedAt: number;
  essential: true;
  functional: boolean;
  analytics: boolean;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

function expireCookie(name: string): void {
  if (typeof document === 'undefined') return;
  const host = window.location.hostname;
  const domains = ['', host, `.${host}`];
  for (const domain of domains) {
    const domainAttr = domain ? `; domain=${domain}` : '';
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
  }
}

function clearAnalyticsCookies(): void {
  if (typeof document === 'undefined') return;
  const raw = document.cookie || '';
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    const name = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim();
    if (/^_ga($|_)|^_gid$|^_gat/.test(name)) {
      expireCookie(name);
    }
  }
}

export function readStoredConsent(): CookieConsentPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsentPreferences>;
    if (
      parsed.version !== CONSENT_VERSION ||
      typeof parsed.updatedAt !== 'number' ||
      typeof parsed.functional !== 'boolean' ||
      typeof parsed.analytics !== 'boolean'
    ) {
      return null;
    }
    if (Date.now() - parsed.updatedAt > CONSENT_TTL_MS) {
      return null;
    }
    return {
      version: CONSENT_VERSION,
      updatedAt: parsed.updatedAt,
      essential: true,
      functional: parsed.functional,
      analytics: parsed.analytics,
    };
  } catch {
    return null;
  }
}

export function applyConsentPreferences(prefs: CookieConsentPreferences): void {
  if (typeof window === 'undefined') return;

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag === 'function') {
    window.gtag('consent', 'update', {
      analytics_storage: prefs.analytics ? 'granted' : 'denied',
      functionality_storage: prefs.functional ? 'granted' : 'denied',
      personalization_storage: prefs.functional ? 'granted' : 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  }

  if (!prefs.analytics) {
    clearAnalyticsCookies();
  }
  void syncFirebaseAnalyticsConsent(prefs.analytics);
}

export function saveConsentPreferences(input: {
  functional: boolean;
  analytics: boolean;
}): CookieConsentPreferences {
  const record: CookieConsentPreferences = {
    version: CONSENT_VERSION,
    updatedAt: Date.now(),
    essential: true,
    functional: input.functional,
    analytics: input.analytics,
  };

  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage errors in restricted browsing modes
  }

  applyConsentPreferences(record);
  if (!record.functional) {
    clearFunctionalStorage();
  }
  return record;
}

export function isFunctionalStorageAllowed(): boolean {
  const stored = readStoredConsent();
  if (!stored) return true;
  return stored.functional;
}

export function clearFunctionalStorage(requireCommit = false): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove = [
      'voluma:last-read',
      'voluma:reading-progress-map',
      'voluma:pending-reading-progress',
      'voluma:saved-books',
      'voluma:site-theme',
      'voluma:sound-muted',
      'voluma:page-bookmarks',
      'voluma:flipbook-prefs',
      'voluma_saved_dynamic_books_v1',
      'voluma_reading_archive_books_v1',
    ];
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
    for (const key of Object.keys(window.localStorage)) {
      if (keysToRemove.some((base) => key.startsWith(`${base}:uid:`))) window.localStorage.removeItem(key);
    }
    window.sessionStorage.removeItem('voluma_gutendex_books_v1');
  } catch (error) {
    if (requireCommit) throw error;
  }
}
