# Voluma — Production Readiness Report

**Canonical URL:** https://volumalibrary.vercel.app  
**Operator / Contact:** Voluma (`tusharsharmabs05@gmail.com`)  
**Audit & Hardening Date:** December 1, 2026

---

## 1. Initial Audit Findings

| Area | Pre-Audit State | Action Taken |
| :--- | :--- | :--- |
| **API Proxy Security** | `/api/gutenberg` served upstream HTML on Voluma's origin without CSP isolation and used wildcard CORS (`*`). | Added `Content-Security-Policy: sandbox; default-src 'none';` on upstream proxy responses, `X-Content-Type-Options: nosniff`, strict CORS allowlist matching `volumalibrary.vercel.app` / Vercel previews / localhost, bounded query inputs, and added `/api/health`. |
| **HTTP Security Headers** | `vercel.json` only sent `X-Content-Type-Options` and `Referrer-Policy`. | Added `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`, `Strict-Transport-Security`, `Content-Security-Policy-Report-Only`, explicit content-types for technical files, and rewrite exclusions for all static root assets. |
| **Firestore Security** | No `firestore.rules` tracked in repository; no self-service account deletion flow. | Created schema-validated owner-only `firestore.rules` and implemented `deleteAccountAndCloudData` (`deleteDoc` + Firebase `deleteUser`) inside Auth & Privacy Settings. |
| **Privacy & Consent** | `VITE_FIREBASE_MEASUREMENT_ID` read but unused; no cookie banner or storage controls. | Implemented **Google Consent Mode v2** defaults in `index.html`, gated lazy `firebase/analytics` behind explicit consent, added Cookie Consent Banner + Privacy & Storage Preferences modal with 180-day persistence & revocation. |
| **Essential Pages & Routing** | Only `/about`, `/privacy`, `/terms`; unknown URLs silently redirected to `/` (Soft 404). | Added `/cookies`, `/faq`, `/help`, `/contact`, `/disclaimer`, `/copyright`, `/accessibility`, `/changelog`, `/sitemap`, plus genuine `404 NotFoundPage`, `ErrorBoundary`, WebGL 2D fallback, and offline notice. |
| **SEO & AI Discoverability** | `sitemap.xml` omitted info/legal pages; no default `og:image`, `favicon.ico`, `apple-touch-icon.png`, `llms.txt`, `opensearch.xml`, or `security.txt`. | Expanded sitemap generator to 113 canonical URLs, configured `robots.txt` (allowing AI search bots while disallowing foundation training scrapers), generated branded `1200x630` OG card & icons, and added structured data (`Organization`, `WebSite`, `BreadcrumbList`, `FAQPage`, `Book`). |
| **Performance & Accessibility** | Monolithic `1,175.88 kB` entry JS bundle, no skip-to-content link, non-keyboard upload dropzone. | Added Vite `manualChunks` + lazy route splitting (entry chunk reduced by **81.7%** to `214.71 kB`), skip-to-content link, `prefers-reduced-motion` safeguards, keyboard-accessible upload dropzone, and removed dead `src/components/Header.tsx`. |

---

## 2. Files Created, Modified & Removed

### New Files Created
- **Serverless & Database Rules:** `api/health.ts`, `firestore.rules`
- **Consent, Resilience & Auth:** `src/utils/consent.ts`, `src/components/CookieConsentBanner.tsx`, `src/components/PrivacyPreferencesModal.tsx`, `src/components/ErrorBoundary.tsx`, `src/components/SiteFooter.tsx`
- **Pages:** `src/pages/SupportPages.tsx`, `src/pages/NotFoundPage.tsx`
- **Technical & Social Assets:** `public/og-image.png`, `public/apple-touch-icon.png`, `public/favicon.ico`, `public/llms.txt`, `public/llms-full.txt`, `public/humans.txt`, `public/opensearch.xml`, `public/.well-known/security.txt`
- **CI/CD & Documentation:** `.github/workflows/ci.yml`, `PRODUCTION_READINESS.md`

### Existing Files Modified
- `api/gutenberg.ts` — XSS sandbox CSP on HTML/proxy responses, strict CORS allowlist, canonical `User-Agent`, query/page bounds.
- `vercel.json` — Security headers, `Content-Security-Policy-Report-Only`, static file Content-Types, SPA rewrite exclusions.
- `index.html` — Google Consent Mode v2 default script, `volumalibrary.vercel.app` canonical/OG metadata, `og-image.png`, `apple-touch-icon.png`, `favicon.ico`, `opensearch.xml`, `Organization` + `WebSite` JSON-LD.
- `.env.example` — Updated default `VITE_SITE_URL=https://volumalibrary.vercel.app`.
- `public/site.webmanifest` — Updated description & `apple-touch-icon.png` icon entry.
- `scripts/generate-sitemap.mjs` — Generates `public/sitemap.xml` (113 URLs) and `public/robots.txt` with AI crawler policy.
- `vite.config.ts` — Configured `manualChunks` (`three-vendor`, `firebase-vendor`, `react-vendor`).
- `src/index.css` — Added `prefers-reduced-motion` safeguards.
- `src/lib/firebase.ts` — Lazy consent-gated `firebase/analytics` initialization & `logConsentedPageView`.
- `src/context/AuthContext.tsx` & `src/services/userSync.ts` — Added `deleteCloudProfile` & `deleteAccountAndCloudData`.
- `src/utils/readingStorage.ts`, `src/utils/uploadedBooksStorage.ts`, `src/utils/audioRustle.ts` — Respect functional storage consent & added `clearAllUploadedBooks`.
- `src/hooks/useSEO.ts` — Standardized default `https://volumalibrary.vercel.app` & default `og-image.png`.
- `src/components/EditorialDocPage.tsx`, `src/components/AppShell.tsx`, `src/components/UploadBookModal.tsx`, `src/components/BookReaderModal.tsx` — Accessibility upgrades, skip link, offline banner, WebGL 2D fallback & `ErrorBoundary`.
- `src/pages/InfoPages.tsx` & `src/App.tsx` — Updated policies, wired lazy doc routes, consent banner/modal, 404 routes, and multi-column footer.

### Removed Legacy Files
- `src/components/Header.tsx` (unused legacy header superseded by `AppShell.tsx`).

---

## 3. Performance & Bundle Measurements

Measured from `npm run build` (`vite v6.4.6`):
- **Main Entry Chunk (`index-*.js`):** `1,175.88 kB` (`323.07 kB` gzip) -> **`214.71 kB` (`60.94 kB` gzip)** (**-81.7% uncompressed**).
- **Reader Modal Shell (`BookReaderModal-*.js`):** `967.68 kB` (`262.92 kB` gzip) -> **`78.90 kB` (`23.70 kB` gzip)** + cached lazy `three-vendor` (`891.32 kB`), `react-vendor` (`263.20 kB`), `firebase-vendor` (`735.87 kB`).
- **Lazy Documentation Chunks:** `InfoPages` (`13.67 kB`), `SupportPages` (`24.65 kB`), `NotFoundPage` (`3.49 kB`), `PrivacyPreferencesModal` (`10.81 kB`) load only when visited.

---

## 4. Verification & Known Gaps

### Executed Checks (Passed After Final Code Edit)
- `npm run typecheck` (`tsc -b --noEmit`): **Passed (Exit 0)**.
- `npm run build` (`node scripts/generate-sitemap.mjs && tsc -b && vite build`): **Passed (Exit 0, 12.12s)** — generated `public/sitemap.xml` (113 URLs) and `public/robots.txt`.

### Checks Not Executed in Sandbox (Verify in Target Environment)
- **Browser UI & Console Verification:** Intentionally skipped per user request; test Cookie Banner, Privacy Settings modal, `/404`, `/sitemap`, `/contact`, and WebGL 3D reader visually in Chrome/Mobile after preview deploy.
- **`npm audit` Vulnerability Scan:** Blocked inside offline sandbox (`403 Forbidden` to `registry.npmjs.org`). Run `npm audit --omit=dev` locally or via `.github/workflows/ci.yml`.
- **Real-User Core Web Vitals & CSP Reports:** Monitor browser DevTools Console on `https://volumalibrary.vercel.app` to verify zero `Content-Security-Policy-Report-Only` violations before promoting to strict `Content-Security-Policy`.

---

## 5. Manual Deployment & Hosting Checklist

1. **Vercel Environment Variables:** Set `VITE_SITE_URL=https://volumalibrary.vercel.app` and your Firebase keys (`VITE_FIREBASE_*`, including `VITE_FIREBASE_MEASUREMENT_ID` for consented analytics) in Vercel Project Settings -> Environment Variables.
2. **Firebase Console & Rules:**
   - Add `volumalibrary.vercel.app` under **Authentication -> Settings -> Authorized domains**.
   - Deploy `firestore.rules` via `firebase deploy --only firestore:rules` (or paste into Firebase Console -> Firestore -> Rules).
3. **Promote CSP from Report-Only to Enforcing:** Once preview/production DevTools show zero CSP violation reports across Google Sign-In, 3D Reader, PDF upload, and Analytics, rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `vercel.json`.
4. **Search Engines:** Verify `https://volumalibrary.vercel.app` in **Google Search Console** & **Bing Webmaster Tools**, then submit `https://volumalibrary.vercel.app/sitemap.xml`.
5. **Custom Domain & Email DNS (If Migrating from `.vercel.app` Later):** Configure HTTPS/WWW canonical redirects in Vercel Domains plus `SPF`, `DKIM`, `DMARC`, and DNSSEC records at your DNS provider before switching `VITE_SITE_URL`.
6. **Vercel Rollback:** In Vercel Dashboard -> Deployments, select the prior healthy deployment -> `...` -> **Instant Rollback**.
