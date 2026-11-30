import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { LogOut, Menu, Moon, Search, Sun, Upload, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { LibrarySection } from '../types/book';
import type { SiteTheme } from '../utils/readingStorage';

interface HeaderProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  activeSection: LibrarySection;
  onSelectSection: (section: LibrarySection) => void;
  onJumpToGenres: () => void;
  onOpenUpload: () => void;
  siteTheme: SiteTheme;
  onToggleSiteTheme: (event: ReactMouseEvent<HTMLButtonElement>) => void;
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

export function Header({
  searchQuery,
  onSearchChange,
  activeSection,
  onSelectSection,
  onJumpToGenres,
  onOpenUpload,
  siteTheme,
  onToggleSiteTheme,
}: HeaderProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { user, loading: authLoading, signInWithGoogle, signOutUser } = useAuth();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (event.key === '/' && !isInput) {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === 'Escape') {
        setMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const userInitial =
    user?.displayName?.charAt(0).toUpperCase() ||
    user?.email?.charAt(0).toUpperCase() ||
    'V';

  const safePhotoUrl =
    user?.photoURL && /^https:\/\//i.test(user.photoURL) ? user.photoURL : null;

  return (
    <header className="sticky top-0 z-30 border-b border-[#EAE7E1] bg-[#FAF9F6]/95 backdrop-blur-sm dark:border-[#2A2825] dark:bg-[#121110]/95">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8 sm:py-4 lg:flex-nowrap lg:gap-8">
        {/* Left: Brand Mark & Wordmark */}
        <button
          type="button"
          onClick={() => {
            onSelectSection('library');
            setMobileMenuOpen(false);
          }}
          className="inline-flex shrink-0 items-center gap-2.5 text-left focus:outline-none"
        >
          <svg
            viewBox="0 0 64 64"
            fill="none"
            aria-hidden="true"
            className="h-7 w-7 shrink-0"
          >
            <rect
              x="2"
              y="2"
              width="60"
              height="60"
              rx="14"
              fill="#141414"
              stroke="#332F2A"
              strokeWidth="2"
            />
            <path d="M11 21L32 25L53 21V47L32 51L11 47V21Z" fill="#C85A32" />
            <path d="M14 17C21 16 27 18 32 22V47C27 44 21 43 14 44V17Z" fill="#FAF9F6" />
            <path d="M50 17C43 16 37 18 32 22V47C37 44 43 43 50 44V17Z" fill="#EDE6D8" />
            <path d="M32 22V47" stroke="#B8AE9E" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M38 14H44V29L41 26.2L38 29V14Z" fill="#C85A32" />
          </svg>
          <span className="font-display text-2xl leading-none font-normal tracking-tight text-[#141414] sm:text-3xl dark:text-[#F3F0EA]">
            Voluma<span className="text-[#C85A32] dark:text-[#D9774A]">.</span>
          </span>
        </button>

        {/* Full-width Search Bar (second row on mobile/tablet, centered on desktop) */}
        <div className="order-3 w-full lg:order-2 lg:max-w-md lg:flex-1">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#73716C] sm:left-4 dark:text-[#9A958C]" />
            <input
              ref={searchInputRef}
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search titles, authors, or genres…"
              aria-label="Search books by title, author, or genre"
              className="w-full appearance-none rounded-full bg-[#F3F1EC] py-2 pr-9 pl-9 text-sm text-[#141414] placeholder-[#73716C] focus:bg-[#ECE9E1] focus:outline-none sm:py-2.5 sm:pr-10 sm:pl-10 dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:placeholder-[#9A958C] dark:focus:bg-[#252320] [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-3 rounded-full p-1 text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Nav Links + Theme Toggle + Upload + Google Auth + Mobile Menu Toggle */}
        <nav aria-label="Primary navigation" className="order-2 flex items-center gap-2 sm:gap-4 lg:order-3 lg:gap-5">
          <button
            type="button"
            onClick={() => onSelectSection('library')}
            className={`hidden text-[13px] tracking-tight md:inline ${activeSection === 'library'
              ? 'font-semibold text-[#141414] dark:text-[#F3F0EA]'
              : 'font-medium text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]'
              }`}
          >
            Library
          </button>

          <button
            type="button"
            onClick={onJumpToGenres}
            className="hidden text-[13px] font-medium tracking-tight text-[#73716C] hover:text-[#141414] md:inline dark:text-[#9A958C] dark:hover:text-[#F3F0EA]"
          >
            Genres
          </button>

          <button
            type="button"
            onClick={() => onSelectSection('saved')}
            className={`hidden text-[13px] tracking-tight md:inline ${activeSection === 'saved'
              ? 'font-semibold text-[#141414] dark:text-[#F3F0EA]'
              : 'font-medium text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]'
              }`}
          >
            Saved
          </button>

          {/* Theme Toggle with Circular View Transition */}
          <button
            type="button"
            onClick={onToggleSiteTheme}
            aria-label={siteTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={siteTheme === 'dark' ? 'Light mode' : 'Dark mode'}
            className="rounded-full p-2 text-[#73716C] hover:bg-[#F3F1EC] hover:text-[#141414] sm:p-1.5 dark:text-[#9A958C] dark:hover:bg-[#1C1B19] dark:hover:text-[#F3F0EA]"
          >
            {siteTheme === 'dark' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenUpload}
            className="hidden rounded-full border border-[#141414] bg-transparent px-3.5 py-1.5 text-xs font-medium tracking-tight text-[#141414] hover:bg-[#141414] hover:text-white sm:inline-flex dark:border-[#F3F0EA]/80 dark:text-[#F3F0EA] dark:hover:bg-[#F3F0EA] dark:hover:text-[#121110]"
          >
            Upload PDF / TXT
          </button>

          {/* Google Sign-In / Profile Menu */}
          {!authLoading &&
            (user ? (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-expanded={menuOpen}
                  aria-label="Account menu"
                  className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-[#EAE7E1] bg-[#F3F1EC] text-xs font-semibold text-[#141414] hover:border-[#141414] dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:hover:border-[#F3F0EA]"
                >
                  {safePhotoUrl ? (
                    <img
                      src={safePhotoUrl}
                      alt={user.displayName ?? 'User avatar'}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span>{userInitial}</span>
                  )}
                </button>

                {menuOpen && (
                  <div className="absolute right-0 z-40 mt-2 w-56 border border-[#EAE7E1] bg-[#FFFFFF] py-2 shadow-xl dark:border-[#2A2825] dark:bg-[#1C1B19]">
                    <div className="border-b border-[#EAE7E1] px-4 py-2.5 dark:border-[#2A2825]">
                      <p className="truncate text-xs font-semibold text-[#141414] dark:text-[#F3F0EA]">
                        {user.displayName ?? 'Reader'}
                      </p>
                      {user.email && (
                        <p className="truncate text-[11px] text-[#73716C] dark:text-[#9A958C]">
                          {user.email}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectSection('saved');
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-4 py-2 text-left text-xs text-[#141414] hover:bg-[#F3F1EC] dark:text-[#F3F0EA] dark:hover:bg-[#252320]"
                    >
                      <span>Saved Library</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenUpload();
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-4 py-2 text-left text-xs text-[#141414] hover:bg-[#F3F1EC] sm:hidden dark:text-[#F3F0EA] dark:hover:bg-[#252320]"
                    >
                      <span>Upload PDF / TXT</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void signOutUser();
                      }}
                      className="flex w-full items-center gap-2 border-t border-[#EAE7E1] px-4 py-2 text-left text-xs text-[#73716C] hover:bg-[#F3F1EC] hover:text-[#141414] dark:border-[#2A2825] dark:text-[#9A958C] dark:hover:bg-[#252320] dark:hover:text-[#F3F0EA]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#EAE7E1] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] hover:border-[#141414] sm:gap-2 sm:px-3.5 dark:border-[#2A2825] dark:bg-[#1C1B19] dark:text-[#F3F0EA] dark:hover:border-[#9A958C]"
              >
                <GoogleMark />
                <span>Sign in</span>
              </button>
            ))}

          {/* Mobile Menu Toggle (< md) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="rounded-full p-2 text-[#73716C] hover:bg-[#F3F1EC] hover:text-[#141414] md:hidden dark:text-[#9A958C] dark:hover:bg-[#1C1B19] dark:hover:text-[#F3F0EA]"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </nav>

        {/* Mobile Expandable Drawer (< md) */}
        {mobileMenuOpen && (
          <div className="order-4 flex w-full flex-wrap items-center justify-between gap-2 border-t border-[#EAE7E1] pt-3 md:hidden dark:border-[#2A2825]">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  onSelectSection('library');
                  setMobileMenuOpen(false);
                }}
                className={`text-xs tracking-tight ${activeSection === 'library'
                  ? 'font-semibold text-[#141414] dark:text-[#F3F0EA]'
                  : 'font-medium text-[#73716C] dark:text-[#9A958C]'
                  }`}
              >
                Library
              </button>
              <button
                type="button"
                onClick={() => {
                  onJumpToGenres();
                  setMobileMenuOpen(false);
                }}
                className="text-xs font-medium tracking-tight text-[#73716C] dark:text-[#9A958C]"
              >
                Genres
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectSection('saved');
                  setMobileMenuOpen(false);
                }}
                className={`text-xs tracking-tight ${activeSection === 'saved'
                  ? 'font-semibold text-[#141414] dark:text-[#F3F0EA]'
                  : 'font-medium text-[#73716C] dark:text-[#9A958C]'
                  }`}
              >
                Saved
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onOpenUpload();
                setMobileMenuOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#141414] px-3 py-1.5 text-xs font-medium text-[#141414] sm:hidden dark:border-[#F3F0EA]/80 dark:text-[#F3F0EA]"
            >
              <Upload className="h-3 w-3" />
              <span>Upload PDF / TXT</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
