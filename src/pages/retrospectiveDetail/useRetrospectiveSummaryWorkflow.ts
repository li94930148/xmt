import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  getRetrospectiveDetailForRecovery,
  getRetrospectiveUpdateRequestStatus,
  updateRetrospective,
  type RetrospectiveDetail,
  type RetrospectiveUpdateRecoveryState,
} from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';
import {
  parsePendingRetroSummaryUpdate,
  retroSummaryUpdateStorageKey,
  serializeRecoveryMarker,
  writeRecoveryMarkerAndReadBack as writeRecoveryMarkerAndReadBackInStorage,
  type PendingRetroSummaryUpdate,
} from '../retrospectiveDetailRecoveryStorage';

type RetroSummaryUpdateRecoveryEntry = {
  marker: PendingRetroSummaryUpdate | null;
  state: RetrospectiveUpdateRecoveryState | null;
};

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

type Props = {
  actorId: number;
  retroId: number;
  detail: RetrospectiveDetail | null;
  summary: string;
  setSummary: Dispatch<SetStateAction<string>>;
  currentRetroIdRef: MutableRefObject<number>;
  applyDetail: (next: RetrospectiveDetail, submittedSummary?: string) => void;
  beginMutation: () => boolean;
  endMutation: () => void;
  setSaving: Dispatch<SetStateAction<boolean>>;
  addNotification: (notification: Notification) => void;
};

function writeRecoveryMarkerAndReadBack(key: string, marker: { requestId: string }): 'written' | 'cleared' | 'other' | 'unavailable' {
  try {
    return writeRecoveryMarkerAndReadBackInStorage(window.sessionStorage, key, marker);
  } catch {
    return 'unavailable';
  }
}

export function useRetrospectiveSummaryWorkflow({
  actorId,
  retroId,
  detail,
  summary,
  setSummary,
  currentRetroIdRef,
  applyDetail,
  beginMutation,
  endMutation,
  setSaving,
  addNotification,
}: Props) {
  const [summaryUpdateRecovery, setSummaryUpdateRecoveryState] = useState<RetroSummaryUpdateRecoveryEntry | null>(null);
  const summaryUpdateRecoveryRef = useRef<RetroSummaryUpdateRecoveryEntry | null>(null);
  const summaryUpdateRecoveryScopeRef = useRef('');
  const summaryUpdateAutoRecoveryTokensRef = useRef(new Set<string>());
  const [summaryActionError, setSummaryActionError] = useState<string | null>(null);

  summaryUpdateRecoveryRef.current = summaryUpdateRecovery;

  const setSummaryUpdateRecovery = useCallback((entry: RetroSummaryUpdateRecoveryEntry | null) => {
    summaryUpdateRecoveryRef.current = entry;
    setSummaryUpdateRecoveryState(entry);
  }, []);

  const isCurrentSummaryUpdateRecovery = useCallback((marker: PendingRetroSummaryUpdate) => (
    currentRetroIdRef.current === marker.retroId
    && Number(useAuthStore.getState().user?.id || 0) === marker.actorId
  ), [currentRetroIdRef]);

  const setSummaryUpdateRecoveryStateForMarker = useCallback((marker: PendingRetroSummaryUpdate, state: RetrospectiveUpdateRecoveryState) => {
    const existing = summaryUpdateRecoveryRef.current;
    if (existing?.marker && existing.marker.requestId !== marker.requestId) return;
    setSummaryUpdateRecovery({ marker, state });
  }, [setSummaryUpdateRecovery]);

  const clearSummaryUpdateMarker = useCallback((
    marker: PendingRetroSummaryUpdate,
    fallbackState: RetrospectiveUpdateRecoveryState = 'processed_refresh',
  ) => {
    const existing = summaryUpdateRecoveryRef.current;
    if (existing?.marker && existing.marker.requestId !== marker.requestId) return false;
    try {
      window.sessionStorage.removeItem(retroSummaryUpdateStorageKey(marker.actorId, marker.retroId));
    } catch {
      setSummaryUpdateRecovery({ marker, state: fallbackState });
      return false;
    }
    setSummaryUpdateRecovery(null);
    return true;
  }, [setSummaryUpdateRecovery]);

  const persistSummaryUpdatePhase = useCallback((marker: PendingRetroSummaryUpdate, phase: PendingRetroSummaryUpdate['phase']) => {
    const next = { ...marker, phase };
    const state: RetrospectiveUpdateRecoveryState = phase === 'status'
      ? 'needs_check'
      : phase === 'processed_detail'
        ? 'processed_refresh'
        : phase === 'conflict_detail'
          ? 'conflict_refresh'
          : 'rejected_refresh';
    summaryUpdateAutoRecoveryTokensRef.current.add(`${next.actorId}:${next.retroId}:${next.requestId}:${next.phase}`);
    try {
      window.sessionStorage.setItem(retroSummaryUpdateStorageKey(marker.actorId, marker.retroId), serializeRecoveryMarker(next));
    } catch {
      // The original request marker remains safe: recovery only performs read-only checks.
    }
    setSummaryUpdateRecovery({ marker: next, state });
    return next;
  }, [setSummaryUpdateRecovery]);

  const refreshSummaryUpdateDetail = useCallback(async (
    marker: PendingRetroSummaryUpdate,
    outcome: 'processed' | 'conflict' | 'rejected',
  ) => {
    const state: RetrospectiveUpdateRecoveryState = outcome === 'processed'
      ? 'processed_refresh'
      : outcome === 'conflict'
        ? 'conflict_refresh'
        : 'rejected_refresh';
    if (!isCurrentSummaryUpdateRecovery(marker)) return false;
    setSummaryUpdateRecoveryStateForMarker(marker, state);
    try {
      const refreshed = await getRetrospectiveDetailForRecovery(marker.retroId);
      if (!isCurrentSummaryUpdateRecovery(marker)) return false;
      const submittedStillCurrent = refreshed.retrospective.title === marker.payload.title
        && (refreshed.retrospective.summaryMd || '') === marker.payload.summaryMd;
      if (outcome === 'processed' && submittedStillCurrent) {
        applyDetail(refreshed, marker.payload.summaryMd);
        if (!clearSummaryUpdateMarker(marker)) return false;
        addNotification({ title: '复盘结论已确认保存', message: '已只读核实服务器当前内容', type: 'success' });
        return true;
      }

      applyDetail(refreshed);
      setSummary(marker.payload.summaryMd);
      if (outcome === 'processed') {
        setSummaryUpdateRecoveryStateForMarker(marker, 'superseded_reedit');
        addNotification({ title: '复盘结论已保存但随后有更新', message: '本地提交内容仍保留，请对照服务器当前内容后再继续。', type: 'warning' });
        return false;
      }
      if (outcome === 'conflict') {
        setSummaryUpdateRecoveryStateForMarker(marker, 'conflict_reedit');
        addNotification({ title: '复盘结论已被并发更新', message: '服务器已刷新；本地提交内容保留供你核对，不会自动重放。', type: 'warning' });
        return false;
      }
      if (!clearSummaryUpdateMarker(marker, 'rejected_refresh')) return false;
      setSummary(marker.payload.summaryMd);
      addNotification({ title: '服务器未接受本次复盘结论', message: '已刷新当前内容；本地草稿仍保留，请核对权限和内容后重新保存。', type: 'warning' });
      return false;
    } catch {
      if (isCurrentSummaryUpdateRecovery(marker)) setSummaryUpdateRecoveryStateForMarker(marker, state);
      return false;
    }
  }, [addNotification, applyDetail, clearSummaryUpdateMarker, isCurrentSummaryUpdateRecovery, setSummary, setSummaryUpdateRecoveryStateForMarker]);

  const verifyPendingSummaryUpdate = useCallback(async (marker: PendingRetroSummaryUpdate) => {
    if (!isCurrentSummaryUpdateRecovery(marker)) return false;
    if (marker.phase === 'processed_detail') return refreshSummaryUpdateDetail(marker, 'processed');
    if (marker.phase === 'conflict_detail') return refreshSummaryUpdateDetail(marker, 'conflict');
    if (marker.phase === 'rejected_detail') return refreshSummaryUpdateDetail(marker, 'rejected');

    setSummaryUpdateRecoveryStateForMarker(marker, 'checking');
    try {
      const result = await getRetrospectiveUpdateRequestStatus(marker.retroId, marker.requestId);
      if (!isCurrentSummaryUpdateRecovery(marker)) return false;
      if (result.state === 'not_found') {
        setSummary(marker.payload.summaryMd);
        setSummaryUpdateRecoveryStateForMarker(marker, 'not_found');
        return false;
      }
      if (result.state === 'conflict') {
        const conflictMarker = persistSummaryUpdatePhase(marker, 'conflict_detail');
        return refreshSummaryUpdateDetail(conflictMarker, 'conflict');
      }
      const processedMarker = persistSummaryUpdatePhase(marker, 'processed_detail');
      return refreshSummaryUpdateDetail(processedMarker, 'processed');
    } catch {
      if (isCurrentSummaryUpdateRecovery(marker)) setSummaryUpdateRecoveryStateForMarker(marker, 'unknown');
      return false;
    }
  }, [isCurrentSummaryUpdateRecovery, persistSummaryUpdatePhase, refreshSummaryUpdateDetail, setSummary, setSummaryUpdateRecoveryStateForMarker]);

  const refreshPendingSummaryUpdate = useCallback(() => {
    const marker = summaryUpdateRecoveryRef.current?.marker;
    if (marker && isCurrentSummaryUpdateRecovery(marker)) void verifyPendingSummaryUpdate(marker);
  }, [isCurrentSummaryUpdateRecovery, verifyPendingSummaryUpdate]);

  const retryPendingSummaryUpdate = useCallback(async () => {
    const entry = summaryUpdateRecoveryRef.current;
    const marker = entry?.marker;
    if (!marker || entry.state !== 'not_found' || !isCurrentSummaryUpdateRecovery(marker) || !beginMutation()) return;
    setSummaryUpdateRecoveryStateForMarker(marker, 'posting');
    setSaving(true);
    try {
      const updated = await updateRetrospective(marker.retroId, marker.payload, marker.requestId);
      if (!isCurrentSummaryUpdateRecovery(marker)) return;
      applyDetail(updated, marker.payload.summaryMd);
      const processedMarker = persistSummaryUpdatePhase(marker, 'processed_detail');
      if (!clearSummaryUpdateMarker(processedMarker)) {
        await refreshSummaryUpdateDetail(processedMarker, 'processed');
        return;
      }
      addNotification({ title: '复盘结论已保存', message: '使用原请求编号重试并核实成功', type: 'success' });
    } catch (error) {
      if (!isCurrentSummaryUpdateRecovery(marker)) return;
      const status = Number((error as { status?: number } | null)?.status || 0);
      const errorCode = String((error as { code?: string } | null)?.code || '');
      if (status === 0 || status === 408 || status >= 500) {
        setSummaryUpdateRecoveryStateForMarker(marker, 'checking');
        addNotification({ title: '复盘结论结果待核实', message: '已锁定本页结论，不会自动重发保存请求。', type: 'warning' });
        await verifyPendingSummaryUpdate(marker);
      } else if (status === 409 && errorCode === 'VERSION_CONFLICT') {
        const conflictMarker = persistSummaryUpdatePhase(marker, 'conflict_detail');
        await refreshSummaryUpdateDetail(conflictMarker, 'conflict');
      } else {
        const rejectedMarker = persistSummaryUpdatePhase(marker, 'rejected_detail');
        await refreshSummaryUpdateDetail(rejectedMarker, 'rejected');
      }
    } finally {
      setSaving(false);
      endMutation();
    }
  }, [addNotification, applyDetail, beginMutation, clearSummaryUpdateMarker, endMutation, isCurrentSummaryUpdateRecovery, persistSummaryUpdatePhase, refreshSummaryUpdateDetail, setSaving, setSummaryUpdateRecoveryStateForMarker, verifyPendingSummaryUpdate]);

  const handleSummaryChange = useCallback((value: string) => {
    setSummary(value);
    const entry = summaryUpdateRecoveryRef.current;
    if (!entry?.marker || (entry.state !== 'conflict_reedit' && entry.state !== 'superseded_reedit')) return;
    const nextMarker = { ...entry.marker, payload: { ...entry.marker.payload, summaryMd: value } };
    const result = writeRecoveryMarkerAndReadBack(retroSummaryUpdateStorageKey(nextMarker.actorId, nextMarker.retroId), nextMarker);
    if (result === 'written') {
      setSummaryUpdateRecovery({ marker: nextMarker, state: entry.state });
    } else {
      setSummaryUpdateRecovery({ marker: nextMarker, state: 'storage_error' });
    }
  }, [setSummary, setSummaryUpdateRecovery]);

  const retrySummaryUpdateRecoveryStorage = useCallback(() => {
    const entry = summaryUpdateRecoveryRef.current;
    const marker = entry?.marker;
    if (entry?.state !== 'storage_error' || !marker) return;
    const result = writeRecoveryMarkerAndReadBack(retroSummaryUpdateStorageKey(marker.actorId, marker.retroId), marker);
    if (result === 'written') {
      const state: RetrospectiveUpdateRecoveryState = marker.phase === 'conflict_detail'
        ? 'conflict_reedit'
        : marker.phase === 'processed_detail'
          ? 'superseded_reedit'
          : 'storage_error';
      setSummaryUpdateRecovery({ marker, state });
    } else {
      setSummaryUpdateRecovery({ marker, state: 'storage_error' });
    }
  }, [setSummaryUpdateRecovery]);

  const handleSaveSummary = useCallback(async () => {
    if (!detail || !beginMutation()) return;
    const existingRecovery = summaryUpdateRecoveryRef.current;
    if (existingRecovery && existingRecovery.state !== 'conflict_reedit' && existingRecovery.state !== 'superseded_reedit') {
      endMutation();
      return;
    }
    if (!Number.isInteger(actorId) || actorId <= 0) {
      endMutation();
      addNotification({ title: '无法更新复盘结论', message: '当前登录状态无法确认，请重新登录后再试。', type: 'error' });
      return;
    }
    let requestId = '';
    try {
      requestId = window.crypto.randomUUID();
    } catch {
      endMutation();
      addNotification({ title: '无法安全保存', message: '当前浏览器无法生成请求编号，复盘结论未提交。', type: 'error' });
      return;
    }
    const payload: PendingRetroSummaryUpdate['payload'] = {
      title: detail.retrospective.title,
      summaryMd: summary,
      version: detail.retrospective.version,
    };
    const marker: PendingRetroSummaryUpdate = {
      actorId,
      retroId: detail.retrospective.id,
      requestId,
      payload,
      phase: 'status',
    };
    const markerWrite = writeRecoveryMarkerAndReadBack(retroSummaryUpdateStorageKey(actorId, marker.retroId), marker);
    if (markerWrite !== 'written') {
      const recoverableEntry = existingRecovery?.marker
        ? { marker: existingRecovery.marker, state: 'storage_error' as const }
        : markerWrite === 'other'
          ? { marker, state: 'storage_error' as const }
          : null;
      if (recoverableEntry) setSummaryUpdateRecovery(recoverableEntry);
      setSummaryActionError('恢复记录写入后未能通过校验，本次复盘结论未提交。');
      endMutation();
      addNotification({ title: '无法安全保存', message: '浏览器无法保存本次恢复记录，复盘结论未提交。', type: 'error' });
      return;
    }
    setSummaryUpdateRecovery({ marker, state: 'posting' });
    setSaving(true);
    try {
      const updated = await updateRetrospective(marker.retroId, marker.payload, marker.requestId);
      if (!isCurrentSummaryUpdateRecovery(marker)) return;
      applyDetail(updated, marker.payload.summaryMd);
      setSummaryActionError(null);
      const processedMarker = persistSummaryUpdatePhase(marker, 'processed_detail');
      if (clearSummaryUpdateMarker(processedMarker)) {
        addNotification({ title: '复盘结论已保存', message: '服务端已确认保存', type: 'success' });
      } else {
        await refreshSummaryUpdateDetail(processedMarker, 'processed');
      }
    } catch (error) {
      if (!isCurrentSummaryUpdateRecovery(marker)) return;
      const status = Number((error as { status?: number } | null)?.status || 0);
      const errorCode = String((error as { code?: string } | null)?.code || '');
      if (status === 0 || status === 408 || status >= 500) {
        setSummaryUpdateRecoveryStateForMarker(marker, 'checking');
        addNotification({ title: '复盘结论结果待核实', message: `${toFriendlyRetroError(error)} 不会自动重发保存请求。`, type: 'warning' });
        await verifyPendingSummaryUpdate(marker);
      } else if (status === 409 && errorCode === 'VERSION_CONFLICT') {
        const conflictMarker = persistSummaryUpdatePhase(marker, 'conflict_detail');
        await refreshSummaryUpdateDetail(conflictMarker, 'conflict');
      } else {
        const rejectedMarker = persistSummaryUpdatePhase(marker, 'rejected_detail');
        await refreshSummaryUpdateDetail(rejectedMarker, 'rejected');
      }
    } finally {
      setSaving(false);
      endMutation();
    }
  }, [actorId, addNotification, applyDetail, beginMutation, clearSummaryUpdateMarker, detail, endMutation, isCurrentSummaryUpdateRecovery, persistSummaryUpdatePhase, refreshSummaryUpdateDetail, setSaving, setSummaryUpdateRecovery, setSummaryUpdateRecoveryStateForMarker, summary, verifyPendingSummaryUpdate]);

  useEffect(() => {
    if (!Number.isInteger(actorId) || actorId <= 0) {
      summaryUpdateRecoveryScopeRef.current = '';
      setSummaryUpdateRecovery(null);
      return;
    }
    if (!detail || detail.retrospective.id !== retroId) return;
    const scope = `${actorId}:${retroId}`;
    if (summaryUpdateRecoveryScopeRef.current === scope) return;
    summaryUpdateRecoveryScopeRef.current = scope;
    try {
      const raw = window.sessionStorage.getItem(retroSummaryUpdateStorageKey(actorId, retroId));
      if (!raw) {
        setSummaryUpdateRecovery(null);
        return;
      }
      const marker = parsePendingRetroSummaryUpdate(raw, actorId, retroId);
      if (!marker) {
        setSummaryUpdateRecovery({ marker: null, state: 'storage_error' });
        return;
      }
      setSummary(marker.payload.summaryMd);
      const state: RetrospectiveUpdateRecoveryState = marker.phase === 'status'
        ? 'needs_check'
        : marker.phase === 'processed_detail'
          ? 'processed_refresh'
          : marker.phase === 'conflict_detail'
            ? 'conflict_refresh'
            : 'rejected_refresh';
      setSummaryUpdateRecovery({ marker, state });
    } catch {
      setSummaryUpdateRecovery({ marker: null, state: 'storage_error' });
    }
  }, [actorId, detail, retroId, setSummary, setSummaryUpdateRecovery]);

  useEffect(() => {
    const entry = summaryUpdateRecovery;
    if (!entry?.marker || !['needs_check', 'processed_refresh', 'conflict_refresh', 'rejected_refresh'].includes(entry.state || '')) return;
    const token = `${entry.marker.actorId}:${entry.marker.retroId}:${entry.marker.requestId}:${entry.marker.phase}`;
    if (summaryUpdateAutoRecoveryTokensRef.current.has(token)) return;
    summaryUpdateAutoRecoveryTokensRef.current.add(token);
    void verifyPendingSummaryUpdate(entry.marker);
  }, [summaryUpdateRecovery, verifyPendingSummaryUpdate]);

  return {
    summaryUpdateRecovery,
    summaryActionError,
    setSummaryActionError,
    verifyPendingSummaryUpdate,
    retryPendingSummaryUpdate,
    refreshPendingSummaryUpdate,
    retrySummaryUpdateRecoveryStorage,
    handleSummaryChange,
    handleSaveSummary,
  };
}
