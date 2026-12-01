import { Link } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';

interface SiteFooterProps {
  onOpenPrivacySettings: () => void;
}

export function SiteFooter({ onOpenPrivacySettings }: SiteFooterProps) {
  return (
    <footer className="border-t border-[#d0c4be]/40 bg-[#fdf9f3] py-12 dark:border-[#322d27] dark:bg-[#141210]">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          {/* Brand Column */}
          <div className="md:col-span-5">
            <Link
              to="/"
              className="inline-flex items-baseline gap-1 font-editorial text-xl font-semibold text-[#1c1c18] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7d562d] dark:text-[#f4efe6]"
            >
              Voluma<span className="text-[#7d562d] dark:text-[#f0bd8b]">.</span>
            </Link>
            <p className="mt-2.5 max-w-sm text-xs leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
              Public-domain 3D literary library and private client-side PDF/TXT book reader.
              Catalog texts sourced from Project Gutenberg and Gutendex, with archival covers from
              Open Library.
            </p>
            <p className="mt-4 text-[11px] text-[#665e57] dark:text-[#9a958c]">
              Contact:{' '}
              <a
                href="mailto:tusharsharmabs05@gmail.com"
                className="underline underline-offset-2 hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
              >
                tusharsharmabs05@gmail.com
              </a>
            </p>
          </div>

          {/* Navigation Columns */}
          <nav
            aria-label="Footer navigation"
            className="grid grid-cols-2 gap-8 text-xs sm:grid-cols-3 md:col-span-7"
          >
            <div>
              <h2 className="font-semibold tracking-wider uppercase text-[#1c1c18] dark:text-[#f4efe6]">
                Explore
              </h2>
              <ul className="mt-3 space-y-2 text-[#4d4540] dark:text-[#b5aba0]">
                <li>
                  <Link to="/" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Library Home
                  </Link>
                </li>
                <li>
                  <Link
                    to="/?tab=all-books"
                    className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
                  >
                    All Books
                  </Link>
                </li>
                <li>
                  <Link to="/sitemap" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    HTML Sitemap
                  </Link>
                </li>
                <li>
                  <Link to="/changelog" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Changelog
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="font-semibold tracking-wider uppercase text-[#1c1c18] dark:text-[#f4efe6]">
                Support
              </h2>
              <ul className="mt-3 space-y-2 text-[#4d4540] dark:text-[#b5aba0]">
                <li>
                  <Link to="/about" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    About Us
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    FAQ
                  </Link>
                </li>
                <li>
                  <Link to="/help" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Help &amp; Support
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Contact &amp; Feedback
                  </Link>
                </li>
                <li>
                  <Link
                    to="/accessibility"
                    className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]"
                  >
                    Accessibility
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="font-semibold tracking-wider uppercase text-[#1c1c18] dark:text-[#f4efe6]">
                Legal &amp; Privacy
              </h2>
              <ul className="mt-3 space-y-2 text-[#4d4540] dark:text-[#b5aba0]">
                <li>
                  <Link to="/privacy" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Terms &amp; Conditions
                  </Link>
                </li>
                <li>
                  <Link to="/cookies" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Cookie Policy
                  </Link>
                </li>
                <li>
                  <Link to="/copyright" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Copyright &amp; Takedown
                  </Link>
                </li>
                <li>
                  <Link to="/disclaimer" className="hover:text-[#1c1c18] dark:hover:text-[#f4efe6]">
                    Disclaimer
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={onOpenPrivacySettings}
                    className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#7d562d] hover:underline dark:text-[#f0bd8b]"
                  >
                    <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                    <span>Cookie Settings</span>
                  </button>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-[#d0c4be]/30 pt-6 text-[11px] text-[#665e57] sm:flex-row sm:items-center dark:border-[#322d27] dark:text-[#9a958c]">
          <p>&copy; 2026 Voluma. Independent public-domain web library.</p>
          <p>Free classics &amp; client-side PDF/TXT 3D reading.</p>
        </div>
      </div>
    </footer>
  );
}
