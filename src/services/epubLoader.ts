import type { BookEntry, LoadedBook } from '../types/book';
import {
  countWords,
  paginateBlocks,
  parseHtmlToBlocks,
  type ParsedBlock,
} from './bookLoader';

interface ZipCentralEntry {
  name: string;
  method: number;
  compSize: number;
  lfhOffset: number;
}

function parseZipDirectory(buffer: ArrayBuffer): Map<string, ZipCentralEntry> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const entries = new Map<string, ZipCentralEntry>();
  const decoder = new TextDecoder('utf-8');

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid EPUB archive: ZIP directory not found.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let ptr = view.getUint32(eocdOffset + 16, true);

  for (let k = 0; k < totalEntries; k++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const lfhOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;
    entries.set(name, { name, method, compSize, lfhOffset });
  }

  return entries;
}

async function readZipEntryBytes(
  buffer: ArrayBuffer,
  entry: ZipCentralEntry
): Promise<Uint8Array> {
  const view = new DataView(buffer);
  const nameLen = view.getUint16(entry.lfhOffset + 26, true);
  const extraLen = view.getUint16(entry.lfhOffset + 28, true);
  const dataStart = entry.lfhOffset + 30 + nameLen + extraLen;
  const compressed = new Uint8Array(buffer, dataStart, entry.compSize);

  if (entry.method === 0) {
    return compressed;
  }
  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream for EPUB playback.');
    }
    const stream = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const decompressed = await new Response(stream).arrayBuffer();
    return new Uint8Array(decompressed);
  }
  throw new Error(`Unsupported EPUB compression method (${entry.method}).`);
}

function resolveZipRelativePath(baseFilePath: string, relativeHref: string): string {
  const cleanHref = decodeURIComponent(relativeHref.split('#')[0] ?? '');
  const baseParts = baseFilePath.split('/').slice(0, -1);
  for (const part of cleanHref.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

export async function loadEpubFromBuffer(
  buffer: ArrayBuffer,
  book: BookEntry
): Promise<LoadedBook> {
  const entries = parseZipDirectory(buffer);
  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  const containerEntry = entries.get('META-INF/container.xml');
  if (!containerEntry) {
    throw new Error(`Unable to read "${book.title}": missing META-INF/container.xml.`);
  }
  const containerXml = decoder.decode(await readZipEntryBytes(buffer, containerEntry));
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootFilePath =
    containerDoc.querySelector('rootfile')?.getAttribute('full-path')?.trim() ?? '';

  const opfEntry =
    entries.get(rootFilePath) ??
    Array.from(entries.values()).find((e) => /\.opf$/i.test(e.name));
  if (!opfEntry) {
    throw new Error(`Unable to read "${book.title}": package OPF file missing.`);
  }

  const opfXml = decoder.decode(await readZipEntryBytes(buffer, opfEntry));
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const manifestById = new Map<string, { href: string; mediaType: string }>();
  for (const item of Array.from(opfDoc.querySelectorAll('manifest > item'))) {
    const id = item.getAttribute('id')?.trim();
    const href = item.getAttribute('href')?.trim();
    const mediaType = item.getAttribute('media-type')?.trim() ?? '';
    if (id && href) {
      manifestById.set(id, { href, mediaType });
    }
  }

  const spineIds = Array.from(opfDoc.querySelectorAll('spine > itemref'))
    .map((el) => el.getAttribute('idref')?.trim() ?? '')
    .filter(Boolean);

  const allBlocks: ParsedBlock[] = [];
  for (const idref of spineIds) {
    const manifestItem = manifestById.get(idref);
    if (!manifestItem) continue;
    if (
      manifestItem.mediaType &&
      !manifestItem.mediaType.includes('html') &&
      !manifestItem.mediaType.includes('xml')
    ) {
      continue;
    }

    const zipPath = resolveZipRelativePath(opfEntry.name, manifestItem.href);
    const chapterEntry = entries.get(zipPath);
    if (!chapterEntry) continue;

    const html = decoder.decode(await readZipEntryBytes(buffer, chapterEntry));
    const chapterBlocks = parseHtmlToBlocks(html, '');
    for (const block of chapterBlocks) {
      allBlocks.push(block);
    }
  }

  if (allBlocks.length === 0) {
    throw new Error(`No readable chapters could be extracted from "${book.title}".`);
  }

  const pages = paginateBlocks(allBlocks, book);
  const totalWords = pages.reduce((sum, p) => sum + countWords(p.text), 0);

  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    pages,
    source: 'cloudinary',
    totalWords,
  };
}
