import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SiteFooter } from '../src/components/SiteFooter';
import { TOP_100_BOOKS } from '../src/data/top100Books';
import verifiedIds from '../src/data/verifiedGutenbergIds.json';
import { AboutPage } from '../src/pages/InfoPages';
import { FaqPage } from '../src/pages/SupportPages';
import { getSiteBaseUrl } from '../src/hooks/useSEO';

export function renderPages() {
  const editions = verifiedIds.map(id => {
    const book = TOP_100_BOOKS.find(entry => entry.id === id);
    if (!book || book.contentUrl) throw new Error(`Unexpected Gutenberg edition ${id}`);
    return book;
  });
  const homeDescription = 'Voluma Library is an online library with free classics, 2D reading, 3D page flips, and private PDF and TXT reading.';
  const pages = [
    { path: '/', title: 'Voluma Library — Free Classics in 2D and 3D', description: homeDescription,
      content: <main className="section-pad"><h1>Voluma Library</h1><p>{homeDescription}</p><h2>Browse classics</h2><ul>{editions.map(book => <li key={book.id}><a href={`/book/${book.id}`}>{book.title}</a> by {book.author}</li>)}</ul></main> },
    { path: '/about', title: 'About Voluma Library', description: 'Learn about Voluma Library, its public-domain collection, private uploads, 2D reading, and 3D page flips.', content: <AboutPage /> },
    { path: '/faq', title: 'Frequently Asked Questions | Voluma Library', description: 'Find answers about book sources, reader controls, private uploads, and saving your place in Voluma Library.', content: <FaqPage /> },
    ...editions.map(book => ({
      path: `/book/${book.id}`, title: `${book.title} by ${book.author} | Voluma Library`, description: book.summary,
      content: <main className="section-pad"><h1>{book.title}</h1><p>By {book.author}</p><p>{book.summary}</p><p>Edition source: <a href={`https://www.gutenberg.org/ebooks/${book.id}`}>Project Gutenberg eBook {book.id}</a>. Public domain in the United States.</p><a href={`/read/${book.id}`}>Start reading</a></main>,
    })),
  ];
  return pages.map(({content, ...page}) => ({ ...page, canonical: getSiteBaseUrl() + page.path,
    html: renderToStaticMarkup(<MemoryRouter initialEntries={[page.path]}><div className="folio-ui">{content}<SiteFooter /></div></MemoryRouter>),
  }));
}
