import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { Check, FileText, Globe, Sparkles, Upload, X } from 'lucide-react';
import { parseLocalTxtFile, setCachedBook } from '../services/bookLoader';
import { loadPdfFromUrl, renderPdfCoverDataUrl } from '../services/pdfLoader';
import {
  BOOK_GENRES,
  type BookEntry,
  type BookGenre,
  type FlipbookConfig,
  type FlipbookCoverStyle,
  type FlipbookCoverTheme,
  type FlipbookDirection,
  type FlipbookDisplayMode,
  type LoadedBook,
} from '../types/book';
import { validateUploadedBookFile, type VerifiedBookFileKind } from '../utils/fileValidation';
import { createLocalBookId, saveUploadedBook, type UploadedBookSummary } from '../utils/uploadedBooksStorage';

interface UploadBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoaded: (book: BookEntry, loaded: LoadedBook, summary: UploadedBookSummary) => void;
}

const ACCENT_PRESETS = [
  { label: 'Terracotta', value: '#C85A32' },
  { label: 'Charcoal', value: '#232622' },
  { label: 'Forest', value: '#1F4E3D' },
  { label: 'Burgundy', value: '#6E222A' },
  { label: 'Navy', value: '#1E3250' },
  { label: 'Ochre', value: '#B87D2B' },
  { label: 'Sage Olive', value: '#4E5D42' },
  { label: 'Slate Teal', value: '#27545E' },
  { label: 'Plum', value: '#572B47' },
  { label: 'Espresso', value: '#4A3124' },
  { label: 'Cobalt', value: '#264B8A' },
  { label: 'Dusty Rose', value: '#9E4F55' },
];

export function UploadBookModal({ isOpen, onClose, onLoaded }: UploadBookModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceMode, setSourceMode] = useState<'file' | 'url'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [verifiedKind, setVerifiedKind] = useState<VerifiedBookFileKind | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [genre, setGenre] = useState<BookGenre>('Fiction');
  const [coverUrl, setCoverUrl] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [accentColor, setAccentColor] = useState(ACCENT_PRESETS[0]!.value);
  const [coverStyle, setCoverStyle] = useState<FlipbookCoverStyle>('hardcover');
  const [displayMode, setDisplayMode] = useState<FlipbookDisplayMode>('auto');
  const [direction, setDirection] = useState<FlipbookDirection>('ltr');
  const [coverTheme, setCoverTheme] = useState<FlipbookCoverTheme>('first-page');
  const [enableSound, setEnableSound] = useState(true);
  const [inspectedStats, setInspectedStats] = useState<{
    pageCount: number;
    outlineCount: number;
    aspectRatio?: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flipbookConfig: FlipbookConfig = useMemo(
    () => ({
      coverStyle,
      displayMode,
      direction,
      coverTheme,
      defaultTheme: 'paper',
      enableSound,
    }),
    [coverStyle, displayMode, direction, coverTheme, enableSound]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const acceptFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const kind = await validateUploadedBookFile(file);
      setError(null);
      setInspectedStats(null);
      setSelectedFile(file);
      setVerifiedKind(kind);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.(pdf|txt|text)$/i, '').replace(/[_-]+/g, ' ').trim());
      }
      if (kind === 'pdf') {
        const { parseLocalPdfFile } = await import('../services/pdfLoader');
        const preview = await parseLocalPdfFile(file, {
          title: file.name,
          author,
          accentColor,
        });
        setInspectedStats({
          pageCount: preview.loaded.pages.length,
          outlineCount: preview.loaded.outline?.length ?? 0,
          aspectRatio: preview.loaded.pageAspectRatio,
        });
      }
    } catch (err) {
      setSelectedFile(null);
      setVerifiedKind(null);
      setInspectedStats(null);
      setError(err instanceof Error ? err.message : 'Unsupported or invalid file.');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    void acceptFile(e.target.files?.[0]);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    void acceptFile(e.dataTransfer.files?.[0]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsParsing(true);
    setError(null);
    let uncommittedPdf: LoadedBook['pdfDocument'];

    try {
      const createdAt = Date.now();

      if (sourceMode === 'url') {
        const trimmedUrl = pdfUrl.trim();
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(trimmedUrl);
        } catch {
          throw new Error('Enter a valid https:// PDF URL.');
        }
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          throw new Error('Only http:// and https:// PDF URLs are supported.');
        }

        const localId = createLocalBookId();
        const derivedTitle =
          title.trim() ||
          decodeURIComponent(parsedUrl.pathname.split('/').pop() || 'Remote PDF')
            .replace(/\.pdf$/i, '')
            .replace(/[_-]+/g, ' ');

        const remoteBook: BookEntry = {
          id: localId,
          title: derivedTitle,
          author: author.trim() || 'Remote PDF Edition',
          year: new Date().getFullYear(),
          genre,
          accentColor,
          summary: `${derivedTitle} streamed live in 3D WebGL Flipbook.`,
          coverUrl: coverUrl.trim(),
          contentUrl: trimmedUrl,
          contentType: 'pdf',
          archiveSource: 'cloudinary',
          flipbookConfig,
        };

        const loaded = await loadPdfFromUrl(trimmedUrl, remoteBook);
        uncommittedPdf = loaded.pdfDocument;
        if (coverTheme === 'first-page' && !remoteBook.coverUrl && loaded.pdfDocument) {
          remoteBook.coverUrl = await renderPdfCoverDataUrl(loaded.pdfDocument).catch(() => '');
        } else if (coverTheme === 'cloth') {
          remoteBook.coverUrl = '';
        }
        setInspectedStats({
          pageCount: loaded.pages.length,
          outlineCount: loaded.outline?.length ?? 0,
          aspectRatio: loaded.pageAspectRatio,
        });
        await saveUploadedBook({
          id: remoteBook.id,
          kind: 'pdf',
          fileName: derivedTitle,
          fileSize: 0,
          createdAt,
          book: remoteBook,
        });
        setCachedBook(remoteBook.id, loaded);
        uncommittedPdf = undefined;
        onLoaded(remoteBook, loaded, {
          id: remoteBook.id,
          kind: 'pdf',
          fileName: derivedTitle,
          fileSize: 0,
          createdAt,
          book: remoteBook,
        });
        setPdfUrl('');
        setTitle('');
        setAuthor('');
        onClose();
        return;
      }

      if (!selectedFile) {
        setError('Select a .pdf or .txt file first.');
        setIsParsing(false);
        return;
      }

      const kind = verifiedKind ?? (await validateUploadedBookFile(selectedFile));

      if (kind === 'pdf') {
        const { parseLocalPdfFile } = await import('../services/pdfLoader');
        const result = await parseLocalPdfFile(selectedFile, {
          title,
          author,
          accentColor,
        });
        uncommittedPdf = result.loaded.pdfDocument;
        result.book.flipbookConfig = flipbookConfig;
        if (coverTheme === 'first-page' && result.loaded.pdfDocument) {
          result.book.coverUrl = await renderPdfCoverDataUrl(result.loaded.pdfDocument).catch(() => '');
        } else if (coverTheme === 'cloth') {
          result.book.coverUrl = '';
        }
        await saveUploadedBook({
          id: result.book.id,
          kind: 'pdf',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
          pdfData: result.rawBuffer,
        });
        setCachedBook(result.book.id, result.loaded);
        uncommittedPdf = undefined;
        onLoaded(result.book, result.loaded, {
          id: result.book.id,
          kind: 'pdf',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
        });
      } else {
        const result = await parseLocalTxtFile(selectedFile, { title, author, accentColor });
        result.book.flipbookConfig = flipbookConfig;
        if (coverTheme === 'first-page' && result.loaded.pdfDocument) {
          result.book.coverUrl = await renderPdfCoverDataUrl(result.loaded.pdfDocument).catch(() => '');
        } else if (coverTheme === 'cloth') {
          result.book.coverUrl = '';
        }
        await saveUploadedBook({
          id: result.book.id,
          kind: 'txt',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
          txtContent: result.rawText,
        });
        setCachedBook(result.book.id, result.loaded);
        onLoaded(result.book, result.loaded, {
          id: result.book.id,
          kind: 'txt',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
        });
      }

      setSelectedFile(null);
      setVerifiedKind(null);
      setInspectedStats(null);
      setTitle('');
      setAuthor('');
      onClose();
    } catch (err) {
      void uncommittedPdf?.loadingTask.destroy().catch(() => {});
      setError(err instanceof Error ? err.message : 'Unable to parse file or PDF URL.');
    } finally {
      setIsParsing(false);
    }
  };

  return (
    <div
      className="voluma-overlay fixed inset-0 flex items-center justify-center p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={onClose}
    >
      <div
        data-lenis-prevent
        className="voluma-dialog voluma-upload my-auto max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="voluma-dialog-heading flex items-start justify-between gap-4 border-b pb-4">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.18em] uppercase text-[var(--accent-ink)]">
              <Sparkles className="h-3 w-3" />
              Voluma · Your library
            </p>
            <h2 id="upload-modal-title" className="mt-1">
              Open a PDF or TXT
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload modal"
            className="rounded-full p-2 text-[var(--muted)] transition-colors transition-transform duration-150 hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source Mode Switcher */}
        <div className="voluma-source-modes mt-4 grid grid-cols-2 gap-1.5 rounded-full border p-1">
          <button
            type="button"
            aria-pressed={sourceMode === 'file'}
            onClick={() => {
              setSourceMode('file');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium transition-colors transition-transform duration-150 active:scale-[0.98] ${
              sourceMode === 'file'
                ? 'shadow-xs'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Local PDF / TXT</span>
          </button>
          <button
            type="button"
            aria-pressed={sourceMode === 'url'}
            onClick={() => {
              setSourceMode('url');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium transition-colors transition-transform duration-150 active:scale-[0.98] ${
              sourceMode === 'url'
                ? 'shadow-xs'
                : 'text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Stream Remote PDF URL</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-3.5 space-y-3.5">
          {sourceMode === 'file' ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Drop or browse a PDF or TXT file to upload"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4.5 text-center transition-colors ${
                isDragging
                  ? 'border-[var(--accent-ink)] bg-[var(--surface-muted)]'
                  : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--muted)]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,application/pdf,text/plain"
                onChange={handleFileChange}
                className="hidden"
              />
              {selectedFile ? (
                <>
                  <FileText className="h-7 w-7 text-[var(--accent-ink)]" />
                  <p className="mt-2 text-sm font-medium text-[var(--ink)]">
                    {selectedFile.name}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    {(selectedFile.size / 1024).toFixed(1)} KB
                    {inspectedStats
                      ? ` · ${inspectedStats.pageCount} pages · ${inspectedStats.outlineCount} TOC chapters`
                      : ' · Click to replace'}
                  </p>
                </>
              ) : (
                <>
                  <Upload className="h-7 w-7 text-[var(--muted)]" />
                  <p className="mt-2 text-sm font-medium text-[var(--ink)]">
                    Drop a .pdf or .txt file here, or browse
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Instant WebGL 3D flipbook conversion with TOC, search, links &amp; thumbnails
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
              <div>
                <label
                  htmlFor="remote-pdf-url"
                  className="block text-xs font-medium text-[var(--ink)]"
                >
                  Hosted PDF URL (Cloudinary / S3 / CDN / Archive)
                </label>
                <input
                  id="remote-pdf-url"
                  type="url"
                  value={pdfUrl}
                  onChange={(e) => setPdfUrl(e.target.value)}
                  placeholder="https://res.cloudinary.com/.../book.pdf"
                  className="mt-1.5 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-xs text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="remote-pdf-genre"
                    className="block text-xs font-medium text-[var(--ink)]"
                  >
                    Genre / Shelf
                  </label>
                  <select
                    id="remote-pdf-genre"
                    value={genre}
                    onChange={(e) => setGenre(e.target.value as BookGenre)}
                    className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-1.5 text-xs text-[var(--ink)] focus:border-[var(--accent-ink)] focus:outline-none"
                  >
                    {BOOK_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="remote-pdf-cover"
                    className="block text-xs font-medium text-[var(--ink)]"
                  >
                    Optional Cover Image URL
                  </label>
                  <input
                    id="remote-pdf-cover"
                    type="url"
                    value={coverUrl}
                    onChange={(e) => setCoverUrl(e.target.value)}
                    placeholder="Auto-rendered from Page 1 if blank"
                    className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-1.5 text-xs text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--accent-ink)] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="local-book-title"
                className="block text-xs font-medium text-[var(--ink)]"
              >
                Title
              </label>
              <input
                id="local-book-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Custom Anthology"
                className="mt-1.5 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--accent-ink)] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="local-book-author"
                className="block text-xs font-medium text-[var(--ink)]"
              >
                Author
              </label>
              <input
                id="local-book-author"
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="e.g. Jane Doe"
                className="mt-1.5 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--accent-ink)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-[var(--ink)]">
              Cloth Binding Color
            </span>
            <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
              {ACCENT_PRESETS.map((preset) => {
                const selected = accentColor === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setAccentColor(preset.value)}
                    title={preset.label}
                    aria-label={`Select ${preset.label} cover binding`}
                    aria-pressed={selected}
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition-transform duration-150 active:scale-95 ${
                      selected
                        ? 'scale-110 border-[var(--ink)] ring-2 ring-[var(--ink)]/20'
                        : 'border-black/10 hover:scale-105 dark:border-white/15'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  >
                    {selected && <Check className="h-3.5 w-3.5 text-white drop-shadow-xs" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3D Flipbook Preset */}
          <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--muted)]">
              3D Flipbook Preset
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="upload-binding-select"
                  className="block text-[11px] font-medium text-[var(--ink)]"
                >
                  Binding
                </label>
                <select
                  id="upload-binding-select"
                  value={coverStyle}
                  onChange={(e) => setCoverStyle(e.target.value as FlipbookCoverStyle)}
                  className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] focus:border-[var(--accent-ink)] focus:outline-none"
                >
                  <option value="hardcover">Hardcover</option>
                  <option value="softcover">Paperback</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="upload-layout-select"
                  className="block text-[11px] font-medium text-[var(--ink)]"
                >
                  Page Layout
                </label>
                <select
                  id="upload-layout-select"
                  value={displayMode}
                  onChange={(e) => setDisplayMode(e.target.value as FlipbookDisplayMode)}
                  className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] focus:border-[var(--accent-ink)] focus:outline-none"
                >
                  <option value="auto">Auto (Responsive)</option>
                  <option value="double">Double Spread</option>
                  <option value="single">Single Page</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="upload-direction-select"
                  className="block text-[11px] font-medium text-[var(--ink)]"
                >
                  Direction
                </label>
                <select
                  id="upload-direction-select"
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as FlipbookDirection)}
                  className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] focus:border-[var(--accent-ink)] focus:outline-none"
                >
                  <option value="ltr">LTR (Standard)</option>
                  <option value="rtl">RTL (Manga/Arabic)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="upload-cover-theme-select"
                  className="block text-[11px] font-medium text-[var(--ink)]"
                >
                  Cover Style
                </label>
                <select
                  id="upload-cover-theme-select"
                  value={coverTheme}
                  onChange={(e) => setCoverTheme(e.target.value as FlipbookCoverTheme)}
                  className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] focus:border-[var(--accent-ink)] focus:outline-none"
                >
                  <option value="first-page">PDF First Page</option>
                  <option value="cloth">Cloth Binding (Title &amp; Author)</option>
                </select>
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
              <input
                type="checkbox"
                checked={enableSound}
                onChange={(e) => setEnableSound(e.target.checked)}
                className="accent-[var(--accent-ink)]"
              />
              <span>Enable realistic page-flip rustle sound</span>
            </label>
          </div>

          {error && (
            <p className="rounded-lg border border-[var(--accent-ink)]/35 bg-[var(--accent-ink)]/10 px-3 py-2 text-xs text-[var(--accent-ink)]">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--line)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full px-4 py-2 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] active:scale-[0.97]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={(sourceMode === 'file' ? !selectedFile : !pdfUrl.trim()) || isParsing}
              className="voluma-edition-action is-primary px-5 py-2 text-xs font-medium transition-transform active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isParsing ? 'Converting to 3D…' : 'Open in 3D Flipbook'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
