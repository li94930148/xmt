import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRetroDailyRisks,
  getRetrospectiveDetail,
  type RetroDailyRiskItem,
  type RetrospectiveDetail,
} from '../../api/retrospectives';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';

type Props = {
  retroId: number;
  onInvalidId: () => void;
  onDetailLoaded: (detail: RetrospectiveDetail) => void;
};

export function useRetrospectiveDetailData({ retroId, onInvalidId, onDetailLoaded }: Props) {
  const currentRetroIdRef = useRef(retroId);
  currentRetroIdRef.current = retroId;
  const detailRequestSequenceRef = useRef(0);
  const risksRequestSequenceRef = useRef(0);

  const [detail, setDetail] = useState<RetrospectiveDetail | null>(null);
  const [dailyRisks, setDailyRisks] = useState<RetroDailyRiskItem[]>([]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [dailyRisksError, setDailyRisksError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingRisks, setLoadingRisks] = useState(false);

  const loadDailyRisks = useCallback(async () => {
    if (!Number.isInteger(retroId) || retroId <= 0) return;
    const requestId = ++risksRequestSequenceRef.current;
    setLoadingRisks(true);
    setDailyRisksError(null);
    try {
      const result = await getRetroDailyRisks(retroId);
      if (requestId !== risksRequestSequenceRef.current || currentRetroIdRef.current !== retroId) return;
      setDailyRisks(result.risks);
    } catch (error) {
      if (requestId !== risksRequestSequenceRef.current || currentRetroIdRef.current !== retroId) return;
      setDailyRisksError(toFriendlyRetroError(error));
    } finally {
      if (requestId === risksRequestSequenceRef.current) setLoadingRisks(false);
    }
  }, [retroId]);

  const loadDetail = useCallback(async () => {
    if (!Number.isInteger(retroId) || retroId <= 0) {
      onInvalidId();
      return;
    }
    const requestId = ++detailRequestSequenceRef.current;
    setLoading(true);
    setDetailError(null);
    try {
      const result = await getRetrospectiveDetail(retroId);
      if (requestId !== detailRequestSequenceRef.current || currentRetroIdRef.current !== retroId) return;
      setDetail(result);
      onDetailLoaded(result);
    } catch (error) {
      if (requestId !== detailRequestSequenceRef.current || currentRetroIdRef.current !== retroId) return;
      setDetailError(toFriendlyRetroError(error));
    } finally {
      if (requestId === detailRequestSequenceRef.current && currentRetroIdRef.current === retroId) setLoading(false);
    }
  }, [onDetailLoaded, onInvalidId, retroId]);

  useEffect(() => {
    setDailyRisks([]);
    setDailyRisksError(null);
    void loadDetail();
    void loadDailyRisks();
    return () => {
      detailRequestSequenceRef.current += 1;
      risksRequestSequenceRef.current += 1;
    };
  }, [loadDetail, loadDailyRisks]);

  return {
    currentRetroIdRef,
    detail,
    setDetail,
    dailyRisks,
    detailError,
    dailyRisksError,
    loading,
    loadingRisks,
    loadDetail,
    loadDailyRisks,
  };
}
