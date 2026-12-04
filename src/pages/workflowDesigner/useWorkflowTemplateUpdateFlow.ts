import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { WorkflowTemplateUpdateRecoveryNoticeState } from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  type WorkflowTemplateUpdateRecovery,
} from '../workflowTemplateUpdateRecovery';

type UpdateMode = 'update' | 'retry';
type UpdateStatus = 'updated' | 'not_found' | 'unavailable' | 'conflict';
type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

export interface WorkflowTemplateUpdateFlowOptions {
  actor: {
    currentUserId: number | null;
    token: string | null;
    isCurrentActor: (actorId: number) => boolean;
  };
  list: {
    readInFlightRef: MutableRefObject<Promise<boolean> | null>;
    isRefreshing: () => boolean;
  };
  writeGate: { canStart: (mode: UpdateMode) => boolean };
  mutation: { inFlightRef: MutableRefObject<boolean> };
  recovery: {
    pending: WorkflowTemplateUpdateRecovery | null;
    pendingRef: MutableRefObject<WorkflowTemplateUpdateRecovery | null>;
    state: WorkflowTemplateUpdateRecoveryNoticeState;
    isCurrent: (recovery: WorkflowTemplateUpdateRecovery) => boolean;
    setPending: (recovery: WorkflowTemplateUpdateRecovery | null) => void;
    setState: Dispatch<SetStateAction<WorkflowTemplateUpdateRecoveryNoticeState>>;
    setInvalid: Dispatch<SetStateAction<boolean>>;
    setNotice: Dispatch<SetStateAction<string | null>>;
    verify: (recovery: WorkflowTemplateUpdateRecovery) => Promise<UpdateStatus>;
    releaseRejected: (recovery: WorkflowTemplateUpdateRecovery, message: string, refreshCurrentTemplate?: boolean) => void;
  };
  storage: { persist: (recovery: WorkflowTemplateUpdateRecovery) => void };
  editor: { restoreForSubmission: (recovery: WorkflowTemplateUpdateRecovery) => void };
  addNotification: (notification: Notification) => void;
}

type SubmissionTicket = {
  actorId: number;
  generation: number;
  templateId: number;
  requestId: string;
};

export function useWorkflowTemplateUpdateFlow(options: WorkflowTemplateUpdateFlowOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [saving, setSaving] = useState(false);
  const activeActorRef = useRef(options.actor.currentUserId);
  const actorGenerationRef = useRef(0);
  const activeSubmissionRef = useRef<SubmissionTicket | null>(null);

  useLayoutEffect(() => {
    if (activeActorRef.current === options.actor.currentUserId) return;
    const staleSubmission = activeSubmissionRef.current;
    activeActorRef.current = options.actor.currentUserId;
    actorGenerationRef.current += 1;
    activeSubmissionRef.current = null;
    if (staleSubmission) optionsRef.current.mutation.inFlightRef.current = false;
    setSaving(false);
  }, [options.actor.currentUserId]);

  const isCurrentActorScope = useCallback((actorId: number, generation = actorGenerationRef.current) => {
    const current = optionsRef.current;
    return generation === actorGenerationRef.current
      && activeActorRef.current === actorId
      && current.actor.currentUserId === actorId
      && current.actor.isCurrentActor(actorId);
  }, []);

  const submit = useCallback(async (recovery: WorkflowTemplateUpdateRecovery, allowRetry: boolean) => {
    const current = optionsRef.current;
    const actorId = recovery.actorId;
    if (!isCurrentActorScope(actorId) || activeActorRef.current !== actorId) return;
    if (activeSubmissionRef.current || current.mutation.inFlightRef.current) return;
    if (allowRetry) {
      if (!current.recovery.isCurrent(recovery) || recovery.rejected || current.recovery.state !== 'not_found') return;
    } else if (current.recovery.pending || current.recovery.pendingRef.current) {
      return;
    }
    if (!current.writeGate.canStart(allowRetry ? 'retry' : 'update')) return;
    if (current.list.readInFlightRef.current || (allowRetry && current.list.isRefreshing())) return;

    let requestFingerprint: string;
    let baseFingerprint: string;
    try {
      [requestFingerprint, baseFingerprint] = await Promise.all([
        createWorkflowTemplateUpdateRequestFingerprint(recovery.payload, recovery.baseFingerprint, window.crypto),
        createWorkflowTemplateUpdateFingerprint(recovery.basePayload, window.crypto),
      ]);
    } catch {
      if (isCurrentActorScope(actorId)) {
        current.recovery.setInvalid(true);
        current.recovery.setState('unavailable');
        current.recovery.setNotice('当前浏览器无法安全核实更新内容；为避免重复或覆盖其他改动，当前窗口保持只读。');
      }
      return;
    }
    if (!isCurrentActorScope(actorId)) return;
    const latest = optionsRef.current;
    if (activeSubmissionRef.current || latest.mutation.inFlightRef.current) return;
    if (!latest.writeGate.canStart(allowRetry ? 'retry' : 'update')) return;
    if (latest.list.readInFlightRef.current || (allowRetry && latest.list.isRefreshing())) return;
    if (allowRetry && (!latest.recovery.isCurrent(recovery) || recovery.rejected || latest.recovery.state !== 'not_found')) return;
    if (!allowRetry && (latest.recovery.pending || latest.recovery.pendingRef.current)) return;
    if (requestFingerprint !== recovery.requestFingerprint || baseFingerprint !== recovery.baseFingerprint) {
      latest.recovery.setInvalid(true);
      latest.recovery.setState('unavailable');
      latest.recovery.setNotice('更新内容或原模板快照与已保存的请求指纹不一致；为避免重复或覆盖其他改动，当前窗口保持只读。');
      return;
    }

    try {
      latest.storage.persist(recovery);
    } catch {
      latest.addNotification({ title: '无法安全更新', message: '浏览器无法完整保存本次更新请求，尚未提交更新操作。', type: 'error' });
      return;
    }

    const generation = actorGenerationRef.current;
    const ticket: SubmissionTicket = { actorId, generation, templateId: recovery.templateId, requestId: recovery.requestId };
    activeSubmissionRef.current = ticket;
    latest.mutation.inFlightRef.current = true;
    latest.recovery.pendingRef.current = recovery;
    latest.recovery.setPending(recovery);
    latest.recovery.setState('submitting');
    latest.recovery.setNotice(null);
    setSaving(true);
    latest.editor.restoreForSubmission(recovery);

    const isCurrentTicket = () => activeSubmissionRef.current === ticket
      && isCurrentActorScope(actorId, generation)
      && optionsRef.current.recovery.isCurrent(recovery);

    try {
      const response = await fetch(`/api/workflow-templates/${recovery.templateId}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${optionsRef.current.actor.token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...recovery.payload,
          client_request_id: recovery.requestId,
          base_fingerprint: recovery.baseFingerprint,
        }),
      });
      if (!isCurrentTicket()) return;

      if (response.status === 409) {
        const payload: unknown = await response.json().catch(() => null);
        if (!isCurrentTicket()) return;
        const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
        if (data.code === 'WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT') {
          optionsRef.current.recovery.releaseRejected(
            recovery,
            typeof data.message === 'string'
              ? `${data.message}本次更新未写入；恢复标记已安全释放，请重新读取模板后再编辑。`
              : '原模板已被其他人修改，本次更新未写入；恢复标记已安全释放，请重新读取模板后再编辑。',
            true,
          );
          return;
        }
        optionsRef.current.recovery.setState('conflict');
        optionsRef.current.recovery.setNotice(typeof data.message === 'string'
          ? `${data.message}结果仍不明确；恢复记录保持锁定，仅可只读核实。`
          : '请求编号存在冲突，结果仍不明确；恢复记录保持锁定，仅可只读核实。');
        await optionsRef.current.recovery.verify(recovery);
        return;
      }

      if (!response.ok && response.status >= 400 && response.status < 500
        && response.status !== 408 && response.status !== 429) {
        const payload: unknown = await response.json().catch(() => null);
        if (!isCurrentTicket()) return;
        const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
        optionsRef.current.recovery.releaseRejected(
          recovery,
          typeof data.message === 'string'
            ? data.message
            : '服务器已明确拒绝本次更新；没有自动重试，恢复标记已安全释放。请检查内容后重新提交。',
        );
        return;
      }

      await optionsRef.current.recovery.verify(recovery);
    } catch {
      if (isCurrentTicket()) {
        optionsRef.current.recovery.setNotice('更新请求可能已到达服务器，当前没有收到确认。正在只读核实；核实期间不会再次提交。');
        await optionsRef.current.recovery.verify(recovery);
      }
    } finally {
      if (activeSubmissionRef.current === ticket && isCurrentActorScope(actorId, generation)) {
        activeSubmissionRef.current = null;
        optionsRef.current.mutation.inFlightRef.current = false;
        setSaving(false);
      }
    }
  }, [isCurrentActorScope]);

  const update = useCallback((recovery: WorkflowTemplateUpdateRecovery) => submit(recovery, false), [submit]);
  const retry = useCallback(() => {
    const recovery = optionsRef.current.recovery.pendingRef.current;
    if (!recovery || optionsRef.current.recovery.state !== 'not_found'
      || recovery.rejected || !optionsRef.current.recovery.isCurrent(recovery)) return Promise.resolve();
    return submit(recovery, true);
  }, [submit]);

  return { saving, actorScopeReady: activeActorRef.current === options.actor.currentUserId, update, retry };
}
