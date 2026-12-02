import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Grid,
  List,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BookEntry,
  BookPage,
  PageBookmark,
  PdfOutlineItem,
  ReadingTheme,
} from '../types/book';
import { renderPdfPageThumbnail } from '../services/pdfLoader';

export type FlipbookDrawerTab = 'contents' | 'thumbnails' | 'bookmarks' | 'search';

export interface FlipbookSearchResult {
  pageNumber: number;
  snippet: string;
  matchCount: number;
}

export interface FlipbookChapterItem {
  title: string;
  spread: number;
  pageNumber?: number;
}

interface FlipbookDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: FlipbookDrawerTab;
  onTabChange: (tab: FlipbookDrawerTab) => void;
  theme: ReadingTheme;
  book: BookEntry;
  pages: readonly BookPage[];
  pdfDocument?: PDFDocumentProxy;
  outline?: readonly PdfOutlineItem[];
  chapters: readonly FlipbookChapterItem[];
  currentPageNumber: number;
  bookmarks: readonly PageBookmark[];
  onToggleCurrentBookmark: () => void;
  onRemoveBookmark: (pageNumber: number) => void;
  onJumpToPage: (pageNumber: number) => void;
  onJumpToSpread: (spread: number) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  searchResults: readonly FlipbookSearchResult[];
  isSearching: boolean;
  searchProgress: number;
  activeResultIndex: number;
  onSelectSearchResult: (index: number) => void;
  thumbnailCache: Map<number, string>;
}

function OutlineTreeNode({
  item,
  currentPageNumber,
  isDark,
  onSelectPage,
}: {
  item: PdfOutlineItem;
  currentPageNumber: number;
  isDark: boolean;
  onSelectPage: (pageNumber: number) => void;
}) {
  const isActive = item.pageNumber === currentPageNumber;

  return (
    <button
      type="button"
      disabled={!item.pageNumber}
      onClick={() => {
        if (item.pageNumber) onSelectPage(item.pageNumber);
      }}
      style={{ paddingLeft: `${10 + Math.min(4, item.level) * 14}px` }}
      className={`flex w-full items-center justify-between gap-2 rounded-lg py-2 pr-3 text-left text-xs transition-colors disabled:opacity-50 ${
        isActive
          ? 'bg-[#9C3E1D]/15 font-semibold text-[#9C3E1D] dark:text-[#E0A96D]'
          : isDark
            ? 'text-[#E7E3D9] hover:bg-white/5'
            : 'text-[#1E1D1B] hover:bg-black/5'
      } ${item.level === 0 ? 'font-medium' : 'opacity-90'}`}
    >
      <span className="truncate">{item.title}</span>
      {item.pageNumber ? (
        <span className="shrink-0 font-mono text-[10px] opacity-60">p. {item.pageNumber}</span>
      ) : null}
    </button>
  );
}

interface LazyThumbCardProps {
  page: BookPage;
  pageNumber: number;
  pdfDocument?: PDFDocumentProxy;
  paperColor: string;
  isActive: boolean;
  isBookmarked: boolean;
  isDark: boolean;
  thumbnailCache: Map<number, string>;
  onSelect: () => void;
}

function LazyThumbCard({
  page,
  pageNumber,
  pdfDocument,
  paperColor,
  isActive,
  isBookmarked,
  isDark,
  thumbnailCache,
  onSelect,
}: LazyThumbCardProps) {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => {
    const key = page.pdfPageNumber ?? pageNumber;
    return thumbnailCache.get(key) ?? null;
  });

  useEffect(() => {
    if (page.kind !== 'pdf' || !pdfDocument || !page.pdfPageNumber) return;
    const cached = thumbnailCache.get(page.pdfPageNumber);
    if (cached) {
      setThumbUrl(cached);
      return;
    }

    const node = cardRef.current;
    if (!node) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        const pdfNum = page.pdfPageNumber!;
        void renderPdfPageThumbnail(pdfDocument, pdfNum, 190, paperColor).then((url) => {
          if (cancelled || !url) return;
          thumbnailCache.set(pdfNum, url);
          setThumbUrl(url);
        });
      },
      { rootMargin: '200px' }
    );
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [page.kind, page.pdfPageNumber, pdfDocument, paperColor, thumbnailCache, pageNumber]);

  const previewLines = useMemo(() => {
    if (page.kind === 'pdf') return '';
    return page.text.slice(0, 140).trim();
  }, [page.kind, page.text]);

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onSelect}
      className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition-all ${
        isActive
          ? 'border-[#9C3E1D] ring-2 ring-[#9C3E1D]/35 dark:border-[#E0A96D] dark:ring-[#E0A96D]/30'
          : isDark
            ? 'border-white/10 hover:border-white/25'
            : 'border-black/10 hover:border-black/25'
      }`}
    >
      <div
        className={`relative aspect-[1/1.4] w-full overflow-hidden ${
          isDark ? 'bg-[#262320]' : 'bg-[#F5F2EA]'
        }`}
      >
        {page.kind === 'pdf' ? (
          thumbUrl ? (
            <img
              src={thumbUrl}
              alt={`Page ${pageNumber}`}
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              loading="lazy"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center opacity-50">
              <BookOpen className="h-4 w-4" />
              <span className="font-mono text-[10px]">p. {pageNumber}</span>
            </div>
          )
        ) : (
          <div className="flex h-full w-full flex-col justify-between p-2.5 text-[9px] leading-relaxed opacity-80">
            <div>
              {page.chapterTitle ? (
                <div className="mb-1 truncate font-semibold uppercase tracking-wider text-[#9C3E1D] dark:text-[#E0A96D]">
                  {page.chapterTitle}
                </div>
              ) : null}
              <p className="line-clamp-6">{previewLines || 'Endpaper / Title'}</p>
            </div>
          </div>
        )}
        {isBookmarked ? (
          <span
            className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#9C3E1D] text-white shadow"
            title="Bookmarked"
          >
            <BookmarkCheck className="h-3 w-3" />
          </span>
        ) : null}
      </div>
      <div
        className={`flex items-center justify-between px-2 py-1.5 font-mono text-[10px] ${
          isActive
            ? 'bg-[#9C3E1D] font-semibold text-white dark:bg-[#E0A96D] dark:text-[#1C1B1A]'
            : isDark
              ? 'bg-[#1D1C1A] text-[#C8C3B9]'
              : 'bg-white text-[#57544E]'
        }`}
      >
        <span>Page {pageNumber}</span>
        {isActive ? <span>Active</span> : null}
      </div>
    </button>
  );
}

export function FlipbookDrawer({
  isOpen,
  onClose,
  activeTab,
  onTabChange,
  theme,
  book,
  pages,
  pdfDocument,
  outline,
  chapters,
  currentPageNumber,
  bookmarks,
  onToggleCurrentBookmark,
  onRemoveBookmark,
  onJumpToPage,
  onJumpToSpread,
  searchQuery,
  onSearchQueryChange,
  searchResults,
  isSearching,
  searchProgress,
  activeResultIndex,
  onSelectSearchResult,
  thumbnailCache,
}: FlipbookDrawerProps) {
  const isDark = theme === 'night';
  const paperColor = theme === 'sepia' ? '#F1E6CE' : theme === 'night' ? '#1E1D1B' : '#FFFFFF';
  const bookmarkedSet = useMemo(() => new Set(bookmarks.map((b) => b.pageNumber)), [bookmarks]);
  const isCurrentBookmarked = bookmarkedSet.has(currentPageNumber);

  if (!isOpen) return null;

  const tabs: { id: FlipbookDrawerTab; label: string; icon: typeof List }[] = [
    { id: 'contents', label: 'TOC', icon: List },
    { id: 'thumbnails', label: 'Pages', icon: Grid },
    { id: 'bookmarks', label: 'Marks', icon: Bookmark },
    { id: 'search', label: 'Find', icon: Search },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        className={`flex h-full w-full max-w-sm flex-col shadow-2xl ${
          isDark
            ? 'border-l border-white/10 bg-[#1B1A18] text-[#F1ECE2]'
            : theme === 'sepia'
              ? 'border-l border-[#D8C7A8] bg-[#FBF4E4] text-[#2B1D12]'
              : 'border-l border-black/10 bg-white text-[#181715]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between border-b px-4 py-3 ${
            isDark ? 'border-white/10' : 'border-black/10'
          }`}
        >
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{book.title}</h2>
            <p className="truncate text-[11px] opacity-60">
              {pages.length} pages · Currently p. {currentPageNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'
            }`}
            aria-label="Close navigator"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Strip */}
        <div
          className={`grid grid-cols-4 gap-1 border-b px-3 py-2 ${
            isDark ? 'border-white/10 bg-[#151412]' : 'border-black/10 bg-black/[0.02]'
          }`}
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? 'bg-[#9C3E1D] text-white shadow-sm dark:bg-[#E0A96D] dark:text-[#1A1816]'
                    : isDark
                      ? 'text-[#B9B3A8] hover:bg-white/5 hover:text-white'
                      : 'text-[#5A564F] hover:bg-black/5 hover:text-black'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-3">
          {activeTab === 'contents' && (
            <div className="space-y-1">
              {outline && outline.length > 0 ? (
                outline.map((item) => (
                  <OutlineTreeNode
                    key={item.id}
                    item={item}
                    currentPageNumber={currentPageNumber}
                    isDark={isDark}
                    onSelectPage={(pageNum) => {
                      onJumpToPage(pageNum);
                      onClose();
                    }}
                  />
                ))
              ) : chapters.length > 0 ? (
                chapters.map((chapter, idx) => {
                  const isCurrent = chapter.pageNumber === currentPageNumber;
                  return (
                    <button
                      key={`${chapter.title}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (chapter.pageNumber) {
                          onJumpToPage(chapter.pageNumber);
                        } else {
                          onJumpToSpread(chapter.spread);
                        }
                        onClose();
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                        isCurrent
                          ? 'bg-[#9C3E1D]/15 font-semibold text-[#9C3E1D] dark:text-[#E0A96D]'
                          : isDark
                            ? 'hover:bg-white/5'
                            : 'hover:bg-black/5'
                      }`}
                    >
                      <span className="truncate">{chapter.title}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-60">
                        {chapter.pageNumber ? `p. ${chapter.pageNumber}` : `Spread ${chapter.spread + 1}`}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="py-10 text-center text-xs opacity-60">
                  No embedded table of contents found. Switch to the Pages tab to browse visually.
                </div>
              )}
            </div>
          )}

          {activeTab === 'thumbnails' && (
            <div className="grid grid-cols-2 gap-2.5">
              {pages.map((page, idx) => {
                const pageNum = idx + 1;
                return (
                  <LazyThumbCard
                    key={`${book.id}-thumb-${pageNum}`}
                    page={page}
                    pageNumber={pageNum}
                    pdfDocument={pdfDocument}
                    paperColor={paperColor}
                    isActive={pageNum === currentPageNumber}
                    isBookmarked={bookmarkedSet.has(pageNum)}
                    isDark={isDark}
                    thumbnailCache={thumbnailCache}
                    onSelect={() => {
                      onJumpToPage(pageNum);
                      onClose();
                    }}
                  />
                );
              })}
            </div>
          )}

          {activeTab === 'bookmarks' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={onToggleCurrentBookmark}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition-all ${
                  isCurrentBookmarked
                    ? isDark
                      ? 'border border-[#E0A96D]/50 bg-[#E0A96D]/15 text-[#E0A96D]'
                      : 'border border-[#9C3E1D]/40 bg-[#9C3E1D]/10 text-[#9C3E1D]'
                    : 'bg-[#9C3E1D] text-white shadow-sm hover:bg-[#823216]'
                }`}
              >
                {isCurrentBookmarked ? (
                  <>
                    <BookmarkCheck className="h-4 w-4" />
                    <span>Remove Bookmark on Page {currentPageNumber}</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="h-4 w-4" />
                    <span>Bookmark Page {currentPageNumber}</span>
                  </>
                )}
              </button>

              {bookmarks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-current/20 px-4 py-8 text-center text-xs opacity-65">
                  Save page bookmarks while reading to jump back cleanly across sessions.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {bookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                        bm.pageNumber === currentPageNumber
                          ? 'border-[#9C3E1D]/45 bg-[#9C3E1D]/10'
                          : isDark
                            ? 'border-white/10 hover:bg-white/5'
                            : 'border-black/10 hover:bg-black/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToPage(bm.pageNumber);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#9C3E1D] dark:text-[#E0A96D]">
                            Page {bm.pageNumber}
                          </span>
                          <span className="text-[10px] opacity-55">
                            {new Date(bm.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        {bm.label ? (
                          <p className="mt-0.5 truncate text-xs opacity-80">{bm.label}</p>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveBookmark(bm.pageNumber)}
                        className="rounded-lg p-1.5 opacity-60 transition-opacity hover:bg-red-500/10 hover:text-red-500 hover:opacity-100"
                        aria-label={`Delete bookmark on page ${bm.pageNumber}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'search' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchQueryChange(e.target.value)}
                  placeholder="Search phrases across all pages…"
                  className={`w-full rounded-xl border py-2 pl-9 pr-8 text-xs outline-none transition-colors ${
                    isDark
                      ? 'border-white/15 bg-white/5 text-white placeholder:text-white/40 focus:border-[#E0A96D]'
                      : 'border-black/15 bg-black/[0.03] text-black placeholder:text-black/40 focus:border-[#9C3E1D]'
                  }`}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => onSearchQueryChange('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 opacity-60 hover:opacity-100"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              {isSearching ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] opacity-70">
                    <span>Searching pages…</span>
                    <span className="font-mono">{searchProgress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-current/15">
                    <div
                      className="h-full rounded-full bg-[#9C3E1D] transition-all dark:bg-[#E0A96D]"
                      style={{ width: `${searchProgress}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {searchQuery.trim().length >= 2 && (
                <div className="flex items-center justify-between text-[11px] opacity-75">
                  <span>
                    {searchResults.length === 0
                      ? isSearching
                        ? 'Scanning…'
                        : 'No matching pages found'
                      : `${searchResults.length} page${searchResults.length === 1 ? '' : 's'} matched`}
                  </span>
                  {searchResults.length > 0 ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectSearchResult(
                            (activeResultIndex - 1 + searchResults.length) % searchResults.length
                          )
                        }
                        className="rounded-md border border-current/15 p-1 hover:bg-current/5"
                        aria-label="Previous search match"
                      >
                        <ChevronLeft className="h-3 w-3" />
                      </button>
                      <span className="font-mono text-[10px]">
                        {Math.max(1, activeResultIndex + 1)}/{searchResults.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onSelectSearchResult((activeResultIndex + 1) % searchResults.length)
                        }
                        className="rounded-md border border-current/15 p-1 hover:bg-current/5"
                        aria-label="Next search match"
                      >
                        <ChevronRight className="h-3 w-3" />
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="space-y-1.5">
                {searchResults.map((result, idx) => {
                  const active = idx === activeResultIndex;
                  return (
                    <button
                      key={`search-res-${result.pageNumber}-${idx}`}
                      type="button"
                      onClick={() => {
                        onSelectSearchResult(idx);
                        onClose();
                      }}
                      className={`w-full rounded-xl border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#9C3E1D] bg-[#9C3E1D]/10 dark:border-[#E0A96D] dark:bg-[#E0A96D]/15'
                          : isDark
                            ? 'border-white/10 hover:bg-white/5'
                            : 'border-black/10 hover:bg-black/[0.03]'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold text-[#9C3E1D] dark:text-[#E0A96D]">
                          Page {result.pageNumber}
                        </span>
                        <span className="rounded-full bg-current/10 px-1.5 py-0.5 font-mono text-[9px] opacity-75">
                          {result.matchCount} hit{result.matchCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <p className="line-clamp-3 text-[11px] leading-relaxed opacity-85">
                        {result.snippet}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
