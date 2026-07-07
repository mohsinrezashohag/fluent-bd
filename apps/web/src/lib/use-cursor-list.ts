'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CursorPage } from './cursor';

export type CursorFetcher<T> = (cursor: string | null) => Promise<CursorPage<T>>;

export interface CursorListState<T> {
  items: T[];
  loading: boolean;
  error: boolean;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

/**
 * Generic cursor-paginated list with loading/error/empty + "Load more" (CLAUDE.md §9 cursor pagination).
 * Reloads from the first page whenever `deps` change (e.g. a filter), and ignores stale responses so a
 * fast filter change can't be clobbered by an in-flight request.
 */
export function useCursorList<T>(fetcher: CursorFetcher<T>, deps: unknown[]): CursorListState<T> {
  const [items, setItems] = useState<T[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const reqId = useRef(0);

  const load = useCallback(async (cursor: string | null, append: boolean) => {
    const myId = ++reqId.current;
    setLoading(true);
    setError(false);
    try {
      const page = await fetcherRef.current(cursor);
      if (myId !== reqId.current) return; // a newer request superseded this one
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
    } catch {
      if (myId !== reqId.current) return;
      setError(true);
    } finally {
      if (myId === reqId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItems([]);
    setNextCursor(null);
    void load(null, false);
  }, deps);

  const loadMore = useCallback(() => {
    if (nextCursor && !loading) void load(nextCursor, true);
  }, [nextCursor, loading, load]);

  const reload = useCallback(() => {
    setItems([]);
    setNextCursor(null);
    void load(null, false);
  }, [load]);

  return { items, loading, error, hasMore: nextCursor !== null, loadMore, reload };
}
