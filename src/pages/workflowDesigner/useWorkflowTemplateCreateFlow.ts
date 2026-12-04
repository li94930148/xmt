import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject, SetStateAction } from 'react';
import type {
  WorkflowTemplateCreateRecoveryNoticeState,
  WorkflowTemplateRefreshFailure,
} from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import { unwrapApiResponse } from '../../api/response';
import {
  createWorkflowTemplateRequestId,
  persistWorkflowTemplateCreateRecovery,
  readWorkflowTemplateCreateRecovery,
  removeWorkflowTemplateCreateRecovery,
  type WorkflowTemplateCreatePayload,
  type WorkflowTemplateCreateRecovery,
  type WorkflowTemplateCreateRecoveryRead,
  type WorkflowTemplateCreateRecoveryStorage,
} from '../workflowTemplateCreateRecovery';
import { useWorkflowTemplateCreateRecovery } from './useWorkflowTemplateCreateRecovery';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type CreateMode = 'create' | 'retry';

export interface WorkflowTemplateCreateFlowOptions {
  actor: {
    currentUserId: number | null;
    token: string | null;
    isCurrentActor: (actorId: number) => boolean;
  };
  list: {
    fetchTemplates: () => Promise<boolean>;
    readInFlightRef: MutableRefObject<Promise<boolean> | null>;
    isRefreshing: () => boolean;
    setConfirmedRefreshFailure: (failure: WorkflowTemplateRefreshFailure) => void;
  };
  writeGate: {
    canStart: (mode: CreateMode) => boolean;
  };
  mutation: {
    inFlightRef: MutableRefObject<boolean>;
  };
  editor: {
    restoreFromRecovery: (recovery: WorkflowTemplateCreateRecovery | null, invalid: boolean) => void;
    resetAfterCreate: () => void;
  };
  addNotification: (notification: Notification) => void;
  /** Optional injected session store for isolated tests. Omit to use window.sessionStorage. */
  storage?: WorkflowTemplateCreateRecoveryStorage | null;
  createRequestId?: () => string;
}

type SubmissionTicket = {
  actorId: number;
  generation: number;
  requestId: string;
};

function getStorage(options: WorkflowTemplateCreateFlowOptions): WorkflowTemplateCreateRecoveryStorage | null {
  if (options.storage !== undefined) return options.storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readRecovery(options: WorkflowTemplateCreateFlowOptions, actorId: number | null): WorkflowTemplateCreateRecoveryRead {
  try {
    return readWorkflowTemplateCreateRecovery(getStorage(options), actorId);
  } catch {
    return actorId == null ? null : 'invalid';
  }
}

export function useWorkflowTemplateCreateFlow(options: WorkflowTemplateCreateFlowOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [initialRead] = useState(() => readRecovery(options, options.actor.currentUserId));
  const [pendingRecovery, setPendingRecoveryState] = useState<WorkflowTemplateCreateRecovery | null>(
    initialRead && initialRead !== 'invalid' ? initialRead : null,
  );
  const pendingRecoveryRef = useRef(pendingRecovery);
  pendingRecoveryRef.current = pendingRecovery;
  const [recoveryState, setRecoveryStateState] = useState<WorkflowTemplateCreateRecoveryNoticeState>(
    initialRead && initialRead !== 'invalid' ? 'checking' : null,
  );
  const recoveryStateRef = useRef(recoveryState);
  recoveryStateRef.current = recoveryState;
  const [recoveryInvalid, setRecoveryInvalid] = useState(initialRead === 'invalid');
  const recoveryInvalidRef = useRef(recoveryInvalid);
  recoveryInvalidRef.current = recoveryInvalid;
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeActorRef = useRef<number | null>(options.actor.currentUserId);
  const hasInitializedActorScopeRef = useRef(false);
  const actorGenerationRef = useRef(0);
  const activeSubmissionRef = useRef<SubmissionTicket | null>(null);

  const setPendingRecovery = useCallback((recovery: WorkflowTemplateCreateRecovery | null) => {
    pendingRecoveryRef.current = recovery;
    setPendingRecoveryState(recovery);
  }, []);

  const setRecoveryState = useCallback((next: SetStateAction<WorkflowTemplateCreateRecoveryNoticeState>) => {
    const resolved = typeof next === 'function' ? next(recoveryStateRef.current) : next;
    recoveryStateRef.current = resolved;
    setRecoveryStateState(resolved);
  }, []);

  const isCurrentActorScope = useCallback((actorId: number, generation = actorGenerationRef.current) => {
    const current = optionsRef.current;
    return generation === actorGenerationRef.current
      && activeActorRef.current === actorId
      && current.actor.currentUserId === actorId
      && current.actor.isCurrentActor(actorId);
  }, []);

  const isCurrentRecovery = useCallback((recovery: WorkflowTemplateCreateRecovery) => (
    isCurrentActorScope(recovery.actorId)
      && pendingRecoveryRef.current?.actorId === recovery.actorId
      && pendingRecoveryRef.current.requestId === recovery.requestId
  ), [isCurrentActorScope]);

  const clearRecovery = useCallback((recovery: WorkflowTemplateCreateRecovery) => {
    if (!isCurrentRecovery(recovery)) return false;
    removeWorkflowTemplateCreateRecovery(getStorage(optionsRef.current), recovery);
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryInvalid(false);
    return true;
  }, [isCurrentRecovery, setPendingRecovery, setRecoveryState]);

  const resetCreateEditor = useCallback(() => {
    optionsRef.current.editor.resetAfterCreate();
  }, []);

  const finishConfirmed = useCallback(async (
    recovery: WorkflowTemplateCreateRecovery,
    replayed: boolean,
    isCurrentScope: () => boolean = () => isCurrentActorScope(recovery.actorId),
  ) => {
    if (!isCurrentScope() || !clearRecovery(recovery)) return;
    setRecoveryNotice(null);
    resetCreateEditor();
    optionsRef.current.addNotification({
      title: replayed ? '创建已核实' : '创建成功',
      message: `审批流模板“${recovery.payload.name}”已创建，不会重复创建。`,
      type: 'success',
    });
    let listRefreshed = false;
    try {
      listRefreshed = await optionsRef.current.list.fetchTemplates();
    } catch {
      listRefreshed = false;
    }
    if (!listRefreshed && isCurrentScope()) {
      optionsRef.current.list.setConfirmedRefreshFailure({ action: '创建', name: recovery.payload.name });
    }
  }, [clearRecovery, isCurrentActorScope, resetCreateEditor]);

  const finishDeleted = useCallback(async (
    recovery: WorkflowTemplateCreateRecovery,
    isCurrentScope: () => boolean = () => isCurrentActorScope(recovery.actorId),
  ) => {
    if (!isCurrentScope() || !clearRecovery(recovery)) return;
    setRecoveryNotice(`模板“${recovery.payload.name}”已创建后被删除，不会因为恢复或重试而重新创建。`);
    resetCreateEditor();
    optionsRef.current.addNotification({
      title: '模板已删除',
      message: '原创建请求已完成，但对应模板已删除；不会重新创建。',
      type: 'warning',
    });
    try {
      await optionsRef.current.list.fetchTemplates();
    } catch {
      // The create result is already resolved; a list read failure cannot restore the request marker.
    }
  }, [clearRecovery, isCurrentActorScope, resetCreateEditor]);

  const {
    verifyTemplateCreateStatus,
    isVerifyingRecovery,
  } = useWorkflowTemplateCreateRecovery({
    currentUserId: options.actor.currentUserId,
    token: options.actor.token,
    pendingRecovery,
    recoveryState,
    isCurrentRecovery,
    isCurrentActor: (actorId) => isCurrentActorScope(actorId),
    setRecoveryState,
    finishConfirmed,
    finishDeleted,
  });

  useLayoutEffect(() => {
    if (activeActorRef.current === options.actor.currentUserId) {
      if (!hasInitializedActorScopeRef.current) {
        hasInitializedActorScopeRef.current = true;
        optionsRef.current.editor.restoreFromRecovery(pendingRecoveryRef.current, recoveryInvalid);
      }
      return;
    }
    const staleSubmission = activeSubmissionRef.current;
    activeActorRef.current = options.actor.currentUserId;
    hasInitializedActorScopeRef.current = true;
    actorGenerationRef.current += 1;
    activeSubmissionRef.current = null;
    if (staleSubmission) optionsRef.current.mutation.inFlightRef.current = false;

    const stored = readRecovery(optionsRef.current, options.actor.currentUserId);
    const recovery = stored && stored !== 'invalid' ? stored : null;
    setPendingRecovery(recovery);
    setRecoveryState(recovery ? 'checking' : null);
    setRecoveryInvalid(stored === 'invalid');
    setRecoveryNotice(null);
    setSaving(false);
    optionsRef.current.editor.restoreFromRecovery(recovery, stored === 'invalid');
  }, [options.actor.currentUserId, recoveryInvalid, setPendingRecovery, setRecoveryState]);

  const submit = useCallback(async (recovery: WorkflowTemplateCreateRecovery, allowRetry: boolean) => {
    const current = optionsRef.current;
    const actorId = recovery.actorId;
    if (!isCurrentActorScope(actorId) || activeActorRef.current !== actorId) return;
    if (activeSubmissionRef.current || current.mutation.inFlightRef.current) return;
    if (allowRetry) {
      if (pendingRecoveryRef.current?.requestId !== recovery.requestId || recoveryStateRef.current !== 'not_found') return;
    } else if (pendingRecoveryRef.current || recoveryInvalidRef.current) {
      return;
    }
    if (!current.writeGate.canStart(allowRetry ? 'retry' : 'create')) return;
    if (current.list.readInFlightRef.current || (allowRetry && current.list.isRefreshing())) return;

    const generation = actorGenerationRef.current;
    try {
      persistWorkflowTemplateCreateRecovery(getStorage(current), recovery);
    } catch {
      current.addNotification({
        title: '无法安全创建',
        message: '浏览器暂时无法保存本次请求编号，尚未提交创建操作。',
        type: 'error',
      });
      return;
    }

    const ticket: SubmissionTicket = { actorId, generation, requestId: recovery.requestId };
    activeSubmissionRef.current = ticket;
    current.mutation.inFlightRef.current = true;
    setPendingRecovery(recovery);
    setRecoveryState('submitting');
    setRecoveryNotice(null);
    setSaving(true);

    const isCurrentTicket = () => activeSubmissionRef.current === ticket
      && isCurrentActorScope(actorId, generation)
      && pendingRecoveryRef.current?.actorId === actorId
      && pendingRecoveryRef.current.requestId === recovery.requestId;

    try {
      const response = await fetch('/api/workflow-templates', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${optionsRef.current.actor.token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...recovery.payload, client_request_id: recovery.requestId }),
      });
      if (!isCurrentTicket()) return;

      if (response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        if (!isCurrentTicket()) return;
        const data = unwrapApiResponse<unknown>(payload, '审批流模板创建结果无效');
        const templateId = data && typeof data === 'object'
          ? Number((data as Record<string, unknown>).id)
          : NaN;
        if (Number.isSafeInteger(templateId) && templateId > 0) {
          await finishConfirmed(
            recovery,
            Boolean((data as Record<string, unknown>).idempotent_replay),
            () => isCurrentActorScope(actorId, generation),
          );
          return;
        }
      } else if (response.status === 410) {
        await finishDeleted(recovery, () => isCurrentActorScope(actorId, generation));
        return;
      }

      let responseMessage = '创建结果尚未确认。请只读核实，确认前不会再次提交。';
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { message?: unknown } | null;
        if (!isCurrentTicket()) return;
        if (typeof data?.message === 'string') responseMessage = data.message;
      }
      const status = await verifyTemplateCreateStatus(recovery, response.status === 409);
      if (!isCurrentTicket()) return;
      if (status === 'not_found' && response.status === 400) {
        clearRecovery(recovery);
        setRecoveryNotice(responseMessage);
        optionsRef.current.addNotification({ title: '创建未完成', message: responseMessage, type: 'error' });
      } else if (status === 'unavailable') {
        setRecoveryNotice(`${responseMessage}恢复编号已保留；请使用“只读核实创建结果”，不要重新创建。`);
      } else if (status === 'not_found') {
        setRecoveryNotice('服务器暂未找到对应记录。可使用相同请求编号安全重试；请求内容保持不变。');
      } else if (status === 'conflict') {
        setRecoveryNotice('请求编号对应的账号或内容与当前恢复内容不一致。为避免重复创建，已暂停重试；请核对模板列表和账号。');
      }
    } catch {
      if (isCurrentTicket()) {
        setRecoveryNotice('创建请求可能已到达服务器，当前没有收到确认。正在只读核实；核实期间不会再次提交。');
        await verifyTemplateCreateStatus(recovery);
      }
    } finally {
      if (activeSubmissionRef.current === ticket && isCurrentActorScope(actorId, generation)) {
        activeSubmissionRef.current = null;
        optionsRef.current.mutation.inFlightRef.current = false;
        setSaving(false);
      }
    }
  }, [clearRecovery, finishConfirmed, finishDeleted, isCurrentActorScope, setPendingRecovery, setRecoveryState, verifyTemplateCreateStatus]);

  const create = useCallback(async (payload: WorkflowTemplateCreatePayload) => {
    const actorId = optionsRef.current.actor.currentUserId;
    if (!Number.isSafeInteger(actorId) || Number(actorId) <= 0 || activeActorRef.current !== actorId) return;
    let requestId: string;
    try {
      requestId = (optionsRef.current.createRequestId || createWorkflowTemplateRequestId)();
    } catch {
      optionsRef.current.addNotification({ title: '无法安全创建', message: '当前浏览器无法生成安全的请求编号，尚未提交创建操作。', type: 'error' });
      return;
    }
    const recovery: WorkflowTemplateCreateRecovery = {
      version: 1,
      actorId: Number(actorId),
      requestId,
      payload: JSON.parse(JSON.stringify(payload)) as WorkflowTemplateCreatePayload,
    };
    await submit(recovery, false);
  }, [submit]);

  const retry = useCallback(async () => {
    const recovery = pendingRecoveryRef.current;
    if (!recovery || recoveryStateRef.current !== 'not_found' || !isCurrentRecovery(recovery)) return;
    await submit(recovery, true);
  }, [isCurrentRecovery, submit]);

  return {
    pendingRecovery,
    recoveryState,
    recoveryInvalid,
    recoveryNotice,
    saving,
    actorScopeReady: activeActorRef.current === options.actor.currentUserId,
    isVerifyingRecovery: isVerifyingRecovery(pendingRecovery),
    create,
    retry,
    verifyTemplateCreateStatus,
  };
}
