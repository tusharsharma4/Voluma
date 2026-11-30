import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as THREE from 'three';
import type { BookEntry, BookPage, ReadingTheme } from '../types/book';

export const PAGE_TEX_WIDTH = 1024;
export const PAGE_TEX_HEIGHT = 1440;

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
    paper: '#fbf8f1',
    paperEdge: '#efe9dc',
    ink: '#181614',
    mutedInk: '#6b655c',
    rule: '#ddd5c5',
    accentInk: '#9c3e1d',
    gutterColor: 'rgba(34, 24, 14, 0.22)',
  },
  sepia: {
    paper: '#f1e4c9',
    paperEdge: '#e3cfa9',
    ink: '#352213',
    mutedInk: '#735439',
    rule: '#c9b086',
    accentInk: '#782e14',
    gutterColor: 'rgba(50, 28, 8, 0.26)',
  },
  night: {
    paper: '#1b1c22',
    paperEdge: '#131419',
    ink: '#e0dcd2',
    mutedInk: '#948f87',
    rule: '#323643',
    accentInk: '#e0a96d',
    gutterColor: 'rgba(0, 0, 0, 0.58)',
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
  return [canvas, ctx];
}

function configureTexture(canvas: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.max(4, anisotropy);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = words[0] ?? '';

  for (let i = 1; i < words.length; i++) {
    const word = words[i] ?? '';
    const candidate = `${line} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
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

  // Subtle ambient vignette along outer page margin
  const outerGrad = ctx.createLinearGradient(
    side === 'left' ? 0 : width,
    0,
    side === 'left' ? 72 : width - 72,
    0
  );
  outerGrad.addColorStop(0, palette.paperEdge);
  outerGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle deterministic paper tooth
  ctx.save();
  ctx.globalAlpha = 0.025;
  ctx.fillStyle = palette.ink;
  let seed = side === 'left' ? 1337 : 7331;
  for (let i = 0; i < 2200; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % width;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % height;
    ctx.fillRect(x, y, 2, 1);
  }
  ctx.restore();

  // Inner spine gutter ambient occlusion
  const gutterWidth = 104;
  const gutterX0 = side === 'left' ? width : 0;
  const gutterX1 = side === 'left' ? width - gutterWidth : gutterWidth;
  const gutterGrad = ctx.createLinearGradient(gutterX0, 0, gutterX1, 0);
  gutterGrad.addColorStop(0, palette.gutterColor);
  gutterGrad.addColorStop(0.42, 'rgba(0,0,0,0.05)');
  gutterGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gutterGrad;
  ctx.fillRect(side === 'left' ? width - gutterWidth : 0, 0, gutterWidth, height);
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
  paintPaperGrain(ctx, PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT, palette, 'right');

  const pad = 90;
  const innerW = PAGE_TEX_WIDTH - pad * 2;
  const centerX = PAGE_TEX_WIDTH / 2 + 12;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(pad - 8, 84, innerW + 16, PAGE_TEX_HEIGHT - 168);
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 4, 96, innerW - 8, PAGE_TEX_HEIGHT - 192);

  ctx.fillStyle = palette.mutedInk;
  ctx.font = '600 21px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`VOLUMA EDITION  •  ${book.genre.toUpperCase()}`, centerX, 170);

  ctx.fillStyle = palette.ink;
  ctx.font = '400 62px "Instrument Serif", "Newsreader", Georgia, serif';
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
    ctx.fillStyle = '#141414';
    ctx.font = '400 32px "Instrument Serif", Georgia, serif';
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
  ctx.font = 'italic 25px "Lora", Georgia, serif';
  const summaryLines = wrapLines(ctx, book.summary, innerW - 110).slice(0, 4);
  for (const line of summaryLines) {
    ctx.fillText(line, centerX, summaryY);
    summaryY += 36;
  }

  ctx.fillStyle = palette.mutedInk;
  ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.fillText(`FIRST PUBLISHED ${yearLabel}`, centerX, PAGE_TEX_HEIGHT - 134);
}

function paintInsideFrontEndpaper(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  palette: ThemePalette
): void {
  // Clean warm cream paper grain without wavy striping artifacts
  paintPaperGrain(ctx, PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT, palette, 'left');

  const plateW = 540;
  const plateH = 680;
  const plateX = (PAGE_TEX_WIDTH - plateW) / 2 - 14;
  const plateY = (PAGE_TEX_HEIGHT - plateH) / 2;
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
  ctx.font = '400 44px "Instrument Serif", Georgia, serif';
  ctx.fillText('Voluma.', cx, plateY + 168);

  drawOrnamentalRule(ctx, cx, plateY + 206, 115, palette.rule);

  ctx.fillStyle = palette.ink;
  ctx.font = '400 38px "Instrument Serif", Georgia, serif';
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
  side: 'left' | 'right'
): void {
  paintPaperGrain(ctx, PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT, palette, side);

  const marginLeft = side === 'right' ? 114 : 92;
  const marginRight = side === 'left' ? 114 : 92;
  const contentWidth = PAGE_TEX_WIDTH - marginLeft - marginRight;
  const centerX = marginLeft + contentWidth / 2;

  if (page.kind === 'colophon') {
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(marginLeft, 160, contentWidth, PAGE_TEX_HEIGHT - 320);
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.accentInk;
    ctx.font = '600 24px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText('FINIS', centerX, 450);

    drawOrnamentalRule(ctx, centerX, 495, 110, palette.rule);

    ctx.fillStyle = palette.ink;
    ctx.font = '400 46px "Instrument Serif", Georgia, serif';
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
    ctx.fillText(`Page ${page.pageNumber} of ${totalPages}`, centerX, PAGE_TEX_HEIGHT - 74);
    return;
  }

  // Running Header
  ctx.fillStyle = palette.mutedInk;
  ctx.font = 'italic 20px "Newsreader", "Lora", Georgia, serif';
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

  if (page.chapterTitle && page.chapterTitle !== 'Title Page') {
    const firstPara = page.text.split(/\n\n/)[0] ?? '';
    const showBanner = page.pageNumber === 2 || firstPara.length < 220;
    if (showBanner && page.chapterTitle.length <= 58) {
      ctx.fillStyle = palette.accentInk;
      ctx.font = '600 26px "Newsreader", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(page.chapterTitle.toUpperCase(), centerX, cursorY);
      drawOrnamentalRule(ctx, centerX, cursorY + 24, 90, palette.rule);
      cursorY += 72;
    }
  }

  // Body Typography (line-height ~1.57 for razor-sharp readability)
  ctx.fillStyle = palette.ink;
  ctx.font = '400 28px "Lora", Georgia, serif';
  ctx.textAlign = 'left';

  const lineHeight = 44;
  const paragraphGap = 18;
  const maxY = PAGE_TEX_HEIGHT - 122;
  const paragraphs = page.text.split(/\n\s*\n+/).filter((p) => p.trim().length > 0);

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx] ?? '';
    const indentPrefix = pIdx === 0 ? '' : '    ';
    const lines = wrapLines(ctx, `${indentPrefix}${para}`, contentWidth);

    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      if (cursorY > maxY) break;
      const lineText = lines[lIdx] ?? '';
      const xOffset = pIdx > 0 && lIdx === 0 ? 22 : 0;
      ctx.fillText(lineText, marginLeft + xOffset, cursorY);
      cursorY += lineHeight;
    }
    cursorY += paragraphGap;
    if (cursorY > maxY) break;
  }

  // Page Folio
  ctx.fillStyle = palette.mutedInk;
  ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${page.pageNumber}`, centerX, PAGE_TEX_HEIGHT - 58);
}

function paintHardcoverOuter(
  ctx: CanvasRenderingContext2D,
  book: BookEntry,
  variant: 'front' | 'back',
  coverImage: HTMLImageElement | null
): void {
  const w = PAGE_TEX_WIDTH;
  const h = PAGE_TEX_HEIGHT;
  const yearLabel = book.year < 0 ? `${Math.abs(book.year)} BCE` : String(book.year);

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, book.accentColor);
  grad.addColorStop(1, '#14110f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle cloth weave
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = '#000000';
  for (let y = 0; y < h; y += 8) {
    ctx.fillRect(0, y, w, 2);
  }
  for (let x = 0; x < w; x += 8) {
    ctx.fillRect(x, 0, 2, h);
  }
  ctx.restore();

  const creaseX = variant === 'front' ? 0 : w - 68;
  const creaseGrad = ctx.createLinearGradient(
    variant === 'front' ? 0 : w,
    0,
    variant === 'front' ? 68 : w - 68,
    0
  );
  creaseGrad.addColorStop(0, 'rgba(0,0,0,0.55)');
  creaseGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = creaseGrad;
  ctx.fillRect(creaseX, 0, 68, h);

  const inset = 56;
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = 4;
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  ctx.strokeStyle = 'rgba(232, 200, 114, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inset + 16, inset + 16, w - (inset + 16) * 2, h - (inset + 16) * 2);

  const cx = w / 2;
  ctx.textAlign = 'center';

  if (variant === 'front') {
    ctx.fillStyle = '#e7c873';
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

    if (coverImage && coverImage.complete && coverImage.naturalWidth > 10) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(artX + 6, artY + 6, artW - 12, artH - 12);
      ctx.clip();
      const imgRatio = coverImage.naturalWidth / coverImage.naturalHeight;
      const boxRatio = (artW - 12) / (artH - 12);
      let drawW = artW - 12;
      let drawH = artH - 12;
      let drawX = artX + 6;
      let drawY = artY + 6;
      if (imgRatio > boxRatio) {
        drawW = drawH * imgRatio;
        drawX = artX + 6 - (drawW - (artW - 12)) / 2;
      } else {
        drawH = drawW / imgRatio;
        drawY = artY + 6 - (drawH - (artH - 12)) / 2;
      }
      ctx.drawImage(coverImage, drawX, drawY, drawW, drawH);
      ctx.restore();
    } else {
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
    }

    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 3;
    ctx.strokeRect(artX, artY, artW, artH);

    ctx.fillStyle = '#fef3c7';
    ctx.font = '400 46px "Instrument Serif", Georgia, serif';
    const plateTitles = wrapLines(ctx, book.title, w - 180).slice(0, 2);
    let py = 1094;
    for (const line of plateTitles) {
      ctx.fillText(line, cx, py);
      py += 52;
    }

    ctx.fillStyle = '#e7c873';
    ctx.font = 'italic 30px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, cx, py + 16);

    ctx.fillStyle = 'rgba(231, 200, 115, 0.8)';
    ctx.font = '500 20px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(`${yearLabel}  •  PUBLIC DOMAIN ARCHIVE`, cx, h - 112);
  } else {
    ctx.fillStyle = '#e7c873';
    ctx.font = '600 24px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText('ABOUT THIS EDITION', cx, 290);

    drawOrnamentalRule(ctx, cx, 338, 145, '#d4af37');

    ctx.fillStyle = '#fef3c7';
    ctx.font = '400 54px "Instrument Serif", Georgia, serif';
    const tLines = wrapLines(ctx, book.title, w - 210).slice(0, 3);
    let by = 440;
    for (const line of tLines) {
      ctx.fillText(line, cx, by);
      by += 62;
    }

    ctx.fillStyle = '#e7c873';
    ctx.font = 'italic 32px "Newsreader", Georgia, serif';
    ctx.fillText(book.author, cx, by + 22);

    ctx.fillStyle = '#f5ebd6';
    ctx.font = '400 30px "Lora", Georgia, serif';
    const summaryLines = wrapLines(ctx, book.summary, w - 240).slice(0, 7);
    let sy = by + 140;
    for (const line of summaryLines) {
      ctx.fillText(line, cx, sy);
      sy += 46;
    }

    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, h - 240, 58, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#e7c873';
    ctx.font = '400 26px "Instrument Serif", Georgia, serif';
    ctx.fillText('VOLUMA', cx, h - 242);
    ctx.font = '500 16px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.fillText(book.id > 0 ? `#${book.id}` : 'LOCAL', cx, h - 216);
  }
}

function paintSpineTexture(ctx: CanvasRenderingContext2D, book: BookEntry): void {
  const w = 160;
  const h = PAGE_TEX_HEIGHT;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#0f0c0a');
  grad.addColorStop(0.22, book.accentColor);
  grad.addColorStop(0.5, book.accentColor);
  grad.addColorStop(0.78, book.accentColor);
  grad.addColorStop(1, '#0f0c0a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const bandPositions = [150, 230, h - 230, h - 150];
  for (const y of bandPositions) {
    ctx.fillStyle = '#d4af37';
    ctx.fillRect(14, y, w - 28, 6);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(14, y + 6, w - 28, 5);
  }

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef3c7';
  ctx.font = '400 40px "Instrument Serif", Georgia, serif';
  const shortTitle = book.title.length > 34 ? `${book.title.slice(0, 32)}…` : book.title;
  ctx.fillText(shortTitle, 0, -14);

  ctx.fillStyle = '#e7c873';
  ctx.font = 'italic 22px "Newsreader", Georgia, serif';
  ctx.fillText(book.author, 0, 26);
  ctx.restore();
}

export function createPageBlockEdgeTexture(
  theme: ReadingTheme,
  anisotropy = 8
): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(256, 256);
  const palette = THEME_PALETTES[theme];

  ctx.fillStyle = palette.paperEdge;
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, y, 256, 1);
  }

  return configureTexture(canvas, anisotropy);
}

export class PageTexturePool {
  private pageTextures = new Map<string, THREE.CanvasTexture>();
  private staticTextures = new Map<string, THREE.CanvasTexture>();
  private pendingPdfRenders = new Set<string>();
  private coverImage: HTMLImageElement | null = null;
  private book: BookEntry;
  private pdfDocument?: PDFDocumentProxy;
  private maxAnisotropy: number;
  private onTextureUpdated?: () => void;

  constructor(
    book: BookEntry,
    options?: {
      pdfDocument?: PDFDocumentProxy;
      maxAnisotropy?: number;
      onTextureUpdated?: () => void;
    }
  ) {
    this.book = book;
    this.pdfDocument = options?.pdfDocument;
    this.maxAnisotropy = options?.maxAnisotropy ?? 8;
    this.onTextureUpdated = options?.onTextureUpdated;
    this.loadCoverImageAsync(book);
  }

  setPdfDocument(pdfDocument?: PDFDocumentProxy): void {
    if (this.pdfDocument !== pdfDocument) {
      this.pdfDocument = pdfDocument;
      this.pendingPdfRenders.clear();
    }
  }

  private loadCoverImageAsync(book: BookEntry): void {
    if (!book.coverUrl || book.id <= 0) return;

    const cleanCoverTitle = book.title
      .split(/[;:]/)[0]!
      .replace(
        /,\s*(?:Vol(?:ume)?\.?\s*\d+|Prince of Denmark|An Autobiography|A Grotesque Romance|A Nightmare|and On The Duty.*|an American Slave)$/i,
        ''
      )
      .trim();

    const candidates: Array<{ src: string; crossOrigin: 'anonymous' | null }> = [];
    if (book.coverUrl.includes('openlibrary.org')) {
      candidates.push({
        src: `/api/gutenberg?url=${encodeURIComponent(book.coverUrl)}`,
        crossOrigin: null,
      });
    } else {
      candidates.push({
        src: `/api/gutenberg?url=${encodeURIComponent(book.coverUrl)}`,
        crossOrigin: null,
      });
      candidates.push({
        src: `/api/gutenberg?url=${encodeURIComponent(
          `https://covers.openlibrary.org/b/title/${encodeURIComponent(cleanCoverTitle)}-L.jpg?default=false`
        )}`,
        crossOrigin: null,
      });
    }

    const tryNext = (index: number) => {
      const candidate = candidates[index];
      if (!candidate) return;

      const img = new Image();
      if (candidate.crossOrigin) {
        img.crossOrigin = candidate.crossOrigin;
      }
      img.onload = () => {
        if (img.naturalWidth > 10 && img.naturalHeight > 10) {
          this.coverImage = img;
          this.repaintCoverAwareTextures();
          this.onTextureUpdated?.();
        } else {
          tryNext(index + 1);
        }
      };
      img.onerror = () => {
        tryNext(index + 1);
      };
      img.src = candidate.src;
    };

    tryNext(0);
  }

  private repaintCoverAwareTextures(): void {
    const frontCoverTex = this.staticTextures.get('outer:front');
    if (frontCoverTex) {
      const canvas = frontCoverTex.image as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        paintHardcoverOuter(ctx, this.book, 'front', this.coverImage);
        frontCoverTex.needsUpdate = true;
      }
    }

    for (const [key, tex] of this.pageTextures.entries()) {
      if (key.startsWith('cover-page:')) {
        const theme = key.split(':')[1] as ReadingTheme;
        const canvas = tex.image as HTMLCanvasElement;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          paintCoverPage(ctx, this.book, THEME_PALETTES[theme], this.coverImage);
          tex.needsUpdate = true;
        }
      }
    }
  }

  getOuterCoverTexture(variant: 'front' | 'back'): THREE.CanvasTexture {
    const key = `outer:${variant}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    paintHardcoverOuter(ctx, this.book, variant, this.coverImage);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getSpineTexture(): THREE.CanvasTexture {
    const key = 'outer:spine';
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [canvas, ctx] = createCanvas(160, PAGE_TEX_HEIGHT);
    paintSpineTexture(ctx, this.book);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getEndpaperTexture(theme: ReadingTheme): THREE.CanvasTexture {
    const key = `endpaper:${theme}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    paintInsideFrontEndpaper(ctx, this.book, THEME_PALETTES[theme]);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getBlankSpreadPageTexture(theme: ReadingTheme, side: 'left' | 'right'): THREE.CanvasTexture {
    const key = `blank:${theme}:${side}`;
    const existing = this.staticTextures.get(key);
    if (existing) return existing;

    const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    paintPaperGrain(ctx, PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT, THEME_PALETTES[theme], side);
    const texture = configureTexture(canvas, this.maxAnisotropy);
    this.staticTextures.set(key, texture);
    return texture;
  }

  getPageTexture(
    pages: readonly BookPage[],
    pageIndex: number,
    side: 'left' | 'right',
    theme: ReadingTheme
  ): THREE.CanvasTexture {
    if (pageIndex < 0) {
      return this.getEndpaperTexture(theme);
    }
    const page = pages[pageIndex];
    if (!page) {
      return this.getBlankSpreadPageTexture(theme, side);
    }

    if (page.kind === 'pdf' && this.pdfDocument && page.pdfPageNumber) {
      const key = `pdf:${page.pdfPageNumber}:${side}:${theme}`;
      const existing = this.pageTextures.get(key);
      if (existing) return existing;

      const palette = THEME_PALETTES[theme];
      const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
      paintPaperGrain(ctx, PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT, palette, side);
      ctx.fillStyle = palette.mutedInk;
      ctx.font = '500 22px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Rendering page ${page.pdfPageNumber}…`, PAGE_TEX_WIDTH / 2, PAGE_TEX_HEIGHT / 2);

      const tex = configureTexture(canvas, this.maxAnisotropy);
      this.pageTextures.set(key, tex);

      if (!this.pendingPdfRenders.has(key) && this.pdfDocument && page.pdfPageNumber) {
        const pdfDoc = this.pdfDocument;
        const pdfPageNum = page.pdfPageNumber;
        this.pendingPdfRenders.add(key);
        void import('../services/pdfLoader')
          .then(({ renderPdfPageToCanvas }) =>
            renderPdfPageToCanvas(
              pdfDoc,
              pdfPageNum,
              canvas,
              palette.paper,
              palette.gutterColor,
              side
            )
          )
          .then(() => {
            this.pendingPdfRenders.delete(key);
            if (this.pageTextures.has(key)) {
              tex.needsUpdate = true;
              this.onTextureUpdated?.();
            }
          })
          .catch(() => {
            this.pendingPdfRenders.delete(key);
          });
      }
      return tex;
    }

    if (page.kind === 'cover-page') {
      const key = `cover-page:${theme}:${pageIndex}`;
      const existing = this.pageTextures.get(key);
      if (existing) return existing;

      const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
      paintCoverPage(ctx, this.book, THEME_PALETTES[theme], this.coverImage);
      const tex = configureTexture(canvas, this.maxAnisotropy);
      this.pageTextures.set(key, tex);
      return tex;
    }

    const key = `page:${pageIndex}:${side}:${theme}`;
    const existing = this.pageTextures.get(key);
    if (existing) return existing;

    const [canvas, ctx] = createCanvas(PAGE_TEX_WIDTH, PAGE_TEX_HEIGHT);
    paintBodyOrColophonPage(ctx, page, pages.length, this.book, THEME_PALETTES[theme], side);
    const tex = configureTexture(canvas, this.maxAnisotropy);
    this.pageTextures.set(key, tex);
    return tex;
  }

  pruneOutsideSpreadWindow(activeSpread: number, activeTheme: ReadingTheme): void {
    const minSpread = Math.max(0, activeSpread - 2);
    const maxSpread = activeSpread + 2;
    const allowedIndices = new Set<number>();

    for (let s = minSpread; s <= maxSpread; s++) {
      allowedIndices.add(s * 2 - 1);
      allowedIndices.add(s * 2);
    }

    for (const [key, tex] of this.pageTextures.entries()) {
      const parts = key.split(':');
      if (parts[0] === 'cover-page') {
        const theme = parts[1] as ReadingTheme;
        const idx = Number(parts[2]);
        if (theme !== activeTheme || !allowedIndices.has(idx)) {
          tex.dispose();
          this.pageTextures.delete(key);
        }
        continue;
      }

      if (parts[0] === 'pdf') {
        const pdfPageNum = Number(parts[1]);
        const theme = parts[3] as ReadingTheme;
        const idx = pdfPageNum - 1;
        if (theme !== activeTheme || !allowedIndices.has(idx)) {
          tex.dispose();
          this.pageTextures.delete(key);
        }
        continue;
      }

      if (parts[0] === 'page') {
        const idx = Number(parts[1]);
        const theme = parts[3] as ReadingTheme;
        if (theme !== activeTheme || !allowedIndices.has(idx)) {
          tex.dispose();
          this.pageTextures.delete(key);
        }
      }
    }
  }

  disposeAll(): void {
    this.pendingPdfRenders.clear();
    for (const tex of this.pageTextures.values()) {
      tex.dispose();
    }
    this.pageTextures.clear();

    for (const tex of this.staticTextures.values()) {
      tex.dispose();
    }
    this.staticTextures.clear();
  }
}
