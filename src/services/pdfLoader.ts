import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {
  BookEntry,
  BookPage,
  LoadedBook,
  PageHighlightBox,
  PdfLinkAnnotation,
  PdfOutlineItem,
  PdfPageSearchIndex,
  PdfWordBox,
} from '../types/book';
import { validateUploadedBookFile } from '../utils/fileValidation';
import { createLocalBookId } from '../utils/uploadedBooksStorage';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const pdfLinkCache = new WeakMap<PDFDocumentProxy, Map<number, readonly PdfLinkAnnotation[]>>();
const pdfSearchCache = new WeakMap<PDFDocumentProxy, Map<number, PdfPageSearchIndex>>();

function getPdfJsDocumentAssets() {
  const assetOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/pdfjs`
      : '/pdfjs';
  return {
    cMapUrl: `${assetOrigin}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetOrigin}/standard_fonts/`,
    iccUrl: `${assetOrigin}/iccs/`,
    wasmUrl: `${assetOrigin}/wasm/`,
  };
}

async function resolveDestinationPage(
  pdfDocument: PDFDocumentProxy,
  dest: unknown
): Promise<number | null> {
  try {
    let resolved = dest;
    if (typeof resolved === 'string') {
      resolved = await pdfDocument.getDestination(resolved);
    }
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    if (typeof ref === 'number' && Number.isFinite(ref)) {
      return Math.max(1, Math.min(pdfDocument.numPages, Math.floor(ref) + 1));
    }
    if (ref && typeof ref === 'object') {
      const idx = await pdfDocument.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      if (Number.isFinite(idx)) {
        return Math.max(1, Math.min(pdfDocument.numPages, idx + 1));
      }
    }
  } catch {
    // Ignore malformed PDF destinations
  }
  return null;
}

export async function extractPdfOutline(
  pdfDocument: PDFDocumentProxy
): Promise<PdfOutlineItem[]> {
  try {
    const rawOutline = await pdfDocument.getOutline();
    if (!rawOutline || rawOutline.length === 0) return [];

    const items: PdfOutlineItem[] = [];
    const maxItems = 350;

    const walk = async (
      nodes: NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>,
      level: number
    ) => {
      for (const node of nodes) {
        if (items.length >= maxItems) return;
        const title = node.title?.trim();
        if (title) {
          const pageNum = await resolveDestinationPage(pdfDocument, node.dest);
          if (pageNum !== null) {
            items.push({
              id: `outline-${items.length}-${pageNum}`,
              title,
              pageNumber: pageNum,
              level,
            });
          }
        }
        if (node.items && node.items.length > 0 && level < 3) {
          await walk(node.items, level + 1);
        }
      }
    };

    await walk(rawOutline, 0);
    return items;
  } catch {
    return [];
  }
}

async function finalizeLoadedPdfDocument(
  pdfDocument: PDFDocumentProxy,
  book: Pick<BookEntry, 'id' | 'title' | 'author'>
): Promise<LoadedBook> {
  let pageAspectRatio = 2.08 / 2.94;
  try {
    const firstPage = await pdfDocument.getPage(1);
    const vp = firstPage.getViewport({ scale: 1 });
    if (vp.width > 0 && vp.height > 0) {
      pageAspectRatio = Math.min(1.5, Math.max(0.54, vp.width / vp.height));
    }
  } catch {
    // Fallback to standard folio ratio
  }

  const outline = await extractPdfOutline(pdfDocument);
  const chapterByPage = new Map<number, string>();
  for (const item of outline) {
    if (!chapterByPage.has(item.pageNumber)) {
      chapterByPage.set(item.pageNumber, item.title);
    }
  }

  let activeChapterTitle = '';
  const pages: BookPage[] = Array.from({ length: pdfDocument.numPages }, (_, index) => {
    const pageNumber = index + 1;
    const matchedOutline = chapterByPage.get(pageNumber);
    if (matchedOutline) {
      activeChapterTitle = matchedOutline;
    }
    return {
      pageNumber,
      kind: 'pdf',
      pdfPageNumber: pageNumber,
      chapterTitle: activeChapterTitle || `Page ${pageNumber}`,
      text: '',
    };
  });

  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    pages,
    source: 'pdf',
    totalWords: pdfDocument.numPages * 250,
    pdfDocument,
    outline,
    pageAspectRatio,
  };
}

export async function loadPdfFromUrl(
  url: string,
  book: Pick<BookEntry, 'id' | 'title' | 'author'>
): Promise<LoadedBook> {
  const assets = getPdfJsDocumentAssets();
  const pdfDocument: PDFDocumentProxy = await pdfjsLib.getDocument({
    url,
    rangeChunkSize: 65536,
    disableAutoFetch: true,
    disableStream: false,
    ...assets,
  }).promise;

  return finalizeLoadedPdfDocument(pdfDocument, book);
}

export async function loadPdfFromBuffer(
  buffer: ArrayBuffer,
  book: Pick<BookEntry, 'id' | 'title' | 'author'>
): Promise<LoadedBook> {
  // Pass a detached-safe copy so the caller's stored ArrayBuffer remains intact for IndexedDB
  const data = new Uint8Array(buffer.slice(0));
  const assets = getPdfJsDocumentAssets();
  const pdfDocument: PDFDocumentProxy = await pdfjsLib.getDocument({
    data,
    ...assets,
  }).promise;

  return finalizeLoadedPdfDocument(pdfDocument, book);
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
  const renderCtx = renderCanvas.getContext('2d', { alpha: false });
  if (!renderCtx) return;

  renderCtx.fillStyle = '#FFFFFF';
  renderCtx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);

  await page.render({
    canvasContext: renderCtx,
    viewport,
    canvas: renderCanvas,
    intent: 'display',
  }).promise;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(renderCanvas, offsetX, offsetY);
  renderCanvas.width = 0;
  renderCanvas.height = 0;
}

export async function renderPdfCoverDataUrl(
  pdfDocument: PDFDocumentProxy,
  width = 360,
  height = 540
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  await renderPdfCoverToCanvas(pdfDocument, canvas);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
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

  ctx.fillStyle = '#000000';
  ctx.textAlign = 'left';
  const marginX = Math.round(width * 0.09);
  const maxW = width - marginX * 2;
  let cursorY = Math.round(height * 0.08);
  const lineH = Math.round(width * 0.036);
  ctx.font = `500 ${Math.round(width * 0.024)}px "Lora", "Newsreader", Georgia, serif`;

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

/**
 * Render a PDF page directly onto an HTML canvas (single pass, no double-canvas copy or ctx.filter).
 */
export async function renderPdfPageFlatToCanvas(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number,
  canvas: HTMLCanvasElement,
  paperColor = '#FFFFFF',
  signal?: AbortSignal,
  targetWidthPx?: number
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx || signal?.aborted) return;

  const page = await pdfDocument.getPage(pdfPageNumber);
  if (signal?.aborted) return;

  const base = page.getViewport({ scale: 1 });
  const desiredWidth = Math.max(64, Math.round(targetWidthPx ?? canvas.width));
  let renderedOk = false;
  let hasInk = false;

  if (base.width > 0 && base.height > 0) {
    const viewport = page.getViewport({ scale: Math.max(0.1, desiredWidth / base.width) });
    const renderW = Math.max(1, Math.round(viewport.width));
    const renderH = Math.max(1, Math.round(viewport.height));
    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }

    let renderTask: ReturnType<typeof page.render> | null = null;
    const onAbort = () => {
      renderTask?.cancel();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, renderW, renderH);

      renderTask = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
        intent: 'display',
      });
      await renderTask.promise;

      if (!signal?.aborted) {
        hasInk = hasVisiblePdfContent(canvas);
        if (hasInk) {
          const upperPaper = paperColor.toUpperCase();
          if (upperPaper === '#F1E6CE') {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.fillStyle = '#F1E6CE';
            ctx.fillRect(0, 0, renderW, renderH);
            ctx.restore();
          } else if (upperPaper === '#1E1D1B') {
            ctx.save();
            ctx.globalCompositeOperation = 'difference';
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, renderW, renderH);
            ctx.globalCompositeOperation = 'lighten';
            ctx.fillStyle = '#1E1D1B';
            ctx.fillRect(0, 0, renderW, renderH);
            ctx.restore();
          }
        }
        renderedOk = true;
      }
    } catch (err) {
      if (!signal?.aborted) {
        console.warn(`PDF.js canvas render failed on page ${pdfPageNumber}:`, err);
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  if (signal?.aborted) return;

  if (!renderedOk || !hasInk) {
    await renderPdfTextFallback(
      page,
      ctx,
      pdfPageNumber,
      canvas.width,
      canvas.height,
      paperColor,
      !renderedOk
    );
  }
}

export function drawSearchHighlightsOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  highlights: readonly PageHighlightBox[] | undefined,
  isNight = false
): void {
  if (!highlights || highlights.length === 0) return;
  ctx.save();
  ctx.lineWidth = Math.max(1.5, width * 0.0014);
  for (const box of highlights) {
    const x = (box.x / 100) * width;
    const y = (box.y / 100) * height;
    const w = Math.max(4, (box.w / 100) * width);
    const h = Math.max(6, (box.h / 100) * height);
    ctx.fillStyle = box.active
      ? isNight
        ? 'rgba(249, 115, 22, 0.45)'
        : 'rgba(249, 115, 22, 0.38)'
      : isNight
        ? 'rgba(250, 204, 21, 0.34)'
        : 'rgba(250, 204, 21, 0.42)';
    ctx.strokeStyle = box.active
      ? 'rgba(234, 88, 12, 0.92)'
      : isNight
        ? 'rgba(251, 191, 36, 0.8)'
        : 'rgba(202, 138, 4, 0.72)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
  }
  ctx.restore();
}

export async function renderPdfPageToCanvas(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number,
  canvas: HTMLCanvasElement,
  paperColor: string,
  gutterColor: string,
  side: 'left' | 'right' | 'none',
  highlights?: readonly PageHighlightBox[],
  signal?: AbortSignal,
  targetWidthPx?: number
): Promise<void> {
  await renderPdfPageFlatToCanvas(
    pdfDocument,
    pdfPageNumber,
    canvas,
    paperColor,
    signal,
    targetWidthPx
  );
  if (signal?.aborted) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;

  drawSearchHighlightsOnCanvas(
    ctx,
    width,
    height,
    highlights,
    paperColor.toUpperCase() === '#1E1D1B'
  );

  if (side === 'none') return;

  // Two-stage curved spine fold shadow matching DearFlip's center binding crease
  const isDarkTheme = paperColor.toUpperCase() === '#1E1D1B';
  const isSepiaTheme = paperColor.toUpperCase() === '#F1E6CE';
  const gutterW = Math.max(12, Math.round(width * 0.062));
  const gutterX0 = side === 'left' ? width : 0;
  const gutterX1 = side === 'left' ? width - gutterW : gutterW;
  const gutterGrad = ctx.createLinearGradient(gutterX0, 0, gutterX1, 0);
  void gutterColor;
  gutterGrad.addColorStop(
    0,
    isDarkTheme ? 'rgba(0, 0, 0, 0.62)' : isSepiaTheme ? 'rgba(36, 20, 6, 0.40)' : 'rgba(12, 15, 22, 0.36)'
  );
  gutterGrad.addColorStop(
    0.08,
    isDarkTheme ? 'rgba(0, 0, 0, 0.34)' : isSepiaTheme ? 'rgba(36, 20, 6, 0.20)' : 'rgba(12, 15, 22, 0.17)'
  );
  gutterGrad.addColorStop(
    0.26,
    isDarkTheme ? 'rgba(0, 0, 0, 0.14)' : isSepiaTheme ? 'rgba(36, 20, 6, 0.075)' : 'rgba(12, 15, 22, 0.065)'
  );
  gutterGrad.addColorStop(
    0.6,
    isDarkTheme ? 'rgba(0, 0, 0, 0.035)' : isSepiaTheme ? 'rgba(36, 20, 6, 0.02)' : 'rgba(12, 15, 22, 0.018)'
  );
  gutterGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gutterGrad;
  ctx.fillRect(side === 'left' ? width - gutterW : 0, 0, gutterW, height);
}

export async function renderPdfPageThumbnail(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number,
  targetWidth = 180,
  paperColor = '#FFFFFF'
): Promise<string | null> {
  try {
    const page = await pdfDocument.getPage(pdfPageNumber);
    const unscaled = page.getViewport({ scale: 1 });
    if (unscaled.width <= 0 || unscaled.height <= 0) return null;
    const scale = targetWidth / unscaled.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = paperColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
      intent: 'display',
    }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } catch {
    return null;
  }
}

export async function extractPdfPageLinks(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number
): Promise<readonly PdfLinkAnnotation[]> {
  let perDoc = pdfLinkCache.get(pdfDocument);
  if (!perDoc) {
    perDoc = new Map();
    pdfLinkCache.set(pdfDocument, perDoc);
  }
  const cached = perDoc.get(pdfPageNumber);
  if (cached) return cached;

  try {
    const page = await pdfDocument.getPage(pdfPageNumber);
    const viewport = page.getViewport({ scale: 1 });
    if (viewport.width <= 0 || viewport.height <= 0) {
      perDoc.set(pdfPageNumber, []);
      return [];
    }

    const annotations = await page.getAnnotations({ intent: 'display' });
    const links: PdfLinkAnnotation[] = [];

    for (const annot of annotations) {
      if (annot?.subtype !== 'Link' || !Array.isArray(annot.rect) || annot.rect.length !== 4) {
        continue;
      }

      const [rx1, ry1, rx2, ry2] = annot.rect as [number, number, number, number];
      const [x1, y1] = viewport.convertToViewportPoint(rx1, ry1);
      const [x2, y2] = viewport.convertToViewportPoint(rx2, ry2);
      const minX = Math.max(0, Math.min(x1, x2)) / viewport.width;
      const maxX = Math.min(viewport.width, Math.max(x1, x2)) / viewport.width;
      const minY = Math.max(0, Math.min(y1, y2)) / viewport.height;
      const maxY = Math.min(viewport.height, Math.max(y1, y2)) / viewport.height;
      const w = maxX - minX;
      const h = maxY - minY;
      if (w <= 0.002 || h <= 0.002) continue;

      const rawUrl = typeof annot.url === 'string' ? annot.url.trim() : '';
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (
            parsed.protocol === 'http:' ||
            parsed.protocol === 'https:' ||
            parsed.protocol === 'mailto:'
          ) {
            links.push({
              x: minX,
              y: minY,
              w,
              h,
              kind: 'external',
              url: parsed.toString(),
            });
          }
        } catch {
          // Skip invalid URLs
        }
        continue;
      }

      if (annot.dest !== undefined && annot.dest !== null) {
        const targetPage = await resolveDestinationPage(pdfDocument, annot.dest);
        if (targetPage !== null) {
          links.push({
            x: minX,
            y: minY,
            w,
            h,
            kind: 'internal',
            targetPage,
          });
        }
      }
    }

    perDoc.set(pdfPageNumber, links);
    return links;
  } catch {
    perDoc.set(pdfPageNumber, []);
    return [];
  }
}

export function normalizeSearchToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}]+/gu, '');
}

export async function extractPdfPageSearchIndex(
  pdfDocument: PDFDocumentProxy,
  pdfPageNumber: number
): Promise<PdfPageSearchIndex> {
  let perDoc = pdfSearchCache.get(pdfDocument);
  if (!perDoc) {
    perDoc = new Map();
    pdfSearchCache.set(pdfDocument, perDoc);
  }
  const cached = perDoc.get(pdfPageNumber);
  if (cached) return cached;

  try {
    const page = await pdfDocument.getPage(pdfPageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const words: PdfWordBox[] = [];
    const textChunks: string[] = [];

    for (const item of content.items) {
      if (!('str' in item) || !item.str) continue;
      const rawStr = item.str;
      if (!rawStr.trim()) {
        if (item.hasEOL) textChunks.push('\n');
        continue;
      }

      textChunks.push(rawStr + (item.hasEOL ? '\n' : ' '));

      if (viewport.width > 0 && viewport.height > 0 && Array.isArray(item.transform)) {
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const fontH = Math.max(6, Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || item.height || 12);
        const itemW = Math.max(4, item.width || rawStr.length * fontH * 0.5);
        const itemX = tx[4] ?? 0;
        const itemY = (tx[5] ?? 0) - fontH * 0.85;

        const tokenMatches = [...rawStr.matchAll(/\S+/g)];
        const totalLen = Math.max(1, rawStr.length);
        for (const match of tokenMatches) {
          const wordStr = match[0];
          const norm = normalizeSearchToken(wordStr);
          if (!norm) continue;
          const startIdx = match.index ?? 0;
          const fracStart = startIdx / totalLen;
          const fracWidth = Math.max(0.05, wordStr.length / totalLen);
          const wx = ((itemX + itemW * fracStart) / viewport.width) * 100;
          const wy = (itemY / viewport.height) * 100;
          const ww = ((itemW * fracWidth) / viewport.width) * 100;
          const wh = ((fontH * 1.15) / viewport.height) * 100;
          if (wx >= -5 && wx <= 105 && wy >= -5 && wy <= 105) {
            words.push({
              x: Math.max(0, Math.min(99, wx)),
              y: Math.max(0, Math.min(99, wy)),
              w: Math.max(0.5, Math.min(100 - Math.max(0, wx), ww)),
              h: Math.max(0.8, Math.min(100 - Math.max(0, wy), wh)),
              norm,
            });
          }
        }
      }
    }

    const text = textChunks.join('').replace(/[ \t]+/g, ' ').trim();
    const normalizedText = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    const result: PdfPageSearchIndex = {
      pageNumber: pdfPageNumber,
      text,
      normalizedText,
      words,
    };
    perDoc.set(pdfPageNumber, result);
    return result;
  } catch {
    const empty: PdfPageSearchIndex = {
      pageNumber: pdfPageNumber,
      text: '',
      normalizedText: '',
      words: [],
    };
    perDoc.set(pdfPageNumber, empty);
    return empty;
  }
}

export function findPdfPageHighlightBoxes(
  index: PdfPageSearchIndex,
  query: string
): PageHighlightBox[] {
  const qTokens = query
    .trim()
    .split(/\s+/)
    .map(normalizeSearchToken)
    .filter((t) => t.length >= 2);
  if (qTokens.length === 0 || index.words.length === 0) return [];

  const boxes: PageHighlightBox[] = [];
  const words = index.words;
  const qLen = qTokens.length;

  for (let i = 0; i <= words.length - qLen; i++) {
    let matched = true;
    for (let k = 0; k < qLen; k++) {
      const wordNorm = words[i + k]!.norm;
      const target = qTokens[k]!;
      if (qLen === 1) {
        if (!wordNorm.includes(target)) {
          matched = false;
          break;
        }
      } else if (k === 0 || k === qLen - 1) {
        if (!wordNorm.includes(target)) {
          matched = false;
          break;
        }
      } else if (wordNorm !== target) {
        matched = false;
        break;
      }
    }

    if (matched) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let k = 0; k < qLen; k++) {
        const w = words[i + k]!;
        minX = Math.min(minX, w.x);
        minY = Math.min(minY, w.y);
        maxX = Math.max(maxX, w.x + w.w);
        maxY = Math.max(maxY, w.y + w.h);
      }
      if (Number.isFinite(minX)) {
        boxes.push({
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
        });
      }
    }
  }
  return boxes;
}
