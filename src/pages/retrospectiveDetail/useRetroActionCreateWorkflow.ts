import { useCallback, useEffect, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  createRetroAction,
  getRetroActionCreateRequestStatus,
  getRetrospectiveDetailForRecovery,
  type CreateRetroActionPayload,
  type RetrospectiveDetail,
} from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import type { RetroActionCreateRecoveryState } from '../../components/retrospectives/RetrospectiveDetailRecoveryNotices';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';
import {
  parsePendingRetroActionCreate,
  retroActionCreateStorageKey,
  writeRecoveryMarkerAndReadBack,
  type PendingRetroActionCreate,
} from '../retrospectiveDetailRecoveryStorage';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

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

export function useRetroActionCreateWorkflow({
  actorId,
  retroId,
  detail,
  currentRetroIdRef,
  applyDetail,
  beginMutation,
  endMutation,
  addNotification,
}: Props) {
  const [pendingActionCreate, setPendingActionCreate] = useState<PendingRetroActionCreate | null>(null);
  const [actionCreateRecoveryState, setActionCreateRecoveryState] = useState<RetroActionCreateRecoveryState>(null);
  const [actionCreateDraftResetSequence, setActionCreateDraftResetSequence] = useState(0);

  const clearActionCreateMarker = useCallback((marker: PendingRetroActionCreate) => {
    try {
      window.sessionStorage.removeItem(retroActionCreateStorageKey(marker.actorId, marker.retroId));
    } catch {
      setActionCreateRecoveryState('storage_error');
      return false;
    }
    setPendingActionCreate(null);
    setActionCreateRecoveryState(null);
    return true;
  }, []);

  const isCurrentActionCreateRecovery = useCallback((marker: PendingRetroActionCreate) => (
    currentRetroIdRef.current === marker.retroId
    && Number(useAuthStore.getState().user?.id || 0) === marker.actorId
  ), [currentRetroIdRef]);

  const verifyPendingActionCreate = useCallback(async (marker: PendingRetroActionCreate) => {
    if (!isCurrentActionCreateRecovery(marker)) return false;
    setActionCreateRecoveryState('checking');
    try {
      const result = await getRetroActionCreateRequestStatus(marker.retroId, marker.requestId);
      if (!isCurrentActionCreateRecovery(marker)) return false;
      if (result.state === 'not_found') {
        setActionCreateRecoveryState('not_found');
        return false;
      }
      if (result.state === 'deleted') {
        setActionCreateRecoveryState('deleted');
        return false;
      }
      setActionCreateRecoveryState('created');
      try {
        const refreshed = await getRetrospectiveDetailForRecovery(marker.retroId);
        if (!isCurrentActionCreateRecovery(marker)) return false;
        applyDetail(refreshed);
        if (clearActionCreateMarker(marker)) {
          addNotification({ title: '行动项已确认创建', message: '已只读核实并刷新行动项列表', type: 'success' });
          return true;
        }
      } catch {
        if (!isCurrentActionCreateRecovery(marker)) return false;
        // Keep the request marker and write lock; the user can retry this GET-only refresh.
      }
      if (!isCurrentActionCreateRecovery(marker)) return false;
      setActionCreateRecoveryState('created');
      return false;
    } catch (error) {
      if (!isCurrentActionCreateRecovery(marker)) return false;
      const status = Number((error as { status?: number } | null)?.status || 0);
      setActionCreateRecoveryState(status === 401 || status === 403 ? 'forbidden' : 'unknown');
      return false;
    }
  }, [addNotification, applyDetail, clearActionCreateMarker, isCurrentActionCreateRecovery]);

  const refreshConfirmedActionCreate = useCallback(async (marker: PendingRetroActionCreate) => {
    if (!isCurrentActionCreateRecovery(marker)) return;
    try {
      const refreshed = await getRetrospectiveDetailForRecovery(marker.retroId);
      if (!isCurrentActionCreateRecovery(marker)) return;
      applyDetail(refreshed);
      if (clearActionCreateMarker(marker)) {
        addNotification({ title: '行动项已确认创建', message: '已只读刷新行动项列表', type: 'success' });
      }
    } catch {
      if (!isCurrentActionCreateRecovery(marker)) return;
      setActionCreateRecoveryState('created');
      addNotification({ title: '行动项已创建', message: '列表刷新失败；仍保留恢复标记，可再次只读刷新。', type: 'warning' });
    }
  }, [addNotification, applyDetail, clearActionCreateMarker, isCurrentActionCreateRecovery]);

  useEffect(() => {
    setPendingActionCreate(null);
    setActionCreateRecoveryState(null);
    if (!Number.isInteger(actorId) || actorId <= 0 || !Number.isInteger(retroId) || retroId <= 0) return;
    try {
      const raw = window.sessionStorage.getItem(retroActionCreateStorageKey(actorId, retroId));
      if (!raw) return;
      const marker = parsePendingRetroActionCreate(raw, actorId, retroId);
      if (!marker) {
        setActionCreateRecoveryState('storage_error');
        return;
      }
      setPendingActionCreate(marker);
      setActionCreateRecoveryState('needs_check');
    } catch {
      setActionCreateRecoveryState('storage_error');
    }
  }, [actorId, retroId]);

  useEffect(() => {
    if (!pendingActionCreate || actionCreateRecoveryState !== 'needs_check'
      || detail?.retrospective.id !== pendingActionCreate.retroId) return;
    void verifyPendingActionCreate(pendingActionCreate);
  }, [actionCreateRecoveryState, detail?.retrospective.id, pendingActionCreate, verifyPendingActionCreate]);

  const handleCreateAction = useCallback(async (payload: CreateRetroActionPayload) => {
    if (!detail || pendingActionCreate || actionCreateRecoveryState === 'storage_error' || !beginMutation()) return false;
    if (!Number.isInteger(actorId) || actorId <= 0) {
      endMutation();
      addNotification({ title: '无法创建行动项', message: '当前登录状态无法确认，请重新登录后再试。', type: 'error' });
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
    const marker: PendingRetroActionCreate = {
      actorId,
      retroId: detail.retrospective.id,
      requestId,
      payload: {
        title: payload.title,
        descriptionMd: payload.descriptionMd || '',
        ownerId: payload.ownerId ?? null,
        dueDate: payload.dueDate ?? null,
      },
    };
    let markerWrite: 'written' | 'cleared' | 'other' | 'unavailable';
    try {
      markerWrite = writeRecoveryMarkerAndReadBack(
        window.sessionStorage,
        retroActionCreateStorageKey(actorId, marker.retroId),
        marker,
      );
    } catch {
      markerWrite = 'unavailable';
    }
    if (markerWrite !== 'written') {
      endMutation();
      if (markerWrite === 'other') {
        setPendingActionCreate(marker);
        setActionCreateRecoveryState('storage_error');
      } else {
        setActionCreateRecoveryState(null);
      }
      addNotification({
        title: '无法安全提交',
        message: markerWrite === 'unavailable'
          ? '浏览器无法保存本次恢复标记，行动项未提交。'
          : '恢复记录写入后未能通过校验，行动项未提交。',
        type: 'error',
      });
      return false;
    }
    setPendingActionCreate(marker);
    setActionCreateRecoveryState('posting');
    try {
      const created = await createRetroAction(marker.retroId, marker.payload, marker.requestId);
      if (!isCurrentActionCreateRecovery(marker)) return false;
      applyDetail(created);
      clearActionCreateMarker(marker);
      addNotification({ title: '行动项已创建', message: '行动项列表已刷新', type: 'success' });
      return true;
    } catch (error) {
      if (!isCurrentActionCreateRecovery(marker)) return false;
      const recovered = await verifyPendingActionCreate(marker);
      if (!isCurrentActionCreateRecovery(marker)) return false;
      if (!recovered) {
        addNotification({
          title: '创建结果待核实',
          message: `${toFriendlyRetroError(error)} 表单已锁定；请先核实结果，只有确认“未创建”后才能重试。`,
          type: 'warning',
        });
      }
      return recovered;
    } finally {
      endMutation();
    }
  }, [actionCreateRecoveryState, actorId, addNotification, applyDetail, beginMutation, clearActionCreateMarker, detail, endMutation, isCurrentActionCreateRecovery, pendingActionCreate, verifyPendingActionCreate]);

  const handleVerifyPendingActionCreate = useCallback(async () => {
    if (!pendingActionCreate || actionCreateRecoveryState === 'checking' || actionCreateRecoveryState === 'posting') return;
    await verifyPendingActionCreate(pendingActionCreate);
  }, [actionCreateRecoveryState, pendingActionCreate, verifyPendingActionCreate]);

  const handleRetryPendingActionCreate = useCallback(async () => {
    const marker = pendingActionCreate;
    if (!marker || !isCurrentActionCreateRecovery(marker) || actionCreateRecoveryState !== 'not_found' || !beginMutation()) return;
    setActionCreateRecoveryState('posting');
    try {
      const created = await createRetroAction(marker.retroId, marker.payload, marker.requestId);
      if (!isCurrentActionCreateRecovery(marker)) return;
      applyDetail(created);
      if (clearActionCreateMarker(marker)) setActionCreateDraftResetSequence((sequence) => sequence + 1);
      addNotification({ title: '行动项已创建', message: '已使用原请求编号重试并刷新列表', type: 'success' });
    } catch (error) {
      if (!isCurrentActionCreateRecovery(marker)) return;
      addNotification({
        title: '重试结果待核实',
        message: `${toFriendlyRetroError(error)} 表单继续锁定，请再次只读核实。`,
        type: 'warning',
      });
      await verifyPendingActionCreate(marker);
    } finally {
      endMutation();
    }
  }, [actionCreateRecoveryState, addNotification, applyDetail, beginMutation, clearActionCreateMarker, endMutation, isCurrentActionCreateRecovery, pendingActionCreate, verifyPendingActionCreate]);

  const handleRefreshConfirmedActionCreate = useCallback(async () => {
    if (!pendingActionCreate || actionCreateRecoveryState !== 'created') return;
    await refreshConfirmedActionCreate(pendingActionCreate);
  }, [actionCreateRecoveryState, pendingActionCreate, refreshConfirmedActionCreate]);

  return {
    pendingActionCreate,
    actionCreateRecoveryState,
    actionCreateDraftResetSequence,
    handleCreateAction,
    handleVerifyPendingActionCreate,
    handleRetryPendingActionCreate,
    handleRefreshConfirmedActionCreate,
  };
}
