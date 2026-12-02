import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { Check, Copy, FileText, Globe, Sparkles, Upload, X } from 'lucide-react';
import { parseLocalTxtFile, setCachedBook } from '../services/bookLoader';
import { loadPdfFromUrl } from '../services/pdfLoader';
import {
  BOOK_GENRES,
  type BookEntry,
  type BookGenre,
  type FlipbookConfig,
  type FlipbookCoverStyle,
  type FlipbookDirection,
  type FlipbookDisplayMode,
  type LoadedBook,
  type ReadingTheme,
} from '../types/book';
import { validateUploadedBookFile, type VerifiedBookFileKind } from '../utils/fileValidation';
import { saveUploadedBook, type UploadedBookSummary } from '../utils/uploadedBooksStorage';

interface UploadBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoaded: (book: BookEntry, loaded: LoadedBook, summary: UploadedBookSummary) => void;
}

const ACCENT_PRESETS = [
  { label: 'Terracotta', value: '#C85A32' },
  { label: 'Charcoal', value: '#27272A' },
  { label: 'Forest', value: '#1F4E3D' },
  { label: 'Burgundy', value: '#6E222A' },
  { label: 'Navy', value: '#1E3250' },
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
  const [defaultTheme, setDefaultTheme] = useState<ReadingTheme>('paper');
  const [enableSound, setEnableSound] = useState(true);
  const [inspectedStats, setInspectedStats] = useState<{
    pageCount: number;
    outlineCount: number;
    aspectRatio?: number;
  } | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flipbookConfig: FlipbookConfig = useMemo(
    () => ({
      coverStyle,
      displayMode,
      direction,
      defaultTheme,
      enableSound,
    }),
    [coverStyle, displayMode, direction, defaultTheme, enableSound]
  );

  const generatedCatalogSnippet = useMemo(() => {
    const cleanTitle = title.trim() || 'Untitled Flipbook';
    const cleanAuthor = author.trim() || 'Unknown Author';
    const cleanUrl = pdfUrl.trim() || 'https://your-cdn.com/books/sample.pdf';
    const entryObj: BookEntry = {
      id: 9000 + (Math.abs(cleanTitle.length * 131 + cleanAuthor.length * 17) % 90000),
      title: cleanTitle,
      author: cleanAuthor,
      year: new Date().getFullYear(),
      genre,
      accentColor,
      summary: `${cleanTitle} rendered in Voluma interactive WebGL 3D Flipbook.`,
      coverUrl: coverUrl.trim(),
      contentUrl: cleanUrl,
      contentType: 'pdf',
      archiveSource: 'cloudinary',
      flipbookConfig,
    };
    return JSON.stringify(entryObj, null, 2);
  }, [title, author, genre, coverUrl, pdfUrl, accentColor, flipbookConfig]);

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

  const handleCopyCatalogJson = async () => {
    try {
      await navigator.clipboard.writeText(generatedCatalogSnippet);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      setError('Clipboard permission unavailable in this browser context.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsParsing(true);
    setError(null);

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

        const localId = -Math.floor(Date.now() % 1_000_000_000);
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
        setInspectedStats({
          pageCount: loaded.pages.length,
          outlineCount: loaded.outline?.length ?? 0,
          aspectRatio: loaded.pageAspectRatio,
        });
        setCachedBook(remoteBook.id, loaded);
        await saveUploadedBook({
          id: remoteBook.id,
          kind: 'pdf',
          fileName: derivedTitle,
          fileSize: 0,
          createdAt,
          book: remoteBook,
        });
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
        result.book.flipbookConfig = flipbookConfig;
        setCachedBook(result.book.id, result.loaded);
        await saveUploadedBook({
          id: result.book.id,
          kind: 'pdf',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
          pdfData: result.rawBuffer,
        });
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
        setCachedBook(result.book.id, result.loaded);
        await saveUploadedBook({
          id: result.book.id,
          kind: 'txt',
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          createdAt,
          book: result.book,
          txtContent: result.rawText,
        });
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
      setError(err instanceof Error ? err.message : 'Unable to parse file or PDF URL.');
    } finally {
      setIsParsing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={onClose}
    >
      <div
        data-lenis-prevent
        className="max-h-[90dvh] w-full max-w-xl overflow-y-auto border border-[#EAE7E1] bg-[#FFFFFF] p-5 shadow-2xl sm:p-7 dark:border-[#2A2825] dark:bg-[#1C1B19]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#EAE7E1] pb-4 dark:border-[#2A2825]">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.18em] uppercase text-[#C85A32] dark:text-[#D9774A]">
              <Sparkles className="h-3 w-3" />
              3D Flipbook Converter Studio
            </p>
            <h2
              id="upload-modal-title"
              className="mt-1 font-display text-2xl font-normal text-[#141414] sm:text-3xl dark:text-[#F3F0EA]"
            >
              Convert PDF or TXT to 3D Flipbook
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload modal"
            className="rounded-full p-1.5 text-[#73716C] transition-colors hover:bg-[#F3F1EC] hover:text-[#141414] dark:text-[#9A958C] dark:hover:bg-[#2A2825] dark:hover:text-[#F3F0EA]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source Mode Switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-[#EAE7E1] bg-[#FAF9F6] p-1 dark:border-[#2A2825] dark:bg-[#121110]">
          <button
            type="button"
            onClick={() => {
              setSourceMode('file');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
              sourceMode === 'file'
                ? 'bg-[#141414] text-white dark:bg-[#F3F0EA] dark:text-[#121110]'
                : 'text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Local PDF / TXT</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceMode('url');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
              sourceMode === 'url'
                ? 'bg-[#141414] text-white dark:bg-[#F3F0EA] dark:text-[#121110]'
                : 'text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Stream Remote PDF URL</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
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
              className={`flex cursor-pointer flex-col items-center justify-center border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] ${
                isDragging
                  ? 'border-[#C85A32] bg-[#FAF9F6] dark:border-[#D9774A] dark:bg-[#121110]'
                  : 'border-[#D8D3C9] bg-[#FAF9F6] hover:border-[#141414] dark:border-[#2A2825] dark:bg-[#121110] dark:hover:border-[#9A958C]'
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
                  <FileText className="h-7 w-7 text-[#C85A32] dark:text-[#D9774A]" />
                  <p className="mt-2 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                    {selectedFile.name}
                  </p>
                  <p className="mt-0.5 text-xs text-[#73716C] dark:text-[#9A958C]">
                    {(selectedFile.size / 1024).toFixed(1)} KB
                    {inspectedStats
                      ? ` · ${inspectedStats.pageCount} pages · ${inspectedStats.outlineCount} TOC chapters`
                      : ' · Click to replace'}
                  </p>
                </>
              ) : (
                <>
                  <Upload className="h-7 w-7 text-[#73716C] dark:text-[#9A958C]" />
                  <p className="mt-2 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                    Drop a .pdf or .txt file here, or browse
                  </p>
                  <p className="mt-0.5 text-xs text-[#73716C] dark:text-[#9A958C]">
                    Instant WebGL 3D flipbook conversion with TOC, search, links &amp; thumbnails
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-[#EAE7E1] bg-[#FAF9F6] p-3.5 dark:border-[#2A2825] dark:bg-[#121110]">
              <div>
                <label
                  htmlFor="remote-pdf-url"
                  className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]"
                >
                  Hosted PDF URL (Cloudinary / S3 / CDN / Archive)
                </label>
                <input
                  id="remote-pdf-url"
                  type="url"
                  value={pdfUrl}
                  onChange={(e) => setPdfUrl(e.target.value)}
                  placeholder="https://res.cloudinary.com/.../book.pdf"
                  className="mt-1.5 w-full border border-[#EAE7E1] bg-white px-3 py-2 text-xs text-[#141414] placeholder-[#73716C] focus:border-[#141414] focus:outline-none dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:placeholder-[#9A958C]"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="remote-pdf-genre"
                    className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]"
                  >
                    Genre / Shelf
                  </label>
                  <select
                    id="remote-pdf-genre"
                    value={genre}
                    onChange={(e) => setGenre(e.target.value as BookGenre)}
                    className="mt-1 w-full border border-[#EAE7E1] bg-white px-3 py-1.5 text-xs text-[#141414] focus:border-[#141414] focus:outline-none dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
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
                    className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]"
                  >
                    Optional Cover Image URL
                  </label>
                  <input
                    id="remote-pdf-cover"
                    type="url"
                    value={coverUrl}
                    onChange={(e) => setCoverUrl(e.target.value)}
                    placeholder="Auto-rendered from Page 1 if blank"
                    className="mt-1 w-full border border-[#EAE7E1] bg-white px-3 py-1.5 text-xs text-[#141414] placeholder-[#73716C] focus:border-[#141414] focus:outline-none dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="local-book-title"
                className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]"
              >
                Title
              </label>
              <input
                id="local-book-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Custom Anthology"
                className="mt-1.5 w-full border border-[#EAE7E1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#141414] placeholder-[#73716C] focus:border-[#141414] focus:outline-none dark:border-[#2A2825] dark:bg-[#121110] dark:text-[#F3F0EA] dark:placeholder-[#9A958C] dark:focus:border-[#9A958C]"
              />
            </div>

            <div>
              <label
                htmlFor="local-book-author"
                className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]"
              >
                Author
              </label>
              <input
                id="local-book-author"
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="e.g. Jane Doe"
                className="mt-1.5 w-full border border-[#EAE7E1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#141414] placeholder-[#73716C] focus:border-[#141414] focus:outline-none dark:border-[#2A2825] dark:bg-[#121110] dark:text-[#F3F0EA] dark:placeholder-[#9A958C] dark:focus:border-[#9A958C]"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-[#141414] dark:text-[#F3F0EA]">
              Cloth Binding Color
            </span>
            <div className="mt-2 flex items-center gap-2.5">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setAccentColor(preset.value)}
                  title={preset.label}
                  aria-label={`Select ${preset.label} cover binding`}
                  aria-pressed={accentColor === preset.value}
                  className={`h-6 w-6 rounded-full border transition ${
                    accentColor === preset.value
                      ? 'scale-110 border-[#141414] ring-2 ring-[#141414]/20 dark:border-[#F3F0EA] dark:ring-[#F3F0EA]/25'
                      : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: preset.value }}
                />
              ))}
            </div>
          </div>

          {/* Flipbook Customization Studio */}
          <div className="space-y-3 rounded-lg border border-[#EAE7E1] bg-[#FAF9F6] p-3.5 dark:border-[#2A2825] dark:bg-[#121110]">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[#73716C] dark:text-[#9A958C]">
              3D Flipbook Preset
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-[11px] font-medium text-[#141414] dark:text-[#F3F0EA]">
                  Binding
                </label>
                <select
                  value={coverStyle}
                  onChange={(e) => setCoverStyle(e.target.value as FlipbookCoverStyle)}
                  className="mt-1 w-full border border-[#EAE7E1] bg-white px-2 py-1.5 text-xs text-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
                >
                  <option value="hardcover">Hardcover</option>
                  <option value="softcover">Paperback</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#141414] dark:text-[#F3F0EA]">
                  Page Layout
                </label>
                <select
                  value={displayMode}
                  onChange={(e) => setDisplayMode(e.target.value as FlipbookDisplayMode)}
                  className="mt-1 w-full border border-[#EAE7E1] bg-white px-2 py-1.5 text-xs text-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
                >
                  <option value="auto">Auto (Responsive)</option>
                  <option value="double">Double Spread</option>
                  <option value="single">Single Page</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#141414] dark:text-[#F3F0EA]">
                  Direction
                </label>
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as FlipbookDirection)}
                  className="mt-1 w-full border border-[#EAE7E1] bg-white px-2 py-1.5 text-xs text-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
                >
                  <option value="ltr">LTR (Standard)</option>
                  <option value="rtl">RTL (Manga/Arabic)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#141414] dark:text-[#F3F0EA]">
                  Theme
                </label>
                <select
                  value={defaultTheme}
                  onChange={(e) => setDefaultTheme(e.target.value as ReadingTheme)}
                  className="mt-1 w-full border border-[#EAE7E1] bg-white px-2 py-1.5 text-xs text-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA]"
                >
                  <option value="paper">Paper Light</option>
                  <option value="sepia">Warm Sepia</option>
                  <option value="night">Night Mode</option>
                </select>
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#141414] dark:text-[#F3F0EA]">
              <input
                type="checkbox"
                checked={enableSound}
                onChange={(e) => setEnableSound(e.target.checked)}
                className="accent-[#C85A32]"
              />
              <span>Enable realistic page-flip rustle sound</span>
            </label>
          </div>

          {error && (
            <p className="border border-[#C85A32]/40 bg-[#C85A32]/10 px-3 py-2 text-xs text-[#9C3E1D] dark:border-[#D9774A]/40 dark:text-[#F2A683]">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EAE7E1] pt-4 dark:border-[#2A2825]">
            <button
              type="button"
              onClick={() => {
                void handleCopyCatalogJson();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#EAE7E1] px-3.5 py-2 text-xs font-medium text-[#141414] transition-colors hover:bg-[#FAF9F6] dark:border-[#2A2825] dark:text-[#F3F0EA] dark:hover:bg-[#2A2825]"
              title="Copy JSON entry ready for src/data/customBooks.ts"
            >
              {copiedJson ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Catalog JSON Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Catalog JSON</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-4 py-2 text-xs font-medium text-[#73716C] transition-colors hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={(sourceMode === 'file' ? !selectedFile : !pdfUrl.trim()) || isParsing}
                className="rounded-full bg-[#141414] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D2D2D] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#F3F0EA] dark:text-[#121110] dark:hover:bg-white"
              >
                {isParsing ? 'Converting to 3D…' : 'Open in 3D Flipbook'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
