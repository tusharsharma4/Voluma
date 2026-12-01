import { Link } from 'react-router-dom';
import { SlidersHorizontal, ShieldCheck } from 'lucide-react';

interface CookieConsentBannerProps {
  visible: boolean;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onOpenCustomise: () => void;
}

export function CookieConsentBanner({
  visible,
  onAcceptAll,
  onRejectAll,
  onOpenCustomise,
}: CookieConsentBannerProps) {
  if (!visible) return null;

  return (
    <aside
      role="region"
      aria-label="Cookie and storage consent"
      className="fixed right-3 bottom-16 left-3 z-50 mx-auto max-w-xl rounded-2xl border border-[#d0c4be]/70 bg-[#fdf9f3]/96 p-4 shadow-[0_20px_50px_rgba(28,25,23,0.22)] backdrop-blur-xl sm:right-6 sm:bottom-6 sm:left-auto sm:p-5 lg:bottom-6 dark:border-[#322d27] dark:bg-[#1c1a17]/96 dark:shadow-[0_20px_50px_rgba(0,0,0,0.6)]"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#7d562d]/12 text-[#7d562d] dark:bg-[#f0bd8b]/15 dark:text-[#f0bd8b]">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
            Your privacy &amp; reading preferences
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#4d4540] dark:text-[#b5aba0]">
            Voluma uses essential browser storage to keep the library running and functional
            storage for reading progress and local PDF/TXT books. With your consent, optional
            analytics help improve site reliability. See our{' '}
            <Link
              to="/cookies"
              className="font-medium underline underline-offset-2 hover:text-[#7d562d] dark:hover:text-[#f0bd8b]"
            >
              Cookie Policy
            </Link>{' '}
            and{' '}
            <Link
              to="/privacy"
              className="font-medium underline underline-offset-2 hover:text-[#7d562d] dark:hover:text-[#f0bd8b]"
            >
              Privacy Policy
            </Link>
            .
          </p>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onAcceptAll}
              className="cursor-pointer rounded-full bg-[#1c1c18] px-4 py-1.5 text-xs font-semibold text-[#fdf9f3] transition-colors hover:bg-[#312d28] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] dark:bg-[#f4efe6] dark:text-[#141210] dark:hover:bg-white"
            >
              Accept All
            </button>
            <button
              type="button"
              onClick={onRejectAll}
              className="cursor-pointer rounded-full border border-[#d0c4be] bg-white px-4 py-1.5 text-xs font-semibold text-[#1c1c18] transition-colors hover:bg-[#f7f3ed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] dark:border-[#322d27] dark:bg-[#221f1b] dark:text-[#f4efe6] dark:hover:bg-[#2a2621]"
            >
              Reject Non-Essential
            </button>
            <button
              type="button"
              onClick={onOpenCustomise}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#4d4540] transition-colors hover:bg-[#f1ede7] hover:text-[#1c1c18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] dark:text-[#b5aba0] dark:hover:bg-[#28241f] dark:hover:text-[#f4efe6]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Customise</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
