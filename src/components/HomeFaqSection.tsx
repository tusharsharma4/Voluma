import { useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';

interface FaqItem {
  question: string;
  answer: string;
}

const HOME_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'Is Voluma truly free, and do I need to create an account?',
    answer:
      'Yes. Voluma is completely free, ad-free, and requires no registration. Every curated classic and Project Gutenberg or Open Library open-access edition opens directly in the 3D Reading Room. Your bookmarks and reading pages save automatically in your browser, with optional Google Sign-In if you want cross-device sync.',
  },
  {
    question: 'How does the 3D Reading Room compare to standard e-readers?',
    answer:
      'Instead of flat endless scrolling, Voluma models real book proportions—curved paper pages, embossed hardcover cloth, page-turn physics, and double-click page magnification. Whenever hardware acceleration is unavailable or you prefer simpler reading, Voluma also provides a clean 2D spread reader.',
  },
  {
    question: 'Can I upload my own PDF or TXT manuscripts?',
    answer:
      'Yes. Use Upload PDF / TXT in the top navigation bar to open personal PDFs (up to 50 MB) or TXT files (up to 15 MB) inside the 3D reader. Files are parsed strictly client-side and stored privately in your browser’s local IndexedDB—never uploaded to external servers.',
  },
  {
    question: 'How does Voluma track my Currently Reading shelf and progress?',
    answer:
      'Any classic, open-access volume, or local PDF/TXT you read past page 1 is automatically tracked in your Currently Reading spine shelf on Home and organized by genre when you select All Books inside Currently Reading.',
  },
  {
    question: 'Where do Voluma’s free public-domain books and covers come from?',
    answer:
      'Curated texts and full open-access catalog searches pull from Project Gutenberg (via Gutendex) and Open Library open-access editions, paired with archival book covers and metadata.',
  },
];

export function HomeFaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section
      id="faq"
      aria-labelledby="home-faq-heading"
      className="mt-4 rounded-2xl border border-[#d0c4be]/45 bg-[#f5efe3] px-5 py-10 sm:px-8 sm:py-12 dark:border-[#322d27] dark:bg-[#1a1714]"
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[#9e472a] dark:text-[#f0bd8b]">
            Preservation &amp; Technical Guide
          </p>
          <h2
            id="home-faq-heading"
            className="font-editorial mt-1.5 text-2xl font-semibold text-[#1c1c18] sm:text-3xl dark:text-[#f4efe6]"
          >
            Frequently Asked Questions
          </h2>
          <p className="mt-1.5 text-xs text-[#4d4540] sm:text-sm dark:text-[#b5aba0]">
            Tactile 3D reading, private client-side uploads, and open-access literary preservation.
          </p>
        </div>

        <div className="space-y-3">
          {HOME_FAQ_ITEMS.map((item, idx) => {
            const isOpen = openIndex === idx;
            const panelId = `home-faq-panel-${idx}`;
            return (
              <div
                key={item.question}
                className={`rounded-xl border bg-white/85 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.06)] transition-all dark:bg-[#221f1b]/90 ${
                  isOpen
                    ? 'border-[#9e472a]/55 ring-1 ring-[#9e472a]/35 dark:border-[#f0bd8b]/45 dark:ring-[#f0bd8b]/25'
                    : 'border-[#d0c4be]/65 dark:border-[#322d27]'
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenIndex((prev) => (prev === idx ? null : idx))}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left"
                >
                  <span className="font-editorial text-base font-medium text-[#1c1c18] sm:text-[17px] dark:text-[#f4efe6]">
                    {item.question}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 text-[#7e7570] transition-transform duration-200 dark:text-[#a19589] ${
                      isOpen ? 'rotate-180 text-[#9e472a] dark:text-[#f0bd8b]' : ''
                    }`}
                  />
                </button>

                {isOpen && (
                  <div
                    id={panelId}
                    className="border-t border-[#d0c4be]/40 px-5 pt-3 pb-4 text-xs leading-relaxed text-[#4d4540] sm:text-sm dark:border-[#322d27] dark:text-[#c7baa9]"
                  >
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-6 text-center">
          <Link
            to="/faq"
            className="group inline-flex items-center gap-1.5 text-xs font-semibold text-[#7d562d] transition-colors hover:text-[#1c1c18] dark:text-[#f0bd8b] dark:hover:text-[#f4efe6]"
          >
            <span>View complete FAQ &amp; reader guide</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </div>
    </section>
  );
}
