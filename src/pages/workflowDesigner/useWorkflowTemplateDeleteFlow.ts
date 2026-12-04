import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject, SetStateAction } from 'react';
import type {
  WorkflowTemplateDeleteRecoveryNoticeState,
  WorkflowTemplateRefreshFailure,
} from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import type { WorkflowTemplateDeleteRecovery } from '../workflowTemplateDeleteRecovery';
import type { WorkflowTemplate } from './useWorkflowTemplateData';

type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };

export interface WorkflowTemplateDeleteFlowOptions {
  actor: {
    currentUserId: number | null;
    token: string | null;
    isCurrentActor: (actorId: number) => boolean;
  };
  list: {
    removeTemplate: (templateId: number) => void;
    fetchTemplates: () => Promise<boolean>;
    setConfirmedRefreshFailure: (failure: WorkflowTemplateRefreshFailure) => void;
  };
  writeGate: {
    canDelete: () => boolean;
  };
  mutation: {
    inFlightRef: MutableRefObject<boolean>;
  };
  recovery: {
    pendingRef: MutableRefObject<WorkflowTemplateDeleteRecovery | null>;
    setPending: (recovery: WorkflowTemplateDeleteRecovery | null) => void;
    setState: (state: SetStateAction<WorkflowTemplateDeleteRecoveryNoticeState>) => void;
    setNotice: (notice: string | null) => void;
    isCurrent: (recovery: WorkflowTemplateDeleteRecovery) => boolean;
    persist: (recovery: WorkflowTemplateDeleteRecovery) => void;
    clear: (recovery: WorkflowTemplateDeleteRecovery) => boolean;
    verify: (recovery: WorkflowTemplateDeleteRecovery) => Promise<'deleted' | 'exists' | 'unavailable'>;
  };
  editor: {
    setDeleteTarget: (template: WorkflowTemplate | null) => void;
  };
  addNotification: (notice: Notice) => void;
}

type DeleteTicket = {
  actorId: number;
  generation: number;
  templateId: number;
};

export function useWorkflowTemplateDeleteFlow(options: WorkflowTemplateDeleteFlowOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const activeActorRef = useRef<number | null>(options.actor.currentUserId);
  const actorGenerationRef = useRef(0);
  const activeSubmissionRef = useRef<DeleteTicket | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isCurrentActorScope = useCallback((actorId: number, generation = actorGenerationRef.current) => (
    generation === actorGenerationRef.current
      && activeActorRef.current === actorId
      && optionsRef.current.actor.currentUserId === actorId
      && optionsRef.current.actor.isCurrentActor(actorId)
  ), []);

  const isCurrentTicket = useCallback((ticket: DeleteTicket, recovery: WorkflowTemplateDeleteRecovery) => (
    activeSubmissionRef.current === ticket
      && ticket.templateId === recovery.templateId
      && isCurrentActorScope(ticket.actorId, ticket.generation)
      && optionsRef.current.recovery.isCurrent(recovery)
  ), [isCurrentActorScope]);

  useLayoutEffect(() => {
    if (activeActorRef.current === options.actor.currentUserId) return;
    const staleSubmission = activeSubmissionRef.current;
    activeActorRef.current = options.actor.currentUserId;
    actorGenerationRef.current += 1;
    activeSubmissionRef.current = null;
    if (staleSubmission) optionsRef.current.mutation.inFlightRef.current = false;
    setDeleting(false);
  }, [options.actor.currentUserId]);

  const confirmDelete = useCallback(async (recovery: WorkflowTemplateDeleteRecovery) => {
    const current = optionsRef.current;
    const actorId = recovery.actorId;
    if (!isCurrentActorScope(actorId) || activeActorRef.current !== actorId) return;
    if (activeSubmissionRef.current || current.mutation.inFlightRef.current) return;
    if (!current.writeGate.canDelete()) return;

    try {
      current.recovery.persist(recovery);
    } catch {
      current.addNotification({
        title: '无法安全删除',
        message: '浏览器无法保存删除恢复记录，本次删除未提交。',
        type: 'error',
      });
      return;
    }

    const generation = actorGenerationRef.current;
    const ticket: DeleteTicket = { actorId, generation, templateId: recovery.templateId };
    activeSubmissionRef.current = ticket;
    current.mutation.inFlightRef.current = true;
    current.recovery.pendingRef.current = recovery;
    current.recovery.setPending(recovery);
    current.recovery.setState('submitting');
    current.recovery.setNotice(null);
    setDeleting(true);

    try {
      const response = await fetch(`/api/workflow-templates/${recovery.templateId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${optionsRef.current.actor.token || ''}` },
      });
      if (!isCurrentTicket(ticket, recovery)) return;

      if (response.ok) {
        if (!current.recovery.clear(recovery)) return;
        current.addNotification({ title: '删除成功', message: '审批流模板已删除', type: 'success' });
        current.list.removeTemplate(recovery.templateId);
        current.editor.setDeleteTarget(null);
        const refreshed = await current.list.fetchTemplates();
        if (!refreshed && isCurrentActorScope(actorId, generation)) {
          optionsRef.current.list.setConfirmedRefreshFailure({ action: '删除', name: recovery.name });
        }
        return;
      }

      const ambiguous = response.status >= 500 || response.status === 404
        || response.status === 408 || response.status === 429;
      if (ambiguous) {
        current.editor.setDeleteTarget(null);
        current.recovery.setState('checking');
        current.recovery.setNotice('删除响应未能明确确认结果；正在只读核实模板是否仍存在，不会再次提交删除。');
        await current.recovery.verify(recovery);
        return;
      }

      const data = await response.json().catch(() => null) as { message?: unknown } | null;
      if (!isCurrentTicket(ticket, recovery)) return;
      const message = typeof data?.message === 'string' ? data.message : '审批流模板未删除，请检查后重试。';
      if (current.recovery.clear(recovery)) {
        current.addNotification({ title: '删除失败', message, type: 'error' });
      }
    } catch {
      if (isCurrentTicket(ticket, recovery)) {
        current.editor.setDeleteTarget(null);
        current.recovery.setState('checking');
        current.recovery.setNotice('删除请求可能已到达服务器，但未收到确认；正在只读核实模板状态，不会自动重试。');
        await current.recovery.verify(recovery);
      }
    } finally {
      if (activeSubmissionRef.current === ticket && isCurrentActorScope(actorId, generation)) {
        activeSubmissionRef.current = null;
        optionsRef.current.mutation.inFlightRef.current = false;
        setDeleting(false);
      }
    }
  }, [isCurrentActorScope, isCurrentTicket]);

  return { deleting, confirmDelete };
}
