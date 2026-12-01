import { EditorialDocPage, type DocSection } from '../components/EditorialDocPage';
import { getSiteBaseUrl, useSEO } from '../hooks/useSEO';

const CONTACT_EMAIL = 'tusharsharmabs05@gmail.com';
const POLICY_EFFECTIVE_DATE = 'December 1, 2026';

const ABOUT_SECTIONS: readonly DocSection[] = [
  {
    id: 'mission-philosophy',
    title: '1. Mission & Philosophy',
    subtitle: 'Why we built Voluma and how it restores tactile focus to digital reading.',
    cardBody: [
      'Digital libraries made classic literature universally accessible, yet most web readers still present timeless works as sterile, infinite-scroll text blocks. The physical rhythm of turning pages, gauging your place in a volume by the thickness of the paper stack, and settling into a quiet desk atmosphere was largely lost.',
      'Voluma was created to bridge open literary access with the warmth and craft of physical bookbinding. Whether you are revisiting a 19th-century novel from the archive or reading your own PDF or TXT manuscript, every volume opens as a dimensional hardcover resting in an interactive 3D reading chamber.',
      'Our goal is unhurried, distraction-free reading—where thoughtful editorial typography, subtle paper grain, and tactile 3D interaction work together without advertisements or paywalls.',
    ],
  },
  {
    id: 'reading-architecture',
    title: '2. 3D Reading Architecture',
    paragraphs: [
      'Voluma renders each book onto a three-layer WebGL book assembly featuring curved resting page profiles, linen-bound hardcover boards, stepped sheet ledges, and an elevated turning sheet with realistic page-curl geometry and multi-sheet chapter riffling.',
      'Readers can switch seamlessly between Paper, Sepia, and Night studio lighting, resize body typography (`A-` / `A+`), double-click pages to magnify, scrub instantaneously across chapters via Table of Contents landmarks, or enter Zen Full View on desktop, tablet, and mobile devices. If WebGL is unavailable, an accessible 2D reader fallback remains available automatically.',
    ],
  },
  {
    id: 'archive-and-uploads',
    title: '3. Public Domain Archive & Local Uploads',
    paragraphs: [
      'Voluma pairs a curated shelf of 100 landmark public-domain books across Fiction, Sci-Fi, Fantasy, Mystery, Philosophy, History, Romance, Horror, Adventure, and Classics with live search across 70,000+ public-domain editions via Project Gutenberg and Gutendex.',
      'You can also load your own .pdf or .txt files directly into the 3D reader. Uploaded files are verified and parsed client-side inside your browser and stored privately in IndexedDB so you can revisit and resume reading later without uploading personal documents to external servers.',
    ],
  },
  {
    id: 'craft-and-standards',
    title: '4. Craft & Privacy Standards',
    bullets: [
      'Privacy-first document handling: uploaded PDF/TXT files stay strictly on your device in IndexedDB.',
      'Transparent telemetry: optional analytics telemetry only runs when explicitly accepted via Privacy & Cookie Settings (Consent Mode v2).',
      'Accessible keyboard and cross-device support across mobile, tablet, and desktop viewports.',
    ],
  },
  {
    id: 'attribution',
    title: '5. Literary Sources & Attribution',
    paragraphs: [
      'Public-domain catalog texts and metadata are retrieved via our proxy from open literary archives including Project Gutenberg mirrors, Gutendex, and Open Library.',
      'Voluma is an independent web platform operated by Voluma and is not officially affiliated with or endorsed by Project Gutenberg, Gutendex, or the Internet Archive.',
    ],
  },
];

const PRIVACY_SECTIONS: readonly DocSection[] = [
  {
    id: 'overview',
    title: '1. Overview & Data Controller',
    paragraphs: [
      `This Privacy Policy explains how Voluma ("we", "our", or "us", reachable at ${CONTACT_EMAIL}) collects, stores, and processes information when you use Voluma (${getSiteBaseUrl()}).`,
      'Voluma is designed so you can browse, search, and read public-domain books as well as local PDF/TXT files without creating an account.',
    ],
  },
  {
    id: 'data-collected',
    title: '2. Information Stored Locally vs. Collected',
    paragraphs: [
      'Depending on which features you choose to use, Voluma handles the following categories of information:',
    ],
    bullets: [
      'Essential & Functional Browser Storage (`localStorage` & `sessionStorage`): stores light/dark mode preference, page-rustle mute state, consent preferences, bookmarked book IDs, reading progress, and short-lived catalog metadata cache.',
      'Local Document Vault (`IndexedDB`): when you upload a PDF or TXT file, it is parsed locally in your browser and saved solely inside your browser’s `voluma-local-library` IndexedDB database. Voluma servers never receive, view, or store your uploaded files.',
      'Optional Google Sign-In Account Data (Firebase Authentication & Cloud Firestore): if you voluntarily sign in with Google, Voluma receives your basic Google profile details (display name, email address, profile photo URL, and Firebase UID) to authenticate your session and sync your saved catalog IDs and public-domain reading progress across devices.',
      'Optional Analytics Telemetry (Consent-Gated): when Google/Firebase Analytics is configured and only if you click "Accept All" or opt into Analytics in Cookie Settings, Google Analytics may collect pseudonymous usage events, page views, browser/device properties, and approximate IP-derived region via Google Consent Mode v2.',
      'Serverless Proxy Network Logs: standard transient HTTP request metadata (IP address, request URL, user-agent) processed by Vercel infrastructure when loading public-domain books or search results via `/api/gutenberg`.',
    ],
  },
  {
    id: 'legal-bases',
    title: '3. Legal Bases & International Frameworks',
    paragraphs: [
      'Depending on your location, we handle data on clear legal grounds: consent (for optional Analytics telemetry and optional Functional storage preferences), performance of a requested service (delivering requested public-domain texts or optional Google Sign-In cloud sync), and legitimate interests (rate limiting, security monitoring, and proxy abuse prevention).',
      'We aim to align our practices with key principles of the EU GDPR, UK GDPR, UK PECR, India’s Digital Personal Data Protection (DPDP) Act, California CCPA/CPRA, and US COPPA (Voluma does not knowingly target children under 13 or knowingly collect personal data from children without verifiable parental consent).',
    ],
  },
  {
    id: 'third-parties',
    title: '4. Third-Party Services & Processors',
    bullets: [
      'Vercel Inc. — hosts the web application and `/api/gutenberg` serverless proxy.',
      'Google Firebase (Authentication, Firestore, optional Analytics) — provides optional Google Sign-In, cross-device shelf sync, and consent-gated analytics.',
      'Project Gutenberg Mirrors, Gutendex & Open Library — supply public-domain book texts, metadata, and archival cover images without receiving your personal Voluma account credentials.',
      'Google Fonts — serves display and editorial reading typefaces (`Playfair Display`, `Newsreader`, `Lora`, `Plus Jakarta Sans`, `Inter`).',
    ],
  },
  {
    id: 'retention',
    title: '5. Data Retention',
    paragraphs: [
      'Cookie consent choices remain stored in your browser for up to 180 days unless cleared sooner. Locally uploaded PDF/TXT files and functional preferences persist until you delete them or clear browser site data. Cloud sync records in Firestore are retained until you delete your account or request deletion.',
    ],
  },
  {
    id: 'your-rights',
    title: '6. Your Privacy Rights & Data Deletion',
    bullets: [
      'Access & Control: inspect or clear local reading data and toggle Functional/Analytics consent anytime from "Cookie & Storage Settings" in the footer.',
      'Delete Local Uploads: remove individual PDF/TXT files via their card delete action, or wipe all local uploads inside Privacy & Cookie Settings.',
      'Delete Cloud Account & Sync Data: signed-in users can permanently delete their Firestore reading profile and Firebase Auth account directly inside "Cookie & Storage Settings" in the footer, or email us for assistance.',
      'Jurisdictional Rights (GDPR / UK GDPR / DPDP / CCPA): you may request access, correction, portability, consent withdrawal, or erasure by writing to us. Voluma does not sell personal information.',
    ],
  },
  {
    id: 'contact-privacy',
    title: '7. Contact & Policy Updates',
    paragraphs: [
      `For privacy questions, consent withdrawal requests, or account/data deletion support, email ${CONTACT_EMAIL}. We will update the effective date above whenever material revisions are made.`,
    ],
  },
];

const TERMS_SECTIONS: readonly DocSection[] = [
  {
    id: 'about-voluma',
    title: '1. About Voluma',
    paragraphs: [
      `Voluma (${getSiteBaseUrl()}) is an interactive 3D web reading platform operated by Voluma for exploring public-domain literature and reading user-provided PDF and TXT documents in the browser.`,
    ],
  },
  {
    id: 'acceptance',
    title: '2. Acceptance of Terms',
    paragraphs: [
      'By accessing or using Voluma, you confirm that you have read, understood, and agree to be bound by these Terms & Conditions. If you do not agree, please discontinue use of the website.',
    ],
  },
  {
    id: 'public-domain',
    title: '3. Public-Domain Works & Geographic Copyright',
    paragraphs: [
      'Catalog editions in Voluma come from public-domain literary repositories (principally Project Gutenberg and Gutendex). Public-domain status in the United States does not guarantee public-domain status in every country. You are solely responsible for confirming that any work you access or download is lawful in your jurisdiction.',
    ],
  },
  {
    id: 'user-uploads',
    title: '4. User-Uploaded Files (PDF & TXT)',
    paragraphs: [
      'Uploaded PDF and plain-text files remain strictly on your device inside browser IndexedDB storage. You retain full responsibility for and ownership of the documents you choose to open, and represent that you hold lawful rights or permission to read them.',
    ],
  },
  {
    id: 'acceptable-use',
    title: '5. Acceptable Use',
    bullets: [
      'Do not attempt to bypass host allowlists, security policies, size caps, or caching safeguards on `/api/gutenberg`.',
      'Do not run automated bulk scrapers, denial-of-service traffic, or proxy hotlinking against Voluma endpoints.',
      'Do not interfere with Firebase authentication or attempt unauthorized access to other users’ synced profiles.',
    ],
  },
  {
    id: 'intellectual-property',
    title: '6. Intellectual Property & Notices',
    paragraphs: [
      'Excluding third-party open-source dependencies and public-domain literary texts, the Voluma interface, visual system, and custom 3D reader implementation remain the property of Voluma. If you believe any hosted or cataloged material infringes your rights, follow our Copyright & Takedown Policy.',
    ],
  },
  {
    id: 'availability',
    title: '7. Third-Party Services & Uptime',
    paragraphs: [
      'Voluma relies on upstream literary mirrors, Open Library cover artwork, Vercel hosting, and Firebase authentication/Firestore. We do not guarantee uninterrupted uptime of external mirrors or cloud sync, and features may evolve over time.',
    ],
  },
  {
    id: 'liability',
    title: '8. Disclaimer & Limitation of Liability',
    paragraphs: [
      'Voluma is provided "as is" and "as available" without warranties of any kind. To the maximum extent permitted by law, Voluma shall not be liable for any indirect, incidental, special, or consequential damages, including loss of locally stored browser files or reading progress.',
    ],
  },
  {
    id: 'contact-terms',
    title: '9. Contact & Amendments',
    paragraphs: [
      `Questions regarding these Terms may be directed to ${CONTACT_EMAIL}. Continued use after updated terms are posted constitutes acceptance.`,
    ],
  },
];

export function AboutPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'About Voluma — Interactive 3D Literary Library',
    description:
      'Learn how Voluma brings 100 public-domain classics, 70,000+ Gutenberg archive titles, and private PDF/TXT uploads into a realistic 3D book reader.',
    canonicalPath: '/about',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'About Us', item: `${baseUrl}/about` },
      ],
    },
  });

  return (
    <EditorialDocPage
      category="Platform"
      pageTitle="About Voluma"
      metaLine={`Effective ${POLICY_EFFECTIVE_DATE} • Platform Overview`}
      lead="Voluma is an interactive 3D literary archive crafted to bring the tactile warmth, natural page curvature, and quiet focus of physical hardcover books into the modern browser."
      sections={ABOUT_SECTIONS}
    />
  );
}

export function PrivacyPage({ onOpenPrivacySettings }: { onOpenPrivacySettings?: () => void }) {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Privacy Policy — Voluma',
    description:
      'Learn how Voluma handles local IndexedDB PDF/TXT storage, optional Google Sign-In cloud sync, and Consent Mode v2 analytics telemetry.',
    canonicalPath: '/privacy',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Privacy Policy', item: `${baseUrl}/privacy` },
      ],
    },
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Privacy Policy"
      metaLine={`Effective ${POLICY_EFFECTIVE_DATE} • GDPR / DPDP / CCPA Aligned`}
      lead="Your privacy matters. This policy documents every category of browser storage, optional Google Sign-In sync, and consent-gated analytics used on Voluma."
      sections={PRIVACY_SECTIONS}
      headerAction={
        onOpenPrivacySettings && (
          <button
            type="button"
            onClick={onOpenPrivacySettings}
            className="cursor-pointer rounded-full bg-[#1c1c18] px-4 py-2 text-xs font-semibold text-[#fdf9f3] transition hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Manage Privacy &amp; Cookie Settings
          </button>
        )
      }
    />
  );
}

export function TermsPage() {
  const baseUrl = getSiteBaseUrl();
  useSEO({
    title: 'Terms & Conditions — Voluma',
    description:
      'Terms and conditions governing your use of Voluma’s free 3D public-domain library and client-side PDF/TXT reader.',
    canonicalPath: '/terms',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Terms & Conditions', item: `${baseUrl}/terms` },
      ],
    },
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Terms & Conditions"
      metaLine={`Effective ${POLICY_EFFECTIVE_DATE}`}
      lead="These Terms & Conditions govern access to and use of Voluma. Please review them carefully before using the library or uploading local files."
      sections={TERMS_SECTIONS}
    />
  );
}
