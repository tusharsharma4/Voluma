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
  const assetOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/pdfjs`
      : '/pdfjs';
  const pdfDocument: PDFDocumentProxy = await pdfjsLib.getDocument({
    data,
    cMapUrl: `${assetOrigin}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetOrigin}/standard_fonts/`,
    iccUrl: `${assetOrigin}/iccs/`,
    wasmUrl: `${assetOrigin}/wasm/`,
  }).promise;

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

export async function renderPdfCoverToCanvas(
  pdfDocument: PDFDocumentProxy,
  canvas: HTMLCanvasElement
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  const page = await pdfDocument.getPage(1);
  const unscaled = page.getViewport({ scale: 1 });
  if (unscaled.width <= 0 || unscaled.height <= 0) return;

  // Fill full cover board cleanly (cover-fit crop so no uneven blank strips appear on the jacket)
  const scale = Math.max(width / unscaled.width, height / unscaled.height);
  const viewport = page.getViewport({ scale });
  const offsetX = Math.floor((width - viewport.width) / 2);
  const offsetY = Math.floor((height - viewport.height) / 2);

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = Math.max(1, Math.ceil(viewport.width));
  renderCanvas.height = Math.max(1, Math.ceil(viewport.height));
  const renderCtx = renderCanvas.getContext('2d');
  if (!renderCtx) return;

  renderCtx.fillStyle = '#F7F5F0';
  renderCtx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);

  await page.render({
    canvasContext: renderCtx,
    viewport,
    canvas: renderCanvas,
  }).promise;

  ctx.fillStyle = '#F7F5F0';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(renderCanvas, offsetX, offsetY);
}

function hasVisiblePdfContent(sourceCanvas: HTMLCanvasElement): boolean {
  const probe = document.createElement('canvas');
  probe.width = 64;
  probe.height = 90;
  const pCtx = probe.getContext('2d');
  if (!pCtx) return true;
  pCtx.drawImage(sourceCanvas, 0, 0, probe.width, probe.height);
  const { data } = pCtx.getImageData(0, 0, probe.width, probe.height);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] ?? 0;
    if (a < 16) continue;
    const r = data[i] ?? 255;
    const g = data[i + 1] ?? 255;
    const b = data[i + 2] ?? 255;
    if (r < 244 || g < 244 || b < 244) {
      return true;
    }
  }
  return false;
}

async function renderPdfTextFallback(
  page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>,
  ctx: CanvasRenderingContext2D,
  pdfPageNumber: number,
  width: number,
  height: number,
  paperColor: string,
  showEmptyLabel: boolean
): Promise<void> {
  const content = await page.getTextContent();
  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;

  for (const item of content.items) {
    if (!('str' in item)) continue;
    const y = Math.round((item.transform?.[5] as number | undefined) ?? 0);
    if (lastY !== null && Math.abs(y - lastY) > 6 && currentLine.trim()) {
      lines.push(currentLine.trim());
      currentLine = '';
    }
    currentLine += item.str + (item.hasEOL ? '\n' : ' ');
    lastY = y;
  }
  if (currentLine.trim()) lines.push(currentLine.trim());

  const extracted = lines.join('\n').replace(/[ \t]+/g, ' ').trim();
  ctx.fillStyle = paperColor;
  ctx.fillRect(0, 0, width, height);

  if (!extracted) {
    if (showEmptyLabel) {
      ctx.fillStyle = '#6B655C';
      ctx.textAlign = 'center';
      ctx.font = `400 ${Math.round(width * 0.024)}px "Newsreader", Georgia, serif`;
      ctx.fillText(`Page ${pdfPageNumber}`, width / 2, height / 2);
    }
    return;
  }

  ctx.fillStyle = '#1A1816';
  ctx.textAlign = 'left';
  const marginX = Math.round(width * 0.09);
  const maxW = width - marginX * 2;
  let cursorY = Math.round(height * 0.08);
  const lineH = Math.round(width * 0.036);
  ctx.font = `400 ${Math.round(width * 0.024)}px "Newsreader", Georgia, serif`;

  for (const para of extracted.split('\n')) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxW) {
        line = candidate;
      } else {
        ctx.fillText(line, marginX, cursorY);
        cursorY += lineH;
        line = word;
        if (cursorY > height - marginX) break;
      }
    }
    if (line && cursorY <= height - marginX) {
      ctx.fillText(line, marginX, cursorY);
      cursorY += lineH * 1.3;
    }
    if (cursorY > height - marginX) break;
  }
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
  const page = await pdfDocument.getPage(pdfPageNumber);
  const unscaled = page.getViewport({ scale: 1 });

  let renderedOk = false;
  let hasInk = false;
  if (unscaled.width > 0 && unscaled.height > 0) {
    const padX = 8;
    const padY = 10;
    const availW = width - padX * 2;
    const availH = height - padY * 2;
    const scale = Math.min(availW / unscaled.width, availH / unscaled.height);
    const viewport = page.getViewport({ scale });

    const offsetX = Math.floor((width - viewport.width) / 2);
    const offsetY = Math.floor((height - viewport.height) / 2);

    const renderCanvas = document.createElement('canvas');
    renderCanvas.width = Math.max(1, Math.ceil(viewport.width));
    renderCanvas.height = Math.max(1, Math.ceil(viewport.height));
    const renderCtx = renderCanvas.getContext('2d');
    if (renderCtx) {
      try {
        await page.render({
          canvasContext: renderCtx,
          viewport,
          canvas: renderCanvas,
        }).promise;

        hasInk = hasVisiblePdfContent(renderCanvas);
        if (hasInk) {
          ctx.fillStyle = paperColor;
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(renderCanvas, offsetX, offsetY);
        }
        renderedOk = true;
      } catch (err) {
        console.warn(`PDF.js canvas render failed on page ${pdfPageNumber}:`, err);
      }
    }
  }

  if (!renderedOk || !hasInk) {
    await renderPdfTextFallback(page, ctx, pdfPageNumber, width, height, paperColor, !renderedOk);
  }

  // Subtle inner spine gutter shadow so PDF blends naturally into 3D pages
  const gutterX0 = side === 'left' ? width : 0;
  const gutterX1 = side === 'left' ? width - 72 : 72;
  const gutterGrad = ctx.createLinearGradient(gutterX0, 0, gutterX1, 0);
  gutterGrad.addColorStop(0, gutterColor);
  gutterGrad.addColorStop(0.55, 'rgba(0,0,0,0.025)');
  gutterGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gutterGrad;
  ctx.fillRect(side === 'left' ? width - 72 : 0, 0, 72, height);
}
