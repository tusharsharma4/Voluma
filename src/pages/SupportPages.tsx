import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PreviewBookLink } from '../components/PreviewBookLink';
import { Mail, Send } from 'lucide-react';
import { EditorialDocPage, type DocSection } from '../components/EditorialDocPage';
import { TOP_100_BOOKS } from '../data/top100Books';
import { getSiteBaseUrl, useSEO } from '../hooks/useSEO';
import { BOOK_GENRES } from '../types/book';

const CONTACT_EMAIL = 'tusharsharmabs05@gmail.com';
const EFFECTIVE_DATE = 'December 1, 2026';

function breadcrumbJsonLd(baseUrl: string, label: string, path: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
      { '@type': 'ListItem', position: 2, name: label, item: `${baseUrl}${path}` },
    ],
  };
}

const COOKIE_SECTIONS: readonly DocSection[] = [
  {
    id: 'how-voluma-uses-storage',
    title: '1. Cookies & Browser Storage Overview',
    paragraphs: [
      'Voluma prioritizes transparent client-side storage. Most core library functionality works without setting HTTP advertising cookies or tracking identifiers.',
      'Your consent preferences are managed via Google Consent Mode v2 and stored under `voluma:cookie-consent` for 180 days. You can revise or withdraw consent at any time using Cookie Settings in the footer.',
    ],
  },
  {
    id: 'storage-categories',
    title: '2. Storage & Cookie Categories',
    bullets: [
      'Essential (Always Active): Consent state (`voluma:cookie-consent`) and Firebase Authentication session storage if you voluntarily sign in with Google.',
      'Functional Preferences (Toggleable): Theme (`voluma:site-theme`), page-rustle mute (`voluma:sound-muted`), bookmarked IDs (`voluma:saved-books`), reading progress (`voluma:last-read`, `voluma:reading-progress-map`), saved dynamic catalog cache (`voluma_saved_dynamic_books_v1`), session metadata cache (`voluma_gutendex_books_v1`), and local PDF/TXT IndexedDB vault (`voluma-local-library`).',
      'Analytics Telemetry (Opt-In Only): Google/Firebase Analytics cookies (`_ga`, `_ga_*`) are blocked by default (`analytics_storage: denied`) and initialize only after explicit Analytics consent. Rejecting or revoking Analytics disables collection and clears active `_ga*` cookies.',
      'Advertising & Marketing (Not Used): Voluma serves zero advertisements and permanently denies `ad_storage`, `ad_user_data`, and `ad_personalization`.',
    ],
  },
  {
    id: 'manage-browser-controls',
    title: '3. Browser Controls & Withdrawal',
    paragraphs: [
      'Besides Voluma’s built-in Privacy & Cookie Settings panel, you can delete cookies or IndexedDB/localStorage data anytime from your browser site settings. Disabling functional storage stops progress from saving across page reloads.',
    ],
  },
];

export function CookiePolicyPage({
  onOpenPrivacySettings,
}: {
  onOpenPrivacySettings?: () => void;
}) {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Cookie Policy — Voluma',
    description:
      'Review Voluma’s Cookie Policy, Google Consent Mode v2 defaults, local IndexedDB/localStorage keys, and how to withdraw or customize preferences.',
    canonicalPath: '/cookies',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Cookie Policy', '/cookies'),
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Cookie Policy"
      metaLine={`Effective ${EFFECTIVE_DATE} • Google Consent Mode v2`}
      lead="How Voluma uses browser storage, optional Firebase Auth tokens, and consent-gated Analytics telemetry—with zero advertising trackers."
      sections={COOKIE_SECTIONS}
      headerAction={
        onOpenPrivacySettings && (
          <button
            type="button"
            onClick={onOpenPrivacySettings}
            className="cursor-pointer rounded-full bg-[#1c1c18] px-4 py-2 text-xs font-semibold text-[#fdf9f3] transition hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Open Cookie &amp; Storage Settings
          </button>
        )
      }
    />
  );
}

const FAQ_ITEMS = [
  {
    q: 'Are all books on Voluma free to read?',
    a: 'Yes. Every title in Voluma’s 100-classic shelf and 70,000+ Project Gutenberg archive search results is free to read online in the 3D reader without subscriptions or paywalls.',
  },
  {
    q: 'What happens to PDF or TXT files I upload?',
    a: 'Uploaded files are parsed directly inside your browser and stored privately on your device in IndexedDB (`voluma-local-library`). Your files are never sent to Voluma servers or synced to Firebase cloud storage.',
  },
  {
    q: 'How do I navigate and magnify pages inside the 3D book reader?',
    a: 'Use the left/right arrow keys or floating glass arrows to turn spreads, drag the bottom scrubber (with chapter ticks) or type a page number in "Go to", and double-click either page to zoom in and magnify the text. Double-click again to return to overview framing.',
  },
  {
    q: 'Do I need an account to save books or track my reading page?',
    a: 'No account is required. Voluma saves reading progress and bookmarks locally in your browser by default. Signing in with Google optionally syncs public-domain bookmarks and reading pages across devices.',
  },
  {
    q: 'Why does Voluma ask for Cookie & Analytics consent?',
    a: 'Analytics telemetry is disabled by default via Google Consent Mode v2. You can accept, reject non-essential storage/telemetry, or customize categories anytime from Cookie Settings in the footer.',
  },
  {
    q: 'How can I delete my cloud sync profile or local files?',
    a: 'Open Cookie & Storage Settings in the footer to clear local browser progress and IndexedDB uploads, or permanently delete your Firestore sync profile and Firebase Auth account when signed in.',
  },
] as const;

const FAQ_SECTIONS: readonly DocSection[] = FAQ_ITEMS.map((item, idx) => ({
  id: `faq-${idx + 1}`,
  title: `${idx + 1}. ${item.q}`,
  paragraphs: [item.a],
}));

export function FaqPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Frequently Asked Questions (FAQ) — Voluma',
    description:
      'Answers about Voluma’s free 3D public-domain library, private PDF/TXT uploads, 3D reader controls, Google Sign-In sync, and data deletion.',
    canonicalPath: '/faq',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        breadcrumbJsonLd(baseUrl, 'FAQ', '/faq'),
        {
          '@type': 'FAQPage',
          mainEntity: FAQ_ITEMS.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: item.a,
            },
          })),
        },
      ],
    },
  });

  return (
    <EditorialDocPage
      category="Support"
      pageTitle="Frequently Asked Questions"
      metaLine={`Updated ${EFFECTIVE_DATE} • Reader & Archive Guide`}
      lead="Common questions about reading public-domain classics, uploading private PDFs, using the 3D reading chamber, and managing your privacy preferences."
      sections={FAQ_SECTIONS}
    />
  );
}

const HELP_SECTIONS: readonly DocSection[] = [
  {
    id: 'keyboard-shortcuts',
    title: '1. Keyboard & Reader Shortcuts',
    bullets: [
      'Cmd/Ctrl + K or "/" — Focus library search bar.',
      'ArrowRight / ArrowLeft — Flip forward or backward inside the 3D reader.',
      'Double-click a page — Smoothly zoom in to magnify text (double-click again to reset).',
      'F key — Toggle distraction-free Zen Full View (Esc exits Zen or returns to details).',
      'Camera Studio popover (top bar camera icon) — Switch between Orbit, Pan, Lock Angle, or Reset Position.',
    ],
  },
  {
    id: 'upload-troubleshooting',
    title: '2. Uploading PDF & TXT Files',
    paragraphs: [
      'Voluma accepts verified `.pdf` files (up to 50 MB) and plain-text `.txt` / `.text` files (up to 15 MB). Scanned image-only PDFs render directly using PDF.js canvas pages, while `.txt` manuscripts are automatically paginated with serif typography.',
      'If a PDF fails validation, confirm it is not password-encrypted or corrupted and has the standard `%PDF-` header.',
    ],
  },
  {
    id: 'mirror-or-webgl-issues',
    title: '3. Mirror Loading & WebGL Fallback',
    paragraphs: [
      'If an external Project Gutenberg mirror is temporarily slow, wait a few seconds or select Retry Loading; Voluma automatically races multiple public-domain mirrors in the background.',
      'If your device or browser disables WebGL hardware acceleration, Voluma automatically activates a crisp 2D spread reader fallback so books remain readable without interruption.',
    ],
  },
  {
    id: 'get-help',
    title: '4. Still Need Assistance?',
    paragraphs: [
      `Send bug reports, broken edition IDs, or accessibility feedback to ${CONTACT_EMAIL} or use the Contact & Feedback page.`,
    ],
  },
];

export function HelpPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Help & Support — Voluma',
    description:
      'Step-by-step help for Voluma 3D reader controls, keyboard shortcuts, local PDF/TXT uploads, WebGL fallback, and troubleshooting.',
    canonicalPath: '/help',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Help & Support', '/help'),
  });

  return (
    <EditorialDocPage
      category="Support"
      pageTitle="Help & Support"
      metaLine={`Updated ${EFFECTIVE_DATE} • User Manual`}
      lead="Everything you need to navigate the 3D Reading Chamber, upload local manuscripts, and resolve common playback or browser storage issues."
      sections={HELP_SECTIONS}
      afterArticle={
        <div className="flex flex-wrap gap-3">
          <Link
            to="/faq"
            className="rounded-full bg-[#1c1c18] px-4 py-2 text-xs font-semibold text-[#fdf9f3] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Read FAQ
          </Link>
          <Link
            to="/contact"
            className="rounded-full border border-[#d0c4be] px-4 py-2 text-xs font-semibold text-[#1c1c18] dark:border-[#322d27] dark:text-[#f4efe6]"
          >
            Contact Support
          </Link>
        </div>
      }
    />
  );
}

const CONTACT_SECTIONS: readonly DocSection[] = [
  {
    id: 'direct-contact',
    title: '1. Direct Contact Channels',
    subtitle: 'Operated by Voluma for general questions, feedback, privacy rights, and copyright notices.',
    cardBody: [
      `Email: ${CONTACT_EMAIL}`,
      'Include the book title, numeric book ID (for example from `/book/1342`), or browser/device details when reporting an issue so we can investigate quickly.',
    ],
  },
  {
    id: 'notice-routing',
    title: '2. Privacy, Accessibility & Security Reports',
    bullets: [
      'Privacy & GDPR / DPDP / CCPA Requests: use subject line "Voluma Privacy Request".',
      'Copyright & Public Domain Takedowns: use subject line "Voluma Copyright Notice" with edition URL.',
      'Security Vulnerability Reports: see `/.well-known/security.txt` or write with subject "Voluma Security Report".',
    ],
  },
];

export function ContactPage() {
  const baseUrl = getSiteBaseUrl();
  const [topic, setTopic] = useState('General Feedback');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<string | null>(null);

  useSEO({
    title: 'Contact & Feedback — Voluma',
    description:
      'Contact Voluma for reader feedback, bug reports, privacy requests, accessibility support, or copyright takedown notices.',
    canonicalPath: '/contact',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Contact Us', '/contact'),
  });

  const handleComposeMail = (event: FormEvent) => {
    event.preventDefault();
    if (!message.trim()) {
      setStatus('Please enter a message before opening your email client.');
      return;
    }
    const subject = encodeURIComponent(`[Voluma] ${topic}${name.trim() ? ` — ${name.trim()}` : ''}`);
    const body = encodeURIComponent(
      `Sender: ${name.trim() || 'Reader'}\nTopic: ${topic}\nPage: ${window.location.href}\n\n${message.trim()}`
    );
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`;
    setStatus(`Prepared email draft to ${CONTACT_EMAIL} in your default mail app.`);
  };

  return (
    <EditorialDocPage
      category="Support"
      pageTitle="Contact & Feedback"
      metaLine={`Operator: Voluma • ${CONTACT_EMAIL}`}
      lead="Have feedback on the 3D reading experience, a broken archive edition, an accessibility barrier, or a privacy/copyright request? Reach us directly."
      sections={CONTACT_SECTIONS}
      afterArticle={
        <section aria-labelledby="feedback-form-heading">
          <h2 id="feedback-form-heading" className="text-lg font-semibold text-[#141414] dark:text-[#F3F0EA]">
            3. Compose Email Inquiry
          </h2>
          <p className="mt-1 text-xs text-[#73716C] dark:text-[#9A958C]">
            Opens cleanly in your email app without transmitting form data through third-party marketing trackers.
          </p>
          <form onSubmit={handleComposeMail} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="contact-name" className="block text-xs font-medium">
                  Your Name (Optional)
                </label>
                <input
                  id="contact-name"
                  type="text"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Reader name"
                  className="mt-1.5 w-full rounded-lg border border-[#d0c4be] bg-white px-3 py-2 text-xs text-[#1c1c18] focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6]"
                />
              </div>
              <div>
                <label htmlFor="contact-topic" className="block text-xs font-medium">
                  Inquiry Topic
                </label>
                <select
                  id="contact-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#d0c4be] bg-white px-3 py-2 text-xs text-[#1c1c18] focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6]"
                >
                  <option value="General Feedback">General Feedback</option>
                  <option value="Bug or Book Text Issue">Bug or Book Text Issue</option>
                  <option value="Accessibility Feedback">Accessibility Feedback</option>
                  <option value="Privacy / Data Request">Privacy / Data Request</option>
                  <option value="Copyright / Takedown Notice">Copyright / Takedown Notice</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="contact-message" className="block text-xs font-medium">
                Message
              </label>
              <textarea
                id="contact-message"
                rows={4}
                required
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share your feedback, edition URL, or request details..."
                className="mt-1.5 w-full rounded-lg border border-[#d0c4be] bg-white px-3 py-2 text-xs text-[#1c1c18] focus:border-[#7d562d] focus:outline-none dark:border-[#322d27] dark:bg-[#141210] dark:text-[#f4efe6]"
              />
            </div>

            {status && (
              <p role="status" className="text-xs font-medium text-[#7d562d] dark:text-[#f0bd8b]">
                {status}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                className="voluma-edition-action is-primary inline-flex cursor-pointer items-center gap-2 px-5 py-2 text-xs font-semibold"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Draft Email</span>
              </button>
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7d562d] underline dark:text-[#f0bd8b]"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{CONTACT_EMAIL}</span>
              </a>
            </div>
          </form>
        </section>
      }
    />
  );
}

const DISCLAIMER_SECTIONS: readonly DocSection[] = [
  {
    id: 'literary-texts',
    title: '1. Public-Domain Editions & Historical Content',
    paragraphs: [
      'Voluma displays historical and classic public-domain works as preserved by open literary archives (Project Gutenberg and Gutendex). Texts reflect the era in which they were written and are provided unaltered for educational and literary study.',
    ],
  },
  {
    id: 'copyright-jurisdiction',
    title: '2. Copyright Variance by Country',
    paragraphs: [
      'A title verified as public domain under United States copyright law may remain protected in certain non-US jurisdictions. Readers outside the US must confirm local public-domain eligibility before accessing or copying any work.',
    ],
  },
  {
    id: 'metadata-accuracy',
    title: '3. Automated Metadata, Pagination & Summaries',
    paragraphs: [
      'Page numbers inside Voluma depend on dynamic serif typesetting, line wrapping, and reader typography scaling (`A-` / `A+`), so page numbers do not correspond to fixed print page citations.',
    ],
  },
  {
    id: 'no-professional-advice',
    title: '4. Informational & Educational Purpose Only',
    paragraphs: [
      'Historical medical, legal, financial, or philosophical works on Voluma do not constitute modern professional advice of any kind.',
    ],
  },
];

export function DisclaimerPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Disclaimer — Voluma',
    description:
      'Important disclaimers regarding historical public-domain texts, international copyright differences, dynamic 3D pagination, and external archive mirrors.',
    canonicalPath: '/disclaimer',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Disclaimer', '/disclaimer'),
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Disclaimer"
      metaLine={`Updated ${EFFECTIVE_DATE}`}
      lead="Clarifications on historical public-domain editions, dynamic 3D pagination, and regional copyright responsibility."
      sections={DISCLAIMER_SECTIONS}
    />
  );
}

const COPYRIGHT_SECTIONS: readonly DocSection[] = [
  {
    id: 'public-domain-policy',
    title: '1. Public-Domain Catalog & Third-Party Sources',
    paragraphs: [
      'Voluma indexes and proxies works published through Project Gutenberg / Gutendex that are identified as public domain in the United States, alongside cover imagery from Open Library.',
      'Voluma does not host proprietary commercial ebooks or distribute copyrighted user uploads (uploaded PDF/TXT files stay locally inside your own browser).',
    ],
  },
  {
    id: 'takedown-procedure',
    title: '2. Copyright & Takedown Notice Procedure',
    subtitle: 'How rights holders can request removal or correction of cataloged references.',
    paragraphs: [
      `If you believe a book metadata entry, cover artwork, or proxied edition accessible via Voluma infringes your copyright in an applicable jurisdiction, please email ${CONTACT_EMAIL} with subject line "Voluma Copyright Notice".`,
    ],
    bullets: [
      'Identify the specific Voluma URL (e.g. `/book/<id>`) and the upstream work claimed to be infringing.',
      'Provide proof of rights ownership or authorization to act on behalf of the copyright owner.',
      'Include your full name and return contact email address along with a good-faith statement of accuracy.',
    ],
  },
  {
    id: 'security-reporting',
    title: '3. Security & Vulnerability Disclosure',
    paragraphs: [
      `To report a security issue affecting Voluma or \`/api/gutenberg\`, email ${CONTACT_EMAIL} or reference \`/.well-known/security.txt\` before public disclosure so we can remediate responsibly.`,
    ],
  },
];

export function CopyrightPolicyPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Copyright & Takedown Policy — Voluma',
    description:
      'Learn how Voluma attributes Project Gutenberg works and how copyright holders can submit takedown or correction requests.',
    canonicalPath: '/copyright',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Copyright & Takedown Policy', '/copyright'),
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Copyright & Takedown Policy"
      metaLine={`Updated ${EFFECTIVE_DATE}`}
      lead="Our commitment to respecting copyright, public-domain attribution, and prompt takedown review."
      sections={COPYRIGHT_SECTIONS}
    />
  );
}

const ACCESSIBILITY_SECTIONS: readonly DocSection[] = [
  {
    id: 'commitment',
    title: '1. Accessibility Commitment',
    paragraphs: [
      'Voluma strives to conform meaningfully with Web Content Accessibility Guidelines (WCAG) 2.2 Level AA across our library discovery pages, modals, and documentation.',
      'Because automated checks alone cannot guarantee full accessibility across every assistive device, we continuously refine keyboard navigation, contrast, and screen-reader semantics based on real-world feedback.',
    ],
  },
  {
    id: 'implemented-features',
    title: '2. Implemented Accessibility Features',
    bullets: [
      'Skip-to-content navigation link and semantic HTML landmarks (`header`, `nav`, `main`, `aside`, `footer`).',
      'Full keyboard support across filters, modals (`Esc` dismissal), search focus shortcuts (`⌘K` / `/`), and 3D reader page turning (`ArrowLeft` / `ArrowRight`, `F` for Zen view).',
      'Motion sensitivity: Lenis smooth scrolling and page view transitions disable automatically when `prefers-reduced-motion: reduce` is enabled.',
      'Visible keyboard focus outlines (`focus-visible`) across interactive buttons, cards, and consent dialogs.',
      'WebGL-free 2D reading fallback rendered automatically if 3D WebGL is unavailable.',
    ],
  },
  {
    id: 'known-limitations',
    title: '3. Known Limitations of 3D Canvas Text',
    paragraphs: [
      'Inside the interactive 3D hardcover view (`Book3D`), book pages are rendered onto WebGL canvas textures for physical page curvature and curl simulation, which screen readers cannot traverse character-by-character.',
      'To improve readability, Voluma provides resizable typography (`A-` / `A+`), high-contrast Paper/Sepia/Night studio themes, double-click zoom, and an accessible Table of Contents drawer.',
    ],
  },
  {
    id: 'accessibility-feedback',
    title: '4. Accessibility Feedback',
    paragraphs: [
      `If you encounter an accessibility barrier on any page, please contact ${CONTACT_EMAIL} with the page path and assistive technology details.`,
    ],
  },
];

export function AccessibilityPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Accessibility Statement — Voluma',
    description:
      'Review Voluma’s WCAG 2.2 AA accessibility approach, keyboard shortcuts, reduced-motion handling, 2D reader fallback, and known 3D canvas limitations.',
    canonicalPath: '/accessibility',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Accessibility Statement', '/accessibility'),
  });

  return (
    <EditorialDocPage
      category="Compliance"
      pageTitle="Accessibility Statement"
      metaLine={`Updated ${EFFECTIVE_DATE} • Target: WCAG 2.2 Level AA`}
      lead="Our ongoing efforts to make public-domain literature welcoming and navigable with keyboards, reduced-motion settings, and assistive tools."
      sections={ACCESSIBILITY_SECTIONS}
    />
  );
}

const CHANGELOG_SECTIONS: readonly DocSection[] = [
  {
    id: 'v1-3-0',
    title: 'December 2026 — Production Hardening & Consent Architecture',
    bullets: [
      'Hardened `/api/gutenberg` proxy responses with strict sandbox CSP, tightened CORS origin matching, and added `/api/health`.',
      'Added Google Consent Mode v2 banner, Cookie & Storage Settings panel, and self-service Cloud Account + IndexedDB data deletion.',
      'Published FAQ, Help & Support, Contact, Cookie Policy, Accessibility Statement, Copyright Policy, Disclaimer, HTML Sitemap, Custom 404, `llms.txt`, and `security.txt`.',
    ],
  },
  {
    id: 'v1-2-0',
    title: 'November 2026 — Tactile 3D Reading Chamber Redesign',
    bullets: [
      'Redesigned the 3D reader shell with floating frosted-parchment HUDs, live `A-` / `A+` canvas typography scaling, double-click page magnify, chapter tick markers, quick page jump, and table of contents drawer.',
      'Integrated WebGL fallback 2D reader view inside `BookReaderModal`.',
    ],
  },
  {
    id: 'v1-1-0',
    title: 'November 2026 — 70,000+ Gutenberg Archive Search & Editorial UI',
    bullets: [
      'Added multi-source catalog search across Gutendex, Project Gutenberg, and Open Library indexes.',
      'Introduced curated genre bookshelves, editorial book details view, and client-side IndexedDB PDF/TXT reader.',
    ],
  },
];

export function ChangelogPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Changelog & Release Notes — Voluma',
    description:
      'Track major updates, security enhancements, 3D reader improvements, and catalog upgrades on Voluma.',
    canonicalPath: '/changelog',
    jsonLd: breadcrumbJsonLd(baseUrl, 'Changelog', '/changelog'),
  });

  return (
    <EditorialDocPage
      category="Platform"
      pageTitle="Changelog"
      metaLine={`Updated ${EFFECTIVE_DATE} • Release History`}
      lead="A transparent log of notable architecture, reader, accessibility, and security updates shipped on Voluma."
      sections={CHANGELOG_SECTIONS}
    />
  );
}

const SITEMAP_SECTIONS: readonly DocSection[] = [
  {
    id: 'overview',
    title: '1. Platform Navigation & Index',
    paragraphs: [
      'Use this directory to browse core library views, curated genres, legal & privacy documentation, and all 100 featured public-domain editions.',
    ],
  },
];

export function HtmlSitemapPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'HTML Sitemap — Voluma',
    description:
      'Complete directory of Voluma’s library sections, genres, policies, support guides, and top 100 public-domain books.',
    canonicalPath: '/sitemap',
    jsonLd: breadcrumbJsonLd(baseUrl, 'HTML Sitemap', '/sitemap'),
  });

  const coreLinks = [
    { to: '/', label: 'Home & Curated Shelves' },
    { to: '/?tab=all-books', label: 'All Books Catalog' },
    { to: '/about', label: 'About Us' },
    { to: '/faq', label: 'Frequently Asked Questions' },
    { to: '/help', label: 'Help & Support' },
    { to: '/contact', label: 'Contact & Feedback' },
    { to: '/changelog', label: 'Changelog' },
    { to: '/accessibility', label: 'Accessibility Statement' },
    { to: '/privacy', label: 'Privacy Policy' },
    { to: '/terms', label: 'Terms & Conditions' },
    { to: '/cookies', label: 'Cookie Policy' },
    { to: '/copyright', label: 'Copyright & Takedown Policy' },
    { to: '/disclaimer', label: 'Disclaimer' },
  ];

  return (
    <EditorialDocPage
      category="Directory"
      pageTitle="HTML Sitemap"
      metaLine={`${coreLinks.length} Core Pages • ${BOOK_GENRES.length} Genres • ${TOP_100_BOOKS.length} Curated Editions`}
      lead="A complete browsable map of public pages, literary genres, and featured archival volumes on Voluma."
      sections={SITEMAP_SECTIONS}
      afterArticle={
        <div className="space-y-10">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
            <div>
              <h2 className="text-base font-semibold text-[#141414] dark:text-[#F3F0EA]">
                Core &amp; Policy Pages
              </h2>
              <ul className="mt-3 space-y-2 text-sm">
                {coreLinks.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      className="text-[#4d4540] underline-offset-2 hover:text-[#7d562d] hover:underline dark:text-[#b5aba0] dark:hover:text-[#f0bd8b]"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-base font-semibold text-[#141414] dark:text-[#F3F0EA]">
                Browse by Genre
              </h2>
              <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
                {BOOK_GENRES.map((genre) => (
                  <li key={genre}>
                    <Link
                      to={`/?tab=all-books&genre=${encodeURIComponent(genre)}`}
                      className="text-[#4d4540] underline-offset-2 hover:text-[#7d562d] hover:underline dark:text-[#b5aba0] dark:hover:text-[#f0bd8b]"
                    >
                      {genre}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div>
            <h2 className="text-base font-semibold text-[#141414] dark:text-[#F3F0EA]">
              Curated 100 Classic Editions
            </h2>
            <ul className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
              {TOP_100_BOOKS.map((book) => (
                <li key={book.id} className="truncate">
                  <PreviewBookLink
                    book={book}
                    className="text-[#4d4540] hover:text-[#7d562d] hover:underline dark:text-[#b5aba0] dark:hover:text-[#f0bd8b]"
                  >
                    <span className="font-medium text-[#1c1c18] dark:text-[#f4efe6]">
                      {book.title}
                    </span>{' '}
                    — {book.author}
                  </PreviewBookLink>
                </li>
              ))}
            </ul>
          </div>
        </div>
      }
    />
  );
}
