import { useState } from 'react';
import { ArrowRight, Minus, Plus } from 'lucide-react';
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
      className="voluma-faq"
    >
      <header className="voluma-faq-intro">
        <p className="eyebrow accent-eyebrow">Reader guide</p>
        <h2 id="home-faq-heading">Frequently asked <em>questions.</em></h2>
        <Link to="/faq" className="underlined">
          View the full FAQ <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </header>

      <div className="voluma-faq-list">
        {HOME_FAQ_ITEMS.map((item, idx) => {
          const isOpen = openIndex === idx;
          const panelId = `home-faq-panel-${idx}`;
          const ToggleIcon = isOpen ? Minus : Plus;
          return (
            <div key={item.question} className="voluma-faq-item">
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenIndex((prev) => (prev === idx ? null : idx))}
                >
                  <span>{item.question}</span>
                  <ToggleIcon
                    aria-hidden="true"
                    size={17}
                    className={`transition-transform duration-200 ease-out ${isOpen ? 'rotate-180' : 'rotate-0'}`}
                  />
                </button>
              </h3>
              <p
                id={panelId}
                hidden={!isOpen}
                className="transition-opacity duration-200 ease-out"
              >
                {item.answer}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
