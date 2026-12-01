import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';

export interface DocSection {
  id: string;
  title: string;
  subtitle?: string;
  cardBody?: string[];
  paragraphs?: string[];
  bullets?: string[];
}

interface EditorialDocPageProps {
  category: string;
  pageTitle: string;
  metaLine: string;
  lead: string;
  sections: readonly DocSection[];
  headerAction?: ReactNode;
  afterArticle?: ReactNode;
}

export function EditorialDocPage({
  category,
  pageTitle,
  metaLine,
  lead,
  sections,
  headerAction,
  afterArticle,
}: EditorialDocPageProps) {
  const [activeId, setActiveId] = useState<string>(sections[0]?.id ?? '');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setActiveId(sections[0]?.id ?? '');
  }, [pageTitle, sections]);

  useEffect(() => {
    const headings = sections
      .map((sec) => document.getElementById(sec.id))
      .filter((el): el is HTMLElement => el !== null);

    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: '-96px 0px -65% 0px', threshold: 0 }
    );

    headings.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [sections]);

  const scrollToSection = (id: string) => {
    setActiveId(id);
    const el = document.getElementById(id);
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - 96;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      {/* Top Breadcrumb Bar */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-2 border-b border-[#EAE7E1] pb-4 text-xs text-[#73716C] dark:border-[#2A2825] dark:text-[#9A958C]"
      >
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 hover:text-[#141414] dark:hover:text-[#F3F0EA]"
        >
          <Home className="h-3.5 w-3.5" />
          <span>Home</span>
        </Link>
        <ChevronRight className="h-3.5 w-3.5 opacity-60" />
        <span>{category}</span>
        <ChevronRight className="h-3.5 w-3.5 opacity-60" />
        <span className="font-medium text-[#141414] dark:text-[#F3F0EA]">{pageTitle}</span>
      </nav>

      {/* Main 2-Column Editorial Layout */}
      <div className="mt-8 grid grid-cols-1 gap-10 lg:mt-12 lg:grid-cols-12 lg:gap-14">
        {/* Sticky Left Table of Contents ("On this page") */}
        <aside className="lg:col-span-3">
          <div className="lg:sticky lg:top-24">
            <p className="text-xs font-semibold tracking-wide text-[#141414] dark:text-[#F3F0EA]">
              On this page
            </p>
            <ul className="mt-4 border-l border-[#EAE7E1] dark:border-[#2A2825]">
              {sections.map((section) => {
                const isActive = activeId === section.id;
                return (
                  <li key={section.id}>
                    <button
                      type="button"
                      onClick={() => scrollToSection(section.id)}
                      className={`-ml-px block w-full border-l-2 py-1.5 pl-4 text-left text-xs leading-snug ${
                        isActive
                          ? 'border-[#C85A32] font-medium text-[#141414] dark:border-[#D9774A] dark:text-[#F3F0EA]'
                          : 'border-transparent text-[#73716C] hover:text-[#141414] dark:text-[#9A958C] dark:hover:text-[#F3F0EA]'
                      }`}
                    >
                      {section.title}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>

        {/* Right Document Body */}
        <article className="lg:col-span-9 lg:max-w-3xl">
          <header className="border-b border-[#EAE7E1] pb-8 dark:border-[#2A2825]">
            <h1 className="font-display text-4xl leading-[1.06] font-normal tracking-tight text-[#141414] sm:text-5xl dark:text-[#F3F0EA]">
              {pageTitle}
            </h1>
            <p className="mt-3 text-xs text-[#73716C] dark:text-[#9A958C]">{metaLine}</p>
            <p className="mt-5 text-base leading-relaxed text-[#2C2A27] dark:text-[#D9D4CB]">
              {lead}
            </p>
            {headerAction && <div className="mt-5">{headerAction}</div>}
          </header>

          <div className="divide-y divide-[#EAE7E1] dark:divide-[#2A2825]">
            {sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                className="scroll-mt-24 py-8 first:pt-8 last:pb-4"
              >
                <h2 className="text-lg font-semibold tracking-tight text-[#141414] sm:text-xl dark:text-[#F3F0EA]">
                  {section.title}
                </h2>
                {section.subtitle && (
                  <p className="mt-1.5 text-sm text-[#73716C] dark:text-[#9A958C]">
                    {section.subtitle}
                  </p>
                )}

                {section.cardBody && section.cardBody.length > 0 && (
                  <div className="mt-5 space-y-4 rounded-lg border border-[#EAE7E1] bg-[#FFFFFF]/70 p-5 sm:p-6 dark:border-[#2A2825] dark:bg-[#1A1917]/70">
                    {section.cardBody.map((para, idx) => (
                      <p
                        key={idx}
                        className="text-sm leading-relaxed text-[#2C2A27] sm:text-[15px] dark:text-[#D4CFC6]"
                      >
                        {para}
                      </p>
                    ))}
                  </div>
                )}

                {section.paragraphs && section.paragraphs.length > 0 && (
                  <div className="mt-4 space-y-3.5">
                    {section.paragraphs.map((para, idx) => (
                      <p
                        key={idx}
                        className="text-sm leading-relaxed text-[#2C2A27] sm:text-[15px] dark:text-[#D4CFC6]"
                      >
                        {para}
                      </p>
                    ))}
                  </div>
                )}

                {section.bullets && section.bullets.length > 0 && (
                  <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-[#2C2A27] sm:text-[15px] dark:text-[#D4CFC6]">
                    {section.bullets.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
          {afterArticle && <div className="mt-8 border-t border-[#EAE7E1] pt-8 dark:border-[#2A2825]">{afterArticle}</div>}
        </article>
      </div>
    </div>
  );
}
