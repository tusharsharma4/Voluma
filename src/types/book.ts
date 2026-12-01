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
] as const;

export type BookGenre = (typeof BOOK_GENRES)[number];

export const OL_BOOK_ID_OFFSET = 1_000_000_000;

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
