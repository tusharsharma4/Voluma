export type VerifiedBookFileKind = 'pdf' | 'txt';

const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_TXT_BYTES = 15 * 1024 * 1024; // 15 MB

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

const BINARY_SIGNATURES: ReadonlyArray<readonly number[]> = [
  [0x4d, 0x5a], // Windows PE/EXE ("MZ")
  [0x7f, 0x45, 0x4c, 0x46], // ELF binary
  [0x50, 0x4b, 0x03, 0x04], // ZIP / DOCX / EPUB / JAR
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff], // JPEG
  [0x47, 0x49, 0x46, 0x38], // GIF8
  [0x25, 0x50, 0x44, 0x46, 0x2d], // PDF disguised as .txt
  [0xca, 0xfe, 0xba, 0xbe], // Mach-O / Java class
];

function startsWithBytes(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - PDF_MAGIC.length, 1024);
  for (let offset = 0; offset <= limit; offset++) {
    if (startsWithBytes(bytes, PDF_MAGIC, offset)) {
      return true;
    }
  }
  return false;
}

function isLikelyPlainText(bytes: Uint8Array): boolean {
  for (const sig of BINARY_SIGNATURES) {
    if (startsWithBytes(bytes, sig)) {
      return false;
    }
  }

  let controlBytes = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b === 0x00) {
      return false; // Null bytes indicate binary content
    }
    // Disallow non-whitespace ASCII control bytes
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
      controlBytes++;
    }
  }

  if (bytes.length > 0 && controlBytes / bytes.length > 0.02) {
    return false;
  }

  // Verify valid UTF-8 (only trim up to 3 trailing bytes if sampled at 64 KB boundary)
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const sliceLen = bytes.length === 65536 ? bytes.length - 3 : bytes.length;
    decoder.decode(bytes.subarray(0, sliceLen));
    return true;
  } catch {
    // Allow Latin-1/Windows-1252 plain text only if zero control bytes exist
    return controlBytes === 0;
  }
}

export async function validateUploadedBookFile(
  file: File
): Promise<VerifiedBookFileKind> {
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }

  const lowerName = file.name.toLowerCase();
  const claimsPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
  const claimsTxt =
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.text') ||
    file.type === 'text/plain';

  if (!claimsPdf && !claimsTxt) {
    throw new Error('Unsupported file extension. Please upload a .pdf or .txt file.');
  }

  const sampleBuffer = await file.slice(0, 65536).arrayBuffer();
  const headerBytes = new Uint8Array(sampleBuffer);

  if (claimsPdf) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('PDF file exceeds the 50 MB limit.');
    }
    if (!hasPdfMagicHeader(headerBytes)) {
      throw new Error('Invalid PDF file: missing %PDF- file signature.');
    }
    return 'pdf';
  }

  if (file.size > MAX_TXT_BYTES) {
    throw new Error('Text file exceeds the 15 MB limit.');
  }
  if (!isLikelyPlainText(headerBytes)) {
    throw new Error('Invalid text file: binary or non-text content detected.');
  }
  return 'txt';
}
