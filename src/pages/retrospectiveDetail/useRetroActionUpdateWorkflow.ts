import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  getRetroActionUpdateRequestStatus,
  getRetrospectiveDetailForRecovery,
  updateRetroAction,
  type RetroActionUpdateRecoveryState,
  type RetrospectiveDetail,
  type UpdateRetroActionPayload,
} from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';
import {
  actionUpdateRecoveryToken,
  parsePendingRetroActionUpdate,
  retroActionUpdateStorageKey,
  serializeRecoveryMarker,
  writeRecoveryMarkerAndReadBack as writeRecoveryMarkerAndReadBackInStorage,
  type PendingRetroActionUpdate,
} from '../retrospectiveDetailRecoveryStorage';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

type RecoveryEntry = {
  marker: PendingRetroActionUpdate | null;
  state: RetroActionUpdateRecoveryState;
};

type Props = {
  actorId: number;
  retroId: number;
  detail: RetrospectiveDetail | null;
  currentRetroIdRef: MutableRefObject<number>;
  applyDetail: (next: RetrospectiveDetail) => void;
  beginMutation: () => boolean;
  endMutation: () => void;
  addNotification: (notification: Notification) => void;
};

export function useRetroActionUpdateWorkflow({
  actorId,
  retroId,
  detail,
  currentRetroIdRef,
  applyDetail,
  beginMutation,
  endMutation,
  addNotification,
}: Props) {
  const [actionUpdateRecoveries, setActionUpdateRecoveries] = useState<Record<number, RecoveryEntry>>({});
  const [actionDraftResetSignal, setActionDraftResetSignal] = useState<{ actionId: number; sequence: number } | null>(null);
  const [actionDraftRestoreSignal, setActionDraftRestoreSignal] = useState<{
    actionId: number;
    sequence: number;
    payload: UpdateRetroActionPayload;
  } | null>(null);
  const actionUpdateRecoveryScopeRef = useRef('');
  const actionUpdateAutoRecoveryTokensRef = useRef(new Set<string>());
  const actionDraftResetSequenceRef = useRef(0);

  const setActionUpdateRecovery = useCallback((marker: PendingRetroActionUpdate, state: RetroActionUpdateRecoveryState) => {
    setActionUpdateRecoveries((current) => {
      const existing = current[marker.actionId];
      if (existing?.marker && existing.marker.requestId !== marker.requestId && existing.state !== 'conflict_reedit') return current;
      return { ...current, [marker.actionId]: { marker, state } };
    });
  }, []);

  const isCurrentActionUpdateRecovery = useCallback((marker: PendingRetroActionUpdate) => (
    currentRetroIdRef.current === marker.retroId
    && Number(useAuthStore.getState().user?.id || 0) === marker.actorId
  ), [currentRetroIdRef]);

  const clearActionUpdateMarker = useCallback((
    marker: PendingRetroActionUpdate,
    fallbackState: 'processed_refresh' | 'conflict_refresh' | 'rejected_refresh' = 'conflict_refresh',
  ) => {
    try {
      window.sessionStorage.removeItem(retroActionUpdateStorageKey(marker.actorId, marker.actionId));
    } catch {
      setActionUpdateRecovery(marker, fallbackState);
      return false;
    }
    setActionUpdateRecoveries((current) => {
      const existing = current[marker.actionId];
      if (existing?.marker && existing.marker.requestId !== marker.requestId) return current;
      const next = { ...current };
      delete next[marker.actionId];
      return next;
    });
    return true;
  }, [setActionUpdateRecovery]);

  const persistActionUpdatePhase = useCallback((marker: PendingRetroActionUpdate, phase: PendingRetroActionUpdate['phase']) => {
    const next = { ...marker, phase };
    const state: RetroActionUpdateRecoveryState = phase === 'status'
      ? 'needs_check'
      : phase === 'processed_detail'
        ? 'processed_refresh'
        : phase === 'rejected_detail'
          ? 'rejected_refresh'
          : 'conflict_refresh';
    actionUpdateAutoRecoveryTokensRef.current.add(actionUpdateRecoveryToken(next));
    try {
      window.sessionStorage.setItem(retroActionUpdateStorageKey(marker.actorId, marker.actionId), serializeRecoveryMarker(next));
    } catch {
      // The original status marker is safe to retain: the server receipt is terminal and a reload will only read it again.
    }
    setActionUpdateRecovery(next, state);
    return next;
  }, [setActionUpdateRecovery]);

  const refreshActionUpdateDetail = useCallback(async (
    marker: PendingRetroActionUpdate,
    outcome: 'processed' | 'conflict' | 'rejected',
  ) => {
    const state: RetroActionUpdateRecoveryState = outcome === 'processed'
      ? 'processed_refresh'
      : outcome === 'rejected'
        ? 'rejected_refresh'
        : 'conflict_refresh';
    if (!isCurrentActionUpdateRecovery(marker)) return false;
    setActionUpdateRecovery(marker, state);
    try {
      const refreshed = await getRetrospectiveDetailForRecovery(marker.retroId);
      if (!isCurrentActionUpdateRecovery(marker)) return false;
      applyDetail(refreshed);
      if (outcome === 'conflict') setActionDraftRestoreSignal({
        actionId: marker.actionId,
        sequence: ++actionDraftResetSequenceRef.current,
        payload: marker.payload,
      });
      if (outcome === 'conflict') {
        setActionUpdateRecovery(marker, 'conflict_reedit');
        addNotification({
          title: '行动项已变化，请核对后保存',
          message: '服务器已刷新；表单保留本次未提交内容，请对照后手动编辑/保存。',
          type: 'warning',
        });
        return false;
      }
      if (!clearActionUpdateMarker(marker, state)) return false;
      if (outcome === 'processed') {
        if (marker.resetTableDraftOnSuccess !== false) {
          setActionDraftResetSignal({ actionId: marker.actionId, sequence: ++actionDraftResetSequenceRef.current });
        }
        addNotification({ title: '行动项已确认更新', message: '已只读刷新当前复盘', type: 'success' });
        return true;
      }
      addNotification({ title: '行动项更新未被接受', message: '已刷新当前内容；请核对后重新编辑。', type: 'warning' });
      return false;
    } catch {
      if (isCurrentActionUpdateRecovery(marker)) setActionUpdateRecovery(marker, state);
      return false;
    }
  }, [addNotification, applyDetail, clearActionUpdateMarker, isCurrentActionUpdateRecovery, setActionUpdateRecovery]);

  const verifyPendingActionUpdate = useCallback(async (marker: PendingRetroActionUpdate) => {
    if (!isCurrentActionUpdateRecovery(marker)) return false;
    if (marker.phase === 'processed_detail') return refreshActionUpdateDetail(marker, 'processed');
    if (marker.phase === 'conflict_detail') return refreshActionUpdateDetail(marker, 'conflict');
    if (marker.phase === 'rejected_detail') return refreshActionUpdateDetail(marker, 'rejected');

    setActionUpdateRecovery(marker, 'checking');
    try {
      const result = await getRetroActionUpdateRequestStatus(marker.actionId, marker.requestId);
      if (!isCurrentActionUpdateRecovery(marker)) return false;
      if (result.state === 'not_found') {
        setActionUpdateRecovery(marker, 'not_found');
        return false;
      }
      if (result.state === 'conflict') {
        const conflictMarker = persistActionUpdatePhase(marker, 'conflict_detail');
        return refreshActionUpdateDetail(conflictMarker, 'conflict');
      }
      const processedMarker = persistActionUpdatePhase(marker, 'processed_detail');
      return refreshActionUpdateDetail(processedMarker, 'processed');
    } catch {
      if (isCurrentActionUpdateRecovery(marker)) setActionUpdateRecovery(marker, 'unknown');
      return false;
    }
  }, [isCurrentActionUpdateRecovery, persistActionUpdatePhase, refreshActionUpdateDetail, setActionUpdateRecovery]);

  const refreshPendingActionUpdate = useCallback(async (actionId: number) => {
    const entry = actionUpdateRecoveries[actionId];
    if (!entry?.marker || !isCurrentActionUpdateRecovery(entry.marker)) return;
    await verifyPendingActionUpdate(entry.marker);
  }, [actionUpdateRecoveries, isCurrentActionUpdateRecovery, verifyPendingActionUpdate]);

  const retryPendingActionUpdate = useCallback(async (actionId: number) => {
    const entry = actionUpdateRecoveries[actionId];
    const marker = entry?.marker;
    if (!marker || entry.state !== 'not_found' || !isCurrentActionUpdateRecovery(marker) || !beginMutation()) return;
    setActionUpdateRecovery(marker, 'posting');
    try {
      const updated = await updateRetroAction(marker.actionId, marker.payload, marker.requestId);
      if (!isCurrentActionUpdateRecovery(marker)) return;
      applyDetail(updated);
      const processedMarker = persistActionUpdatePhase(marker, 'processed_detail');
      if (clearActionUpdateMarker(processedMarker, 'processed_refresh')) {
        if (marker.resetTableDraftOnSuccess !== false) {
          setActionDraftResetSignal({ actionId: marker.actionId, sequence: ++actionDraftResetSequenceRef.current });
        }
        addNotification({ title: '行动项已更新', message: '已使用原请求编号重试并刷新内容', type: 'success' });
      } else {
        await refreshActionUpdateDetail(processedMarker, 'processed');
      }
    } catch (error) {
      if (!isCurrentActionUpdateRecovery(marker)) return;
      const status = Number((error as { status?: number } | null)?.status || 0);
      const errorCode = String((error as { code?: string } | null)?.code || '');
      if (status === 0 || status === 408 || status >= 500) {
        await verifyPendingActionUpdate(marker);
      } else if (status === 409 && errorCode === 'ACTION_CHANGED') {
        const conflictMarker = persistActionUpdatePhase(marker, 'conflict_detail');
        await refreshActionUpdateDetail(conflictMarker, 'conflict');
      } else {
        const rejectedMarker = persistActionUpdatePhase(marker, 'rejected_detail');
        await refreshActionUpdateDetail(rejectedMarker, 'rejected');
      }
    } finally {
      endMutation();
    }
  }, [actionUpdateRecoveries, addNotification, applyDetail, beginMutation, clearActionUpdateMarker, endMutation, isCurrentActionUpdateRecovery, persistActionUpdatePhase, refreshActionUpdateDetail, setActionUpdateRecovery, verifyPendingActionUpdate]);

  useEffect(() => {
    if (!Number.isInteger(actorId) || actorId <= 0) {
      actionUpdateRecoveryScopeRef.current = '';
      setActionUpdateRecoveries({});
      return;
    }
    if (!detail || detail.retrospective.id !== retroId) return;
    const scope = `${actorId}:${retroId}`;
    if (actionUpdateRecoveryScopeRef.current === scope) return;
    actionUpdateRecoveryScopeRef.current = scope;
    const restored: Record<number, RecoveryEntry> = {};
    try {
      for (const action of detail.actions) {
        const raw = window.sessionStorage.getItem(retroActionUpdateStorageKey(actorId, action.id));
        if (!raw) continue;
        const marker = parsePendingRetroActionUpdate(raw, actorId, action.id, retroId);
        if (!marker) {
          restored[action.id] = { marker: null, state: 'storage_error' };
          continue;
        }
        const state: RetroActionUpdateRecoveryState = marker.phase === 'status'
          ? 'needs_check'
          : marker.phase === 'processed_detail'
            ? 'processed_refresh'
            : marker.phase === 'rejected_detail'
              ? 'rejected_refresh'
              : 'conflict_refresh';
        restored[action.id] = { marker, state };
      }
    } catch {
      for (const action of detail.actions) restored[action.id] = { marker: null, state: 'storage_error' };
    }
    setActionUpdateRecoveries(restored);
  }, [actorId, detail, retroId]);

  useEffect(() => {
    for (const entry of Object.values(actionUpdateRecoveries)) {
      if (entry.marker && (entry.state === 'needs_check' || entry.state === 'processed_refresh'
        || entry.state === 'conflict_refresh' || entry.state === 'rejected_refresh')) {
        const token = actionUpdateRecoveryToken(entry.marker);
        if (actionUpdateAutoRecoveryTokensRef.current.has(token)) continue;
        actionUpdateAutoRecoveryTokensRef.current.add(token);
        void verifyPendingActionUpdate(entry.marker);
      }
    }
  }, [actionUpdateRecoveries, verifyPendingActionUpdate]);

  const handleUpdateAction = useCallback(async (
    actionId: number,
    payload: UpdateRetroActionPayload,
    source: 'table' | 'drawer' = 'table',
  ) => {
    const existingRecovery = actionUpdateRecoveries[actionId];
    if (!detail || (existingRecovery && existingRecovery.state !== 'conflict_reedit') || !beginMutation()) return false;
    if (!Number.isInteger(actorId) || actorId <= 0) {
      endMutation();
      addNotification({ title: '无法更新行动项', message: '当前登录状态无法确认，请重新登录后再试。', type: 'error' });
      return false;
    }
    let requestId = '';
    try {
      requestId = window.crypto.randomUUID();
    } catch {
      endMutation();
      addNotification({ title: '无法安全提交', message: '当前浏览器无法生成请求编号，未提交行动项。', type: 'error' });
      return false;
    }
    let originalPayload: UpdateRetroActionPayload;
    try {
      originalPayload = JSON.parse(JSON.stringify(payload)) as UpdateRetroActionPayload;
    } catch {
      endMutation();
      addNotification({ title: '无法安全提交', message: '无法保存本次更新内容，行动项未提交。', type: 'error' });
      return false;
    }
    const marker: PendingRetroActionUpdate = {
      actorId,
      actionId,
      retroId: detail.retrospective.id,
      requestId,
      payload: originalPayload,
      phase: 'status',
      resetTableDraftOnSuccess: source === 'table' || existingRecovery?.state === 'conflict_reedit',
    };
    let markerWrite: 'written' | 'cleared' | 'other' | 'unavailable';
    try {
      markerWrite = writeRecoveryMarkerAndReadBackInStorage(
        window.sessionStorage,
        retroActionUpdateStorageKey(actorId, actionId),
        marker,
      );
    } catch {
      markerWrite = 'unavailable';
    }
    if (markerWrite !== 'written') {
      endMutation();
      if (markerWrite === 'other') setActionUpdateRecovery(marker, 'storage_error');
      addNotification({
        title: '无法安全提交',
        message: markerWrite === 'unavailable'
          ? '浏览器无法保存本次恢复记录，行动项未提交。'
          : '恢复记录写入后未能通过校验，行动项未提交。',
        type: 'error',
      });
      return false;
    }
    setActionUpdateRecovery(marker, 'posting');
    try {
      const updated = await updateRetroAction(actionId, marker.payload, marker.requestId);
      if (!isCurrentActionUpdateRecovery(marker)) return false;
      applyDetail(updated);
      const processedMarker = persistActionUpdatePhase(marker, 'processed_detail');
      if (clearActionUpdateMarker(processedMarker, 'processed_refresh')) {
        if (marker.resetTableDraftOnSuccess !== false) {
          setActionDraftResetSignal({ actionId, sequence: ++actionDraftResetSequenceRef.current });
        }
        addNotification({ title: '行动项已更新', message: '状态和结果已刷新', type: 'success' });
        return true;
      }
      return refreshActionUpdateDetail(processedMarker, 'processed');
    } catch (error) {
      if (!isCurrentActionUpdateRecovery(marker)) return false;
      const status = Number((error as { status?: number } | null)?.status || 0);
      const errorCode = String((error as { code?: string } | null)?.code || '');
      if (status === 0 || status === 408 || status >= 500) {
        setActionUpdateRecovery(marker, 'checking');
        addNotification({
          title: '更新结果待核实',
          message: `${toFriendlyRetroError(error)} 当前行动项已锁定；不会重发更新请求。`,
          type: 'warning',
        });
        return verifyPendingActionUpdate(marker);
      }
      if (status === 409 && errorCode === 'ACTION_CHANGED') {
        const conflictMarker = persistActionUpdatePhase(marker, 'conflict_detail');
        return refreshActionUpdateDetail(conflictMarker, 'conflict');
      }
      const rejectedMarker = persistActionUpdatePhase(marker, 'rejected_detail');
      return refreshActionUpdateDetail(rejectedMarker, 'rejected');
    } finally {
      endMutation();
    }
  }, [actionUpdateRecoveries, actorId, addNotification, applyDetail, beginMutation, clearActionUpdateMarker, detail, endMutation, isCurrentActionUpdateRecovery, persistActionUpdatePhase, refreshActionUpdateDetail, setActionUpdateRecovery, verifyPendingActionUpdate]);

  return {
    actionUpdateRecoveries,
    actionDraftResetSignal,
    actionDraftRestoreSignal,
    handleUpdateAction,
    refreshPendingActionUpdate,
    retryPendingActionUpdate,
  };
}
