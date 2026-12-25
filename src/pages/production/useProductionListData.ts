import { useCallback, useEffect, useRef, useState } from 'react';
import { getProduction } from '../../api';
import type { Production } from '../../types';
import { useSocket } from '../../hooks/useSocket';
import { useRealtimeSync } from '../../hooks/useRealtimeSync';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 250;

export default function useProductionListData() {
  const [productions, setProductions] = useState<Production[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [listLoadAttempt, setListLoadAttempt] = useState(0);
  const [searchTerm, setSearchTermState] = useState('');
  const searchQueryRef = useRef('');
  const searchInputRef = useRef('');
  const searchPendingRef = useRef(false);
  const [page, setPage] = useState(1);
  const pageRef = useRef(page);
  pageRef.current = page;
  const [total, setTotal] = useState(0);
  const totalRef = useRef(total);
  totalRef.current = total;
  const pendingRefreshContextRef = useRef<string | null>(null);
  const pendingDeletedProductionIdsRef = useRef(new Set<number>());
  const productionListRequestIdRef = useRef(0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const fetchProductionPage = useCallback(async (nextPage: number) => {
    return getProduction({ page: nextPage, limit: PAGE_SIZE, list_query: searchQueryRef.current });
  }, []);

  const confirmedWriteRefreshError = (fallback: string) => {
    const refreshContext = pendingRefreshContextRef.current;
    return refreshContext
      ? `服务端已确认${refreshContext}，但列表刷新失败；请重新加载列表确认，不要重复提交。`
      : fallback;
  };

  const loadPage = useCallback(async (requestedPage: number, fallback: string) => {
    if (searchPendingRef.current) return;
    const requestId = ++productionListRequestIdRef.current;
    setLoading(true);
    try {
      const result = await fetchProductionPage(requestedPage);
      if (productionListRequestIdRef.current !== requestId) return;
      totalRef.current = result.total;
      const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
      if (requestedPage > lastPage) {
        // The server total can shrink after a delete from another client.
        // Keep this read from clearing loading; the corrected page owns the next read.
        productionListRequestIdRef.current += 1;
        pageRef.current = lastPage;
        setPage(lastPage);
        return;
      }
      setProductions(result.data);
      setTotal(result.total);
      pendingRefreshContextRef.current = null;
      pendingDeletedProductionIdsRef.current.clear();
      setListError('');
    } catch {
      if (productionListRequestIdRef.current !== requestId) return;
      setListError(confirmedWriteRefreshError(fallback));
    } finally {
      if (productionListRequestIdRef.current === requestId) setLoading(false);
    }
  }, [fetchProductionPage]);

  const setSearchTerm = useCallback((value: string) => {
    const bounded = value.slice(0, 200);
    if (bounded === searchInputRef.current) return;
    searchInputRef.current = bounded;
    searchPendingRef.current = true;
    productionListRequestIdRef.current += 1;
    setLoading(true);
    setSearchTermState(bounded);
  }, []);

  useEffect(() => {
    if (!searchPendingRef.current) return;
    const timer = window.setTimeout(() => {
      searchQueryRef.current = searchTerm.trim();
      searchPendingRef.current = false;
      setPage(1);
      setListLoadAttempt((attempt) => attempt + 1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    void loadPage(page, '创作列表读取失败，请重新加载列表。');
    return () => {
      // Invalidate every read from this page/refresh scope, including a socket
      // refresh that may have superseded this effect's own request.
      productionListRequestIdRef.current += 1;
    };
  }, [page, listLoadAttempt, loadPage]);

  const retryProductionList = useCallback(() => {
    productionListRequestIdRef.current += 1;
    setListLoadAttempt((attempt) => attempt + 1);
  }, []);

  const refreshAfterConfirmedWrite = useCallback((context: string, targetPage = pageRef.current) => {
    productionListRequestIdRef.current += 1;
    pendingRefreshContextRef.current = context;
    if (targetPage !== page) setPage(targetPage);
    else setListLoadAttempt((attempt) => attempt + 1);
  }, [page]);

  const stepPage = useCallback((direction: -1 | 1, totalPages: number) => {
    productionListRequestIdRef.current += 1;
    setPage((current) => direction < 0
      ? Math.max(1, current - 1)
      : Math.min(totalPages, current + 1));
  }, []);

  const refreshProductionListFromSocket = useCallback((requestedPage = pageRef.current) => {
    void loadPage(requestedPage, '创作列表未能实时更新；当前内容可能不是最新的，请重新加载列表。');
  }, [loadPage]);

  const socket = useSocket();
  useRealtimeSync({
    room: 'production',
    socket,
    events: {
      'production:created': () => {
        refreshProductionListFromSocket();
      },
      'production:updated': (data) => {
        setProductions((items) => items.map((item) => item.id === data.id ? { ...item, ...data } : item));
        refreshProductionListFromSocket();
      },
      'production:deleted': (data) => {
        if (pendingDeletedProductionIdsRef.current.has(data.id)) return;
        pendingDeletedProductionIdsRef.current.add(data.id);
        const wasVisible = productions.some((production) => production.id === data.id);
        setProductions((items) => items.filter((item) => item.id !== data.id));
        if (wasVisible) {
          totalRef.current = Math.max(0, totalRef.current - 1);
          setTotal(totalRef.current);
        }
        const currentPage = pageRef.current;
        const lastPage = Math.max(1, Math.ceil(totalRef.current / PAGE_SIZE));
        if (currentPage > lastPage) {
          productionListRequestIdRef.current += 1;
          pageRef.current = lastPage;
          setPage(lastPage);
          setLoading(true);
          return;
        }
        refreshProductionListFromSocket(currentPage);
      },
    },
  });

  return {
    productions,
    searchTerm,
    setSearchTerm,
    setProductions,
    loading,
    listError,
    page,
    setPage,
    total,
    totalPages,
    setTotal,
    retryProductionList,
    refreshAfterConfirmedWrite,
    stepPage,
  };
}
