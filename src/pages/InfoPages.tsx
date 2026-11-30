import { EditorialDocPage, type DocSection } from '../components/EditorialDocPage';
import { useSEO } from '../hooks/useSEO';

const ABOUT_SECTIONS: readonly DocSection[] = [
  {
    id: 'mission-philosophy',
    title: '1. Mission & Philosophy',
    subtitle: 'Why we built Voluma and how it restores tactile focus to digital reading.',
    cardBody: [
      'Digital libraries made classic literature universally accessible, yet most web readers still present timeless works as sterile, infinite-scroll text blocks. The physical rhythm of turning pages, gauging your place in a volume by the thickness of the paper stack, and settling into a quiet desk atmosphere was largely lost.',
      'Voluma was created to bridge open literary access with the warmth and craft of physical bookbinding. Whether you are revisiting a beloved 19th-century novel from the archive or reading your own PDF or TXT manuscript, every volume opens as a dimensional hardcover resting on a calm studio surface.',
      'Our goal is unhurried, distraction-free reading—where thoughtful typography, subtle paper grain, and responsive 3D interaction work together without visual clutter.',
    ],
  },
  {
    id: 'reading-architecture',
    title: '2. 3D Reading Architecture',
    paragraphs: [
      'Voluma renders each book onto a three-layer WebGL book assembly featuring curved resting page profiles, linen-bound hardcover boards, stacked sheet edges, and an elevated turning sheet with smooth page-curl geometry.',
      'Readers can switch seamlessly between Paper, Sepia, and Night studio lighting, zoom or lock the camera angle, scrub instantaneously across chapters, or enter Full Reading View for edge-to-edge focus on desktop, tablet, and mobile devices.',
    ],
  },
  {
    id: 'archive-and-uploads',
    title: '3. Curated Archive & Local Uploads',
    paragraphs: [
      'The built-in catalog curates 100 public-domain classics spanning fiction, philosophy, history, mystery, poetry, science fiction, and adventure. Each edition is paginated cleanly into balanced spreads on demand.',
      'You can also upload your own .pdf or .txt files directly into the 3D reader. Uploaded files are processed in your browser and saved locally in browser storage so you can revisit and resume reading later.',
    ],
  },
  {
    id: 'craft-and-standards',
    title: '4. Craft & Standards',
    bullets: [
      'Privacy-first persistence: local uploads remain strictly on your device in IndexedDB.',
      'Responsive ergonomics: aspect-aware camera framing and touch-friendly controls across mobile, tablet, and desktop screens.',
      'Accessible typography: crisp editorial serif fonts with warm-charcoal ink tuned for sustained reading comfort.',
    ],
  },
  {
    id: 'attribution',
    title: '5. Literary Sources & Attribution',
    paragraphs: [
      'Public-domain catalog texts are retrieved from open literary archives including Project Gutenberg mirrors and Gutendex, with archival cover artwork sourced from Open Library where available.',
      'Voluma is an independent web reading experience and is not officially affiliated with Project Gutenberg, Gutendex, or the Internet Archive.',
    ],
  },
];

const PRIVACY_SECTIONS: readonly DocSection[] = [
  {
    id: 'overview',
    title: '1. Overview',
    paragraphs: [
      'Voluma respects your privacy and is engineered to keep your reading library and personal documents on your own device wherever possible. You can browse and read public-domain books and local files without creating an account.',
    ],
  },
  {
    id: 'local-storage',
    title: '2. Browser Storage & Uploaded Files',
    paragraphs: [
      'When you upload a PDF or TXT file in Voluma, the file is parsed client-side inside your browser and stored locally in IndexedDB so you can revisit it later. Uploaded files are never transmitted to or stored on Voluma servers.',
      'Reading progress, saved book lists, sound mute state, and light/dark appearance preferences are stored locally in your browser via localStorage.',
    ],
  },
  {
    id: 'account-sync',
    title: '3. Optional Google Sign-In & Cloud Sync',
    paragraphs: [
      'If you choose to sign in with Google via Firebase Authentication, Voluma receives basic profile details provided by Google (such as your display name, email address, and avatar URL) solely to identify your session.',
      'When signed in, your saved catalog book IDs and reading progress for public-domain titles are synced to Firebase Firestore so you can continue across devices. Your locally uploaded PDF/TXT files are excluded from cloud sync and stay strictly in your browser.',
    ],
  },
  {
    id: 'third-party-requests',
    title: '4. External Text & Cover Requests',
    paragraphs: [
      'When opening a public-domain title from the catalog, Voluma fetches the literary text and cover artwork through its serverless proxy from public-domain archives and Open Library. These requests do not include personal account identifiers or advertising trackers.',
    ],
  },
  {
    id: 'data-control',
    title: '5. Your Controls & Deletion',
    bullets: [
      'Remove any uploaded PDF or TXT edition at any time using the delete icon on its card or the "Remove from Browser" button on its details page.',
      'Clear your reading history or preferences at any time via your browser site-data settings.',
      'Sign out of your Google account at any time from the profile menu in the top navigation bar.',
    ],
  },
  {
    id: 'policy-updates',
    title: '6. Changes to This Policy',
    paragraphs: [
      'We may update this Privacy Policy from time to time to reflect improvements to Voluma. Any updates will appear on this page with a revised update date.',
    ],
  },
];

const TERMS_SECTIONS: readonly DocSection[] = [
  {
    id: 'about-voluma',
    title: '1. About Voluma',
    paragraphs: [
      'Voluma is an interactive 3D web reading application for exploring public-domain literature and reading user-provided PDF and plain-text documents in a physical book interface.',
    ],
  },
  {
    id: 'acceptance',
    title: '2. Acceptance of These Terms',
    paragraphs: [
      'By accessing or using Voluma, you confirm that you have read, understood, and agreed to these Terms & Conditions. If you do not agree with any part of these terms, please discontinue use of the service.',
    ],
  },
  {
    id: 'public-domain',
    title: '3. Public Domain Works & Attribution',
    paragraphs: [
      'Works featured in the Voluma catalog are drawn from public-domain archives. While these works are believed to be in the public domain in the United States and many other jurisdictions, copyright laws vary by country. You are responsible for verifying that any title you access is lawful to read or download in your jurisdiction.',
    ],
  },
  {
    id: 'user-uploads',
    title: '4. User-Uploaded Content (PDF & TXT)',
    paragraphs: [
      'You retain full ownership and responsibility for any PDF or TXT files you load into Voluma. Because uploaded files are processed and stored locally in your browser, you represent that you hold the necessary rights or permissions to view those materials.',
    ],
  },
  {
    id: 'acceptable-use',
    title: '5. Acceptable Use',
    bullets: [
      'Do not attempt to disrupt, overload, or abuse the text proxy API or underlying public-domain mirror infrastructure.',
      'Do not bypass rate limits, security checks, or host restrictions implemented by the platform.',
      'Do not use automated scraping tools against Voluma endpoints.',
    ],
  },
  {
    id: 'intellectual-property',
    title: '6. Intellectual Property',
    paragraphs: [
      'The Voluma brand mark, user interface design, custom 3D book geometry, and application source code remain the intellectual property of the Voluma project and its contributors, excluding third-party open-source libraries and public-domain literary texts.',
    ],
  },
  {
    id: 'availability',
    title: '7. Third-Party Services & Availability',
    paragraphs: [
      'Voluma relies on external public-domain mirrors, Open Library cover services, and optional Firebase authentication/sync. We do not guarantee uninterrupted availability of external mirrors or third-party services, and features may be modified or discontinued at any time without prior notice.',
    ],
  },
  {
    id: 'liability',
    title: '8. Disclaimer & Limitation of Liability',
    paragraphs: [
      'Voluma is provided on an "as is" and "as available" basis without warranties of any kind, express or implied. To the fullest extent permitted by law, Voluma and its maintainers shall not be liable for any indirect, incidental, or consequential damages, including loss of locally stored browser data or reading progress.',
    ],
  },
  {
    id: 'changes-terms',
    title: '9. Changes to These Terms',
    paragraphs: [
      'We may revise these Terms & Conditions periodically. Continued use of Voluma after updated terms are posted constitutes acceptance of the revised terms.',
    ],
  },
];

export function AboutPage() {
  useSEO({
    title: 'About Voluma — Interactive 3D Literary Library',
    description:
      'Learn how Voluma brings 100 public-domain classics and local PDF/TXT uploads into a realistic 3D page-flipping reading experience.',
    canonicalPath: '/about',
  });

  return (
    <EditorialDocPage
      category="Resources"
      pageTitle="About Voluma"
      metaLine="Last updated: November 2026 • Platform Philosophy"
      lead="Voluma is an interactive 3D literary archive crafted to bring the tactile warmth, natural page curvature, and quiet focus of physical hardcover books into the modern browser."
      sections={ABOUT_SECTIONS}
    />
  );
}

export function PrivacyPage() {
  useSEO({
    title: 'Privacy Policy — Voluma',
    description:
      'Read Voluma’s privacy policy on local browser IndexedDB storage for PDF/TXT uploads, reading progress, and optional Google Sign-In sync.',
    canonicalPath: '/privacy',
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Privacy Policy"
      metaLine="Last updated: November 2026"
      lead="Your privacy matters. This policy explains what limited information Voluma handles, how your uploaded PDF and TXT files remain in your browser, and how optional account sync works."
      sections={PRIVACY_SECTIONS}
    />
  );
}

export function TermsPage() {
  useSEO({
    title: 'Terms & Conditions — Voluma',
    description:
      'Terms and conditions governing your use of Voluma’s free 3D public-domain library and local PDF/TXT reader.',
    canonicalPath: '/terms',
  });

  return (
    <EditorialDocPage
      category="Legal"
      pageTitle="Terms & Conditions"
      metaLine="Last updated: November 2026"
      lead="These Terms & Conditions govern your use of Voluma. By accessing or reading on the platform, you agree to be bound by these terms."
      sections={TERMS_SECTIONS}
    />
  );
}
