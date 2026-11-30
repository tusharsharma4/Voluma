# Voluma.

An interactive 3D public-domain library built with React, TypeScript, Tailwind CSS, and Three.js. Browse 100 classic editions across 10 genres, inspect full book details, or upload your own `.pdf` and `.txt` files to read inside a physical 3D animated hardcover book.

---

## Features

- **100 Curated Classics:** Instant-loading index of 100 public-domain books across `Fiction`, `Sci-Fi`, `Fantasy`, `Mystery`, `Philosophy`, `History`, `Romance`, `Horror`, `Adventure`, and `Classics`, paired with verified Open Library covers and a Penguin/Phaidon-inspired typographic fallback (`EditorialCover`).
- **Editorial Gallery & Book Details:** Warm alabaster (`#FAF9F6`) light mode and warm charcoal (`#121110`) dark mode, diacritic-insensitive live search (`/` shortcut), genre filtering, sorting (`Most Popular`, `Title A–Z`, `Year`), and an intermediate Book Details view with a `Quick 2D Read` drawer before launching 3D.
- **3D Pop-Up Book Reader:** Procedural Three.js hardcover volume (`@react-three/fiber` + `@react-three/drei`) with curved sine-arch page flipping, `1024 × 1440` off-screen `CanvasTexture` typography, on-demand spread `±2` texture memory management, constrained `OrbitControls`, **Paper / Sepia / Night** studio lighting modes, and synthesized Web Audio API page-rustle audio.
- **Full-Text Streaming & Caching:** Streams full public-domain texts via Project Gutenberg mirrors and Gutendex through `/api/gutenberg`, strips Gutenberg header/footer boilerplate, and paginates books into balanced ~220-word pages.
- **Local `.pdf` & `.txt` Uploads:** Client-side upload validation (magic-byte `%PDF-` / plain-text checks and file size limits) with on-demand `pdfjs-dist` rendering directly onto 3D book pages.
- **Google Sign-In & Cloud Sync (Optional):** Firebase Authentication (`GoogleAuthProvider`) and Cloud Firestore sync for saved books and debounced (`1.5s`) per-book reading progress, with automatic `localStorage` fallback when Firebase is unconfigured.

---

## Tech Stack

- **Frontend:** React 19, TypeScript (`strict`), Vite 6, Tailwind CSS v4, Lucide Icons
- **3D Engine:** Three.js, `@react-three/fiber`, `@react-three/drei`
- **PDF Engine:** `pdfjs-dist`
- **Auth & Cloud Sync:** Firebase Authentication & Cloud Firestore
- **Deployment:** Vercel Static + Serverless Proxy (`api/gutenberg.ts`, `vercel.json`)

---

## Project Structure

```text
Voluma/
├── api/
│   └── gutenberg.ts            # Vercel serverless proxy with 30-day edge caching & SSRF allowlist
├── src/
│   ├── components/
│   │   ├── BookCard.tsx        # 2:3 physical book card with spine crease & 3D hover tilt
│   │   ├── BookDetailsView.tsx # Editorial book metadata, synopsis & Quick 2D Read drawer
│   │   ├── BookReaderModal.tsx # Minimalist 3D reader HUD, themes, scrubber & audio toggle
│   │   ├── CatalogGrid.tsx     # Responsive 5-column gallery grid
│   │   ├── EditorialCover.tsx  # Typographic hardcover fallback for missing/broken images
│   │   ├── EditorialHero.tsx   # Spotlight hero with "Continue reading" progress bar
│   │   ├── FilterBar.tsx       # Genre chips & sort selector
│   │   ├── Header.tsx          # Search bar, nav links, theme toggle, upload & Google auth menu
│   │   └── UploadBookModal.tsx # Local .pdf / .txt uploader with magic-byte validation
│   ├── context/
│   │   └── AuthContext.tsx     # Firebase Google Auth state & error handling
│   ├── data/
│   │   └── top100Books.ts      # Curated Top 100 public-domain catalog
│   ├── lib/
│   │   └── firebase.ts         # Env-driven Firebase initialization with graceful fallback
│   ├── services/
│   │   ├── bookLoader.ts       # Mirror/Gutendex fetcher, boilerplate stripper & paginator
│   │   ├── pdfLoader.ts        # On-demand PDF.js page canvas renderer
│   │   └── userSync.ts         # Firestore saved-books & reading-progress merge/sync
│   ├── three/
│   │   ├── Book3D.tsx          # Procedural hardcover mesh, curved page-flip physics & lighting
│   │   └── pageTexture.ts      # 1024x1440 CanvasTexture renderer & spread ±2 LRU pool
│   ├── types/
│   │   └── book.ts             # Strict TypeScript domain types
│   └── utils/
│       ├── audioRustle.ts      # Synthesized Web Audio API page-turn sound
│       ├── fileValidation.ts   # Magic-byte & UTF-8 upload validation
│       └── readingStorage.ts   # localStorage helpers for progress, saved books & theme
├── .env.example                # Required Vite Firebase environment variables
├── vercel.json                 # Vercel rewrites & cache/security headers
└── vite.config.ts              # Vite dev/preview /api/gutenberg middleware & Tailwind plugin
```

---

## Local Development

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables (optional—for Google Sign-In & Cloud Sync)**
   Copy `.env.example` to `.env` and fill in your Firebase Web App credentials:
   ```bash
   cp .env.example .env
   ```
   *(If `.env` is omitted, Voluma runs cleanly in local-only mode using `localStorage`.)*

3. **Start the development server**
   ```bash
   npm run dev
   ```

4. **Available Scripts**
   - `npm run dev` — Start Vite dev server (with `/api/gutenberg` proxy middleware)
   - `npm run typecheck` — Run strict TypeScript checking (`tsc -b --noEmit`)
   - `npm run build` — Typecheck and bundle production assets into `dist/`
   - `npm run preview` — Preview the production build locally

---

## Firebase Setup (Google Login & Firestore)

1. In the [Firebase Console](https://console.firebase.google.com/), open **Build → Authentication → Sign-in method** and enable **Google**.
2. Under **Authentication → Settings → Authorized domains**, ensure `localhost` (and your production domain) is listed.
3. Under **Build → Firestore Database**, create a database and publish security rules restricting each user to their own document:
   ```text
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId} {
         allow read, write: if request.auth != null && request.auth.uid == userId;
       }
     }
   }
   ```

---

## Deploying to Vercel

1. Push the repository to GitHub/GitLab/Bitbucket (`.gitignore` excludes `.env` and `node_modules`).
2. Import the project in **Vercel** with the **Vite** framework preset.
3. Add all `VITE_FIREBASE_*` keys from `.env.example` under **Project Settings → Environment Variables**.
4. Deploy—[vercel.json](vercel.json) and [api/gutenberg.ts](api/gutenberg.ts) automatically configure SPA routing and 30-day edge caching for public-domain texts.
5. Add your `*.vercel.app` domain under **Firebase Console → Authentication → Settings → Authorized domains**.
