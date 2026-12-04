import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  WorkflowTemplateDeleteRecoveryNoticeState,
  WorkflowTemplateRefreshFailure,
} from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import {
  sameWorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecovery,
} from '../workflowTemplateDeleteRecovery';
import { isWorkflowTemplateDetail } from './useWorkflowTemplateData';
import type { WorkflowTemplate } from './useWorkflowTemplateData';

type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };

type Props = {
  currentUserId: number | null;
  token: string | null;
  pendingRecovery: WorkflowTemplateDeleteRecovery | null;
  pendingRecoveryRef: MutableRefObject<WorkflowTemplateDeleteRecovery | null>;
  recoveryState: WorkflowTemplateDeleteRecoveryNoticeState;
  isCurrentRecovery: (recovery: WorkflowTemplateDeleteRecovery) => boolean;
  isCurrentActor: (actorId: number) => boolean;
  removeRecovery: (recovery: WorkflowTemplateDeleteRecovery) => boolean;
  setPendingRecovery: Dispatch<SetStateAction<WorkflowTemplateDeleteRecovery | null>>;
  setRecoveryState: Dispatch<SetStateAction<WorkflowTemplateDeleteRecoveryNoticeState>>;
  setRecoveryInvalid: Dispatch<SetStateAction<boolean>>;
  setRecoveryNotice: Dispatch<SetStateAction<string | null>>;
  setDeleteTarget: Dispatch<SetStateAction<WorkflowTemplate | null>>;
  removeTemplateFromList: (templateId: number) => void;
  fetchTemplates: () => Promise<boolean>;
  setConfirmedTemplateRefreshFailure: Dispatch<SetStateAction<WorkflowTemplateRefreshFailure | null>>;
  addNotification: (notice: Notice) => void;
};

export function useWorkflowTemplateDeleteRecovery({
  currentUserId,
  token,
  pendingRecovery,
  pendingRecoveryRef,
  recoveryState,
  isCurrentRecovery,
  isCurrentActor,
  removeRecovery,
  setPendingRecovery,
  setRecoveryState,
  setRecoveryInvalid,
  setRecoveryNotice,
  setDeleteTarget,
  removeTemplateFromList,
  fetchTemplates,
  setConfirmedTemplateRefreshFailure,
  addNotification,
}: Props) {
  const statusRequestRef = useRef<{ recovery: WorkflowTemplateDeleteRecovery; generation: number } | null>(null);
  const actorScopeRef = useRef(currentUserId);
  const actorScopeGenerationRef = useRef(0);

  useLayoutEffect(() => {
    if (actorScopeRef.current === currentUserId) return;
    actorScopeRef.current = currentUserId;
    actorScopeGenerationRef.current += 1;
    statusRequestRef.current = null;
  }, [currentUserId]);

  const clearRecovery = useCallback((recovery: WorkflowTemplateDeleteRecovery) => {
    if (!isCurrentRecovery(recovery)) return false;
    if (!removeRecovery(recovery)) {
      setRecoveryState('unavailable');
      setRecoveryNotice('当前删除结果已读取，但本地恢复记录暂时无法清理。为避免重复操作，模板写入继续暂停；可重新只读核实。');
      return false;
    }
    pendingRecoveryRef.current = null;
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryInvalid(false);
    setRecoveryNotice(null);
    return true;
  }, [isCurrentRecovery, pendingRecoveryRef, removeRecovery, setPendingRecovery, setRecoveryInvalid, setRecoveryNotice, setRecoveryState]);

  const verifyTemplateDeleteStatus = useCallback(async (
    recovery: WorkflowTemplateDeleteRecovery,
  ): Promise<'deleted' | 'exists' | 'unavailable'> => {
    if (!isCurrentRecovery(recovery)
      || (statusRequestRef.current?.generation === actorScopeGenerationRef.current
        && sameWorkflowTemplateDeleteRecovery(statusRequestRef.current.recovery, recovery))) return 'unavailable';

    const requestActorScopeGeneration = actorScopeGenerationRef.current;
    const isCurrentActorScope = () => actorScopeGenerationRef.current === requestActorScopeGeneration
      && isCurrentActor(recovery.actorId);
    const isCurrentScope = () => isCurrentActorScope() && isCurrentRecovery(recovery);
    const request = { recovery, generation: requestActorScopeGeneration };
    statusRequestRef.current = request;
    setRecoveryState('checking');
    setRecoveryNotice(null);
    try {
      const response = await fetch(`/api/workflow-templates/${recovery.templateId}`, {
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Cache-Control': 'no-store',
        },
      });
      if (!isCurrentScope()) return 'unavailable';

      if (response.status === 404) {
        const markerCleared = clearRecovery(recovery);
        setDeleteTarget(null);
        removeTemplateFromList(recovery.templateId);
        if (!markerCleared) return 'unavailable';
        addNotification({
          title: '删除状态已核实',
          message: `审批流模板“${recovery.name}”已不存在；没有重复提交删除。`,
          type: 'success',
        });
        const listRefreshed = await fetchTemplates();
        if (!listRefreshed && isCurrentActorScope()) {
          setConfirmedTemplateRefreshFailure({ action: '删除', name: recovery.name });
        }
        return 'deleted';
      }

      if (response.ok) {
        const detail: unknown = await response.json().catch(() => null);
        if (!isCurrentScope()) return 'unavailable';
        if (!isWorkflowTemplateDetail(detail, recovery.templateId)) throw new Error('审批流模板详情读取结果无效');
        const markerCleared = clearRecovery(recovery);
        setDeleteTarget(null);
        if (!markerCleared) return 'unavailable';
        addNotification({
          title: '模板仍然存在',
          message: `审批流模板“${recovery.name}”仍在服务器上，本次删除未确认；如仍需删除，请重新确认操作。`,
          type: 'warning',
        });
        await fetchTemplates();
        return 'exists';
      }

      setRecoveryState('unavailable');
      setRecoveryNotice('暂时无法核实上次删除结果；恢复记录已保留，所有模板写入暂停。请重试只读核实，不要重复删除。');
      return 'unavailable';
    } catch {
      if (isCurrentScope()) {
        setRecoveryState('unavailable');
        setRecoveryNotice('暂时无法核实上次删除结果；恢复记录已保留，所有模板写入暂停。请重试只读核实，不要重复删除。');
      }
      return 'unavailable';
    } finally {
      if (statusRequestRef.current === request) statusRequestRef.current = null;
    }
  }, [addNotification, clearRecovery, fetchTemplates, isCurrentActor, isCurrentRecovery, removeTemplateFromList, setConfirmedTemplateRefreshFailure, setDeleteTarget, setRecoveryNotice, setRecoveryState, token]);

  const verifyRef = useRef(verifyTemplateDeleteStatus);
  verifyRef.current = verifyTemplateDeleteStatus;

  useEffect(() => {
    if (!pendingRecovery || recoveryState !== 'checking') return;
    void verifyRef.current(pendingRecovery);
  }, [pendingRecovery, recoveryState]);

  const isVerifyingRecovery = (recovery: WorkflowTemplateDeleteRecovery | null) => Boolean(
    recovery
    && statusRequestRef.current?.generation === actorScopeGenerationRef.current
    && sameWorkflowTemplateDeleteRecovery(statusRequestRef.current.recovery, recovery),
  );

  return { clearTemplateDeleteRecovery: clearRecovery, verifyTemplateDeleteStatus, isVerifyingRecovery };
}
