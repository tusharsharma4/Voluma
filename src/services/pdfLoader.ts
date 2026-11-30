import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BookEntry, BookPage, LoadedBook } from '../types/book';
import { validateUploadedBookFile } from '../utils/fileValidation';
import { createLocalBookId } from '../utils/uploadedBooksStorage';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export async function loadPdfFromBuffer(
  buffer: ArrayBuffer,
  book: Pick<BookEntry, 'id' | 'title' | 'author'>
): Promise<LoadedBook> {
  // Pass a detached-safe copy so the caller's stored ArrayBuffer remains intact for IndexedDB
  const data = new Uint8Array(buffer.slice(0));
  const pdfDocument: PDFDocumentProxy = await pdfjsLib.getDocument({ data }).promise;

  const pages: BookPage[] = Array.from({ length: pdfDocument.numPages }, (_, index) => ({
    pageNumber: index + 1,
    kind: 'pdf',
    pdfPageNumber: index + 1,
    chapterTitle: `Page ${index + 1}`,
    text: '',
  }));

  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    pages,
    source: 'pdf',
    totalWords: pdfDocument.numPages * 250,
    pdfDocument,
  };
}

export async function parseLocalPdfFile(
  file: File,
  metadata?: { title?: string; author?: string; accentColor?: string }
): Promise<{ book: BookEntry; loaded: LoadedBook; rawBuffer: ArrayBuffer }> {
  const verifiedKind = await validateUploadedBookFile(file);
  if (verifiedKind !== 'pdf') {
    throw new Error('Expected a valid PDF (%PDF-) document.');
  }
  const rawBuffer = await file.arrayBuffer();

  const derivedTitle =
    metadata?.title?.trim() ||
    file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() ||
    'Untitled PDF Edition';
  const derivedAuthor = metadata?.author?.trim() || 'Uploaded PDF Document';
  const accentColor = metadata?.accentColor || '#C85A32';
  const localId = createLocalBookId();

  const tempBook: BookEntry = {
    id: localId,
    title: derivedTitle,
    author: derivedAuthor,
    genre: 'Classics',
    year: new Date().getFullYear(),
    coverUrl: '',
    accentColor,
    summary: '',
  };

  const loaded = await loadPdfFromBuffer(rawBuffer, tempBook);

  const book: BookEntry = {
    ...tempBook,
    summary: `Uploaded PDF volume (${file.name}, ${loaded.pages.length} pages) saved locally for 3D reading.`,
  };

  return { book, loaded, rawBuffer };
}

export async function renderPdfPageToCanvas(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number,
  canvas: HTMLCanvasElement,
  paperColor: string,
  gutterColor: string,
  side: 'left' | 'right'
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;

  // Fill warm paper canvas base
  ctx.fillStyle = paperColor;
  ctx.fillRect(0, 0, width, height);

  const page = await pdfDocument.getPage(pdfPageNumber);
  const unscaled = page.getViewport({ scale: 1 });

  const padX = 48;
  const padY = 56;
  const availW = width - padX * 2;
  const availH = height - padY * 2;
  const scale = Math.min(availW / unscaled.width, availH / unscaled.height);
  const viewport = page.getViewport({ scale });

  const offsetX = Math.floor((width - viewport.width) / 2);
  const offsetY = Math.floor((height - viewport.height) / 2);

  // Offscreen render onto a temp canvas so PDF's own white background blends cleanly
  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = Math.ceil(viewport.width);
  renderCanvas.height = Math.ceil(viewport.height);
  const renderCtx = renderCanvas.getContext('2d');
  if (renderCtx) {
    await page.render({
      canvasContext: renderCtx,
      viewport,
      canvas: renderCanvas,
    }).promise;
    ctx.drawImage(renderCanvas, offsetX, offsetY);
  }

  // Subtle inner spine gutter shadow so PDF blends naturally into 3D pages
  const gutterX0 = side === 'left' ? width : 0;
  const gutterX1 = side === 'left' ? width - 90 : 90;
  const gutterGrad = ctx.createLinearGradient(gutterX0, 0, gutterX1, 0);
  gutterGrad.addColorStop(0, gutterColor);
  gutterGrad.addColorStop(0.5, 'rgba(0,0,0,0.04)');
  gutterGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gutterGrad;
  ctx.fillRect(side === 'left' ? width - 90 : 0, 0, 90, height);
}
