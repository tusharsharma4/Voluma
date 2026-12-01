import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { parseLocalTxtFile, setCachedBook } from '../services/bookLoader';
import type { BookEntry, LoadedBook } from '../types/book';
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
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [verifiedKind, setVerifiedKind] = useState<VerifiedBookFileKind | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [accentColor, setAccentColor] = useState(ACCENT_PRESETS[0]!.value);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      setSelectedFile(file);
      setVerifiedKind(kind);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.(pdf|txt|text)$/i, '').replace(/[_-]+/g, ' ').trim());
      }
    } catch (err) {
      setSelectedFile(null);
      setVerifiedKind(null);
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
    if (!selectedFile) {
      setError('Select a .pdf or .txt file first.');
      return;
    }

    setIsParsing(true);
    setError(null);
    try {
      const kind = verifiedKind ?? (await validateUploadedBookFile(selectedFile));
      const createdAt = Date.now();

      if (kind === 'pdf') {
        const { parseLocalPdfFile } = await import('../services/pdfLoader');
        const result = await parseLocalPdfFile(selectedFile, {
          title,
          author,
          accentColor,
        });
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
      setTitle('');
      setAuthor('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse file.');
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
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border border-[#EAE7E1] bg-[#FFFFFF] p-5 shadow-2xl sm:p-7 dark:border-[#2A2825] dark:bg-[#1C1B19]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#EAE7E1] pb-4 dark:border-[#2A2825]">
          <div>
            <p className="text-[10px] font-medium tracking-[0.18em] uppercase text-[#73716C] dark:text-[#9A958C]">
              Personal Manuscript
            </p>
            <h2
              id="upload-modal-title"
              className="mt-1 font-display text-2xl font-normal text-[#141414] sm:text-3xl dark:text-[#F3F0EA]"
            >
              Upload PDF or TXT edition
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

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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
            className={`flex cursor-pointer flex-col items-center justify-center border border-dashed px-4 py-8 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] ${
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
                <p className="mt-2.5 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                  {selectedFile.name}
                </p>
                <p className="mt-0.5 text-xs text-[#73716C] dark:text-[#9A958C]">
                  {(selectedFile.size / 1024).toFixed(1)} KB &bull; Click to replace
                </p>
              </>
            ) : (
              <>
                <Upload className="h-7 w-7 text-[#73716C] dark:text-[#9A958C]" />
                <p className="mt-2.5 text-sm font-medium text-[#141414] dark:text-[#F3F0EA]">
                  Drop a .pdf or .txt file here, or browse
                </p>
                <p className="mt-0.5 text-xs text-[#73716C] dark:text-[#9A958C]">
                  Saved in your browser so you can reopen and read later in 3D
                </p>
              </>
            )}
          </div>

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

          {error && (
            <p className="border border-[#C85A32]/40 bg-[#C85A32]/10 px-3 py-2 text-xs text-[#9C3E1D] dark:border-[#D9774A]/40 dark:text-[#F2A683]">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-[#EAE7E1] pt-4 dark:border-[#2A2825]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full px-4 py-2 text-xs font-medium text-[#73716C] transition-colors hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || isParsing}
              className="rounded-full bg-[#141414] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D2D2D] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#F3F0EA] dark:text-[#121110] dark:hover:bg-white"
            >
              {isParsing ? 'Preparing 3D Book…' : 'Open in 3D'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
