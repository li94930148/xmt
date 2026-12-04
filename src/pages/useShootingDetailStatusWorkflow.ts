import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ContentEditorRuntimeHandle } from '../editor/contracts/contentEditorAdapter';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { getWorkflowStatusLabel } from '../platform/workflow-status-labels';
import type { Shooting as ShootingType } from '../types';
import { celebrateMilestone } from '../utils/confetti';
import {
  loadPendingShootingStatusVerification,
  persistPendingShootingStatusVerification,
  removeStoredShootingStatusVerification,
  ShootingRecoveryMarkerError,
  type PendingShootingStatusVerification,
} from './shootingDetailRecoveryStorage';

export interface ShootingDetailData extends ShootingType {
  production: {
    id: number;
    version: string;
    content: string;
    content_markdown: string;
    status: string;
    created_at?: string;
    version_timestamp?: string;
    operator_name: string;
  } | null;
  script_content?: string | null;
  published_archive_script_sync_pending?: boolean | null;
  can_sync_published_archive?: boolean;
}

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type ScopedPendingStatus = { scope: string; value: PendingShootingStatusVerification };
type WorkflowApi = typeof import('../api/workflow');
type Props = {
  actorId: number | undefined;
  recordId: string | undefined;
  shooting: ShootingDetailData | null;
  setShooting: Dispatch<SetStateAction<ShootingDetailData | null>>;
  runtimeHandleRef: MutableRefObject<ContentEditorRuntimeHandle | null>;
  hasPendingScriptSave: boolean;
  scriptSaveRecoveryReadBlocked: boolean;
  addNotification: (notification: Notification) => void;
  loadWorkflowApi: () => Promise<WorkflowApi>;
};

function isDefinitiveShootingStatusRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![404, 408, 425, 429].includes(status);
}

function statusScopeKey(actorId: number | undefined, shootingId: number | undefined) {
  return actorId && shootingId ? `${actorId}:${shootingId}` : null;
}

export function useShootingDetailStatusWorkflow({
  actorId,
  recordId,
  shooting,
  setShooting,
  runtimeHandleRef,
  hasPendingScriptSave,
  scriptSaveRecoveryReadBlocked,
  addNotification,
  loadWorkflowApi,
}: Props) {
  const actorIdRef = useRef(actorId);
  actorIdRef.current = actorId;
  const recordIdRef = useRef(recordId);
  recordIdRef.current = recordId;
  const [pendingStatusState, setPendingStatusState] = useState<ScopedPendingStatus | null>(null);
  const [blockedRecoveryScope, setBlockedRecoveryScope] = useState<string | null>(null);
  const [statusChangeScopes, setStatusChangeScopes] = useState<Set<string>>(() => new Set());
  const [statusVerificationScopes, setStatusVerificationScopes] = useState<Set<string>>(() => new Set());
  const statusChangesInFlightRef = useRef(new Set<string>());
  const statusVerificationsInFlightRef = useRef(new Set<string>());
  const scope = statusScopeKey(actorId, Number(recordId));
  const pendingStatusVerification = pendingStatusState?.scope === scope ? pendingStatusState.value : null;
  const statusRecoveryReadBlocked = blockedRecoveryScope === scope && Boolean(scope);
  const recoveryStorageReadBlocked = statusRecoveryReadBlocked || scriptSaveRecoveryReadBlocked;
  const statusChangePending = Boolean(scope && statusChangeScopes.has(scope));
  const statusVerificationLoading = Boolean(scope && statusVerificationScopes.has(scope));

  const setPendingForScope = useCallback((targetScope: string, value: PendingShootingStatusVerification | null) => {
    setPendingStatusState((current) => {
      if (!value) return current?.scope === targetScope ? null : current;
      return { scope: targetScope, value };
    });
  }, []);

  const isCurrentScope = useCallback((userId: number, shootingId: number) => (
    actorIdRef.current === userId && Number(recordIdRef.current) === shootingId
  ), []);

  const applyShootingStatusReadback = useCallback((pending: PendingShootingStatusVerification, updated: ShootingDetailData) => {
    const pendingScope = statusScopeKey(pending.userId, pending.id);
    if (!pendingScope || !isCurrentScope(pending.userId, pending.id)) return 'stale' as const;
    if (!updated || Number(updated.id) !== pending.id || typeof updated.status !== 'string') {
      throw new Error('服务器返回的成片记录与本次操作不一致');
    }
    setShooting(updated);

    if (updated.status === pending.targetStatus) {
      removeStoredShootingStatusVerification(pending);
      setPendingForScope(pendingScope, null);
      addNotification({
        title: '服务器已确认状态更新',
        message: `${pending.topicTitle}已更新为${getWorkflowStatusLabel('shooting', pending.targetStatus)}；没有重复提交。`,
        type: 'success',
      });
      if (pending.targetStatus === 'completed') celebrateMilestone();
      return 'applied' as const;
    }

    if (updated.status === pending.previousStatus) {
      const ready = { ...pending, status: 'ready' as const, readError: null };
      try { persistPendingShootingStatusVerification(ready); } catch { /* The original uncertain marker remains safe for reload recovery. */ }
      setPendingForScope(pendingScope, ready);
      addNotification({
        title: '状态尚未更新',
        message: '服务器仍是原状态。核实结果已显示在页面；如仍需更新，请在页面明确确认后重试。',
        type: 'warning',
      });
      return 'unchanged' as const;
    }

    removeStoredShootingStatusVerification(pending);
    setPendingForScope(pendingScope, null);
    addNotification({
      title: '服务器状态已变化',
      message: `服务器当前状态为“${getWorkflowStatusLabel('shooting', updated.status)}”，与本次请求前后均不同；已采用服务器状态，请勿重复操作。`,
      type: 'warning',
    });
    return 'changed' as const;
  }, [addNotification, isCurrentScope, setPendingForScope, setShooting]);

  const verifyPendingShootingStatus = useCallback(async (pending: PendingShootingStatusVerification) => {
    const pendingScope = statusScopeKey(pending.userId, pending.id);
    if (!pendingScope || !isCurrentScope(pending.userId, pending.id)
      || statusVerificationsInFlightRef.current.has(pendingScope)) return;
    statusVerificationsInFlightRef.current.add(pendingScope);
    setStatusVerificationScopes((current) => new Set(current).add(pendingScope));
    const checking = { ...pending, status: 'checking' as const, readError: null };
    setPendingForScope(pendingScope, checking);
    try {
      const api = await loadWorkflowApi();
      if (!isCurrentScope(pending.userId, pending.id)) return;
      const updated = await api.getShootingById(pending.id) as ShootingDetailData;
      if (!isCurrentScope(pending.userId, pending.id)) return;
      applyShootingStatusReadback(pending, updated);
    } catch (error) {
      if (!isCurrentScope(pending.userId, pending.id)) return;
      const uncertain = { ...pending, status: 'uncertain' as const, readError: getUserFacingErrorMessage(error, '状态暂时无法核实，请稍后重试。') };
      try { persistPendingShootingStatusVerification(uncertain); } catch { /* Keep the in-memory lock even if storage is unavailable. */ }
      setPendingForScope(pendingScope, uncertain);
      addNotification({
        title: '状态仍待核实',
        message: '只读查询暂不可用。页面已锁定相关写入；可以重新核实，期间不会自动重发状态更新。',
        type: 'warning',
      });
    } finally {
      statusVerificationsInFlightRef.current.delete(pendingScope);
      setStatusVerificationScopes((current) => {
        if (!current.has(pendingScope)) return current;
        const next = new Set(current);
        next.delete(pendingScope);
        return next;
      });
    }
  }, [addNotification, applyShootingStatusReadback, isCurrentScope, loadWorkflowApi, setPendingForScope]);

  const restoreStatusForLoadedDetail = useCallback((loaded: ShootingDetailData) => {
    const targetScope = statusScopeKey(actorId, loaded.id);
    if (!targetScope || !isCurrentScope(actorId!, loaded.id)) return;
    const recovery = loadPendingShootingStatusVerification(actorId, loaded.id);
    setBlockedRecoveryScope(recovery.kind === 'blocked' ? targetScope : null);
    if (recovery.kind === 'ready') {
      setPendingForScope(targetScope, recovery.value);
      applyShootingStatusReadback(recovery.value, loaded);
    } else {
      setPendingForScope(targetScope, null);
    }
  }, [actorId, applyShootingStatusReadback, isCurrentScope, setPendingForScope]);

  const restoreStatusAfterDetailFailure = useCallback((error: unknown, shootingId: number) => {
    const targetScope = statusScopeKey(actorId, shootingId);
    if (!targetScope || !isCurrentScope(actorId!, shootingId)) return false;
    const recovery = loadPendingShootingStatusVerification(actorId, shootingId);
    setBlockedRecoveryScope(recovery.kind === 'blocked' ? targetScope : null);
    if (recovery.kind !== 'ready') {
      setPendingForScope(targetScope, null);
      return recovery.kind === 'blocked';
    }
    setPendingForScope(targetScope, {
      ...recovery.value,
      status: 'uncertain',
      readError: getUserFacingErrorMessage(error, '详情暂时无法读取，请重新核实状态。'),
    });
    addNotification({ title: '状态仍待核实', message: '详情读取失败；状态更新未重发。请通过页面中的只读操作重新核实。', type: 'warning' });
    return true;
  }, [actorId, addNotification, isCurrentScope, setPendingForScope]);

  const handleStatusChange = useCallback(async (newStatus: string, explicitRetry = false) => {
    const record = shooting;
    const userId = actorId;
    if (!record || userId === undefined) return;
    const recordScope = statusScopeKey(userId, record.id);
    if (!recordScope || !isCurrentScope(userId, record.id) || statusChangesInFlightRef.current.has(recordScope)) return;
    if (recoveryStorageReadBlocked) {
      addNotification({ title: '未发送状态更新', message: '成片恢复记录暂时无法读取；请重新核对后再更新状态。', type: 'warning' });
      return;
    }
    if (hasPendingScriptSave) {
      addNotification({ title: '剧本版本结果待核实', message: '请先核实上次剧本版本保存结果，再更新成片状态。', type: 'warning' });
      return;
    }
    const knownPending = pendingStatusState?.scope === recordScope ? pendingStatusState.value : null;
    const retryingKnownUnchanged = explicitRetry
      && knownPending?.status === 'ready'
      && knownPending.targetStatus === newStatus
      && knownPending.previousStatus === record.status;
    if (knownPending && !retryingKnownUnchanged) return;

    statusChangesInFlightRef.current.add(recordScope);
    setStatusChangeScopes((current) => new Set(current).add(recordScope));
    const pending: PendingShootingStatusVerification = retryingKnownUnchanged && knownPending ? knownPending : {
      id: record.id,
      userId,
      requestId: crypto.randomUUID(),
      topicTitle: record.topic_title || `成片 ${record.id}`,
      previousStatus: record.status,
      targetStatus: newStatus,
      status: 'uncertain',
      readError: null,
    };

    try {
      try {
        const flushResult = await runtimeHandleRef.current?.flush({ timeoutMs: 8000 });
        if (!isCurrentScope(userId, record.id)) return;
        if (flushResult && flushResult.status !== 'synced') {
          throw new Error('剧本尚未保存完成；本次没有发送状态更新，请先处理剧本保存状态。');
        }
      } catch (error) {
        if (isCurrentScope(userId, record.id)) {
          addNotification({ title: '状态未更新', message: getUserFacingErrorMessage(error, '剧本尚未同步完成；本次没有发送状态更新，请稍后重试。'), type: 'warning' });
        }
        return;
      }
      try {
        persistPendingShootingStatusVerification({ ...pending, status: 'uncertain', readError: null });
      } catch (error) {
        if (isCurrentScope(userId, record.id)) {
          if (error instanceof ShootingRecoveryMarkerError && error.recoveryStateUnknown) setBlockedRecoveryScope(recordScope);
          addNotification({ title: '未发送状态更新', message: getUserFacingErrorMessage(error, '无法保存状态恢复信息；本次没有发送状态更新。'), type: 'error' });
        }
        return;
      }
      setPendingForScope(recordScope, { ...pending, status: 'uncertain', readError: null });
      const api = await loadWorkflowApi();
      if (!isCurrentScope(userId, record.id)) return;
      try {
        await api.updateShooting(record.id, {
          topic_id: record.topic_id,
          plan_date: record.plan_date || '',
          location: record.location || '',
          equipment: record.equipment || '',
          status: newStatus,
        });
      } catch (error) {
        if (!isCurrentScope(userId, record.id)) return;
        if (isDefinitiveShootingStatusRejection(error)) {
          removeStoredShootingStatusVerification(pending);
          setPendingForScope(recordScope, null);
          addNotification({ title: '状态更新未生效', message: getUserFacingErrorMessage(error, '成片状态更新失败，请检查后重试。'), type: 'error' });
          return;
        }
        addNotification({ title: '正在核实状态', message: '更新响应不确定，先只读查询服务器；不会自动重复提交。', type: 'warning' });
        await verifyPendingShootingStatus(pending);
        return;
      }

      removeStoredShootingStatusVerification(pending);
      setPendingForScope(recordScope, null);
      if (!isCurrentScope(userId, record.id)) {
        if (actorIdRef.current === userId) {
          addNotification({ title: '状态已更新', message: '服务端已确认更新；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
          if (newStatus === 'completed') celebrateMilestone();
        }
        return;
      }
      setShooting((current) => current?.id === record.id ? { ...current, status: newStatus } : current);

      try {
        const refreshedApi = await loadWorkflowApi();
        if (!isCurrentScope(userId, record.id)) {
          if (actorIdRef.current === userId) {
            addNotification({ title: '状态已更新', message: '服务端已确认更新；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
            if (newStatus === 'completed') celebrateMilestone();
          }
          return;
        }
        const updated = await refreshedApi.getShootingById(record.id) as ShootingDetailData;
        if (!isCurrentScope(userId, record.id)) {
          if (actorIdRef.current === userId) {
            addNotification({ title: '状态已更新', message: '服务端已确认更新；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
            if (newStatus === 'completed') celebrateMilestone();
          }
          return;
        }
        setShooting((current) => current?.id === record.id ? updated : current);
      } catch {
        if (!isCurrentScope(userId, record.id)) {
          if (actorIdRef.current === userId && newStatus === 'completed') celebrateMilestone();
          return;
        }
        const message = '服务端已确认更新，但页面刷新失败。请重新加载确认，不要重复操作。';
        if (newStatus === 'completed') {
          addNotification({ title: '制作已完成', message: `${message} 成片已自动流转到发布管理。`, type: 'warning' });
          celebrateMilestone();
        } else {
          addNotification({ title: '状态已更新', message, type: 'warning' });
        }
        return;
      }

      if (newStatus === 'completed') {
        addNotification({ title: '制作完成', message: '成片制作已完成，自动流转到发布管理', type: 'success' });
        celebrateMilestone();
      } else {
        addNotification({ title: '状态更新', message: '状态已更新', type: 'success' });
      }
    } finally {
      statusChangesInFlightRef.current.delete(recordScope);
      setStatusChangeScopes((current) => {
        if (!current.has(recordScope)) return current;
        const next = new Set(current);
        next.delete(recordScope);
        return next;
      });
    }
  }, [actorId, addNotification, hasPendingScriptSave, isCurrentScope, loadWorkflowApi, pendingStatusState,
    recoveryStorageReadBlocked, runtimeHandleRef, setPendingForScope, setShooting, verifyPendingShootingStatus, shooting]);

  return {
    pendingStatusVerification,
    statusChangePending,
    statusRecoveryReadBlocked,
    statusVerificationLoading,
    recoveryStorageReadBlocked,
    applyShootingStatusReadback,
    handleStatusChange,
    restoreStatusAfterDetailFailure,
    restoreStatusForLoadedDetail,
    verifyPendingShootingStatus,
  };
}
