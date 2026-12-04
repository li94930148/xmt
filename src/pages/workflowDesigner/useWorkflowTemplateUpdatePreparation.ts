import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  createWorkflowTemplateRequestId,
  type WorkflowTemplateCreatePayload,
} from '../workflowTemplateCreateRecovery';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  isWorkflowTemplateUpdatePayload,
  WORKFLOW_TEMPLATE_UPDATE_RECOVERY_VERSION,
  type WorkflowTemplateUpdatePayload,
  type WorkflowTemplateUpdateRecovery,
} from '../workflowTemplateUpdateRecovery';
import type { WorkflowTemplate } from './useWorkflowTemplateData';

type Notification = { title: string; message: string; type: 'success' | 'error' };

export interface WorkflowTemplateUpdatePreparationOptions {
  currentUserId: number | null;
  editingTemplate: WorkflowTemplate | null;
  formData: WorkflowTemplateCreatePayload;
  isCurrentActor: (actorId: number) => boolean;
  canStart: () => boolean;
  invalidNodeReason: () => string | null;
  update: (recovery: WorkflowTemplateUpdateRecovery) => Promise<unknown>;
  addNotification: (notification: Notification) => void;
  dependencies?: {
    createRequestId?: () => string;
    createBaseFingerprint?: (payload: WorkflowTemplateUpdatePayload) => Promise<string>;
    createRequestFingerprint?: (payload: WorkflowTemplateUpdatePayload, baseFingerprint: string) => Promise<string>;
  };
}

type UpdatePreparationTicket = { actorId: number; generation: number };

export function useWorkflowTemplateUpdatePreparation(options: WorkflowTemplateUpdatePreparationOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const activeActorRef = useRef(options.currentUserId);
  const generationRef = useRef(0);
  const activeTicketRef = useRef<UpdatePreparationTicket | null>(null);
  const [preparing, setPreparing] = useState(false);

  useLayoutEffect(() => {
    if (activeActorRef.current === options.currentUserId) return;
    activeActorRef.current = options.currentUserId;
    generationRef.current += 1;
    activeTicketRef.current = null;
    setPreparing(false);
  }, [options.currentUserId]);

  const isCurrentTicket = useCallback((ticket: UpdatePreparationTicket) => (
    activeTicketRef.current === ticket
      && generationRef.current === ticket.generation
      && activeActorRef.current === ticket.actorId
      && optionsRef.current.currentUserId === ticket.actorId
      && optionsRef.current.isCurrentActor(ticket.actorId)
  ), []);

  const prepare = useCallback(async () => {
    const current = optionsRef.current;
    const template = current.editingTemplate;
    const actorId = current.currentUserId;
    if (!template || activeTicketRef.current || activeActorRef.current !== actorId || !current.canStart()) return;

    const invalidNodeReason = current.invalidNodeReason();
    if (invalidNodeReason) {
      current.addNotification({ title: '流程配置不可保存', message: invalidNodeReason, type: 'error' });
      return;
    }
    if (!actorId) {
      current.addNotification({ title: '无法安全更新', message: '当前登录账号尚未确认，请刷新后重试。', type: 'error' });
      return;
    }

    const ticket: UpdatePreparationTicket = { actorId, generation: ++generationRef.current };
    activeTicketRef.current = ticket;
    setPreparing(true);

    try {
      const dependencies = optionsRef.current.dependencies;
      let requestId: string;
      try {
        requestId = (dependencies?.createRequestId ?? createWorkflowTemplateRequestId)();
      } catch {
        optionsRef.current.addNotification({ title: '无法安全更新', message: '当前浏览器无法生成安全请求编号，尚未提交更新操作。', type: 'error' });
        return;
      }

      const payload: WorkflowTemplateUpdatePayload = {
        name: current.formData.name,
        description: current.formData.description,
        nodes: current.formData.nodes.map((node) => ({ ...node })),
      };
      const basePayload: WorkflowTemplateUpdatePayload = {
        name: template.name,
        description: template.description || '',
        nodes: (template.nodes || []).map((node) => ({ ...node, is_required: Boolean(node.is_required) })),
      };
      const baseFingerprint = template.base_fingerprint;
      if (!isWorkflowTemplateUpdatePayload(basePayload) || !baseFingerprint || !/^[0-9a-f]{64}$/i.test(baseFingerprint)) {
        optionsRef.current.addNotification({ title: '无法安全更新', message: '未能读取原模板的完整内容，尚未提交更新操作。请重新读取模板详情。', type: 'error' });
        return;
      }

      try {
        const createBaseFingerprint = dependencies?.createBaseFingerprint
          ?? ((value: WorkflowTemplateUpdatePayload) => createWorkflowTemplateUpdateFingerprint(value, window.crypto));
        const createRequestFingerprint = dependencies?.createRequestFingerprint
          ?? ((value: WorkflowTemplateUpdatePayload, base: string) => createWorkflowTemplateUpdateRequestFingerprint(value, base, window.crypto));
        const [localBaseFingerprint, requestFingerprint] = await Promise.all([
          createBaseFingerprint(basePayload),
          createRequestFingerprint(payload, baseFingerprint),
        ]);
        if (!isCurrentTicket(ticket)) return;
        if (localBaseFingerprint !== baseFingerprint) {
          optionsRef.current.addNotification({ title: '无法安全更新', message: '原模板内容与服务端快照指纹不一致，尚未提交更新操作。请重新读取模板详情。', type: 'error' });
          return;
        }

        const recovery: WorkflowTemplateUpdateRecovery = {
          version: WORKFLOW_TEMPLATE_UPDATE_RECOVERY_VERSION,
          actorId,
          templateId: template.id,
          requestId,
          requestFingerprint,
          baseFingerprint,
          payload,
          basePayload,
          rejected: false,
        };
        await optionsRef.current.update(recovery);
      } catch {
        if (isCurrentTicket(ticket)) {
          optionsRef.current.addNotification({ title: '无法安全更新', message: '当前浏览器无法安全核实更新内容，尚未提交更新操作。', type: 'error' });
        }
      }
    } finally {
      if (isCurrentTicket(ticket)) {
        activeTicketRef.current = null;
        setPreparing(false);
      }
    }
  }, [isCurrentTicket]);

  return { preparing, prepare };
}
