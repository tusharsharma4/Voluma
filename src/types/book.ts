import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

export const BOOK_GENRES = [
  'Fiction',
  'Sci-Fi',
  'Fantasy',
  'Mystery',
  'Philosophy',
  'History',
  'Romance',
  'Horror',
  'Adventure',
  'Classics',
  'Nonfiction',
] as const;

export type BookGenre = (typeof BOOK_GENRES)[number];

export const OL_BOOK_ID_OFFSET = 1_000_000_000;

export type FlipbookCoverStyle = 'hardcover' | 'softcover';
export type FlipbookDisplayMode = 'auto' | 'double' | 'single';
export type FlipbookDirection = 'ltr' | 'rtl';
export type FlipbookCoverTheme = 'first-page' | 'cloth';

export interface FlipbookConfig {
  coverStyle?: FlipbookCoverStyle;
  displayMode?: FlipbookDisplayMode;
  direction?: FlipbookDirection;
  coverTheme?: FlipbookCoverTheme;
  defaultTheme?: ReadingTheme;
  enableSound?: boolean;
}

export interface PdfOutlineItem {
  id: string;
  title: string;
  pageNumber: number;
  level: number;
}

export interface PdfLinkAnnotation {
  /** Normalized 0..1 coordinates from top-left of the rendered PDF page */
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'internal' | 'external';
  targetPage?: number;
  url?: string;
}

export interface PdfWordBox {
  /** Normalized 0..100 percentage coordinates from top-left of the page */
  x: number;
  y: number;
  w: number;
  h: number;
  norm: string;
}

export interface PdfPageSearchIndex {
  pageNumber: number;
  text: string;
  normalizedText: string;
  words: readonly PdfWordBox[];
}

export interface PageHighlightBox {
  x: number;
  y: number;
  w: number;
  h: number;
  active?: boolean;
}

export interface PageBookmark {
  id: string;
  bookId: number;
  pageNumber: number;
  label: string;
  createdAt: number;
}

export interface BookEntry {
  id: number;
  title: string;
  author: string;
  genre: BookGenre;
  year: number;
  coverUrl: string;
  accentColor: string;
  summary: string;
  archiveSource?: 'gutenberg' | 'openlibrary' | 'cloudinary';
  openLibraryKey?: string;
  iaId?: string;
  iaIds?: readonly string[];
  contentUrl?: string;
  contentType?: 'pdf' | 'txt' | 'epub';
  flipbookConfig?: FlipbookConfig;
}

export interface OpenLibraryWorkDetails {
  workKey: string;
  description?: string;
  firstSentence?: string;
  subjects: string[];
  subjectPlaces?: string[];
  author?: {
    name: string;
    bio?: string;
    birthDate?: string;
    deathDate?: string;
    wikipedia?: string;
  };
}

export type BookPageKind = 'cover-page' | 'body' | 'colophon' | 'pdf';

export interface BookPage {
  pageNumber: number;
  text: string;
  chapterTitle?: string;
  kind: BookPageKind;
  pdfPageNumber?: number;
  illustrationUrl?: string;
  illustrationCaption?: string;
}

export type BookTextSource = 'gutendex' | 'openlibrary' | 'local' | 'pdf' | 'cloudinary';

export interface LoadedBook {
  bookId: number;
  title: string;
  author: string;
  pages: readonly BookPage[];
  source: BookTextSource;
  totalWords: number;
  pdfDocument?: PDFDocumentProxy;
  outline?: readonly PdfOutlineItem[];
  pageAspectRatio?: number;
}

export type ReadingTheme = 'paper' | 'sepia' | 'night';

export type SortOption = 'popular' | 'title' | 'year';

export type LibrarySection = 'library' | 'saved';

export interface LastReadProgress {
  bookId: number;
  currentSpread: number;
  totalSpreads: number;
  currentPage: number;
  totalPages: number;
  updatedAt: number;
}
