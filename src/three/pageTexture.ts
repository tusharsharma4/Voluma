import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as THREE from 'three';
import type {
  BookEntry,
  BookPage,
  PageHighlightBox,
  ReadingTheme,
} from '../types/book';
import { createEditorialPlateDataUrl } from '../utils/editorialPlates';
import {
  getCachedCoverImage,
  isLightHexColor,
  preloadCoverImage,
  sampleDominantCoverHex,
  shadeHexColor,
} from './coverImageCache';

export const PAGE_LOGICAL_WIDTH = 1024;
export const PAGE_LOGICAL_HEIGHT = 1440;
export const PAGE_TEX_WIDTH = 1536;
export const PAGE_TEX_HEIGHT = 2160;
const COVER_ASPECT = PAGE_LOGICAL_WIDTH / PAGE_LOGICAL_HEIGHT;
const BASE_PAGE_TEX_WIDTH = 1024;
const MAX_CACHED_PAGE_TEXTURES = 18;
const MAX_CACHE_PIXEL_BUDGET = 96_000_000;
const MAX_SINGLE_TEX_PIXELS = 8_600_000;

export interface PageTextureOptions {
  highlights?: readonly PageHighlightBox[];
  dpr?: number;
  zoom?: number;
  pageCssWidth?: number;
  pageAspectRatio?: number;
  highRes?: boolean;
  gutterSide?: 'left' | 'right' | 'none';
  syncFull?: boolean;
}

export interface TextureUpdateEvent {
  type: 'preview' | 'upgrade' | 'cover';
  baseKey?: string;
  pageIndex?: number;
  side?: 'left' | 'right';
}

export function quantizeZoomScale(zoom = 1): number {
  const clamped = Math.max(1, Math.min(2.25, zoom));
  return Math.ceil(clamped * 4) / 4;
}

export function computePageTextureDimensions({
  dpr = 1,
  zoom = 1,
  pageCssWidth,
  pageAspectRatio = PAGE_LOGICAL_WIDTH / PAGE_LOGICAL_HEIGHT,
  scaleMultiplier = 1,
  maxTextureSize = 4096,
}: {
  dpr?: number;
  zoom?: number;
  pageCssWidth?: number;
  pageAspectRatio?: number;
  scaleMultiplier?: number;
  maxTextureSize?: number;
}): [number, number] {
  const clampedDpr = Math.max(1, Math.min(2.5, dpr));
  const safeZoom = quantizeZoomScale(zoom);
  const safeAspect = Math.max(0.48, Math.min(1.75, pageAspectRatio));

  let w: number;
  if (pageCssWidth && pageCssWidth > 0) {
    // Match exact on-screen device pixels 1:1 (zoom step * dpr) so WebGL LinearFilter renders without mipmap blur
    w = Math.max(180, Math.round(pageCssWidth * clampedDpr * safeZoom * scaleMultiplier));
  } else {
    const effectiveFactor = Math.max(1.2, clampedDpr * safeZoom) * scaleMultiplier;
    w = Math.max(420, Math.round(BASE_PAGE_TEX_WIDTH * effectiveFactor));
  }
  let h = Math.max(240, Math.round(w / safeAspect));

  const maxDim = Math.max(1024, maxTextureSize);
  const longest = Math.max(w, h);
  if (longest > maxDim) {
    const ratio = maxDim / longest;
    w = Math.max(1, Math.floor(w * ratio));
    h = Math.max(1, Math.floor(h * ratio));
  }

  const pixels = w * h;
  if (pixels > MAX_SINGLE_TEX_PIXELS) {
    const ratio = Math.sqrt(MAX_SINGLE_TEX_PIXELS / pixels);
    w = Math.max(1, Math.floor(w * ratio));
    h = Math.max(1, Math.floor(h * ratio));
  }

  return [w, h];
}

function getHighlightSignature(highlights?: readonly PageHighlightBox[]): string {
  if (!highlights || highlights.length === 0) return 'none';
  let hash = 2166136261;
  for (const h of highlights) {
    const ints = [
      Math.round(h.x * 10000),
      Math.round(h.y * 10000),
      Math.round(h.w * 10000),
      Math.round(h.h * 10000),
      h.active ? 1 : 0,
    ];
    for (const v of ints) {
      hash ^= v;
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }
  return `${highlights.length}_${hash.toString(36)}`;
}

interface ThemePalette {
  paper: string;
  paperEdge: string;
  ink: string;
  mutedInk: string;
  rule: string;
  accentInk: string;
  gutterColor: string;
}

export const THEME_PALETTES: Record<ReadingTheme, ThemePalette> = {
  paper: {
    paper: '#FFFFFF',
    paperEdge: '#F2F3F5',
    ink: '#000000',
    mutedInk: '#1F2124',
    rule: '#D8DCE2',
    accentInk: '#8A3316',
    gutterColor: 'rgba(12, 16, 24, 0.42)',
  },
  sepia: {
    paper: '#F1E6CE',
    paperEdge: '#E2CFAF',
    ink: '#120A03',
    mutedInk: '#3D2918',
    rule: '#C8B088',
    accentInk: '#7A3015',
    gutterColor: 'rgba(40, 22, 6, 0.46)',
  },
  night: {
    paper: '#1E1D1B',
    paperEdge: '#272523',
    ink: '#EFECE4',
    mutedInk: '#ACA69B',
    rule: '#34322E',
    accentInk: '#E0A96D',
    gutterColor: 'rgba(0, 0, 0, 0.72)',
  },
};

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [canvas, ctx];
}

function resetLogicalScale(
  ctx: CanvasRenderingContext2D,
  logicalWidth = PAGE_LOGICAL_WIDTH,
  logicalHeight = PAGE_LOGICAL_HEIGHT
): void {
  ctx.setTransform(ctx.canvas.width / logicalWidth, 0, 0, ctx.canvas.height / logicalHeight, 0, 0);
}

function configureTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  mipmaps = false
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  if (mipmaps) {
    texture.anisotropy = Math.max(1, anisotropy);
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
  } else {
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
  }
  texture.needsUpdate = true;
  return texture;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  firstLineIndent = 0
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = words[0] ?? '';

  for (let i = 1; i < words.length; i++) {
    const word = words[i] ?? '';
    const candidate = `${line} ${word}`;
    const lineLimit = lines.length === 0 ? Math.max(80, maxWidth - firstLineIndent) : maxWidth;
    if (ctx.measureText(candidate).width <= lineLimit) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawJustifiedLine(
  ctx: CanvasRenderingContext2D,
  lineText: string,
  x: number,
  y: number,
  targetWidth: number,
  shouldJustify: boolean
): void {
  if (!shouldJustify) {
    ctx.fillText(lineText, x, y);
    return;
  }

  const words = lineText.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    ctx.fillText(lineText, x, y);
    return;
  }

  const wordWidths = words.map((w) => ctx.measureText(w).width);
  const sumWordWidths = wordWidths.reduce((acc, w) => acc + w, 0);
  const totalSpace = targetWidth - sumWordWidths;
  const gap = totalSpace / (words.length - 1);
  const normalSpace = ctx.measureText(' ').width;

  // Preserve natural spacing if a single huge token made the line unnaturally sparse
  if (gap < normalSpace * 0.45 || gap > normalSpace * 3.4) {
    ctx.fillText(lineText, x, y);
    return;
  }

  let cursorX = x;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const wWidth = wordWidths[i]!;
    if (i === words.length - 1) {
      // Pin final word's right edge flush with right margin
      ctx.fillText(word, x + targetWidth - wWidth, y);
    } else {
      ctx.fillText(word, cursorX, y);
      cursorX += wWidth + gap;
    }
  }
}

function paintPaperGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  side: 'left' | 'right'
): void {
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);

  if (palette.paper !== '#FFFFFF') {
    ctx.save();
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = 0.006;
    for (let y = 0; y < height; y += 6) {
      ctx.fillRect(0, y, width, 1);
    }

    let seed = side === 'left' ? 1337 : 7331;
    ctx.globalAlpha = 0.012;
    for (let i = 0; i < 4200; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = seed % width;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const y = seed % height;
      ctx.fillRect(x, y, 1 + (seed & 1), 1);
    }
    ctx.fillStyle = palette.paperEdge;
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 1800; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = seed % width;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const y = seed % height;
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.restore();
  }

  // Two-stage curved spine fold shadow matching DearFlip's center binding crease
  const isDarkTheme = palette.paper === '#1E1D1B';
  const isSepiaTheme = palette.paper === '#F1E6CE';
  const gutterWidth = Math.max(10, Math.round(width * 0.062));
  const gutterX0 = side === 'left' ? width : 0;
  const gutterX1 = side === 'left' ? width - gutterWidth : gutterWidth;
  const gutterGrad = ctx.createLinearGradient(gutterX0, 0, gutterX1, 0);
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
  ctx.fillRect(side === 'left' ? width - gutterWidth : 0, 0, gutterWidth, height);

  // Subtle cut paper edge hairline on outer edges
  ctx.save();
  ctx.strokeStyle = palette.paperEdge;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (side === 'left') {
    ctx.moveTo(width, 1);
    ctx.lineTo(1, 1);
    ctx.lineTo(1, height - 1);
    ctx.lineTo(width, height - 1);
  } else {
    ctx.moveTo(0, 1);
    ctx.lineTo(width - 1, 1);
    ctx.lineTo(width - 1, height - 1);
    ctx.lineTo(0, height - 1);
  }
  ctx.stroke();
  ctx.restore();
}

function drawOrnamentalRule(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  halfWidth: number,
  color: string
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.75;

  ctx.beginPath();
  ctx.moveTo(centerX - halfWidth, y);
  ctx.lineTo(centerX - 18, y);
  ctx.moveTo(centerX + 18, y);
  ctx.lineTo(centerX + halfWidth, y);
  ctx.stroke();

  ctx.translate(centerX, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-5, -5, 10, 10);
  ctx.restore();
}

function paintCoverPage(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  palette: ThemePalette,
  coverImage: HTMLImageElement | null
): void {
  resetLogicalScale(ctx);
  paintPaperGrain(ctx, PAGE_LOGICAL_WIDTH, PAGE_LOGICAL_HEIGHT, palette, 'right');

  const pad = 90;
  const innerW = PAGE_LOGICAL_WIDTH - pad * 2;
  const centerX = PAGE_LOGICAL_WIDTH / 2 + 12;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(pad - 8, 84, innerW + 16, PAGE_LOGICAL_HEIGHT - 168);
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 4, 96, innerW - 8, PAGE_LOGICAL_HEIGHT - 192);

  ctx.fillStyle = palette.mutedInk;
  ctx.font = '600 21px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`VOLUMA EDITION  •  ${book.genre.toUpperCase()}`, centerX, 170);

  ctx.fillStyle = palette.ink;
  ctx.font = '500 62px "Instrument Serif", "Newsreader", Georgia, serif';
  const titleLines = wrapLines(ctx, book.title, innerW - 90).slice(0, 4);
  let y = 266;
  for (const line of titleLines) {
    ctx.fillText(line, centerX, y);
    y += 70;
  }

  drawOrnamentalRule(ctx, centerX, y + 8, 150, palette.accentInk);
  y += 62;

  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 32px "Newsreader", "Lora", Georgia, serif';
  const authorLines = wrapLines(ctx, `by ${book.author}`, innerW - 110).slice(0, 2);
  for (const line of authorLines) {
    ctx.fillText(line, centerX, y);
    y += 44;
  }

  const frameW = 260;
  const frameH = 370;
  const frameX = centerX - frameW / 2;
  const frameY = Math.max(y + 24, 540);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = book.accentColor;
  ctx.fillRect(frameX, frameY, frameW, frameH);
  ctx.restore();

  if (coverImage && coverImage.complete && coverImage.naturalWidth > 10) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX + 5, frameY + 5, frameW - 10, frameH - 10);
    ctx.clip();
    const imgRatio = coverImage.naturalWidth / coverImage.naturalHeight;
    const boxRatio = (frameW - 10) / (frameH - 10);
    let drawW = frameW - 10;
    let drawH = frameH - 10;
    let drawX = frameX + 5;
    let drawY = frameY + 5;
    if (imgRatio > boxRatio) {
      drawW = drawH * imgRatio;
      drawX = frameX + 5 - (drawW - (frameW - 10)) / 2;
    } else {
      drawH = drawW / imgRatio;
      drawY = frameY + 5 - (drawH - (frameH - 10)) / 2;
    }
    ctx.drawImage(coverImage, drawX, drawY, drawW, drawH);
    ctx.restore();
  } else {
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(frameX + 5, frameY + 5, frameW - 10, frameH - 10);
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(frameX + 18, frameY + 18, frameW - 36, frameH - 36);
    ctx.fillStyle = '#000000';
    ctx.font = '500 32px "Instrument Serif", "Newsreader", Georgia, serif';
    const vignetteTitle = wrapLines(ctx, book.title, frameW - 56).slice(0, 4);
    let vy = frameY + frameH / 2 - (vignetteTitle.length * 32) / 2;
    for (const line of vignetteTitle) {
      ctx.fillText(line, centerX, vy);
      vy += 36;
    }
  }

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(frameX, frameY, frameW, frameH);

  let summaryY = frameY + frameH + 62;
  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 500 25px "Lora", Georgia, serif';
  const summaryLines = wrapLines(ctx, book.summary, innerW - 110).slice(0, 4);
  for (const line of summaryLines) {
    ctx.fillText(line, centerX, summaryY);
    summaryY += 36;
  }

  ctx.fillStyle = palette.mutedInk;
  ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.fillText(`FIRST PUBLISHED ${yearLabel}`, centerX, PAGE_LOGICAL_HEIGHT - 134);
}

function paintInsideFrontEndpaper(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  palette: ThemePalette
): void {
  resetLogicalScale(ctx);
  paintPaperGrain(ctx, PAGE_LOGICAL_WIDTH, PAGE_LOGICAL_HEIGHT, palette, 'left');

  const plateW = 540;
  const plateH = 680;
  const plateX = (PAGE_LOGICAL_WIDTH - plateW) / 2 - 14;
  const plateY = (PAGE_LOGICAL_HEIGHT - plateH) / 2;
  const cx = plateX + plateW / 2;

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(plateX, plateY, plateW, plateH);
  ctx.lineWidth = 1;
  ctx.strokeRect(plateX + 12, plateY + 12, plateW - 24, plateH - 24);

  ctx.textAlign = 'center';
  ctx.fillStyle = palette.accentInk;
  ctx.font = '600 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.fillText('EX LIBRIS', cx, plateY + 112);

  ctx.fillStyle = palette.ink;
  ctx.font = '500 44px "Instrument Serif", "Newsreader", Georgia, serif';
  ctx.fillText('Voluma.', cx, plateY + 168);

  drawOrnamentalRule(ctx, cx, plateY + 206, 115, palette.rule);

  ctx.fillStyle = palette.ink;
  ctx.font = '500 38px "Instrument Serif", "Newsreader", Georgia, serif';
  const lines = wrapLines(ctx, book.title, plateW - 110).slice(0, 4);
  let y = plateY + 296;
  for (const line of lines) {
    ctx.fillText(line, cx, y);
    y += 46;
  }

  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 26px "Newsreader", Georgia, serif';
  ctx.fillText(book.author, cx, y + 24);

  ctx.font = '500 19px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.fillText('Turn the page to begin reading', cx, plateY + plateH - 68);
}

function paintBodyOrColophonPage(
  ctx: CanvasRenderingContext2D,
  page: BookPage,
  totalPages: number,
  book: BookEntry,
  palette: ThemePalette,
  side: 'left' | 'right',
  fontScale = 1
): void {
  resetLogicalScale(ctx);
  paintPaperGrain(ctx, PAGE_LOGICAL_WIDTH, PAGE_LOGICAL_HEIGHT, palette, side);

  const marginLeft = side === 'right' ? 114 : 92;
  const marginRight = side === 'left' ? 114 : 92;
  const contentWidth = PAGE_LOGICAL_WIDTH - marginLeft - marginRight;
  const centerX = marginLeft + contentWidth / 2;

  if (page.kind === 'colophon') {
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(marginLeft, 160, contentWidth, PAGE_LOGICAL_HEIGHT - 320);
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.accentInk;
    ctx.font = '600 24px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText('FINIS', centerX, 450);

    drawOrnamentalRule(ctx, centerX, 495, 110, palette.rule);

    ctx.fillStyle = palette.ink;
    ctx.font = '500 46px "Instrument Serif", "Newsreader", Georgia, serif';
    const titleLines = wrapLines(ctx, book.title, contentWidth - 90).slice(0, 3);
    let cy = 580;
    for (const line of titleLines) {
      ctx.fillText(line, centerX, cy);
      cy += 54;
    }

    ctx.fillStyle = palette.mutedInk;
    ctx.font = 'italic 28px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, centerX, cy + 18);

    ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(`Page ${page.pageNumber} of ${totalPages}`, centerX, PAGE_LOGICAL_HEIGHT - 74);
    return;
  }

  // Running Header
  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 500 20px "Newsreader", "Lora", Georgia, serif';
  ctx.textAlign = 'center';
  const runningHeader =
    side === 'left'
      ? book.title
      : page.chapterTitle && page.chapterTitle !== 'Title Page'
        ? page.chapterTitle
        : book.author;
  const truncatedHeader =
    runningHeader.length > 44 ? `${runningHeader.slice(0, 42)}…` : runningHeader;
  ctx.fillText(truncatedHeader, centerX, 88);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginLeft, 110);
  ctx.lineTo(marginLeft + contentWidth, 110);
  ctx.stroke();

  let cursorY = 166;
  let hasChapterBanner = false;

  if (page.chapterTitle && page.chapterTitle !== 'Title Page') {
    const firstPara = page.text.split(/\n\n/)[0] ?? '';
    const showBanner = page.pageNumber === 2 || firstPara.length < 220;
    if (showBanner && page.chapterTitle.length <= 58) {
      hasChapterBanner = true;
      ctx.fillStyle = palette.accentInk;
      ctx.font = '600 26px "Newsreader", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(page.chapterTitle.toUpperCase(), centerX, cursorY);
      drawOrnamentalRule(ctx, centerX, cursorY + 24, 90, palette.rule);
      cursorY += 72;
    }
  }

  // Body Typography (line-height ~1.56 for razor-sharp readability, scaled by fontScale, with chapter Drop Caps)
  const clampedScale = Math.max(0.82, Math.min(1.28, fontScale));
  const bodyFontSize = Math.round(28 * clampedScale);
  const bodyFont = `600 ${bodyFontSize}px "Lora", Georgia, serif`;
  ctx.fillStyle = palette.ink;
  ctx.font = bodyFont;
  ctx.textAlign = 'left';

  const lineHeight = Math.round(bodyFontSize * 1.56);
  const paragraphGap = Math.round(18 * clampedScale);
  const firstIndentBase = Math.round(28 * clampedScale);
  const maxY = PAGE_LOGICAL_HEIGHT - 122;
  const paragraphs = page.text.split(/\n\s*\n+/).filter((p) => p.trim().length > 0);

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const rawPara = paragraphs[pIdx] ?? '';
    const trimmedPara = rawPara.trim();
    const useDropCap =
      pIdx === 0 &&
      hasChapterBanner &&
      trimmedPara.length > 40 &&
      /^[A-Za-z]$/.test(trimmedPara[0] ?? '');

    if (useDropCap && cursorY + lineHeight * 2 <= maxY) {
      const dropChar = trimmedPara[0]!.toUpperCase();
      const restText = trimmedPara.slice(1).trimStart();
      const dropFontSize = Math.round(lineHeight * 1.92);
      ctx.save();
      ctx.fillStyle = palette.accentInk;
      ctx.font = `700 ${dropFontSize}px "Newsreader", "Playfair Display", Georgia, serif`;
      const dropMetrics = ctx.measureText(dropChar);
      const dropAdvance = Math.max(Math.round(bodyFontSize * 1.45), Math.ceil(dropMetrics.width) + 12);
      ctx.fillText(dropChar, marginLeft, cursorY + Math.round(lineHeight * 0.94));
      ctx.restore();

      ctx.fillStyle = palette.ink;
      ctx.font = bodyFont;
      const wrappedDropLines = wrapLines(ctx, restText, contentWidth - dropAdvance, 0);
      const indentedCount = Math.min(2, wrappedDropLines.length);
      for (let lIdx = 0; lIdx < indentedCount; lIdx++) {
        if (cursorY > maxY) break;
        const lineText = wrappedDropLines[lIdx] ?? '';
        const isLast = lIdx === wrappedDropLines.length - 1;
        drawJustifiedLine(
          ctx,
          lineText,
          marginLeft + dropAdvance,
          cursorY,
          contentWidth - dropAdvance,
          !isLast
        );
        cursorY += lineHeight;
      }
      if (wrappedDropLines.length > 2) {
        const remainingWordsText = wrappedDropLines.slice(2).join(' ');
        const fullWidthLines = wrapLines(ctx, remainingWordsText, contentWidth, 0);
        for (let lIdx = 0; lIdx < fullWidthLines.length; lIdx++) {
          if (cursorY > maxY) break;
          const lineText = fullWidthLines[lIdx] ?? '';
          const isLast = lIdx === fullWidthLines.length - 1;
          drawJustifiedLine(ctx, lineText, marginLeft, cursorY, contentWidth, !isLast);
          cursorY += lineHeight;
        }
      }
      cursorY += paragraphGap;
      if (cursorY > maxY) break;
      continue;
    }

    const firstLineIndent = pIdx === 0 ? 0 : firstIndentBase;
    const lines = wrapLines(ctx, rawPara, contentWidth, firstLineIndent);

    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      if (cursorY > maxY) break;
      const lineText = lines[lIdx] ?? '';
      const xOffset = lIdx === 0 ? firstLineIndent : 0;
      const availableWidth = contentWidth - xOffset;
      const isLastLineOfParagraph = lIdx === lines.length - 1;
      drawJustifiedLine(
        ctx,
        lineText,
        marginLeft + xOffset,
        cursorY,
        availableWidth,
        !isLastLineOfParagraph
      );
      cursorY += lineHeight;
    }
    cursorY += paragraphGap;
    if (cursorY > maxY) break;
  }

  // Page Folio
  ctx.fillStyle = palette.mutedInk;
  ctx.font = '600 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${page.pageNumber}`, centerX, PAGE_LOGICAL_HEIGHT - 58);
}

function paintIllustrationPage(
  ctx: CanvasRenderingContext2D,
  page: BookPage,
  book: BookEntry,
  palette: ThemePalette,
  side: 'left' | 'right',
  theme: ReadingTheme,
  status: 'loading' | 'ready' | 'error',
  img: HTMLImageElement | null
): void {
  resetLogicalScale(ctx);
  paintPaperGrain(ctx, PAGE_LOGICAL_WIDTH, PAGE_LOGICAL_HEIGHT, palette, side);

  const marginLeft = side === 'right' ? 114 : 92;
  const marginRight = side === 'left' ? 114 : 92;
  const contentWidth = PAGE_LOGICAL_WIDTH - marginLeft - marginRight;
  const centerX = marginLeft + contentWidth / 2;

  // Running Header
  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 500 20px "Newsreader", "Lora", Georgia, serif';
  ctx.textAlign = 'center';
  const runningHeader =
    side === 'left'
      ? book.title
      : page.chapterTitle && page.chapterTitle !== 'Title Page'
        ? page.chapterTitle
        : book.author;
  const truncatedHeader =
    runningHeader.length > 44 ? `${runningHeader.slice(0, 42)}…` : runningHeader;
  ctx.fillText(truncatedHeader, centerX, 88);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginLeft, 110);
  ctx.lineTo(marginLeft + contentWidth, 110);
  ctx.stroke();

  const captionLines = page.illustrationCaption
    ? wrapLines(ctx, page.illustrationCaption, contentWidth - 40).slice(0, 3)
    : [];
  const captionBlockH = captionLines.length > 0 ? captionLines.length * 34 + 38 : 0;

  const boxTop = 166;
  const boxBottom = PAGE_LOGICAL_HEIGHT - 134 - captionBlockH;
  const maxW = contentWidth - 24;
  const maxH = Math.max(260, boxBottom - boxTop);
  const boxCenterY = boxTop + maxH / 2;

  let imageBottomY = boxCenterY + 120;

  if (status === 'ready' && img && img.complete && img.naturalWidth > 10) {
    const imgRatio = img.naturalWidth / img.naturalHeight;
    let drawW = maxW;
    let drawH = drawW / imgRatio;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * imgRatio;
    }

    // Avoid blowing up small original woodcuts to blocky sizes
    const maxScaleW = Math.min(maxW, Math.max(460, img.naturalWidth * 2.1));
    const maxScaleH = Math.min(maxH, Math.max(460, img.naturalHeight * 2.1));
    if (drawW > maxScaleW) {
      drawW = maxScaleW;
      drawH = drawW / imgRatio;
    }
    if (drawH > maxScaleH) {
      drawH = maxScaleH;
      drawW = drawH * imgRatio;
    }

    const drawX = centerX - drawW / 2;
    const drawY = boxCenterY - drawH / 2;
    imageBottomY = drawY + drawH;

    if (theme === 'night') {
      const matPad = 14;
      ctx.save();
      ctx.fillStyle = '#D8D2C5';
      ctx.fillRect(drawX - matPad, drawY - matPad, drawW + matPad * 2, drawH + matPad * 2);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.strokeStyle = palette.rule;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(drawX - matPad, drawY - matPad, drawW + matPad * 2, drawH + matPad * 2);
      ctx.restore();
      imageBottomY = drawY + drawH + matPad;
    } else {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = palette.rule;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(drawX - 8, drawY - 8, drawW + 16, drawH + 16);
      ctx.restore();
      imageBottomY = drawY + drawH + 8;
    }
  } else if (status === 'loading') {
    const phW = Math.min(maxW, 560);
    const phH = Math.min(maxH, 680);
    const phX = centerX - phW / 2;
    const phY = boxCenterY - phH / 2;
    imageBottomY = phY + phH;

    ctx.save();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(phX, phY, phW, phH);
    ctx.strokeRect(phX + 10, phY + 10, phW - 20, phH - 20);
    ctx.restore();

    drawOrnamentalRule(ctx, centerX, boxCenterY - 24, 90, palette.rule);
    ctx.fillStyle = palette.mutedInk;
    ctx.font = 'italic 23px "Newsreader", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('Loading plate illustration…', centerX, boxCenterY + 26);
  } else {
    const phW = Math.min(maxW, 520);
    const phH = Math.min(maxH, 420);
    const phX = centerX - phW / 2;
    const phY = boxCenterY - phH / 2;
    imageBottomY = phY + phH;

    ctx.save();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(phX, phY, phW, phH);
    ctx.restore();
    drawOrnamentalRule(ctx, centerX, boxCenterY, 110, palette.accentInk);
  }

  if (captionLines.length > 0) {
    ctx.fillStyle = palette.mutedInk;
    ctx.font = 'italic 23px "Lora", Georgia, serif';
    ctx.textAlign = 'center';
    let cy = Math.min(imageBottomY + 46, PAGE_LOGICAL_HEIGHT - 110 - (captionLines.length - 1) * 34);
    for (const line of captionLines) {
      ctx.fillText(line, centerX, cy);
      cy += 34;
    }
  }

  // Page Folio
  ctx.fillStyle = palette.mutedInk;
  ctx.font = '600 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${page.pageNumber}`, centerX, PAGE_LOGICAL_HEIGHT - 58);
}

function drawFullBleedCoverArt(
  ctx: CanvasRenderingContext2D,
  art: CanvasImageSource,
  srcW: number,
  srcH: number,
  w: number,
  h: number
): void {
  const imgRatio = srcW / Math.max(1, srcH);
  const boxRatio = w / h;
  let drawW = w;
  let drawH = h;
  let drawX = 0;
  let drawY = 0;
  if (imgRatio > boxRatio) {
    drawW = h * imgRatio;
    drawX = -(drawW - w) / 2;
  } else {
    drawH = w / imgRatio;
    drawY = -(drawH - h) / 2;
  }
  ctx.drawImage(art, drawX, drawY, drawW, drawH);

  // Subtle physical hardcover spine hinge groove + outer edge bevel highlight (DearFlip-style realism)
  const hingeShadow = ctx.createLinearGradient(0, 0, 56, 0);
  hingeShadow.addColorStop(0, 'rgba(0,0,0,0.42)');
  hingeShadow.addColorStop(0.28, 'rgba(255,255,255,0.22)');
  hingeShadow.addColorStop(0.42, 'rgba(0,0,0,0.18)');
  hingeShadow.addColorStop(0.65, 'rgba(255,255,255,0.14)');
  hingeShadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hingeShadow;
  ctx.fillRect(0, 0, 56, h);

  // Subtle hairline outer edge highlight
  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
}

function paintHardcoverOuter(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  variant: 'front' | 'back',
  coverImage: HTMLImageElement | HTMLCanvasElement | null,
  coverColor = book.accentColor
): void {
  resetLogicalScale(ctx);
  const w = PAGE_LOGICAL_WIDTH;
  const h = PAGE_LOGICAL_HEIGHT;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);

  if (variant === 'front' && coverImage) {
    const srcW = coverImage instanceof HTMLImageElement ? coverImage.naturalWidth : coverImage.width;
    const srcH = coverImage instanceof HTMLImageElement ? coverImage.naturalHeight : coverImage.height;
    if (srcW > 10 && srcH > 10) {
      ctx.fillStyle = coverColor;
      ctx.fillRect(0, 0, w, h);
      drawFullBleedCoverArt(ctx, coverImage, srcW, srcH, w, h);
      return;
    }
  }

  const isLightCover = isLightHexColor(coverColor);
  const frameStroke = isLightCover ? '#7d562d' : '#d4af37';
  const frameInnerStroke = isLightCover ? 'rgba(125, 86, 45, 0.45)' : 'rgba(232, 200, 114, 0.55)';
  const accentTextColor = isLightCover ? '#7d562d' : '#e7c873';
  const titleTextColor = isLightCover ? '#1c1a17' : '#fef3c7';
  const bodyTextColor = isLightCover ? '#2d2822' : '#f5ebd6';

  ctx.fillStyle = coverColor;
  ctx.fillRect(0, 0, w, h);

  if (variant === 'front') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, shadeHexColor(coverColor, isLightCover ? 6 : 10));
    grad.addColorStop(1, shadeHexColor(coverColor, isLightCover ? -14 : -18));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = isLightCover ? 0.04 : 0.08;
    ctx.fillStyle = '#000000';
    for (let y = 0; y < h; y += 8) {
      ctx.fillRect(0, y, w, 2);
    }
    for (let x = 0; x < w; x += 8) {
      ctx.fillRect(x, 0, 2, h);
    }
    ctx.restore();

    const creaseGrad = ctx.createLinearGradient(0, 0, 68, 0);
    creaseGrad.addColorStop(0, isLightCover ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.55)');
    creaseGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = creaseGrad;
    ctx.fillRect(0, 0, 68, h);
  }

  const inset = 56;
  ctx.strokeStyle = frameStroke;
  ctx.lineWidth = 4;
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  ctx.strokeStyle = frameInnerStroke;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inset + 16, inset + 16, w - (inset + 16) * 2, h - (inset + 16) * 2);

  const cx = w / 2;
  ctx.textAlign = 'center';

  if (variant === 'front') {
    ctx.fillStyle = accentTextColor;
    ctx.font = '600 22px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(`VOLUMA EDITION  •  ${book.genre.toUpperCase()}`, cx, 144);

    const artW = 556;
    const artH = 796;
    const artX = cx - artW / 2;
    const artY = 196;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#120e0c';
    ctx.fillRect(artX, artY, artW, artH);
    ctx.restore();

    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(artX + 6, artY + 6, artW - 12, artH - 12);
    ctx.strokeStyle = '#d4d0c5';
    ctx.lineWidth = 2;
    ctx.strokeRect(artX + 28, artY + 28, artW - 56, artH - 56);
    ctx.fillStyle = '#141414';
    ctx.font = '400 58px "Instrument Serif", Georgia, serif';
    const centerTitle = wrapLines(ctx, book.title, artW - 96).slice(0, 5);
    let ty = artY + artH / 2 - (centerTitle.length * 64) / 2;
    for (const line of centerTitle) {
      ctx.fillText(line, cx, ty);
      ty += 66;
    }
    ctx.fillStyle = '#73716c';
    ctx.font = 'italic 30px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, cx, ty + 32);

    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = 3;
    ctx.strokeRect(artX, artY, artW, artH);

    ctx.fillStyle = titleTextColor;
    ctx.font = '400 46px "Instrument Serif", Georgia, serif';
    const plateTitles = wrapLines(ctx, book.title, w - 180).slice(0, 2);
    let py = 1094;
    for (const line of plateTitles) {
      ctx.fillText(line, cx, py);
      py += 52;
    }

    ctx.fillStyle = accentTextColor;
    ctx.font = 'italic 30px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, cx, py + 16);

    ctx.fillStyle = accentTextColor;
    ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(`${yearLabel}  •  PUBLIC DOMAIN ARCHIVE`, cx, h - 112);
  } else {
    ctx.fillStyle = accentTextColor;
    ctx.font = '600 24px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText('ABOUT THIS EDITION', cx, 290);

    drawOrnamentalRule(ctx, cx, 338, 145, frameStroke);

    ctx.fillStyle = titleTextColor;
    ctx.font = '400 54px "Instrument Serif", Georgia, serif';
    const tLines = wrapLines(ctx, book.title, w - 210).slice(0, 3);
    let by = 440;
    for (const line of tLines) {
      ctx.fillText(line, cx, by);
      by += 62;
    }

    ctx.fillStyle = accentTextColor;
    ctx.font = 'italic 32px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, cx, by + 22);

    ctx.fillStyle = bodyTextColor;
    ctx.font = '600 30px "Lora", Georgia, serif';
    const summaryLines = wrapLines(ctx, book.summary, w - 240).slice(0, 7);
    let sy = by + 140;
    for (const line of summaryLines) {
      ctx.fillText(line, cx, sy);
      sy += 46;
    }

    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, h - 240, 58, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = accentTextColor;
    ctx.font = '400 26px "Instrument Serif", Georgia, serif';
    ctx.fillText('VOLUMA', cx, h - 242);
    ctx.font = '500 16px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(book.id > 0 ? `#${book.id}` : 'LOCAL', cx, h - 216);
  }
}

function paintSpineTexture(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  coverColor = book.accentColor
): void {
  resetLogicalScale(ctx, 160, PAGE_LOGICAL_HEIGHT);
  const w = 160;
  const h = PAGE_LOGICAL_HEIGHT;
  const isLightCover = isLightHexColor(coverColor);
  ctx.fillStyle = coverColor;
  ctx.fillRect(0, 0, w, h);

  const bandColor = isLightCover ? '#7d562d' : '#d4af37';
  const bandPositions = [150, 230, h - 230, h - 150];
  for (const y of bandPositions) {
    ctx.fillStyle = bandColor;
    ctx.fillRect(14, y, w - 28, 6);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(14, y + 6, w - 28, 5);
  }

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isLightCover ? '#1c1a17' : '#fef3c7';
  ctx.font = '500 40px "Instrument Serif", "Newsreader", Georgia, serif';
  const shortTitle = book.title.length > 34 ? `${book.title.slice(0, 32)}…` : book.title;
  ctx.fillText(shortTitle, 0, -14);

  ctx.fillStyle = isLightCover ? '#5c3f21' : '#e7c873';
  ctx.font = 'italic 22px "Newsreader", Georgia, serif';
  ctx.fillText(book.author, 0, 26);
  ctx.restore();
}

export interface PageBlockEdgeMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export function createPageBlockEdgeMaps(
  theme: ReadingTheme,
  anisotropy = 8,
  deskFlat = false
): PageBlockEdgeMaps {
  const width = 512;
  const height = 1024;
  const [colorCanvas, colorCtx] = createCanvas(width, height);
  const [bumpCanvas, bumpCtx] = createCanvas(width, height);

  const colorImg = colorCtx.createImageData(width, height);
  const bumpImg = bumpCtx.createImageData(width, height);
  const cData = colorImg.data;
  const bData = bumpImg.data;

  // Warm cream paper-edge palette matching the reference book blocks
  const [baseR, baseG, baseB] =
    theme === 'night'
      ? [50, 46, 41]
      : theme === 'sepia'
        ? [224, 203, 168]
        : [238, 232, 217];

  const seamDepth = theme === 'night' ? 0.16 : theme === 'sepia' ? 0.085 : 0.072;

  // ~38 organic paper-layer striations across height so individual layers stay crisp and visible
  // at closed-book screen sizes without mipmapping into flat gray
  const leafShade = new Float32Array(height);
  const leafGroove = new Float32Array(height);
  const leafPhase = new Float32Array(height);

  let seed = 4242;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed & 0xffff) / 0xffff;
  };

  let curY = 0;
  while (curY < height) {
    const thickness = 22 + Math.floor(nextRand() * 11); // ~22..32px -> ~38 visible layers in 1024px
    const shade = (nextRand() - 0.5) * 0.045;
    const grooveStrength = 0.55 + nextRand() * 0.45;
    const phase = nextRand() * Math.PI * 2;
    for (let dy = 0; dy < thickness && curY + dy < height; dy++) {
      const y = curY + dy;
      const t = dy / thickness;
      // Soft anti-aliased groove at leaf boundary + subtle secondary sub-leaf line
      const primarySeam = Math.exp(-Math.pow(Math.min(t, 1 - t) * 7.5, 2));
      const subSeam = Math.exp(-Math.pow((t - 0.5) * 9.0, 2)) * 0.35;
      leafShade[y] = shade;
      leafGroove[y] = (primarySeam + subSeam) * grooveStrength;
      leafPhase[y] = phase;
    }
    curY += thickness;
  }

  for (let y = 0; y < height; y++) {
    const vNorm = y / (height - 1);
    // Gentle pillowed curvature shading: warmer/slightly darker near the cover boards, luminous cream in middle
    const pillow = 0.91 + 0.09 * Math.sin(vNorm * Math.PI);
    const boardContact =
      1 -
      (Math.exp(-vNorm * 34) + Math.exp(-(1 - vNorm) * 34)) *
        (theme === 'night' ? 0.25 : 0.12);

    const lShade = leafShade[y]!;
    const lGroove = leafGroove[y]!;
    const phase = leafPhase[y]!;

    for (let x = 0; x < width; x++) {
      const uNorm = x / (width - 1);
      const idx = (y * width + x) * 4;

      // Subtle organic variation along the page length
      const wave =
        Math.sin(x * 0.016 + phase) * 0.18 +
        Math.sin(x * 0.045 + phase * 1.7) * 0.1;

      const grain = (nextRand() - 0.5) * 0.01;

      // Very soft darkening at the top/bottom corners where pages meet the board edges
      const endAo =
        1 -
        (Math.exp(-uNorm * 20) + Math.exp(-(1 - uNorm) * 20)) *
          (theme === 'night' ? 0.16 : 0.06);

      const delta = lShade - lGroove * seamDepth * (0.85 + 0.15 * wave) + grain;
      const lumScale = Math.max(0.45, Math.min(1.05, pillow * boardContact * endAo * (1 + delta)));

      cData[idx] = Math.max(0, Math.min(255, Math.round(baseR * lumScale)));
      cData[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG * lumScale)));
      cData[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB * lumScale)));
      cData[idx + 3] = 255;

      const bumpFloat = 132 + lShade * 120 - lGroove * 28 + grain * 80;
      const bumpVal = Math.max(0, Math.min(255, Math.round(bumpFloat)));
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const repeatY = deskFlat ? 1 : 2.0;

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, repeatY);
  map.anisotropy = Math.max(1, anisotropy);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(1, repeatY);
  bumpMap.anisotropy = Math.max(1, anisotropy);
  bumpMap.minFilter = THREE.LinearMipmapLinearFilter;
  bumpMap.magFilter = THREE.LinearFilter;
  bumpMap.generateMipmaps = true;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

export function createPageBlockEdgeTexture(
  theme: ReadingTheme,
  anisotropy = 8,
  deskFlat = false
): THREE.CanvasTexture {
  const { map, bumpMap } = createPageBlockEdgeMaps(theme, anisotropy, deskFlat);
  bumpMap.dispose();
  return map;
}

export function createPaperSurfaceMaps(anisotropy = 8): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [bumpCanvas, bumpCtx] = createCanvas(size, size);
  const [roughCanvas, roughCtx] = createCanvas(size, size);

  const bumpImg = bumpCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const bData = bumpImg.data;
  const rData = roughImg.data;

  let seed = 918273;
  for (let y = 0; y < size; y++) {
    const laidLine = y % 4 === 0 ? -8 : 3;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const fine = (seed & 0xff) / 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(124 + laidLine + (fine - 0.5) * 26)));
      const roughVal = Math.round(238 + fine * 17);

      const idx = i * 4;
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;

      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const configureTile = (canvas: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 12);
    tex.anisotropy = Math.max(4, anisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    bumpMap: configureTile(bumpCanvas),
    roughnessMap: configureTile(roughCanvas),
  };
}

export function createLinenBumpMap(anisotropy = 8): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Woven cross-hatch linen threads
  for (let i = 0; i < size; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(0, i, size, 2);
    ctx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(i, 0, 2, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 8);
  tex.anisotropy = Math.max(4, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

export function createHeadbandTexture(accentColor: string, anisotropy = 8): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(128, 32);
  for (let x = 0; x < 128; x += 8) {
    ctx.fillStyle = (x / 8) % 2 === 0 ? accentColor : '#EAE2CE';
    ctx.fillRect(x, 0, 8, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(4, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

interface CachedPageEntry {
  tex: THREE.CanvasTexture;
  pixels: number;
  baseKey: string;
  resKey: string;
  tier: 'preview' | 'full';
}

export class PageTexturePool {
  private pageTextures = new Map<string, CachedPageEntry>();
  private totalCachedPixels = 0;
  private staticTextures = new Map<string, THREE.CanvasTexture>();
  private pendingControllers = new Map<string, AbortController>();
  private activePageIndices = new Set<number>();
  private activeResolutionKeys = new Set<string>();
  private pendingDisposeTimers = new Set<number>();
  private illustrationImages = new Map<string, HTMLImageElement | 'loading' | 'error'>();
  private pendingIllustrationWaiters = new Map<
    string,
    Array<{
      key: string;
      page: BookPage;
      side: 'left' | 'right';
      theme: ReadingTheme;
      tex: THREE.CanvasTexture;
    }>
  >();
  private coverImage: HTMLImageElement | null = null;
  private pdfCoverCanvas: HTMLCanvasElement | null = null;
  private coverColorHex: string;
  private book: BookEntry;
  private pdfDocument?: PDFDocumentProxy;
  private maxAnisotropy: number;
  private maxTextureSize: number;
  private onTextureUpdated?: (event?: TextureUpdateEvent) => void;
  private disposed = false;

  constructor(
    book: BookEntry,
    options?: {
      pdfDocument?: PDFDocumentProxy;
      maxAnisotropy?: number;
      maxTextureSize?: number;
      onTextureUpdated?: (event?: TextureUpdateEvent) => void;
    }
  ) {
    this.book = book;
    this.coverColorHex = book.accentColor;
    this.pdfDocument = options?.pdfDocument;
    this.maxAnisotropy = options?.maxAnisotropy ?? 8;
    this.maxTextureSize = options?.maxTextureSize ?? 4096;
    this.onTextureUpdated = options?.onTextureUpdated;
    this.coverImage = book.flipbookConfig?.coverTheme === 'cloth' ? null : getCachedCoverImage(book);
    if (this.coverImage) {
      this.coverColorHex = sampleDominantCoverHex(this.coverImage, book.accentColor, COVER_ASPECT);
    } else {
      this.loadCoverImageAsync(book);
    }
  }

  getCoverColor(): string {
    return this.coverColorHex;
  }

  private fitTextureSize(targetW: number, targetH: number): [number, number] {
    const cap = Math.max(1024, this.maxTextureSize);
    const largest = Math.max(targetW, targetH);
    if (largest <= cap) return [targetW, targetH];
    const ratio = cap / largest;
    return [Math.max(1, Math.floor(targetW * ratio)), Math.max(1, Math.floor(targetH * ratio))];
  }

  private isProtectedPageIndex(baseKey: string): boolean {
    if (this.activePageIndices.size === 0) return false;
    const parts = baseKey.split(':');
    if (parts[0] === 'pdf') {
      return this.activePageIndices.has(Number(parts[1]) - 1);
    }
    if (parts[0] === 'page') {
      return this.activePageIndices.has(Number(parts[1]));
    }
    if (parts[0] === 'cover-page') {
      return this.activePageIndices.has(Number(parts[2]));
    }
    return false;
  }

  private findBestCachedForBaseKey(
    baseKey: string,
    targetPixels: number
  ): { key: string; entry: CachedPageEntry } | null {
    let best: { key: string; entry: CachedPageEntry } | null = null;
    let bestDistance = Infinity;
    for (const [k, entry] of this.pageTextures.entries()) {
      if (entry.baseKey !== baseKey) continue;
      const distance = Math.abs(Math.log(entry.pixels / targetPixels));
      if (
        !best ||
        (entry.tier === 'full' && best.entry.tier === 'preview') ||
        (entry.tier === best.entry.tier && distance < bestDistance)
      ) {
        best = { key: k, entry };
        bestDistance = distance;
      }
    }
    return best;
  }

  private releaseEntry(key: string, immediate = false): void {
    const ctrl = this.pendingControllers.get(key);
    if (ctrl) {
      ctrl.abort();
      this.pendingControllers.delete(key);
    }
    const existing = this.pageTextures.get(key);
    if (!existing) return;
    this.totalCachedPixels = Math.max(0, this.totalCachedPixels - existing.pixels);
    this.pageTextures.delete(key);

    const destroyResources = () => {
      const canvas = existing.tex.image as HTMLCanvasElement | undefined;
      existing.tex.dispose();
      if (canvas && typeof canvas.width === 'number') {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    if (immediate || typeof window === 'undefined') {
      destroyResources();
    } else {
      const timerId = window.setTimeout(() => {
        this.pendingDisposeTimers.delete(timerId);
        destroyResources();
      }, 180);
      this.pendingDisposeTimers.add(timerId);
    }
  }

  private setCachedPageEntry(
    key: string,
    tex: THREE.CanvasTexture,
    baseKey: string,
    resKey: string,
    tier: 'preview' | 'full'
  ): void {
    if (this.pageTextures.has(key)) {
      this.releaseEntry(key);
    }
    const canvas = tex.image as HTMLCanvasElement | undefined;
    const pixels = canvas ? Math.max(1, canvas.width * canvas.height) : 1;
    this.pageTextures.set(key, { tex, pixels, baseKey, resKey, tier });
    this.totalCachedPixels += pixels;
    this.enforceBudget(new Set([key]));
  }

  private touchCachedPageEntry(key: string, entry: CachedPageEntry): THREE.CanvasTexture {
    this.pageTextures.delete(key);
    this.pageTextures.set(key, entry);
    return entry.tex;
  }

  private enforceBudget(protectedKeys?: ReadonlySet<string>): void {
    if (this.pageTextures.size <= MAX_CACHED_PAGE_TEXTURES && this.totalCachedPixels <= MAX_CACHE_PIXEL_BUDGET) {
      return;
    }
    const keys = Array.from(this.pageTextures.keys());
    for (const candidateKey of keys) {
      if (
        this.pageTextures.size <= MAX_CACHED_PAGE_TEXTURES &&
        this.totalCachedPixels <= MAX_CACHE_PIXEL_BUDGET
      ) {
        break;
      }
      if (protectedKeys?.has(candidateKey)) continue;
      const entry = this.pageTextures.get(candidateKey);
      if (entry && this.activeResolutionKeys.has(entry.resKey) && this.isProtectedPageIndex(entry.baseKey)) {
        continue;
      }
      this.releaseEntry(candidateKey);
    }
  }

  setPdfDocument(pdfDocument?: PDFDocumentProxy): void {
    if (this.pdfDocument !== pdfDocument) {
      const hadPdfCover = this.pdfCoverCanvas !== null;
      this.pdfDocument = pdfDocument;
      this.pdfCoverCanvas = null;
      if (hadPdfCover && !this.coverImage) this.repaintCoverAwareTextures();
      for (const ctrl of this.pendingControllers.values()) {
        ctrl.abort();
      }
      this.pendingControllers.clear();
      const useClothOnly = this.book.flipbookConfig?.coverTheme === 'cloth';
      if (pdfDocument && !this.coverImage && !this.book.coverUrl && !useClothOnly) {
        this.loadPdfCoverAsync(pdfDocument);
      }
    }
  }

  private loadPdfCoverAsync(pdfDoc: PDFDocumentProxy): void {
    const [cw, ch] = this.fitTextureSize(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    const [canvas] = createCanvas(cw, ch);
    void import('../services/pdfLoader')
      .then(({ renderPdfCoverToCanvas }) => renderPdfCoverToCanvas(pdfDoc, canvas))
      .then(() => {
        if (this.disposed || this.pdfDocument !== pdfDoc) return;
        this.pdfCoverCanvas = canvas;
        this.repaintCoverAwareTextures();
        this.onTextureUpdated?.({ type: 'cover' });
      })
      .catch(() => { });
  }

  private loadCoverImageAsync(book: BookEntry): void {
    if (book.flipbookConfig?.coverTheme === 'cloth') {
      return;
    }
    if (!book.coverUrl || book.id <= 0) {
      if (this.pdfDocument && !this.pdfCoverCanvas) {
        this.loadPdfCoverAsync(this.pdfDocument);
      }
      return;
    }

    void preloadCoverImage(book).then((img) => {
      if (this.disposed || this.book.id !== book.id) return;
      if (img) {
        this.coverImage = img;
        this.repaintCoverAwareTextures();
        this.onTextureUpdated?.({ type: 'cover' });
      } else if (this.pdfDocument && !this.pdfCoverCanvas) {
        this.loadPdfCoverAsync(this.pdfDocument);
      }
    });
  }

  private repaintCoverAwareTextures(): void {
    const useClothOnly = this.book.flipbookConfig?.coverTheme === 'cloth';
    const art = useClothOnly ? null : (this.coverImage ?? this.pdfCoverCanvas);
    this.coverColorHex = useClothOnly
      ? this.book.accentColor
      : sampleDominantCoverHex(art, this.book.accentColor, COVER_ASPECT);

    const frontCoverTex = this.staticTextures.get('outer:front');
    if (frontCoverTex) {
      const canvas = frontCoverTex.image as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        paintHardcoverOuter(ctx, this.book, 'front', art, this.coverColorHex);
        frontCoverTex.needsUpdate = true;
      }
    }

    const backCoverTex = this.staticTextures.get('outer:back');
    if (backCoverTex) {
      const canvas = backCoverTex.image as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        paintHardcoverOuter(ctx, this.book, 'back', art, this.coverColorHex);
        backCoverTex.needsUpdate = true;
      }
    }

    const spineCoverTex = this.staticTextures.get('outer:spine');
    if (spineCoverTex) {
      const canvas = spineCoverTex.image as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        paintSpineTexture(ctx, this.book, this.coverColorHex);
        spineCoverTex.needsUpdate = true;
      }
    }

    for (const [, entry] of this.pageTextures.entries()) {
      if (entry.baseKey.startsWith('cover-page:')) {
        const theme = entry.baseKey.split(':')[1] as ReadingTheme;
        const canvas = entry.tex.image as HTMLCanvasElement;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          paintCoverPage(ctx, this.book, THEME_PALETTES[theme], this.coverImage);
          entry.tex.needsUpdate = true;
        }
      }
    }
  }

  getOuterCoverTexture(variant: 'front' | 'back'): THREE.CanvasTexture {
    const key = `outer:${variant}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [cw, ch] = this.fitTextureSize(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    const [canvas, ctx] = createCanvas(cw, ch);
    const useClothOnly = this.book.flipbookConfig?.coverTheme === 'cloth';
    paintHardcoverOuter(
      ctx,
      this.book,
      variant,
      useClothOnly ? null : (this.coverImage ?? this.pdfCoverCanvas),
      this.coverColorHex
    );
    const texture = configureTexture(canvas, this.maxAnisotropy, true);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getSpineTexture(): THREE.CanvasTexture {
    const key = 'outer:spine';
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [sw, sh] = this.fitTextureSize(240, PAGE_TEX_HEIGHT);
    const [canvas, ctx] = createCanvas(sw, sh);
    paintSpineTexture(ctx, this.book, this.coverColorHex);
    const texture = configureTexture(canvas, this.maxAnisotropy, true);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getEndpaperTexture(theme: ReadingTheme): THREE.CanvasTexture {
    const key = `endpaper:${theme}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [cw, ch] = this.fitTextureSize(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    const [canvas, ctx] = createCanvas(cw, ch);
    paintInsideFrontEndpaper(ctx, this.book, THEME_PALETTES[theme]);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getBlankSpreadPageTexture(theme: ReadingTheme, side: 'left' | 'right'): THREE.CanvasTexture {
    const key = `blank:${theme}:${side}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [cw, ch] = this.fitTextureSize(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    const [canvas, ctx] = createCanvas(cw, ch);
    resetLogicalScale(ctx);
    paintPaperGrain(ctx, PAGE_LOGICAL_WIDTH, PAGE_LOGICAL_HEIGHT, THEME_PALETTES[theme], side);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  private resolveDimensions(options?: PageTextureOptions, scaleMultiplier = 1): [number, number] {
    const dpr = options?.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const zoom = options?.zoom ?? (options?.highRes ? 1.5 : 1);
    const pageAspect = options?.pageAspectRatio ?? PAGE_LOGICAL_WIDTH / PAGE_LOGICAL_HEIGHT;
    return computePageTextureDimensions({
      dpr,
      zoom,
      pageCssWidth: options?.pageCssWidth,
      pageAspectRatio: pageAspect,
      scaleMultiplier,
      maxTextureSize: this.maxTextureSize,
    });
  }

  private schedulePdfFullRender(
    pdfDoc: PDFDocumentProxy,
    pdfPageNum: number,
    fullKey: string,
    previewKey: string,
    baseKey: string,
    resKey: string,
    fullW: number,
    fullH: number,
    side: 'left' | 'right',
    gutterSide: 'left' | 'right' | 'none',
    theme: ReadingTheme,
    highlights: readonly PageHighlightBox[] | undefined,
    pageIndex: number
  ): void {
    if (this.pendingControllers.has(fullKey) || this.disposed) return;

    const palette = THEME_PALETTES[theme];
    const controller = new AbortController();
    this.pendingControllers.set(fullKey, controller);

    const [fullCanvas] = createCanvas(fullW, fullH);
    void import('../services/pdfLoader')
      .then(({ renderPdfPageToCanvas }) =>
        renderPdfPageToCanvas(
          pdfDoc,
          pdfPageNum,
          fullCanvas,
          palette.paper,
          palette.gutterColor,
          gutterSide,
          highlights,
          controller.signal,
          fullW
        )
      )
      .then(() => {
        this.pendingControllers.delete(fullKey);
        if (this.disposed || controller.signal.aborted || this.pdfDocument !== pdfDoc) {
          fullCanvas.width = 0;
          fullCanvas.height = 0;
          return;
        }
        const fullTex = configureTexture(fullCanvas, this.maxAnisotropy, true);
        this.setCachedPageEntry(fullKey, fullTex, baseKey, resKey, 'full');
        if (this.pageTextures.has(previewKey)) {
          this.releaseEntry(previewKey);
        }
        this.onTextureUpdated?.({ type: 'upgrade', baseKey, pageIndex, side });
      })
      .catch((err) => {
        this.pendingControllers.delete(fullKey);
        fullCanvas.width = 0;
        fullCanvas.height = 0;
        if (!controller.signal.aborted && !this.disposed) {
          console.warn(`Failed rendering PDF page ${pdfPageNum}:`, err);
        }
      });
  }

  getPageTexture(
    pages: readonly BookPage[],
    pageIndex: number,
    side: 'left' | 'right',
    theme: ReadingTheme,
    fontScale = 1,
    options?: PageTextureOptions
  ): THREE.CanvasTexture {
    if (pageIndex < 0) {
      return this.getEndpaperTexture(theme);
    }
    const page = pages[pageIndex];
    if (!page) {
      return this.getBlankSpreadPageTexture(theme, side);
    }

    const highlights = options?.highlights;
    const hlSig = getHighlightSignature(highlights);
    const gutterSide = options?.gutterSide ?? side;
    const [fullW, fullH] = this.resolveDimensions(options, 1.0);
    const [prevW, prevH] = this.resolveDimensions(options, 0.5);
    const resKey = `${fullW}x${fullH}`;

    if (page.kind === 'pdf' && this.pdfDocument && page.pdfPageNumber) {
      const baseKey = `pdf:${page.pdfPageNumber}:${gutterSide}:${theme}:${hlSig}`;
      const fullKey = `${baseKey}:${resKey}:full`;
      const previewKey = `${baseKey}:${resKey}:preview`;

      const fullHit = this.pageTextures.get(fullKey);
      if (fullHit) return this.touchCachedPageEntry(fullKey, fullHit);

      // Keep a page visible while rendering the requested size. An oversized
      // texture can soften text through mip filtering when the reader zooms out.
      const bestExisting = this.findBestCachedForBaseKey(baseKey, fullW * fullH);

      if (bestExisting) {
        this.schedulePdfFullRender(
          this.pdfDocument,
          page.pdfPageNumber,
          fullKey,
          previewKey,
          baseKey,
          resKey,
          fullW,
          fullH,
          side,
          gutterSide,
          theme,
          highlights,
          pageIndex
        );
        return this.touchCachedPageEntry(bestExisting.key, bestExisting.entry);
      }

      if (options?.syncFull) {
        this.schedulePdfFullRender(
          this.pdfDocument,
          page.pdfPageNumber,
          fullKey,
          previewKey,
          baseKey,
          resKey,
          fullW,
          fullH,
          side,
          gutterSide,
          theme,
          highlights,
          pageIndex
        );
        return this.getBlankSpreadPageTexture(theme, side);
      }

      const palette = THEME_PALETTES[theme];
      const [prevCanvas, prevCtx] = createCanvas(prevW, prevH);
      paintPaperGrain(prevCtx, prevW, prevH, palette, side);
      const previewTex = configureTexture(prevCanvas, this.maxAnisotropy, true);
      this.setCachedPageEntry(previewKey, previewTex, baseKey, resKey, 'preview');

      const pdfDoc = this.pdfDocument;
      const pdfPageNum = page.pdfPageNumber;
      const prevCtrl = new AbortController();
      this.pendingControllers.set(previewKey, prevCtrl);

      void import('../services/pdfLoader')
        .then(({ renderPdfPageToCanvas }) =>
          renderPdfPageToCanvas(
            pdfDoc,
            pdfPageNum,
            prevCanvas,
            palette.paper,
            palette.gutterColor,
            gutterSide,
            highlights,
            prevCtrl.signal,
            prevW
          )
        )
        .then(() => {
          this.pendingControllers.delete(previewKey);
          if (
            !this.disposed &&
            !prevCtrl.signal.aborted &&
            this.pageTextures.get(previewKey)?.tex === previewTex
          ) {
            previewTex.needsUpdate = true;
            this.onTextureUpdated?.({ type: 'preview', baseKey, pageIndex, side });
          }
        })
        .catch(() => {
          this.pendingControllers.delete(previewKey);
        });

      this.schedulePdfFullRender(
        pdfDoc,
        pdfPageNum,
        fullKey,
        previewKey,
        baseKey,
        resKey,
        fullW,
        fullH,
        side,
        gutterSide,
        theme,
        highlights,
        pageIndex
      );

      return previewTex;
    }

    if (page.kind === 'cover-page') {
      const baseKey = `cover-page:${theme}:${pageIndex}`;
      const fullKey = `${baseKey}:${resKey}:full`;
      const existing = this.pageTextures.get(fullKey);
      if (existing) return this.touchCachedPageEntry(fullKey, existing);

      const [cw, ch] = createCanvas(fullW, fullH);
      paintCoverPage(ch, this.book, THEME_PALETTES[theme], this.coverImage);
      const tex = configureTexture(cw, this.maxAnisotropy);
      this.setCachedPageEntry(fullKey, tex, baseKey, resKey, 'full');
      return tex;
    }

    const scaleKey = fontScale.toFixed(2);
    const baseKey = `page:${pageIndex}:${side}:${theme}:${scaleKey}`;
    const fullKey = `${baseKey}:${resKey}:full`;
    const previewKey = `${baseKey}:${resKey}:preview`;

    const existing = this.pageTextures.get(fullKey);
    if (existing) return this.touchCachedPageEntry(fullKey, existing);

    const bestProseExisting = !page.illustrationUrl
      ? this.findBestCachedForBaseKey(baseKey, fullW * fullH)
      : null;

    if (page.illustrationUrl) {
      const url = page.illustrationUrl;
      const cachedImg = this.illustrationImages.get(url);
      const [canvas, ctx] = createCanvas(fullW, fullH);

      if (cachedImg && cachedImg !== 'loading' && cachedImg !== 'error') {
        paintIllustrationPage(
          ctx,
          page,
          this.book,
          THEME_PALETTES[theme],
          side,
          theme,
          'ready',
          cachedImg
        );
        const tex = configureTexture(canvas, this.maxAnisotropy);
        this.setCachedPageEntry(fullKey, tex, baseKey, resKey, 'full');
        return tex;
      }

      if (cachedImg === 'error') {
        paintIllustrationPage(
          ctx,
          page,
          this.book,
          THEME_PALETTES[theme],
          side,
          theme,
          'error',
          null
        );
        const tex = configureTexture(canvas, this.maxAnisotropy);
        this.setCachedPageEntry(fullKey, tex, baseKey, resKey, 'full');
        return tex;
      }

      paintIllustrationPage(
        ctx,
        page,
        this.book,
        THEME_PALETTES[theme],
        side,
        theme,
        'loading',
        null
      );
      const tex = configureTexture(canvas, this.maxAnisotropy, true);
      this.setCachedPageEntry(fullKey, tex, baseKey, resKey, 'full');

      const waiters = this.pendingIllustrationWaiters.get(url) ?? [];
      waiters.push({ key: fullKey, page, side, theme, tex });
      this.pendingIllustrationWaiters.set(url, waiters);

      if (cachedImg !== 'loading') {
        this.illustrationImages.set(url, 'loading');
        const img = new Image();
        const flushWaiters = (status: 'ready' | 'error', loadedImg: HTMLImageElement | null) => {
          const pending = this.pendingIllustrationWaiters.get(url) ?? [];
          this.pendingIllustrationWaiters.delete(url);
          let updated = false;
          for (const entry of pending) {
            if (this.pageTextures.get(entry.key)?.tex !== entry.tex) continue;
            const entryCanvas = entry.tex.image as HTMLCanvasElement;
            const entryCtx = entryCanvas.getContext('2d');
            if (!entryCtx) continue;
            paintIllustrationPage(
              entryCtx,
              entry.page,
              this.book,
              THEME_PALETTES[entry.theme],
              entry.side,
              entry.theme,
              status,
              loadedImg
            );
            entry.tex.needsUpdate = true;
            updated = true;
          }
          if (updated) {
            this.onTextureUpdated?.({ type: 'upgrade' });
          }
        };

        let usedPlateFallback = false;
        const loadSvgFallback = () => {
          if (usedPlateFallback || url.startsWith('data:image/svg+xml')) {
            this.illustrationImages.set(url, 'error');
            flushWaiters('error', null);
            return;
          }
          usedPlateFallback = true;
          const fallbackImg = new Image();
          fallbackImg.onload = () => {
            if (fallbackImg.naturalWidth > 10 && fallbackImg.naturalHeight > 10) {
              this.illustrationImages.set(url, fallbackImg);
              flushWaiters('ready', fallbackImg);
            } else {
              this.illustrationImages.set(url, 'error');
              flushWaiters('error', null);
            }
          };
          fallbackImg.onerror = () => {
            this.illustrationImages.set(url, 'error');
            flushWaiters('error', null);
          };
          fallbackImg.src = createEditorialPlateDataUrl({
            genre: this.book.genre,
            plateIndex: pageIndex,
            contextHint: `${this.book.title} ${page.chapterTitle ?? ''}`,
          });
        };

        img.onload = () => {
          if (img.naturalWidth > 10 && img.naturalHeight > 10) {
            this.illustrationImages.set(url, img);
            flushWaiters('ready', img);
          } else {
            loadSvgFallback();
          }
        };
        img.onerror = () => {
          loadSvgFallback();
        };
        img.src = url;
      }

      return tex;
    }

    // Synchronous full-res for idle prewarm, progressive 0.5x -> full-res swap for interactive views
    if (options?.syncFull) {
      const [canvas, ctx] = createCanvas(fullW, fullH);
      paintBodyOrColophonPage(
        ctx,
        page,
        pages.length,
        this.book,
        THEME_PALETTES[theme],
        side,
        fontScale
      );
      const tex = configureTexture(canvas, this.maxAnisotropy);
      this.setCachedPageEntry(fullKey, tex, baseKey, resKey, 'full');
      if (this.pageTextures.has(previewKey)) {
        this.releaseEntry(previewKey);
      }
      return tex;
    }

    const fallbackOrPrev = bestProseExisting ?? (this.pageTextures.get(previewKey) ? { key: previewKey, entry: this.pageTextures.get(previewKey)! } : null);
    if (!fallbackOrPrev) {
      const [prevCanvas, prevCtx] = createCanvas(prevW, prevH);
      paintBodyOrColophonPage(
        prevCtx,
        page,
        pages.length,
        this.book,
        THEME_PALETTES[theme],
        side,
        fontScale
      );
      const previewTex = configureTexture(prevCanvas, this.maxAnisotropy, true);
      this.setCachedPageEntry(previewKey, previewTex, baseKey, resKey, 'preview');
    }

    if (!this.pendingControllers.has(fullKey) && !this.disposed) {
      const ctrl = new AbortController();
      this.pendingControllers.set(fullKey, ctrl);
      const scheduleFn =
        typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? window.requestAnimationFrame
          : (cb: () => void) => setTimeout(cb, 0);
      scheduleFn(() => {
        this.pendingControllers.delete(fullKey);
        if (this.disposed || ctrl.signal.aborted || this.pageTextures.has(fullKey)) return;
        const [fullCanvas, fullCtx] = createCanvas(fullW, fullH);
        paintBodyOrColophonPage(
          fullCtx,
          page,
          pages.length,
          this.book,
          THEME_PALETTES[theme],
          side,
          fontScale
        );
        const fullTex = configureTexture(fullCanvas, this.maxAnisotropy, true);
        this.setCachedPageEntry(fullKey, fullTex, baseKey, resKey, 'full');
        if (this.pageTextures.has(previewKey)) {
          this.releaseEntry(previewKey);
        }
        this.onTextureUpdated?.({ type: 'upgrade', baseKey, pageIndex, side });
      });
    }

    const activeFallback = fallbackOrPrev ?? { key: previewKey, entry: this.pageTextures.get(previewKey)! };
    return this.touchCachedPageEntry(activeFallback.key, activeFallback.entry);
  }

  prewarmSpread(
    pages: readonly BookPage[],
    spreadIndex: number,
    theme: ReadingTheme,
    fontScale = 1,
    displayMode: 'double' | 'single' = 'double',
    highlightsByPage?: ReadonlyMap<number, readonly PageHighlightBox[]>,
    options?: Pick<PageTextureOptions, 'dpr' | 'zoom' | 'pageCssWidth' | 'pageAspectRatio' | 'highRes' | 'syncFull'>
  ): void {
    const baseOpts = {
      dpr: options?.dpr,
      zoom: options?.zoom,
      pageCssWidth: options?.pageCssWidth,
      pageAspectRatio: options?.pageAspectRatio,
      highRes: options?.highRes,
      syncFull: options?.syncFull ?? true,
    };
    if (displayMode === 'single') {
      const pageNum = spreadIndex + 1;
      this.getPageTexture(pages, spreadIndex, 'right', theme, fontScale, {
        ...baseOpts,
        highlights: highlightsByPage?.get(pageNum),
        gutterSide: 'none',
      });
      return;
    }
    const leftIdx = spreadIndex * 2 - 1;
    const rightIdx = spreadIndex * 2;
    this.getPageTexture(pages, leftIdx, 'left', theme, fontScale, {
      ...baseOpts,
      highlights: leftIdx >= 0 ? highlightsByPage?.get(leftIdx + 1) : undefined,
      gutterSide: 'left',
    });
    this.getPageTexture(pages, rightIdx, 'right', theme, fontScale, {
      ...baseOpts,
      highlights: rightIdx >= 0 ? highlightsByPage?.get(rightIdx + 1) : undefined,
      gutterSide: 'right',
    });
  }

  pruneOutsideSpreadWindow(
    activeSpread: number,
    activeTheme: ReadingTheme,
    activeFontScale = 1,
    displayMode: 'double' | 'single' = 'double',
    highlightsByPage?: ReadonlyMap<number, readonly PageHighlightBox[]>,
    options?: Pick<PageTextureOptions, 'dpr' | 'zoom' | 'pageCssWidth' | 'pageAspectRatio' | 'highRes'>,
    spreadRadius = 2
  ): void {
    const activeScaleKey = activeFontScale.toFixed(2);
    const [fullW, fullH] = this.resolveDimensions(options, 1.0);
    const activeResKey = `${fullW}x${fullH}`;
    const [fitW, fitH] = this.resolveDimensions({ ...options, zoom: 1 });
    const fitResKey = `${fitW}x${fitH}`;
    this.activeResolutionKeys = new Set([activeResKey, fitResKey]);
    const minSpread = Math.max(0, activeSpread - spreadRadius);
    const maxSpread = activeSpread + spreadRadius;
    const allowedIndices = new Set<number>();
    const activeIndices = new Set<number>();

    if (displayMode === 'single') {
      activeIndices.add(activeSpread);
      for (let s = minSpread; s <= maxSpread; s++) {
        allowedIndices.add(s);
      }
    } else {
      activeIndices.add(activeSpread * 2 - 1);
      activeIndices.add(activeSpread * 2);
      for (let s = minSpread; s <= maxSpread; s++) {
        allowedIndices.add(s * 2 - 1);
        allowedIndices.add(s * 2);
      }
    }
    this.activePageIndices = new Set(activeIndices);

    const bestKeyPerBase = new Map<string, string>();
    for (const [k, entry] of this.pageTextures.entries()) {
      const prevBestKey = bestKeyPerBase.get(entry.baseKey);
      if (!prevBestKey) {
        bestKeyPerBase.set(entry.baseKey, k);
        continue;
      }
      const prevEntry = this.pageTextures.get(prevBestKey);
      if (!prevEntry) {
        bestKeyPerBase.set(entry.baseKey, k);
        continue;
      }
      if (entry.resKey === activeResKey && entry.tier === 'full') {
        bestKeyPerBase.set(entry.baseKey, k);
      } else if (
        !(prevEntry.resKey === activeResKey && prevEntry.tier === 'full') &&
        (entry.tier === 'full' ? prevEntry.tier !== 'full' || entry.pixels >= prevEntry.pixels : false)
      ) {
        bestKeyPerBase.set(entry.baseKey, k);
      }
    }

    const protectedKeys = new Set<string>();
    for (const [key, entry] of Array.from(this.pageTextures.entries())) {
      const parts = entry.baseKey.split(':');
      const isBestForBase = bestKeyPerBase.get(entry.baseKey) === key;
      // Keep completed zoom tiers for the visible spread so reversing zoom
      // can reuse them immediately. The cache budget can evict older tiers.
      const isActiveFullTexture = entry.tier === 'full' && this.isProtectedPageIndex(entry.baseKey);
      const keepRes = entry.resKey === activeResKey || isBestForBase || isActiveFullTexture;
      if (parts[0] === 'cover-page') {
        const entryTheme = parts[1] as ReadingTheme;
        const idx = Number(parts[2]);
        if (entryTheme !== activeTheme || !keepRes || !allowedIndices.has(idx)) {
          this.releaseEntry(key);
        } else if (activeIndices.has(idx) && isBestForBase) {
          protectedKeys.add(key);
        }
        continue;
      }

      if (parts[0] === 'pdf') {
        const pdfPageNum = Number(parts[1]);
        const entryTheme = parts[3] as ReadingTheme;
        const hlSig = parts[4] ?? 'none';
        const expectedHlSig = getHighlightSignature(highlightsByPage?.get(pdfPageNum));
        const idx = pdfPageNum - 1;
        if (
          entryTheme !== activeTheme ||
          !keepRes ||
          hlSig !== expectedHlSig ||
          !allowedIndices.has(idx)
        ) {
          this.releaseEntry(key);
        } else if (activeIndices.has(idx) && isBestForBase) {
          protectedKeys.add(key);
        }
        continue;
      }

      if (parts[0] === 'page') {
        const idx = Number(parts[1]);
        const entryTheme = parts[3] as ReadingTheme;
        const scaleKey = parts[4];
        if (
          entryTheme !== activeTheme ||
          scaleKey !== activeScaleKey ||
          !keepRes ||
          !allowedIndices.has(idx)
        ) {
          this.releaseEntry(key);
        } else if (activeIndices.has(idx) && isBestForBase) {
          protectedKeys.add(key);
        }
      }
    }

    this.enforceBudget(protectedKeys);
  }

  disposeAll(): void {
    this.disposed = true;
    for (const timerId of this.pendingDisposeTimers) {
      window.clearTimeout(timerId);
    }
    this.pendingDisposeTimers.clear();
    for (const ctrl of this.pendingControllers.values()) {
      ctrl.abort();
    }
    this.pendingControllers.clear();
    this.pendingIllustrationWaiters.clear();
    this.illustrationImages.clear();
    for (const key of Array.from(this.pageTextures.keys())) {
      this.releaseEntry(key, true);
    }
    this.pageTextures.clear();
    this.totalCachedPixels = 0;

    for (const tex of this.staticTextures.values()) {
      const canvas = tex.image as HTMLCanvasElement | undefined;
      tex.dispose();
      if (canvas && typeof canvas.width === 'number') {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    this.staticTextures.clear();
  }
}
