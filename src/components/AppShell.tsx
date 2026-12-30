import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  Bookmark,
  FileUp,
  LogOut,
  Menu,
  Search,
  Shield,
  WifiOff,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useBookPreviewLink } from './bookPreviewSource';
import { useAuth } from '../context/AuthContext';
import type { BookEntry, LastReadProgress } from '../types/book';
import { writeSiteTheme } from '../utils/readingStorage';

export type ShellNavKey = 'home' | 'my-library' | 'all-books' | 'saved';

interface AppShellProps {
  activeNav: ShellNavKey;
  pagePath: string;
  onSelectNav: (nav: ShellNavKey) => void;
  onOpenSearch: () => void;
  onOpenUpload: () => void;
  continueBook: BookEntry;
  continueProgress: LastReadProgress | null;
  authNotice: string | null;
  onDismissAuthNotice: () => void;
  savedCount: number;
  motionPaused: boolean;
  isOffline?: boolean;
  onOpenPrivacySettings?: () => void;
  footer: ReactNode;
  children: ReactNode;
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
  pagePath,
  onSelectNav,
  onOpenSearch,
  onOpenUpload,
  continueBook,
  continueProgress,
  authNotice,
  onDismissAuthNotice,
  savedCount,
  motionPaused,
  isOffline = false,
  onOpenPrivacySettings,
  footer,
  children,
}: AppShellProps) {
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const themeFrame = useRef(0);
  const themeChanged = useRef(false);
  const lightTransition = useRef<ViewTransition | null>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { user, loading: authLoading, signInWithGoogle, signOutUser } = useAuth();

  useEffect(() => () => {
    lightTransition.current?.skipTransition();
    window.cancelAnimationFrame(themeFrame.current);
    const root = document.documentElement;
    root.classList.remove('theme-switching', 'bulb-transition');
    root.style.removeProperty('--bulb-x');
    root.style.removeProperty('--bulb-y');
  }, []);

  const toggleTheme = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement;
    const switchTheme = (animated = false) => {
      root.classList.toggle('theme-switching', !animated);
      const nextDark = root.classList.toggle('dark');
      themeChanged.current = true;
      setDark(nextDark);
      writeSiteTheme(nextDark ? 'dark' : 'light');
      window.cancelAnimationFrame(themeFrame.current);
      if (animated) return;
      themeFrame.current = window.requestAnimationFrame(() => {
        themeFrame.current = window.requestAnimationFrame(() => root.classList.remove('theme-switching'));
      });
    };

    lightTransition.current?.skipTransition();
    root.classList.remove('bulb-transition');
    if (motionPaused || matchMedia('(prefers-reduced-motion: reduce)').matches ||
        !document.startViewTransition || !CSS.supports('mask-image', 'radial-gradient(black, transparent)') ||
        !('registerProperty' in CSS)) {
      switchTheme();
      return;
    }

    const glass = event.currentTarget.querySelector('.bulb-glass')!.getBoundingClientRect();
    const transition = document.startViewTransition(() => {
      // Capture only the outgoing page so the new one stays interactive.
      const active = lightTransition.current === transition;
      if (active) {
        root.style.setProperty('--bulb-x', `${glass.left + glass.width / 2}px`);
        root.style.setProperty('--bulb-y', `${glass.top + glass.height / 2}px`);
        root.classList.add('bulb-transition');
      }
      flushSync(() => switchTheme(active));
    });
    lightTransition.current = transition;
    // A second toggle can skip capture before the animation is ready.
    void transition.ready.then(() => {
      if (!matchMedia('(max-width: 760px), (pointer: coarse)').matches) return;
      const sweep = document.getAnimations().find(
        animation => animation instanceof CSSAnimation && animation.animationName === 'bulb-light',
      );
      if (!sweep) return;
      // A slow snapshot or raster pass can advance the clock before the light
      // is visible. Only correct long gaps, leaving ordinary frames to CSS.
      let previous = 0;
      const followSweep = () => {
        if (lightTransition.current !== transition || sweep.playState !== 'running') return;
        const elapsed = Number(sweep.currentTime);
        previous = Math.min(elapsed, previous + 32);
        if (elapsed > previous) sweep.currentTime = previous;
        window.requestAnimationFrame(followSweep);
      };
      window.requestAnimationFrame(followSweep);
    }, () => {});
    void transition.finished.finally(() => {
      if (lightTransition.current !== transition) return;
      lightTransition.current = null;
      // Leave the origin in place to avoid invalidating inherited styles again.
      root.classList.remove('bulb-transition');
    });
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isInput = target instanceof HTMLElement &&
        (target.matches('input, textarea, select') || target.isContentEditable);
      if ((event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) ||
        (event.key === '/' && !isInput)) {
        event.preventDefault();
        setMobileNavOpen(false);
        onOpenSearch();
      } else if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"],dialog[open]')) {
        setAccountMenuOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenSearch]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [accountMenuOpen]);

  useEffect(() => {
    const progress = progressRef.current;
    if (!progress) return;

    let extent = 0;
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = Math.max(0, window.scrollY);
        progress.style.transform = `scaleX(${extent > 0 ? Math.min(1, y / extent) : 0})`;
      });
    };
    const measure = () => {
      extent = document.documentElement.scrollHeight - window.innerHeight;
      update();
    };
    const resize = new ResizeObserver(measure);
    resize.observe(document.body);
    measure();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', measure);
    };
  }, []);

  const moveIndicator = (target?: HTMLElement) => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;
    const selected = target ?? nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (!selected || !selected.offsetWidth) {
      indicator.style.opacity = '0';
      return;
    }
    const x = selected.offsetLeft;
    const width = selected.offsetWidth;
    indicator.style.transform = `translateX(${x}px) scaleX(${width})`;
    indicator.style.opacity = '1';
  };

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const resize = new ResizeObserver(() => moveIndicator());
    resize.observe(nav);
    for (const link of nav.querySelectorAll('a')) resize.observe(link);
    moveIndicator();
    return () => resize.disconnect();
  }, [activeNav, pagePath, mobileNavOpen]);

  const navItems: ReadonlyArray<{ id: ShellNavKey; label: string; href: string }> = [
    { id: 'home', label: 'Home', href: '/' },
    { id: 'all-books', label: 'All Books', href: '/?tab=all-books' },
    { id: 'my-library', label: 'My Library', href: '/?tab=my-library' },
  ];
  const selectNav = (event: ReactMouseEvent<HTMLAnchorElement>, id: ShellNavKey) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey) return;
    event.preventDefault();
    setMobileNavOpen(false);
    onSelectNav(id);
  };
  const continueHref = continueProgress
    ? `/read/${continueBook.id}?page=${Math.max(1, continueProgress.currentPage)}`
    : `/book/${continueBook.id}`;
  const openContinuePreview = useBookPreviewLink(continueBook);
  const safePhotoUrl = user?.photoURL && /^https:\/\//i.test(user.photoURL) ? user.photoURL : null;
  const userInitial = user?.displayName?.charAt(0).toUpperCase() || user?.email?.charAt(0).toUpperCase() || 'V';
  const onHome = pagePath === '/' && activeNav === 'home';

  return (
    <div className={`site folio-ui ${motionPaused ? 'motion-paused' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <span className="scroll-progress" ref={progressRef} aria-hidden="true" />
        <Link className="wordmark" to="/" aria-label="Voluma home" onClick={(event) => selectNav(event, 'home')}>
          Voluma<i>THE OPEN BOOK LIBRARY</i>
        </Link>
        <nav id="voluma-navigation" ref={navRef} className={mobileNavOpen ? 'mobile-open' : ''} aria-label="Main navigation" onPointerLeave={() => moveIndicator()} onBlur={() => moveIndicator()}>
          {navItems.map(({ id, label, href }) => (
            <Link
              key={id}
              to={href}
              aria-current={pagePath === '/' && activeNav === id ? 'page' : undefined}
              onPointerEnter={(event) => moveIndicator(event.currentTarget)}
              onFocus={(event) => moveIndicator(event.currentTarget)}
              onClick={(event) => selectNav(event, id)}
            >
              {label}
            </Link>
          ))}
          <Link
            to="/currently-reading"
            aria-current={pagePath === '/currently-reading' ? 'page' : undefined}
            onPointerEnter={(event) => moveIndicator(event.currentTarget)}
            onFocus={(event) => moveIndicator(event.currentTarget)}
            onClick={() => setMobileNavOpen(false)}
          >
            Reading room
          </Link>
          <Link
            to="/?tab=saved"
            className="voluma-mobile-nav-link"
            aria-current={pagePath === '/' && activeNav === 'saved' ? 'page' : undefined}
            onClick={(event) => selectNav(event, 'saved')}
          >
            Saved books
          </Link>
          <span className="nav-indicator" ref={indicatorRef} aria-hidden="true" />
        </nav>
        <div className="header-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Search books"
            onClick={() => {
              setMobileNavOpen(false);
              onOpenSearch();
            }}
          >
            <Search size={19} />
          </button>
          <Link to="/?tab=saved" className="icon-button saved-nav" aria-label={`Saved books, ${savedCount}`} onClick={(event) => selectNav(event, 'saved')}>
            <Bookmark size={18} />{savedCount > 0 && <i className="dot-count">{savedCount}</i>}
          </Link>
          <button type="button" className="icon-button" aria-label="Upload PDF or TXT" title="Upload PDF or TXT" onClick={() => { setMobileNavOpen(false); onOpenUpload(); }}>
            <FileUp size={18} />
          </button>
          <button type="button" className="icon-button" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme}>
            <svg key={Number(dark)} className="reading-bulb" data-animated={themeChanged.current ? '' : undefined}
              aria-hidden="true" width="32" height="42" viewBox="0 0 32 42" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round">
              <path d="M16 -30v42" />
              <path fill="currentColor" d="M12 12h8v6h-8z" />
              <path className="bulb-glass" d="M12 18c0 5-6 6-6 12a10 10 0 0 0 20 0c0-6-6-7-6-12z" />
              <path d="M14 19l-1 12 3-3 3 3-1-12" />
            </svg>
          </button>
            <div ref={accountMenuRef} className="voluma-account">
              {!authLoading &&
                (user ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((prev) => !prev)}
                      title={user.displayName ?? 'Reader account'}
                      aria-label="Open reader account menu"
                      className="icon-button voluma-account-trigger"
                    >
                      {safePhotoUrl ? (
                        <img
                          src={safePhotoUrl}
                          alt={user.displayName ?? 'Profile'}
                          referrerPolicy="no-referrer"
                          className="h-6 w-6 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ffdcbd] text-[11px] font-semibold text-[#2c1600]">
                          {userInitial}
                        </span>
                      )}
                      <span className="hidden max-w-[110px] truncate text-xs font-medium text-[#1c1c18] sm:inline dark:text-ink">
                        {user.displayName ?? 'Reader'}
                      </span>
                    </button>

                    {accountMenuOpen && (
                      <div className="voluma-account-panel">
                        <div className="border-b border-[#d0c4be]/30 px-3.5 py-2 dark:border-line">
                          <p className="truncate text-xs font-semibold text-[#1c1c18] dark:text-ink">
                            {user.displayName ?? 'Reader'}
                          </p>
                          {user.email && (
                            <p className="truncate text-[11px] text-[#7e7570] dark:text-muted">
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
                            className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2 text-left text-xs text-[#4d4540] hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-muted dark:hover:bg-pressed dark:hover:text-ink"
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
                          className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2 text-left text-xs text-[#4d4540] hover:bg-[#f7f3ed] hover:text-[#1c1c18] dark:text-muted dark:hover:bg-pressed dark:hover:text-ink"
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
                    title="Sign in with Google"
                    aria-label="Sign in with Google"
                    className="voluma-sign-in inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-full border border-[#d0c4be]/60 bg-white px-2.5 text-xs font-medium text-[#1c1c18] shadow-xs transition-colors hover:bg-[#f7f3ed] sm:px-3 dark:border-line dark:bg-surface dark:text-ink dark:hover:bg-pressed"
                  >
                    <GoogleMark />
                    <span className="hidden whitespace-nowrap sm:inline">Sign in</span>
                  </button>
                ))}
            </div>
          <button type="button" className="icon-button menu-button" aria-label="Toggle navigation" aria-expanded={mobileNavOpen} aria-controls="voluma-navigation" onClick={() => { setAccountMenuOpen(false); setMobileNavOpen((value) => !value); }}>
            {mobileNavOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </header>

      {isOffline && (
        <div className="notice voluma-notice" role="status">
          <WifiOff size={16} aria-hidden="true" />
          You appear offline. Locally cached books and uploaded PDF/TXT files remain readable.
        </div>
      )}
      {authNotice && (
        <div className="notice voluma-notice" role="status">
          <span>{authNotice}</span>
          <button type="button" className="icon-button" onClick={onDismissAuthNotice} aria-label="Dismiss notice"><X size={16} /></button>
        </div>
      )}

      <main id="main-content" tabIndex={-1} className={onHome ? 'voluma-main voluma-home' : 'voluma-main'}>
        {children}
      </main>
      {continueProgress && !onHome && (
        <Link className="voluma-continue text-button" to={continueHref} onClick={continueProgress ? undefined : openContinuePreview}>
          Continue reading <span>{continueBook.title}</span>
        </Link>
      )}
      {footer}
    </div>
  );
}
