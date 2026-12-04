import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  WorkflowTemplateRefreshFailure,
  WorkflowTemplateUpdateRecoveryNoticeState,
} from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  sameWorkflowTemplateUpdateRecovery,
  type WorkflowTemplateUpdateRecovery,
} from '../workflowTemplateUpdateRecovery';
import type { WorkflowTemplateCreatePayload, WorkflowTemplateCreateRecovery } from '../workflowTemplateCreateRecovery';
import type { WorkflowTemplate, WorkflowTemplateDetail } from './useWorkflowTemplateData';
import { unwrapApiResponse } from '../../api/response';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

type Props = {
  currentUserId: number | null;
  token: string | null;
  pendingRecovery: WorkflowTemplateUpdateRecovery | null;
  pendingRecoveryRef: MutableRefObject<WorkflowTemplateUpdateRecovery | null>;
  updateRecoveryState: WorkflowTemplateUpdateRecoveryNoticeState;
  recoveryNotice: string | null;
  pendingCreateRecovery: WorkflowTemplateCreateRecovery | null;
  isCurrentRecovery: (recovery: WorkflowTemplateUpdateRecovery) => boolean;
  isCurrentActor: (actorId: number) => boolean;
  markRejected: (recovery: WorkflowTemplateUpdateRecovery) => WorkflowTemplateUpdateRecovery | null;
  removeRecovery: (recovery: WorkflowTemplateUpdateRecovery) => boolean;
  setPendingRecovery: Dispatch<SetStateAction<WorkflowTemplateUpdateRecovery | null>>;
  setRecoveryState: Dispatch<SetStateAction<WorkflowTemplateUpdateRecoveryNoticeState>>;
  setRecoveryInvalid: Dispatch<SetStateAction<boolean>>;
  setRecoveryNotice: Dispatch<SetStateAction<string | null>>;
  setEditingTemplate: Dispatch<SetStateAction<WorkflowTemplate | null>>;
  setFormData: Dispatch<SetStateAction<WorkflowTemplateCreatePayload>>;
  setShowCreateForm: Dispatch<SetStateAction<boolean>>;
  restoreCreate: (payload: WorkflowTemplateCreatePayload | null, invalid: boolean) => void;
  fetchTemplateDetail: (templateId: number, token?: string, cache?: RequestCache) => Promise<WorkflowTemplateDetail | null>;
  fetchTemplates: () => Promise<boolean>;
  setConfirmedTemplateRefreshFailure: Dispatch<SetStateAction<WorkflowTemplateRefreshFailure>>;
  addNotification: (notification: Notification) => void;
};

export function workflowTemplateUpdateRecoveryPlaceholder(recovery: WorkflowTemplateUpdateRecovery): WorkflowTemplate {
  return {
    id: recovery.templateId,
    name: recovery.basePayload.name,
    description: recovery.basePayload.description,
    is_default: false,
    node_count: recovery.basePayload.nodes.length,
    topic_count: 0,
    creator_name: '',
    base_fingerprint: recovery.baseFingerprint,
    nodes: recovery.basePayload.nodes,
  };
}

function workflowTemplateDetailPayload(detail: WorkflowTemplateDetail): WorkflowTemplateCreatePayload {
  return {
    name: detail.name,
    description: detail.description || '',
    nodes: detail.nodes.map((node) => ({ ...node, is_required: Boolean(node.is_required) })),
  };
}

export function useWorkflowTemplateUpdateRecovery({
  currentUserId,
  token,
  pendingRecovery,
  pendingRecoveryRef,
  updateRecoveryState,
  recoveryNotice,
  pendingCreateRecovery,
  isCurrentRecovery,
  isCurrentActor,
  markRejected,
  removeRecovery,
  setPendingRecovery,
  setRecoveryState,
  setRecoveryInvalid,
  setRecoveryNotice,
  setEditingTemplate,
  setFormData,
  setShowCreateForm,
  restoreCreate,
  fetchTemplateDetail,
  fetchTemplates,
  setConfirmedTemplateRefreshFailure,
  addNotification,
}: Props) {
  const statusRequestRef = useRef<{ recovery: WorkflowTemplateUpdateRecovery; generation: number } | null>(null);
  const actorScopeRef = useRef(currentUserId);
  const actorScopeGenerationRef = useRef(0);

  useLayoutEffect(() => {
    if (actorScopeRef.current === currentUserId) return;
    actorScopeRef.current = currentUserId;
    actorScopeGenerationRef.current += 1;
    statusRequestRef.current = null;
  }, [currentUserId]);

  const releaseRejectedTemplateUpdate = (
    recovery: WorkflowTemplateUpdateRecovery,
    message: string,
    refreshCurrentTemplate = false,
  ) => {
    if (!isCurrentRecovery(recovery)) return;
    const rejectedRecovery = markRejected(recovery);
    const markerRemoved = rejectedRecovery ? removeRecovery(rejectedRecovery) : false;
    if (!markerRemoved) {
      pendingRecoveryRef.current = rejectedRecovery ?? recovery;
      setPendingRecovery(rejectedRecovery ?? recovery);
      setRecoveryState('rejected');
      setRecoveryNotice('服务器已明确拒绝本次更新，但恢复标记暂时无法安全清理；当前窗口保持锁定，仅可只读核实或重试清理。');
      addNotification({ title: '更新恢复仍锁定', message: '拒绝结果已收到，但本地恢复标记未能确认清理。为避免误写，当前账号的模板操作继续暂停。', type: 'warning' });
      return;
    }
    pendingRecoveryRef.current = null;
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryInvalid(false);
    setRecoveryNotice(null);
    if (refreshCurrentTemplate) {
      setEditingTemplate(null);
      setShowCreateForm(Boolean(pendingCreateRecovery));
      setFormData(pendingCreateRecovery?.payload ?? { name: '', description: '', nodes: [] });
      void fetchTemplates();
    }
    addNotification({ title: '更新请求已拒绝', message, type: 'error' });
  };

  const finishConfirmedTemplateUpdate = async (
    recovery: WorkflowTemplateUpdateRecovery,
    isCurrent: () => boolean,
    isCurrentActorScope: () => boolean,
  ): Promise<boolean> => {
    if (!isCurrent()) return false;
    const detail = await fetchTemplateDetail(recovery.templateId, token || '', 'no-store');
    if (!isCurrent()) return false;
    if (!detail) {
      setRecoveryState('unavailable');
      setRecoveryNotice('服务器已记录本次更新，但原模板详情暂时无法读取；当前窗口保持只读。可重新只读核实。');
      return false;
    }

    let contentStillMatches = false;
    try {
      const confirmedPayload = workflowTemplateDetailPayload(detail);
      const [confirmedFingerprint, expectedPayloadFingerprint] = await Promise.all([
        createWorkflowTemplateUpdateFingerprint(confirmedPayload, window.crypto),
        createWorkflowTemplateUpdateFingerprint(recovery.payload, window.crypto),
      ]);
      if (!isCurrent()) return false;
      if (confirmedFingerprint !== detail.base_fingerprint) {
        setRecoveryState('unavailable');
        setRecoveryNotice('原模板详情与服务端快照指纹不一致；为避免错误确认，当前窗口保持只读。可重新只读核实。');
        return false;
      }
      contentStillMatches = confirmedFingerprint === expectedPayloadFingerprint;
    } catch {
      if (isCurrent()) {
        setRecoveryState('unavailable');
        setRecoveryNotice('原模板详情已读取，但暂时无法安全比对内容；当前窗口保持只读。可重新只读核实。');
      }
      return false;
    }

    if (!isCurrent()) return false;
    const markerRemoved = removeRecovery(recovery);
    if (!markerRemoved) {
      setRecoveryState('confirmed');
      setRecoveryNotice(contentStillMatches
        ? '本次更新已只读核实成功，但恢复标记暂时无法清理；当前窗口保持锁定。可重试清理标记。'
        : '本次已保存，模板后续又变化，请重新读取后编辑。恢复标记暂时无法清理，当前窗口保持锁定。');
      return true;
    }
    pendingRecoveryRef.current = null;
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryInvalid(false);
    setRecoveryNotice(null);
    setEditingTemplate(null);
    setShowCreateForm(Boolean(pendingCreateRecovery));
    setFormData(pendingCreateRecovery?.payload ?? { name: '', description: '', nodes: [] });
    addNotification(contentStillMatches
      ? {
        title: '更新已核实',
        message: `审批流模板“${recovery.payload.name}”的服务端内容已核实，不会重复更新。`,
        type: 'success',
      }
      : {
        title: '模板已再次变化',
        message: '本次已保存，模板后续又变化，请重新读取后编辑。',
        type: 'warning',
      });
    const listRefreshed = await fetchTemplates();
    if (!listRefreshed && isCurrentActorScope()) {
      setConfirmedTemplateRefreshFailure({ action: '更新', name: recovery.payload.name });
    }
    return true;
  };

  const verifyTemplateUpdateStatus = async (
    recovery: WorkflowTemplateUpdateRecovery,
  ): Promise<'updated' | 'not_found' | 'unavailable' | 'conflict'> => {
    if (!isCurrentRecovery(recovery)) return 'unavailable';
    if (statusRequestRef.current
      && statusRequestRef.current.generation === actorScopeGenerationRef.current
      && sameWorkflowTemplateUpdateRecovery(statusRequestRef.current.recovery, recovery)) return 'unavailable';
    const requestGeneration = actorScopeGenerationRef.current;
    const isCurrentActorScope = () => actorScopeGenerationRef.current === requestGeneration
      && isCurrentActor(recovery.actorId);
    const isCurrent = () => isCurrentActorScope() && isCurrentRecovery(recovery);
    const rejectedRequest = recovery.rejected || updateRecoveryState === 'rejected';
    const request = { recovery, generation: requestGeneration };
    statusRequestRef.current = request;
    setRecoveryState(rejectedRequest ? 'rejected' : 'checking');
    setRecoveryNotice(null);
    try {
      const [localRequestFingerprint, localBaseFingerprint] = await Promise.all([
        createWorkflowTemplateUpdateRequestFingerprint(recovery.payload, recovery.baseFingerprint, window.crypto),
        createWorkflowTemplateUpdateFingerprint(recovery.basePayload, window.crypto),
      ]);
      if (!isCurrent()) return 'unavailable';
      if (localRequestFingerprint !== recovery.requestFingerprint || localBaseFingerprint !== recovery.baseFingerprint) {
        setRecoveryInvalid(true);
        setRecoveryState('unavailable');
        setRecoveryNotice('保存的更新内容或原模板快照与原请求指纹不一致；为避免误写，恢复记录保持锁定。');
        return 'unavailable';
      }

      const query = new URLSearchParams({ fingerprint: recovery.requestFingerprint });
      const response = await fetch(
        `/api/workflow-templates/${recovery.templateId}/update-requests/${encodeURIComponent(recovery.requestId)}?${query.toString()}`,
        {
          headers: { Authorization: `Bearer ${token || ''}` },
          cache: 'no-store',
        },
      );
      if (!isCurrent()) return 'unavailable';
      if (response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const data = unwrapApiResponse<unknown>(payload, '审批流模板更新状态读取结果无效');
        if (!isCurrent()) return 'unavailable';
        if (!data || typeof data !== 'object') throw new Error('Workflow template update status response was invalid');
        const status = data as Record<string, unknown>;
        if (status.state === 'not_found') {
          if (rejectedRequest) {
            setRecoveryState('rejected');
            setRecoveryNotice('服务器未找到更新记录；该请求曾被明确拒绝，因此不会重试。可继续只读核实，或清理已拒绝的恢复标记。');
            return 'not_found';
          }
          const currentDetail = await fetchTemplateDetail(recovery.templateId, token || '', 'no-store');
          if (!isCurrent()) return 'unavailable';
          if (!currentDetail) {
            setRecoveryState('unavailable');
            setRecoveryNotice('服务器未找到更新记录，但原模板当前状态暂时无法读取；恢复记录保持锁定。可重新只读核实。');
            return 'unavailable';
          }
          const currentPayload = workflowTemplateDetailPayload(currentDetail);
          const currentFingerprint = await createWorkflowTemplateUpdateFingerprint(currentPayload, window.crypto);
          if (!isCurrent()) return 'unavailable';
          if (currentFingerprint !== currentDetail.base_fingerprint) {
            setRecoveryState('unavailable');
            setRecoveryNotice('原模板详情与服务端快照指纹不一致；恢复记录保持锁定，尚未提供重试。');
            return 'unavailable';
          }
          if (currentDetail.base_fingerprint !== recovery.baseFingerprint) {
            releaseRejectedTemplateUpdate(
              recovery,
              '服务器未找到这次更新记录，但原模板已被其他人修改；恢复标记已安全释放。请重新读取模板后再编辑。',
              true,
            );
            return 'conflict';
          }
          setRecoveryState('not_found');
          setRecoveryNotice('服务器暂未找到这次更新记录。原内容与请求编号已保留；只有点击“使用同一请求编号安全重试”才会再次提交。');
          setEditingTemplate(workflowTemplateUpdateRecoveryPlaceholder(recovery));
          setFormData(recovery.payload);
          return 'not_found';
        }
        if (status.state !== 'updated' || Number(status.templateId) !== recovery.templateId) {
          throw new Error('Workflow template update status response was invalid');
        }
        const finished = await finishConfirmedTemplateUpdate(recovery, isCurrent, isCurrentActorScope);
        return finished ? 'updated' : 'unavailable';
      }
      if (response.status === 409) {
        const data = await response.json().catch(() => null) as { message?: unknown } | null;
        if (isCurrent()) {
          setRecoveryState('conflict');
          setRecoveryNotice(typeof data?.message === 'string'
            ? `${data.message}为避免覆盖或重复写入，恢复记录保持锁定；仅可只读核实。`
            : '服务端记录显示同一编号存在范围或内容冲突；恢复记录保持锁定，仅可只读核实。');
        }
        return 'conflict';
      }
      setRecoveryState('unavailable');
      setRecoveryNotice('暂时无法只读核实上次更新结果；恢复记录已保留，当前窗口保持只读。');
      return 'unavailable';
    } catch {
      if (isCurrent()) {
        setRecoveryState('unavailable');
        setRecoveryNotice('暂时无法只读核实上次更新结果；恢复记录已保留，当前窗口保持只读。');
      }
      return 'unavailable';
    } finally {
      if (statusRequestRef.current === request) {
        statusRequestRef.current = null;
      }
    }
  };

  const verifyRef = useRef(verifyTemplateUpdateStatus);
  verifyRef.current = verifyTemplateUpdateStatus;

  useEffect(() => {
    if (!pendingRecovery || updateRecoveryState !== 'checking') return;
    void verifyRef.current(pendingRecovery);
  }, [pendingRecovery, updateRecoveryState]);

  const isVerifyingRecovery = (recovery: WorkflowTemplateUpdateRecovery | null) => Boolean(
    recovery
    && statusRequestRef.current?.generation === actorScopeGenerationRef.current
    && sameWorkflowTemplateUpdateRecovery(statusRequestRef.current.recovery, recovery),
  );

  const clearRecoveryMarker = () => {
    const recovery = pendingRecovery;
    if (!recovery
      || (updateRecoveryState !== 'rejected' && updateRecoveryState !== 'confirmed')
      || !isCurrentRecovery(recovery)) return false;

    const wasConfirmed = updateRecoveryState === 'confirmed';
    if (!removeRecovery(recovery)) {
      setRecoveryNotice('恢复标记仍无法确认清理；当前窗口继续锁定。可重新尝试清理，或继续只读核实。');
      return false;
    }

    pendingRecoveryRef.current = null;
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryInvalid(false);
    setRecoveryNotice(null);
    restoreCreate(pendingCreateRecovery?.payload ?? null, false);
    if (wasConfirmed) {
      const changedAgain = Boolean(recoveryNotice?.includes('模板后续又变化'));
      addNotification({
        title: changedAgain ? '模板已再次变化' : '更新已核实',
        message: recoveryNotice || `审批流模板“${recovery.payload.name}”已确认保存。`,
        type: changedAgain ? 'warning' : 'success',
      });
    }
    void fetchTemplates();
    return true;
  };

  return { releaseRejectedTemplateUpdate, verifyTemplateUpdateStatus, isVerifyingRecovery, clearRecoveryMarker };
}
