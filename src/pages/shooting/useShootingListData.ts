import { useCallback, useEffect, useRef, useState } from 'react';
import { getShooting } from '../../api';
import type { ShootingSummary } from '../../api/workflow';
import type { Shooting } from '../../types';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';

const SEARCH_DEBOUNCE_MS = 250;

export function useShootingListData() {
  const [shootings, setShootings] = useState<Shooting[]>([]);
  const [searchTerm, setSearchTermState] = useState('');
  const [summary, setSummary] = useState<ShootingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const searchTermRef = useRef('');
  const lastRequestedSearchRef = useRef('');
  const requestSequenceRef = useRef(0);

  const fetchData = useCallback(async (requestedPage: number, requestedSearch = searchTermRef.current): Promise<boolean> => {
    const search = requestedSearch.trim();
    const requestId = ++requestSequenceRef.current;
    lastRequestedSearchRef.current = search;
    setLoading(true);
    setLoadError(null);
    try {
      let result = await getShooting({ page: requestedPage, search });
      if (requestId !== requestSequenceRef.current) return false;
      // 删除末页最后一条后当前页会越界变空，回退到上一页避免出现空白列表。
      if (result.data.length === 0 && result.page > 1) {
        result = await getShooting({ page: result.page - 1, search });
        if (requestId !== requestSequenceRef.current) return false;
      }
      setShootings(result.data);
      setPage(result.page);
      setTotal(result.total);
      setPageSize((current) => result.limit || current);
      setSummary(result.summary);
      return true;
    } catch (error) {
      if (requestId === requestSequenceRef.current) {
        setLoadError(getUserFacingErrorMessage(error, '暂时无法读取制作计划，请稍后重试。'));
      }
      return false;
    } finally {
      if (requestId === requestSequenceRef.current) setLoading(false);
    }
  }, []);

  const setSearchTerm = useCallback((value: string) => {
    searchTermRef.current = value;
    setSearchTermState(value);
    setPage(1);
  }, []);

  useEffect(() => {
    void fetchData(1, '');
  }, [fetchData]);

  useEffect(() => {
    const search = searchTerm.trim();
    if (search === lastRequestedSearchRef.current) return;
    const timeout = window.setTimeout(() => {
      void fetchData(1, search);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeout);
  }, [fetchData, searchTerm]);

  return {
    shootings,
    setShootings,
    searchTerm,
    setSearchTerm,
    summary,
    loading,
    loadError,
    page,
    setPage,
    total,
    setTotal,
    pageSize,
    fetchData,
  };
}
