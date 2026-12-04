import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface SiteFooterProps {
  onOpenPrivacySettings: () => void;
  beforeLinks?: ReactNode;
}

const footerLinks = [
  [['Library Home', '/'], ['All Books', '/?tab=all-books'], ['Saved books', '/?tab=saved'], ['Reading room', '/currently-reading'], ['HTML Sitemap', '/sitemap'], ['Changelog', '/changelog']],
  [['About', '/about'], ['FAQ', '/faq'], ['Help', '/help'], ['Contact', '/contact'], ['Accessibility', '/accessibility']],
  [['Privacy', '/privacy'], ['Terms', '/terms'], ['Cookies', '/cookies'], ['Copyright', '/copyright'], ['Disclaimer', '/disclaimer']],
] as const;

export function SiteFooter({ onOpenPrivacySettings, beforeLinks }: SiteFooterProps) {
  return (
    <footer className="site-footer">
      {beforeLinks}
      <div className="footer-top">
        <Link className="wordmark voluma-footer-name" to="/" aria-label="Voluma home">Voluma</Link>
        <p>Free classics and private reading. <br />Books in 3D, at your own pace.</p>
        {footerLinks.map((group, index) => (
          <div key={group[0][1]} className="voluma-footer-links">
            {group.map(([label, href]) => <Link key={href} to={href}>{label}</Link>)}
            {index === 1 && <a href="mailto:tusharsharmabs05@gmail.com">Email Voluma</a>}
            {index === 2 && <button type="button" onClick={onOpenPrivacySettings}>Cookie settings</button>}
          </div>
        ))}
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Voluma</span>
        <a href="#main-content">Back to top ↑</a>
      </div>
    </footer>
  );
}
