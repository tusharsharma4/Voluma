import { useEffect, useRef, useState } from 'react';
import { searchGutendexArchive, type ArchiveSearchResult } from '../services/gutendexCatalog';

interface SearchState extends ArchiveSearchResult {
  query: string;
  attempt: number;
  isLoadingMore: boolean;
  error: string | null;
}

export function useArchiveSearch(query: string) {
  const [state, setState] = useState<SearchState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef<AbortController | null>(null);
  const paginationPending = useRef(false);
  const current = state?.query === query && state.attempt === attempt ? state : null;

  useEffect(() => {
    setState(null);
    if (!query) return;

    const request = new AbortController();
    requestRef.current = request;
    paginationPending.current = false;

    const timer = window.setTimeout(async () => {
      try {
        const result = await searchGutendexArchive(query, { signal: request.signal });
        if (!request.signal.aborted) {
          setState({ ...result, query, attempt, isLoadingMore: false, error: null });
        }
      } catch {
        if (!request.signal.aborted) {
          setState({
            query, attempt, books: [], nextPage: null, totalCount: 0, isLoadingMore: false,
            error: 'The wider catalog is unavailable right now.',
          });
        }
      }
    }, 450);

    return () => {
      window.clearTimeout(timer);
      request.abort();
      requestRef.current = null;
    };
  }, [query, attempt]);

  async function loadMore() {
    const request = requestRef.current;
    if (!current?.nextPage || !request || paginationPending.current) return;

    paginationPending.current = true;
    setState({ ...current, isLoadingMore: true, error: null });
    try {
      const result = await searchGutendexArchive(query, {
        page: current.nextPage,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      const books = new Map(current.books.map((book) => [book.id, book]));
      for (const book of result.books) {
        if (!books.has(book.id)) books.set(book.id, book);
      }
      setState({ ...current, ...result, books: [...books.values()], isLoadingMore: false, error: null });
    } catch {
      if (!request.signal.aborted) {
        setState({ ...current, isLoadingMore: false, error: 'Could not load more editions.' });
      }
    } finally {
      if (!request.signal.aborted) paginationPending.current = false;
    }
  }

  return {
    result: current,
    isLoading: Boolean(query) && !current,
    retry: () => setAttempt((previous) => previous + 1),
    loadMore,
  };
}
