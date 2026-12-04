import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  archiveRetrospective,
  getRetrospectiveDetailForRecovery,
  publishRetrospective,
  type RetrospectiveDetail,
  type RetrospectiveStatus,
} from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import {
  clearRetroTransitionRecovery,
  persistRetroTransitionRecovery,
  readRetroTransitionRecovery,
  type PendingRetroTransitionRecovery,
  type RetroTransitionOperation,
} from '../../components/retrospectives/retroTransitionRecovery';
import type { RetroTransitionRecoveryNoticeState } from '../../components/retrospectives/RetrospectiveDetailRecoveryNotices';
import { retroStatusLabels, toFriendlyRetroError } from '../../components/retrospectives/retroLabels';

type Recovery = RetroTransitionRecoveryNoticeState;
type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type ScopeState = { scopeKey: string; ready: boolean; recovery: Recovery | null };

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

export function useRetroTransitionWorkflow({
  actorId,
  retroId,
  detail,
  currentRetroIdRef,
  applyDetail,
  beginMutation,
  endMutation,
  addNotification,
}: Props) {
  const scopeKey = `${actorId}:${retroId}`;
  const scopeRef = useRef({ scopeKey, generation: 0 });
  if (scopeRef.current.scopeKey !== scopeKey) {
    scopeRef.current = { scopeKey, generation: scopeRef.current.generation + 1 };
  }
  const generation = scopeRef.current.generation;
  const [scopeState, setScopeState] = useState<ScopeState>({ scopeKey, ready: false, recovery: null });
  const ready = scopeState.scopeKey === scopeKey && scopeState.ready;
  const recovery = scopeState.scopeKey === scopeKey ? scopeState.recovery : null;
  const requestRef = useRef<{ generation: number; requestId: string | null }>({ generation, requestId: null });
  const activeCheckRef = useRef<{ token: string; generation: number } | null>(null);

  const setScopedState = useCallback((requestGeneration: number, next: Recovery | null, nextReady?: boolean) => {
    if (scopeRef.current.scopeKey !== scopeKey || scopeRef.current.generation !== requestGeneration) return;
    setScopeState({ scopeKey, recovery: next, ready: nextReady ?? ready });
  }, [ready, scopeKey]);

  const setCurrentRequest = useCallback((requestGeneration: number, requestId: string | null) => {
    if (scopeRef.current.scopeKey !== scopeKey || scopeRef.current.generation !== requestGeneration) return;
    requestRef.current = { generation: requestGeneration, requestId };
  }, [scopeKey]);

  const isCurrentScope = useCallback((requestActorId: number, requestRetroId: number, requestGeneration: number) => (
    scopeRef.current.scopeKey === `${requestActorId}:${requestRetroId}`
    && scopeRef.current.generation === requestGeneration
    && currentRetroIdRef.current === requestRetroId
    && Number(useAuthStore.getState().user?.id || 0) === requestActorId
  ), [currentRetroIdRef]);

  useEffect(() => {
    const requestGeneration = scopeRef.current.generation;
    setCurrentRequest(requestGeneration, null);
    activeCheckRef.current = null;
    setScopeState({ scopeKey, ready: false, recovery: null });
    if (!Number.isSafeInteger(actorId) || actorId <= 0 || !Number.isSafeInteger(retroId) || retroId <= 0) {
      setScopeState({ scopeKey, ready: true, recovery: null });
      return;
    }
    const stored = readRetroTransitionRecovery(actorId, retroId);
    if (stored.state === 'valid') {
      const { marker } = stored;
      setCurrentRequest(requestGeneration, marker.requestId);
      setScopeState({
        scopeKey,
        ready: true,
        recovery: {
          marker,
          operation: marker.operation,
          retroId: marker.retroId,
          originalStatus: marker.originalStatus,
          targetStatus: marker.targetStatus,
          state: 'needs_check',
        },
      });
    } else if (stored.state === 'invalid' || stored.state === 'unavailable') {
      setScopeState({
        scopeKey,
        ready: true,
        recovery: { marker: null, operation: null, retroId, state: 'storage_error', error: stored.message },
      });
    } else {
      setScopeState({ scopeKey, ready: true, recovery: null });
    }
  }, [actorId, retroId, scopeKey, setCurrentRequest]);

  const reconcileTransition = useCallback(async (currentRecovery: Recovery) => {
    const requestGeneration = scopeRef.current.generation;
    if (!currentRecovery.operation || !isCurrentScope(actorId, currentRecovery.retroId, requestGeneration)) return;
    const currentActorId = currentRecovery.marker?.actorId ?? actorId;
    if (!Number.isSafeInteger(currentActorId) || currentActorId <= 0
      || Number(useAuthStore.getState().user?.id || 0) !== currentActorId) return;
    if (currentRecovery.marker) {
      const stored = readRetroTransitionRecovery(currentActorId, currentRecovery.retroId);
      if (stored.state !== 'valid' || stored.marker.requestId !== currentRecovery.marker.requestId) {
        if (isCurrentScope(currentActorId, currentRecovery.retroId, requestGeneration)) {
          setScopedState(requestGeneration, {
            ...currentRecovery,
            state: 'storage_error',
            error: stored.state === 'valid'
              ? '本机核验记录已被另一操作替换；请重新读取当前记录。'
              : stored.state === 'none'
                ? '本机核验记录已不存在；请重新读取当前记录。'
                : stored.message,
          });
        }
        return;
      }
      setCurrentRequest(requestGeneration, currentRecovery.marker.requestId);
    }
    const token = `${currentActorId}:${currentRecovery.retroId}:${currentRecovery.marker?.requestId || `${currentRecovery.operation}:readback`}`;
    if (activeCheckRef.current?.token === token && activeCheckRef.current.generation === requestGeneration) return;
    const check = { token, generation: requestGeneration };
    activeCheckRef.current = check;
    setScopedState(requestGeneration, { ...currentRecovery, state: 'checking', error: undefined });
    const isCurrent = () => isCurrentScope(currentActorId, currentRecovery.retroId, requestGeneration)
      && activeCheckRef.current === check
      && requestRef.current.generation === requestGeneration
      && requestRef.current.requestId === (currentRecovery.marker?.requestId ?? null);
    try {
      const refreshed = await getRetrospectiveDetailForRecovery(currentRecovery.retroId);
      if (!isCurrent()) return;
      if (refreshed.retrospective?.id !== currentRecovery.retroId) {
        setScopedState(requestGeneration, { ...currentRecovery, state: 'unknown', error: '回读结果与当前复盘不匹配' });
        return;
      }
      applyDetail(refreshed);
      const observedStatus = refreshed.retrospective.status;
      if (currentRecovery.marker && !clearRetroTransitionRecovery(currentRecovery.marker)) {
        setScopedState(requestGeneration, {
          ...currentRecovery,
          state: 'unknown',
          error: '服务器状态已读取，但本机核验记录尚未确认清除。为避免重复发布或归档，操作继续锁定。',
        });
        return;
      }
      if (currentRecovery.marker) setCurrentRequest(requestGeneration, null);
      if (observedStatus === currentRecovery.targetStatus) {
        setScopedState(requestGeneration, null);
        addNotification({
          title: currentRecovery.operation === 'publish' ? '复盘已发布' : '复盘已归档',
          message: '只读核实确认服务器已完成本次操作。',
          type: 'success',
        });
        return;
      }
      if (observedStatus === currentRecovery.originalStatus) {
        setScopedState(requestGeneration, { ...currentRecovery, marker: null, state: 'unchanged', observedStatus, error: undefined });
        addNotification({
          title: currentRecovery.operation === 'publish' ? '发布结果已核实' : '归档结果已核实',
          message: `当前仍为${retroStatusLabels[currentRecovery.originalStatus || 'draft']}，未自动重发。`,
          type: 'warning',
        });
        return;
      }
      setScopedState(requestGeneration, { ...currentRecovery, marker: null, state: 'changed', observedStatus, error: undefined });
      addNotification({
        title: '复盘状态已变化',
        message: `回读显示当前为${retroStatusLabels[observedStatus]}，本次操作不会自动重发。`,
        type: 'warning',
      });
    } catch (error) {
      if (!isCurrent()) return;
      setScopedState(requestGeneration, { ...currentRecovery, state: 'unknown', error: toFriendlyRetroError(error) });
    } finally {
      if (activeCheckRef.current === check) activeCheckRef.current = null;
    }
  }, [actorId, addNotification, applyDetail, isCurrentScope, setCurrentRequest, setScopedState]);

  useEffect(() => {
    if (ready && recovery?.marker && recovery.state === 'needs_check') void reconcileTransition(recovery);
  }, [ready, reconcileTransition, recovery]);

  const rereadTransitionRecoveryStorage = useCallback(() => {
    const requestGeneration = scopeRef.current.generation;
    if (!isCurrentScope(actorId, retroId, requestGeneration)) return;
    const result = readRetroTransitionRecovery(actorId, retroId);
    if (result.state === 'valid') {
      setCurrentRequest(requestGeneration, result.marker.requestId);
      setScopedState(requestGeneration, {
        marker: result.marker,
        operation: result.marker.operation,
        retroId: result.marker.retroId,
        originalStatus: result.marker.originalStatus,
        targetStatus: result.marker.targetStatus,
        state: 'needs_check',
      });
    } else if (result.state === 'none') {
      setCurrentRequest(requestGeneration, null);
      setScopedState(requestGeneration, null);
    } else {
      setCurrentRequest(requestGeneration, null);
      setScopedState(requestGeneration, { marker: null, operation: null, retroId, state: 'storage_error', error: result.message });
    }
  }, [actorId, isCurrentScope, retroId, setCurrentRequest, setScopedState]);

  const verifyTransitionRecovery = useCallback(async () => {
    const currentRecovery = recovery;
    if (!ready || !currentRecovery || currentRecovery.state === 'checking') return;
    if (currentRecovery.state === 'storage_error') {
      rereadTransitionRecoveryStorage();
      return;
    }
    if (!beginMutation()) return;
    try {
      await reconcileTransition(currentRecovery);
    } finally {
      endMutation();
    }
  }, [beginMutation, endMutation, ready, reconcileTransition, recovery, rereadTransitionRecoveryStorage]);

  const executeTransition = useCallback(async (operation: RetroTransitionOperation) => {
    const requestGeneration = scopeRef.current.generation;
    const currentDetail = detail;
    if (!ready || !currentDetail || currentDetail.retrospective.id !== retroId
      || !isCurrentScope(actorId, retroId, requestGeneration)) return;
    const unresolved = recovery?.retroId === currentDetail.retrospective.id
      && ['needs_check', 'posting', 'checking', 'unknown', 'storage_error'].includes(recovery.state);
    if (unresolved || !beginMutation()) return;
    const currentActorId = Number(useAuthStore.getState().user?.id || 0);
    const originalStatus: RetrospectiveStatus = operation === 'publish' ? 'draft' : 'published';
    const targetStatus: RetrospectiveStatus = operation === 'publish' ? 'published' : 'archived';
    let requestId = '';
    try {
      requestId = window.crypto.randomUUID();
    } catch {
      setScopedState(requestGeneration, {
        marker: null,
        operation,
        retroId: currentDetail.retrospective.id,
        originalStatus,
        targetStatus,
        state: 'storage_error',
        error: '当前浏览器无法生成核验编号，本次未提交发布或归档。',
      });
      endMutation();
      return;
    }
    const marker: PendingRetroTransitionRecovery = {
      version: 1,
      actorId: currentActorId,
      retroId: currentDetail.retrospective.id,
      operation,
      originalStatus,
      targetStatus,
      requestId,
    };
    if (!Number.isSafeInteger(currentActorId) || currentActorId <= 0 || !persistRetroTransitionRecovery(marker)) {
      setScopedState(requestGeneration, {
        marker: null,
        operation,
        retroId: currentDetail.retrospective.id,
        originalStatus,
        targetStatus,
        state: 'storage_error',
        error: '本机发布/归档核验记录未能写入并回读确认，本次没有发送请求。请恢复浏览器存储后重新读取。',
      });
      endMutation();
      return;
    }
    setCurrentRequest(requestGeneration, marker.requestId);
    const nextRecovery: Recovery = {
      marker,
      operation,
      retroId: currentDetail.retrospective.id,
      originalStatus,
      targetStatus,
      state: 'posting',
    };
    setScopedState(requestGeneration, nextRecovery);
    try {
      const updated = operation === 'publish'
        ? await publishRetrospective(marker.retroId)
        : await archiveRetrospective(marker.retroId);
      if (!isCurrentScope(marker.actorId, marker.retroId, requestGeneration)
        || requestRef.current.generation !== requestGeneration
        || requestRef.current.requestId !== marker.requestId) return;
      applyDetail(updated);
      if (clearRetroTransitionRecovery(marker)) {
        setCurrentRequest(requestGeneration, null);
        setScopedState(requestGeneration, null);
        addNotification({
          title: operation === 'publish' ? '复盘已发布' : '复盘已归档',
          message: operation === 'publish' ? '可进入归档前观察和行动项跟进' : '详情已刷新为只读状态',
          type: 'success',
        });
      } else {
        await reconcileTransition({ ...nextRecovery, state: 'unknown', error: '本机核验记录尚未确认清除。' });
      }
    } catch (error) {
      if (!isCurrentScope(marker.actorId, marker.retroId, requestGeneration)
        || requestRef.current.generation !== requestGeneration
        || requestRef.current.requestId !== marker.requestId) return;
      const status = Number((error as { status?: number } | null)?.status || 0);
      if (status === 0 || status === 408 || status === 409 || status === 429 || status >= 500) {
        await reconcileTransition({ ...nextRecovery, state: 'unknown', error: toFriendlyRetroError(error) });
      } else if (clearRetroTransitionRecovery(marker)) {
        setCurrentRequest(requestGeneration, null);
        setScopedState(requestGeneration, null);
        addNotification({
          title: operation === 'publish' ? '发布复盘失败' : '归档复盘失败',
          message: toFriendlyRetroError(error),
          type: 'error',
        });
      } else {
        await reconcileTransition({ ...nextRecovery, state: 'unknown', error: toFriendlyRetroError(error) });
      }
    } finally {
      endMutation();
    }
  }, [actorId, addNotification, applyDetail, beginMutation, detail, endMutation, isCurrentScope, reconcileTransition, recovery, retroId, ready, setCurrentRequest, setScopedState]);

  return {
    transitionRecovery: recovery,
    transitionRecoveryReady: ready,
    publish: () => executeTransition('publish'),
    archive: () => executeTransition('archive'),
    verifyTransitionRecovery,
    rereadTransitionRecoveryStorage,
  };
}
