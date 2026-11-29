import { useCallback, useEffect, useRef, useState } from 'react';
import type { SellerHistoryPage } from '../../services/panelWorkApi';

type FetchPage = (cursor: string, signal: AbortSignal) => Promise<SellerHistoryPage>;

interface PageState {
  fetchPage: FetchPage;
  items: unknown[];
  nextCursor: string;
  pending: boolean;
  error?: { message: string; cursor: string };
}

export function useSellerHistoryPage(fetchPage: FetchPage, fallbackError: string) {
  const [state, setState] = useState<PageState>();
  const current = state?.fetchPage === fetchPage ? state : undefined;
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor = '') => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState(previous => ({
      fetchPage,
      items: previous?.fetchPage === fetchPage ? previous.items : [],
      nextCursor: previous?.fetchPage === fetchPage ? previous.nextCursor : '',
      pending: true,
    }));
    try {
      const result = await fetchPage(cursor, controller.signal);
      if (!controller.signal.aborted) setState(previous => ({
        fetchPage,
        items: cursor && previous?.fetchPage === fetchPage ? [...previous.items, ...result.items] : result.items,
        nextCursor: result.nextCursor,
        pending: false,
      }));
    } catch (error: unknown) {
      if (!controller.signal.aborted) setState(previous => ({
        fetchPage,
        items: previous?.fetchPage === fetchPage ? previous.items : [],
        nextCursor: previous?.fetchPage === fetchPage ? previous.nextCursor : '',
        pending: false,
        error: { message: error instanceof Error ? error.message : fallbackError, cursor },
      }));
    }
  }, [fetchPage, fallbackError]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const items = current?.items ?? [];
  return {
    items,
    loading: !current || (current.pending && items.length === 0),
    pending: !current || current.pending,
    error: current?.error?.message ?? '',
    refresh: () => void load(),
    retry: () => void load(current?.error?.cursor),
    loadMore: current?.nextCursor ? () => void load(current.nextCursor) : undefined,
  };
}
