import { useCallback, useEffect, useRef, useState } from 'react';
import { getInspirations } from '../../api/inspirations';
import type { Inspiration } from '../../api/inspirations';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';

export const INSPIRATION_PAGE_SIZE = 20;

export function useInspirationListData({
  userId,
  search,
  category,
}: {
  userId: number | undefined;
  search: string;
  category: string;
}) {
  const [inspirations, setInspirations] = useState<Inspiration[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [displayedPage, setDisplayedPage] = useState(1);
  const [total, setTotal] = useState(0);
  const requestSequence = useRef(0);
  const refreshListRef = useRef<() => Promise<void>>(async () => {});

  const fetchInspirations = useCallback(async () => {
    const currentRequest = ++requestSequence.current;
    setLoading(true);
    setListError(null);
    try {
      if (userId === undefined) return;
      const result = await getInspirations({
        search: search || undefined,
        category: category || undefined,
        page,
        limit: INSPIRATION_PAGE_SIZE,
      });
      if (currentRequest !== requestSequence.current) return;
      const lastPage = Math.max(1, Math.ceil(result.total / INSPIRATION_PAGE_SIZE));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setInspirations(result.data || []);
      setTotal(result.total);
      setDisplayedPage(page);
    } catch (error) {
      if (currentRequest !== requestSequence.current) return;
      setListError(getUserFacingErrorMessage(error, '获取灵感列表失败，请检查连接后重试。'));
    } finally {
      if (currentRequest === requestSequence.current) setLoading(false);
    }
  }, [userId, search, category, page]);

  refreshListRef.current = fetchInspirations;

  useEffect(() => {
    void fetchInspirations();
    return () => { requestSequence.current += 1; };
  }, [fetchInspirations]);

  useEffect(() => {
    setInspirations([]);
    setTotal(0);
    setPage(1);
    setDisplayedPage(1);
  }, [userId]);

  return {
    inspirations,
    setInspirations,
    loading,
    listError,
    page,
    setPage,
    displayedPage,
    total,
    refreshListRef,
    fetchInspirations,
  };
}
