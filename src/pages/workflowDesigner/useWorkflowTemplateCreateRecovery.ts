import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { WorkflowTemplateCreateRecoveryNoticeState } from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import {
  createWorkflowTemplateRequestFingerprint,
  type WorkflowTemplateCreateRecovery,
} from '../workflowTemplateCreateRecovery';
import { unwrapApiResponse } from '../../api/response';

type Props = {
  currentUserId: number | null;
  token: string | null;
  pendingRecovery: WorkflowTemplateCreateRecovery | null;
  recoveryState: WorkflowTemplateCreateRecoveryNoticeState;
  isCurrentRecovery: (recovery: WorkflowTemplateCreateRecovery) => boolean;
  isCurrentActor: (actorId: number) => boolean;
  setRecoveryState: Dispatch<SetStateAction<WorkflowTemplateCreateRecoveryNoticeState>>;
  finishConfirmed: (
    recovery: WorkflowTemplateCreateRecovery,
    replayed: boolean,
    isCurrentScope: () => boolean,
  ) => Promise<void>;
  finishDeleted: (
    recovery: WorkflowTemplateCreateRecovery,
    isCurrentScope: () => boolean,
  ) => Promise<void>;
};

type StatusRequest = { recovery: WorkflowTemplateCreateRecovery; generation: number };

function sameRequest(left: StatusRequest | null, recovery: WorkflowTemplateCreateRecovery) {
  return Boolean(left
    && left.recovery.actorId === recovery.actorId
    && left.recovery.requestId === recovery.requestId);
}

export function useWorkflowTemplateCreateRecovery({
  currentUserId,
  token,
  pendingRecovery,
  recoveryState,
  isCurrentRecovery,
  isCurrentActor,
  setRecoveryState,
  finishConfirmed,
  finishDeleted,
}: Props) {
  const statusRequestRef = useRef<StatusRequest | null>(null);
  const actorScopeRef = useRef(currentUserId);
  const actorScopeGenerationRef = useRef(0);

  useLayoutEffect(() => {
    if (actorScopeRef.current === currentUserId) return;
    actorScopeRef.current = currentUserId;
    actorScopeGenerationRef.current += 1;
    statusRequestRef.current = null;
  }, [currentUserId]);

  const isCurrentScope = (recovery: WorkflowTemplateCreateRecovery, generation: number) => (
    actorScopeGenerationRef.current === generation && isCurrentActor(recovery.actorId)
  );

  const isCurrentRequest = (recovery: WorkflowTemplateCreateRecovery, generation: number) => (
    isCurrentScope(recovery, generation) && isCurrentRecovery(recovery)
  );

  const verifyTemplateCreateStatus = async (
    recovery: WorkflowTemplateCreateRecovery,
    conflictOnMissing = false,
  ): Promise<'created' | 'deleted' | 'not_found' | 'conflict' | 'unavailable'> => {
    if (!isCurrentRecovery(recovery)) return 'unavailable';
    if (statusRequestRef.current?.generation === actorScopeGenerationRef.current
      && sameRequest(statusRequestRef.current, recovery)) return 'unavailable';
    const generation = actorScopeGenerationRef.current;
    const isCurrentActorScope = () => isCurrentScope(recovery, generation);
    const isCurrent = () => isCurrentRequest(recovery, generation);
    const request: StatusRequest = { recovery, generation };
    statusRequestRef.current = request;
    setRecoveryState('checking');
    try {
      const fingerprint = await createWorkflowTemplateRequestFingerprint(recovery.payload);
      if (!isCurrent()) return 'unavailable';
      const query = new URLSearchParams({ fingerprint });
      const response = await fetch(
        `/api/workflow-templates/create-requests/${encodeURIComponent(recovery.requestId)}?${query.toString()}`,
        {
          headers: { Authorization: `Bearer ${token || ''}` },
          cache: 'no-store',
        },
      );
      if (!isCurrent()) return 'unavailable';
      if (response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        if (!isCurrent()) return 'unavailable';
        const data = unwrapApiResponse<unknown>(payload, '审批流模板创建状态读取结果无效');
        const templateId = data && typeof data === 'object' ? Number((data as Record<string, unknown>).templateId) : NaN;
        if (!Number.isSafeInteger(templateId) || templateId <= 0) throw new Error('Workflow template create status response was invalid');
        await finishConfirmed(recovery, true, isCurrentActorScope);
        return isCurrentActorScope() ? 'created' : 'unavailable';
      }
      if (response.status === 410) {
        await finishDeleted(recovery, isCurrentActorScope);
        return isCurrentActorScope() ? 'deleted' : 'unavailable';
      }
      if (response.status === 404) {
        if (isCurrent()) setRecoveryState(conflictOnMissing ? 'conflict' : 'not_found');
        return conflictOnMissing ? 'conflict' : 'not_found';
      }
      if (response.status === 409) {
        if (isCurrent()) setRecoveryState('conflict');
        return 'conflict';
      }
      if (isCurrent()) setRecoveryState('unavailable');
      return 'unavailable';
    } catch {
      if (isCurrent()) setRecoveryState('unavailable');
      return 'unavailable';
    } finally {
      if (statusRequestRef.current === request) statusRequestRef.current = null;
    }
  };

  const verifyRef = useRef(verifyTemplateCreateStatus);
  verifyRef.current = verifyTemplateCreateStatus;

  useEffect(() => {
    if (!pendingRecovery || recoveryState !== 'checking') return;
    void verifyRef.current(pendingRecovery);
  }, [pendingRecovery, recoveryState]);

  const isVerifyingRecovery = (recovery: WorkflowTemplateCreateRecovery | null) => Boolean(
    recovery
    && statusRequestRef.current?.generation === actorScopeGenerationRef.current
    && sameRequest(statusRequestRef.current, recovery),
  );

  return { verifyTemplateCreateStatus, isVerifyingRecovery };
}
