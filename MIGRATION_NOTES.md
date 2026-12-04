# Voluma UI migration

Voluma’s owner confirmed permission to reproduce Folio’s interface and reuse its design code. The migration adapts the Folio storefront’s presentation to Voluma’s Vite SPA and uses Voluma branding throughout the site.

## What was ported

| Area | Presentation |
| --- | --- |
| Design system | Folio’s paper palette, typography, orange accent, buttons, dividers, and responsive styles. Shared CSS variables include a Voluma dark palette. |
| Header and footer | Editorial wordmark and masthead, active navigation underline, scroll progress, header condensation, search panel, saved books, upload, theme toggle, Google account menu, and Voluma’s information and privacy links. |
| Home | Dimensional hero ring with drag and keyboard controls, motion pause, marquee, discover carousel, genre showcase, dimensional rail, a reading-room section, and an interactive canvas book pile. The featured books and previews draw from Voluma’s catalog. |
| Catalog and personal library | All Books, My Library, Saved, local search, and wider-catalog results render as physical shelves. Genre, sort, and subject controls use the Folio styling. The home and Currently Reading shelves retain their existing dimensional presentation. |
| Other screens | Book Details, the Quick 2D Read drawer, upload, privacy and consent, the shared editorial page template, Contact, and missing-page states use the same site typography and surfaces. The editorial template covers About, FAQ, Help, legal pages, Accessibility, Sitemap, and Changelog. |

## What Voluma still owns

- The hero data still comes from `App.tsx`, which takes `CUSTOM_BOOKS` from `src/data/customBooks.ts`, puts the most recently read custom edition first when available, and leaves the rest in source order. The ring takes the existing `spotlightBooks` prop and positions 18 unique editions at even intervals. Sixteen covers use their existing Cloudinary URLs and two use `/covers/same-as-ever.jpg` and `/covers/dont-believe-everything-you-think.jpg`. The presentation uses `isDirectCorsCoverUrl`, the existing cover cache for the canvas pile, and `EditorialCover` for image fallbacks.
- The existing `src/hooks/useSmoothScroll.ts` remains the single Lenis integration. It keeps its 1.1-second duration, easing, modal pause, `data-lenis-prevent` handling, and reduced-motion behavior. The Folio source ring uses horizontal-dominant wheel input for stepping. Vertical scrolling stays with Lenis, so the ring label describes dragging and exploring.
- The early `index.html` theme script and consent-aware `voluma:site-theme` persistence remain in place. The site palette is independent of the reader’s Paper, Sepia, and Night settings.
- Catalog data, bookmarks, reading progress, search, file validation, IndexedDB uploads, Google sign-in, Firestore sync, and local fallbacks still use Voluma’s existing code. The migration leaves service interfaces, `api/gutenberg.ts`, deployment configuration, and environment variables in place.
- The `/book/:bookId` and `/read/:bookId?page=N` routes and their existing loading and navigation behavior remain. The loading screen adopts the site skin. The fullscreen 3D reader, rendering, lighting, page physics, sound, textures, and PDF loaders stay in their existing components.

## Folio features excluded

- Cart, bag, quantities, stock, prices, discounts, shipping, returns, checkout, Stripe, webhooks, and orders were excluded. The header uses Voluma’s saved-books and upload controls. Books use existing details, save, and reader actions. Filters use Voluma’s genres and sorts, including Most Popular.
- The owner studio, admin routes, member and order management, admin environment variables, and authenticated store APIs were excluded. The existing Google account menu and privacy settings serve Voluma’s account and consent needs.
- Cloudflare Workers, D1, Drizzle, Wrangler, and Vinext were excluded. Voluma stays on Vite and Vercel.
- Folio’s club, demo catalog, fictional excerpts and cover art, and hand-authored world routes have no Voluma equivalent and were omitted. Reading Room uses Voluma’s existing reader and Currently Reading views. Folio’s reader supplied a visual reference for the detail and Quick Read chrome.

## Dependencies and notices

Added `@fontsource-variable/newsreader`, `@fontsource-variable/schibsted-grotesk`, and `@fontsource-variable/caveat`, each at version 5.3.0. Their SIL Open Font License 1.1 notices are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). No dependencies were removed.

## Differences and verification

Voluma’s real covers and content, 18 unique ring positions, physical catalog shelves, library controls, dark palette, and its existing 3D reader produce intentional differences from Folio. The details, upload, privacy, and support screens adapt the Folio design system to Voluma’s own layouts and controls.

Nothing was tested or verified by the implementer, at the owner’s request. Build and typecheck status, runtime accessibility, cover loading, animation performance, and visual fidelity across breakpoints remain unverified.
