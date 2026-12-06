import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { BookEntry } from '../types/book';
import { useBookPreviewLink } from './bookPreviewSource';

export function PreviewBookLink({ book, className, children }: { book: BookEntry; className?: string; children: ReactNode }) {
  const open = useBookPreviewLink(book);
  return <Link to={book.id > 0 ? `/book/${book.id}` : '#'} className={className} onClick={open}>{children}</Link>;
}
