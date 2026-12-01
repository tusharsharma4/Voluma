import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import {
  BookOpen,
  BookText,
  Bookmark,
  FileUp,
  Library,
  LogOut,
  Moon,
  Search,
  Shield,
  SlidersHorizontal,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { BookEntry, LastReadProgress } from '../types/book';
import type { SiteTheme } from '../utils/readingStorage';

export type ShellNavKey = 'home' | 'my-library' | 'all-books' | 'saved';

interface AppShellProps {
  activeNav: ShellNavKey;
  onSelectNav: (nav: ShellNavKey) => void;
  onOpenUpload: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onOpenFilters: () => void;
  siteTheme: SiteTheme;
  onToggleSiteTheme: (event?: ReactMouseEvent<HTMLButtonElement>) => void;
  continueBook: BookEntry;
  continueProgress: LastReadProgress | null;
  authNotice: string | null;
  onDismissAuthNotice: () => void;
  isOffline?: boolean;
  onOpenPrivacySettings?: () => void;
  footer: ReactNode;
  children: ReactNode;
}

function VolumaMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill="#1c1c18"
        stroke="#3b352f"
        strokeWidth="2"
      />
      <path d="M11 21L32 25L53 21V47L32 51L11 47V21Z" fill="#7d562d" />
      <path d="M14 17C21 16 27 18 32 22V47C27 44 21 43 14 44V17Z" fill="#fdf9f3" />
      <path d="M50 17C43 16 37 18 32 22V47C37 44 43 43 50 44V17Z" fill="#efe6d8" />
      <path d="M32 22V47" stroke="#c7baa9" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M38 14H44V29L41 26.2L38 29V14Z" fill="#d4a373" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AppShell({
  activeNav,
  onSelectNav,
  onOpenUpload,
  searchQuery,
  onSearchChange,
  onOpenFilters,
  siteTheme,
  onToggleSiteTheme,
  continueBook,
  continueProgress,
  authNotice,
  onDismissAuthNotice,
  isOffline = false,
  onOpenPrivacySettings,
  footer,
  children,
}: AppShellProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const { user, loading: authLoading, signInWithGoogle, signOutUser } = useAuth();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if ((event.key === 'k' || event.key === 'K') && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (event.key === '/' && !isInput) {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [accountMenuOpen]);

  const navItems: ReadonlyArray<{
    id: ShellNavKey;
    label: string;
    Icon: typeof BookOpen;
  }> = [
    { id: 'home', label: 'Home', Icon: BookOpen },
    { id: 'my-library', label: 'My Library', Icon: Library },
    { id: 'all-books', label: 'All Books', Icon: BookText },
    { id: 'saved', label: 'Saved', Icon: Bookmark },
  ];

  const continuePct =
    continueProgress && continueProgress.totalPages > 0
      ? Math.min(100, Math.round((continueProgress.currentPage / continueProgress.totalPages) * 100))
      : 0;
  const continueHref = continueProgress
    ? `/read/${continueBook.id}?page=${Math.max(1, continueProgress.currentPage)}`
    : `/book/${continueBook.id}`;

  const safePhotoUrl =
    user?.photoURL && /^https:\/\//i.test(user.photoURL) ? user.photoURL : null;
  const userInitial =
    user?.displayName?.charAt(0).toUpperCase() ||
    user?.email?.charAt(0).toUpperCase() ||
    'V';

  return (
    <div className="min-h-screen bg-[#fdf9f3] text-[#1c1c18] dark:bg-[#141210] dark:text-[#f4efe6]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-full focus:bg-[#1c1c18] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#fdf9f3] focus:shadow-lg dark:focus:bg-[#f4efe6] dark:focus:text-[#141210]"
      >
        Skip to main content
      </a>

      {/* Fixed Left Sidebar (Desktop >= 1024px) */}
      <aside className="fixed top-0 left-0 z-40 hidden h-screen w-60 flex-col justify-between border-r border-[#d0c4be]/45 bg-white p-5 lg:flex dark:border-[#322d27] dark:bg-[#1c1a17]">
        <div className="flex flex-col gap-6">
          <button
            type="button"
            onClick={() => onSelectNav('home')}
            className="flex items-center gap-3 rounded-lg px-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d]"
          >
            <VolumaMark className="h-8 w-8 shrink-0" />
            <span className="font-editorial text-[20px] font-semibold tracking-tight text-[#1c1c18] dark:text-[#f4efe6]">
              Voluma<span className="text-[#7d562d] dark:text-[#f0bd8b]">.</span>
            </span>
          </button>

          <nav aria-label="Primary sidebar navigation" className="flex flex-col gap-1">
            {navItems.map(({ id, label, Icon }) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectNav(id)}
                  className={`flex items-center gap-3 rounded-full px-3.5 py-2.5 text-left text-[13px] transition-all ${
                    active
                      ? 'bg-[#f1ede7] font-semibold text-[#1c1c18] shadow-[0_1px_3px_rgba(28,25,23,0.06)] dark:bg-[#28241f] dark:text-[#f4efe6]'
                      : 'font-medium text-[#4d4540] hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#221f1b] dark:hover:text-[#f4efe6]'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={onOpenUpload}
              className="flex items-center gap-3 rounded-full px-3.5 py-2.5 text-left text-[13px] font-medium text-[#4d4540] transition-all hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#221f1b] dark:hover:text-[#f4efe6]"
            >
              <FileUp className="h-[18px] w-[18px] shrink-0" />
              <span>Upload PDF / TXT</span>
            </button>
          </nav>
        </div>

        {/* Bottom Dock: Continue Reading + Account & Theme */}
        <div className="flex flex-col gap-4">
          <Link
            to={continueHref}
            className="block rounded-xl border border-[#d0c4be]/35 bg-[#f7f3ed] p-3 shadow-[0_2px_8px_rgba(28,25,23,0.04)] transition-colors hover:bg-[#f1ede7] dark:border-[#322d27] dark:bg-[#221f1b] dark:hover:bg-[#28241f]"
          >
            <div className="mb-2.5 flex items-center gap-2.5">
              <div
                className="flex h-10 w-7 shrink-0 items-center justify-center overflow-hidden rounded-xs shadow-xs"
                style={{ backgroundColor: continueBook.accentColor || '#ffdcbd' }}
              >
                {continueBook.coverUrl ? (
                  <img
                    src={continueBook.coverUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <BookOpen className="h-3.5 w-3.5 text-white" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold tracking-widest uppercase text-[#7d562d] dark:text-[#f0bd8b]">
                  {continueProgress ? 'Continue' : 'Featured'}
                </p>
                <p className="truncate text-[13px] font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                  {continueBook.title}
                </p>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e6e2dc] dark:bg-[#322d27]">
              <div
                className="h-full rounded-full bg-[#7d562d] transition-all dark:bg-[#f0bd8b]"
                style={{ width: `${Math.max(continueProgress ? 6 : 0, continuePct)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] font-medium text-[#4d4540] dark:text-[#b5aba0]">
              <span>
                {continueProgress
                  ? `Page ${continueProgress.currentPage} of ${continueProgress.totalPages}`
                  : 'Open in 3D'}
              </span>
              <span className="font-semibold text-[#7d562d] dark:text-[#f0bd8b]">
                {continueProgress ? `${continuePct}%` : 'Start'}
              </span>
            </div>
          </Link>

          <div
            ref={accountMenuRef}
            className="relative flex items-center justify-between border-t border-[#d0c4be]/35 px-1 pt-2.5 dark:border-[#322d27]"
          >
            {!authLoading && user ? (
              <>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d]"
                >
                  {safePhotoUrl ? (
                    <img
                      src={safePhotoUrl}
                      alt={user.displayName ?? 'Profile'}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 shrink-0 rounded-full object-cover shadow-xs"
                    />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#ffdcbd] text-xs font-semibold text-[#2c1600]">
                      {userInitial}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold leading-tight text-[#1c1c18] dark:text-[#f4efe6]">
                      {user.displayName ?? 'Reader'}
                    </p>
                    <p className="truncate text-[11px] leading-tight text-[#4d4540] dark:text-[#b5aba0]">
                      Synced Library
                    </p>
                  </div>
                </button>

                {accountMenuOpen && (
                  <div className="absolute bottom-12 left-0 z-50 w-52 rounded-xl border border-[#d0c4be]/50 bg-white py-1.5 shadow-xl dark:border-[#322d27] dark:bg-[#221f1b]">
                    <div className="border-b border-[#d0c4be]/30 px-3.5 py-2 dark:border-[#322d27]">
                      <p className="truncate text-xs font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
                        {user.displayName ?? 'Reader'}
                      </p>
                      {user.email && (
                        <p className="truncate text-[11px] text-[#7e7570] dark:text-[#b5aba0]">
                          {user.email}
                        </p>
                      )}
                    </div>
                    {onOpenPrivacySettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenPrivacySettings();
                        }}
                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#4d4540] hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
                      >
                        <Shield className="h-3.5 w-3.5" />
                        <span>Privacy &amp; Account Data</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        void signOutUser();
                      }}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#4d4540] hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 rounded-full border border-[#d0c4be]/60 bg-[#f7f3ed] px-3 py-1.5 text-xs font-medium text-[#1c1c18] transition-colors hover:bg-[#f1ede7] dark:border-[#322d27] dark:bg-[#221f1b] dark:text-[#f4efe6] dark:hover:bg-[#28241f]"
              >
                <GoogleMark />
                <span>Sign in</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleSiteTheme}
              title={siteTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={siteTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#4d4540] transition-colors hover:bg-[#f1ede7] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
            >
              {siteTheme === 'dark' ? (
                <Sun className="h-[17px] w-[17px]" />
              ) : (
                <Moon className="h-[17px] w-[17px]" />
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex min-h-screen flex-col lg:pl-60">
        {/* Top Fixed Utility Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#d0c4be]/35 bg-[#f7f3ed]/90 px-4 backdrop-blur-xl sm:px-8 dark:border-[#322d27] dark:bg-[#1c1a17]/90">
          {/* Mobile Brand Mark */}
          <button
            type="button"
            onClick={() => onSelectNav('home')}
            className="flex items-center gap-2 text-left sm:hidden"
          >
            <VolumaMark className="h-7 w-7" />
            <span className="font-editorial text-lg font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
              Voluma<span className="text-[#7d562d] dark:text-[#f0bd8b]">.</span>
            </span>
          </button>

          {/* Segmented Control Switcher (Tablet & Desktop) */}
          <div className="hidden items-center rounded-full border border-[#d0c4be]/25 bg-[#f1ede7] p-1 shadow-inner sm:inline-flex dark:border-[#322d27] dark:bg-[#28241f]">
            {(
              [
                { id: 'home', label: 'Shelves' },
                { id: 'all-books', label: 'All Books' },
                { id: 'my-library', label: 'PDFs' },
              ] as const
            ).map((tab) => {
              const active = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectNav(tab.id)}
                  className={`rounded-full px-3.5 py-1 text-[13px] transition-all ${
                    active
                      ? 'bg-white font-semibold text-[#1c1c18] shadow-[0_2px_4px_rgba(28,25,23,0.06)] dark:bg-[#1c1a17] dark:text-[#f4efe6]'
                      : 'font-medium text-[#4d4540] hover:text-[#1c1c18] dark:text-[#b5aba0] dark:hover:text-[#f4efe6]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search Pill + Filter + Mobile Controls */}
          <div className="flex flex-1 items-center justify-end gap-2 sm:max-w-md sm:gap-2.5">
            <div className="relative max-w-xs flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#7e7570] dark:text-[#a19589]" />
              <input
                ref={searchInputRef}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search in Voluma..."
                aria-label="Search books by title, author, or genre"
                className="w-full appearance-none rounded-full border border-[#d0c4be]/50 bg-white py-1.5 pr-11 pl-9 text-xs text-[#1c1c18] shadow-[inset_0_1px_2px_rgba(28,25,23,0.04)] placeholder:text-[#7e7570] focus:ring-1 focus:ring-[#7d562d] focus:outline-none sm:py-2 sm:text-[13px] dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6] dark:placeholder:text-[#8c8177] dark:focus:ring-[#f0bd8b] [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-[#7e7570] hover:text-[#1c1c18] dark:text-[#a19589] dark:hover:text-[#f4efe6]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-[#d0c4be]/40 bg-[#f1ede7] px-1.5 py-0.5 text-[10px] font-medium text-[#7e7570] sm:inline-block dark:border-[#322d27] dark:bg-[#28241f] dark:text-[#a19589]">
                  ⌘K
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenFilters}
              title="Filter shelves & genres"
              aria-label="Filter shelves and genres"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d0c4be]/50 bg-white text-[#4d4540] shadow-xs transition-colors hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:border-[#322d27] dark:bg-[#221f1b] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            {/* Mobile/Tablet Theme & Auth Actions */}
            <button
              type="button"
              onClick={onToggleSiteTheme}
              title={siteTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label="Toggle theme"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d0c4be]/50 bg-white text-[#4d4540] shadow-xs lg:hidden dark:border-[#322d27] dark:bg-[#221f1b] dark:text-[#b5aba0]"
            >
              {siteTheme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {!authLoading &&
              (user ? (
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#d0c4be]/50 bg-white lg:hidden dark:border-[#322d27] dark:bg-[#221f1b]"
                >
                  {safePhotoUrl ? (
                    <img
                      src={safePhotoUrl}
                      alt={user.displayName ?? 'Profile'}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-xs font-semibold">{userInitial}</span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  title="Sign in with Google"
                  aria-label="Sign in with Google"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d0c4be]/50 bg-white shadow-xs lg:hidden dark:border-[#322d27] dark:bg-[#221f1b]"
                >
                  <GoogleMark />
                </button>
              ))}
          </div>
        </header>

        {isOffline && (
          <div
            role="status"
            className="border-b border-[#d0c4be]/40 bg-[#ffdcbd]/45 px-4 py-2 text-xs text-[#2c1600] sm:px-8 dark:border-[#322d27] dark:bg-[#7d562d]/25 dark:text-[#ffdcbd]"
          >
            <div className="flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                You appear offline. Locally cached books and uploaded PDF/TXT files remain readable.
              </span>
            </div>
          </div>
        )}

        {authNotice && (
          <div className="border-b border-[#d0c4be]/40 bg-white px-4 py-2.5 text-xs text-[#4d4540] sm:px-8 dark:border-[#322d27] dark:bg-[#1c1a17] dark:text-[#b5aba0]">
            <div className="flex items-center justify-between gap-4">
              <span>{authNotice}</span>
              <button
                type="button"
                onClick={onDismissAuthNotice}
                aria-label="Dismiss notice"
                className="rounded-full p-1 hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 pt-6 pb-24 focus:outline-none sm:px-8 sm:pt-8 lg:pb-12"
        >
          {children}
        </main>

        <div className="pb-16 lg:pb-0">{footer}</div>
      </div>

      {/* Mobile & Tablet Bottom Navigation (< 1024px) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-[#d0c4be]/45 bg-white/95 px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] backdrop-blur-lg lg:hidden dark:border-[#322d27] dark:bg-[#1c1a17]/95"
      >
        {navItems.map(({ id, label, Icon }) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectNav(id)}
              className={`flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[10px] font-medium transition-colors ${
                active
                  ? 'text-[#7d562d] dark:text-[#f0bd8b]'
                  : 'text-[#4d4540] dark:text-[#b5aba0]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={onOpenUpload}
          className="flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[10px] font-medium text-[#4d4540] dark:text-[#b5aba0]"
        >
          <FileUp className="h-4 w-4" />
          <span>Upload</span>
        </button>
      </nav>
    </div>
  );
}
