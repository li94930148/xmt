import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { auditTopic, getTopic } from '../../api/topics';
import { STATUS_TEXT } from '../../constants';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAppStore, useAuthStore } from '../../store';
import type { Topic } from '../../types';
import {
  isSameTopicAuditRecovery,
  persistTopicAuditRecovery,
  readTopicAuditRecovery,
  removeTopicAuditRecovery,
  resolveTopicAuditRecovery,
  topicHistoryHighWatermark,
  type PendingTopicAuditWrite,
  type TopicAuditRecovery,
} from '../topicAuditRecovery';

type AuditData = { status: 'approved' | 'rejected'; comment: string; assignee_id: number };
type AuditRecoveryOutcome = 'unknown' | 'retryable' | 'changed' | 'applied' | 'invalid' | null;
type TopicSaveRecoveryMode = 'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid';

type TopicAuditWorkflowOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  topicAuditRecoveryScope: string;
  topic: Topic | null;
  canAudit: boolean;
  topicSaveRecoveryModeRef: MutableRefObject<TopicSaveRecoveryMode>;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
};

function getAuditResponseStatus(error: unknown) {
  return error instanceof Error && 'status' in error
    ? Number((error as Error & { status?: unknown }).status)
    : 0;
}

function getAuditScopeKey(userId: number, topicId: number) {
  return `${userId}:${topicId}`;
}

function getAuditVerificationKey(pending: TopicAuditRecovery) {
  const operationId = pending.kind === 'write' ? pending.requestId : pending.reason;
  return `${pending.userId}:${pending.topicId}:${pending.kind}:${operationId}`;
}

export default function useTopicAuditWorkflow({
  id,
  currentUserId,
  currentTopicIdRef,
  topicAuditRecoveryScope,
  topic,
  canAudit,
  topicSaveRecoveryModeRef,
  setTopicSaveRecoveryNotice,
  setTopic,
}: TopicAuditWorkflowOptions) {
  const appStore = useAppStore();
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [auditSubmitting, setAuditSubmitting] = useState(false);
  const [auditNeedsVerification, setAuditNeedsVerification] = useState(false);
  const [auditVerificationNotice, setAuditVerificationNotice] = useState('');
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [pendingTopicAuditRecovery, setPendingTopicAuditRecovery] = useState<TopicAuditRecovery | null>(null);
  const [auditRecoveryOutcome, setAuditRecoveryOutcome] = useState<AuditRecoveryOutcome>(null);
  const [auditRecoveryReadyScope, setAuditRecoveryReadyScope] = useState('');
  const [showAuditRetryConfirm, setShowAuditRetryConfirm] = useState(false);
  const [auditData, setAuditData] = useState<AuditData>({ status: 'approved', comment: '', assignee_id: 0 });
  const auditSubmissionInFlightRef = useRef(new Set<string>());
  const auditVerificationInFlightRef = useRef(new Set<string>());
  const pendingTopicAuditRecoveryRef = useRef<TopicAuditRecovery | null>(pendingTopicAuditRecovery);
  const auditRecoveryOutcomeRef = useRef<AuditRecoveryOutcome>(auditRecoveryOutcome);
  const auditRecoveryVerificationStartedRef = useRef('');

  const isCurrentIdentity = useCallback((topicId: number, userId: number) => (
    Number(currentTopicIdRef.current) === topicId
    && Number(useAuthStore.getState().user?.id) === userId
  ), [currentTopicIdRef]);

  const isCurrentRecovery = useCallback((pending: TopicAuditRecovery) => (
    isCurrentIdentity(pending.topicId, pending.userId)
    && isSameTopicAuditRecovery(pendingTopicAuditRecoveryRef.current, pending)
  ), [isCurrentIdentity]);

  const updateAuditRecoveryState = useCallback((recovery: TopicAuditRecovery | null, outcome: AuditRecoveryOutcome) => {
    pendingTopicAuditRecoveryRef.current = recovery;
    auditRecoveryOutcomeRef.current = outcome;
    setPendingTopicAuditRecovery(recovery);
    setAuditRecoveryOutcome(outcome);
  }, []);

  useEffect(() => {
    auditRecoveryVerificationStartedRef.current = '';
    setAuditSubmitting(false);
    setVerifyingAudit(false);
    const actorId = Number(currentUserId);
    const topicId = Number(id);
    let recovery: TopicAuditRecovery | null = null;
    if (Number.isSafeInteger(actorId) && actorId > 0 && Number.isSafeInteger(topicId) && topicId > 0) {
      try {
        recovery = typeof window === 'undefined' ? null : readTopicAuditRecovery(window.sessionStorage, actorId, topicId);
      } catch {
        recovery = { kind: 'invalid', userId: actorId, topicId, reason: 'unavailable' };
      }
    }
    pendingTopicAuditRecoveryRef.current = recovery;
    auditRecoveryOutcomeRef.current = recovery ? recovery.kind === 'write' ? 'unknown' : 'invalid' : null;
    setPendingTopicAuditRecovery(recovery);
    setAuditRecoveryOutcome(auditRecoveryOutcomeRef.current);
    setAuditNeedsVerification(recovery !== null);
    setAuditVerificationNotice(recovery
      ? recovery.kind === 'write'
        ? '发现上次未完成的审核记录，正在只读核实；核实前不会再次提交。'
        : '审核恢复记录无法读取。为避免重复写入，只允许只读核实。'
      : '');
    if (recovery?.kind === 'write') {
      setAuditData({ status: recovery.target, comment: recovery.comment, assignee_id: recovery.assigneeId });
      setShowAuditModal(true);
    } else if (recovery) {
      setShowAuditModal(true);
    } else {
      setShowAuditModal(false);
      setShowAuditRetryConfirm(false);
    }
    setAuditRecoveryReadyScope(topicAuditRecoveryScope);
  }, [currentUserId, id, topicAuditRecoveryScope]);

  const clearAuditRecoveryMarker = useCallback((pending: PendingTopicAuditWrite) => {
    try {
      if (typeof window === 'undefined' || !removeTopicAuditRecovery(window.sessionStorage, pending)) return false;
      if (!isSameTopicAuditRecovery(pendingTopicAuditRecoveryRef.current, pending)) return false;
      updateAuditRecoveryState(null, null);
      return true;
    } catch {
      return false;
    }
  }, [updateAuditRecoveryState]);

  const applyAuditReadback = useCallback((pending: TopicAuditRecovery, latest: Topic) => {
    if (!isCurrentRecovery(pending)) return;
    setTopic(latest);

    if (pending.kind === 'invalid') {
      auditRecoveryOutcomeRef.current = 'invalid';
      setAuditRecoveryOutcome('invalid');
      setAuditNeedsVerification(false);
      setAuditVerificationNotice(`已只读读取服务器当前状态“${STATUS_TEXT[latest.status] || latest.status}”，但本地审核记录损坏，无法安全恢复原操作；不会自动重发。`);
      return;
    }

    const result = resolveTopicAuditRecovery(pending, latest);
    if (result === 'applied') {
      if (clearAuditRecoveryMarker(pending)) {
        setAuditNeedsVerification(false);
        setAuditVerificationNotice('');
        setShowAuditModal(false);
        appStore.addNotification({ title: '审核状态已核实', message: pending.target === 'approved' ? '服务器已记录通过审核。' : '服务器已记录驳回结果。', type: 'success' });
      } else {
        auditRecoveryOutcomeRef.current = 'applied';
        setAuditRecoveryOutcome('applied');
        setAuditNeedsVerification(true);
        setAuditVerificationNotice('服务端已记录本次审核，但本地恢复标记暂时无法清除；请稍后再次只读核实。');
      }
      return;
    }

    if (result === 'unchanged') {
      setAuditData({ status: pending.target, comment: pending.comment, assignee_id: pending.assigneeId });
      auditRecoveryOutcomeRef.current = 'retryable';
      setAuditRecoveryOutcome('retryable');
      setAuditNeedsVerification(false);
      setAuditVerificationNotice('服务器仍处于待审核状态，审核历史也未变化。系统不会自动重发；如需继续，请再次确认原审核操作。');
      return;
    }

    const cleared = clearAuditRecoveryMarker(pending);
    auditRecoveryOutcomeRef.current = 'changed';
    setAuditRecoveryOutcome('changed');
    setAuditNeedsVerification(!cleared);
    setAuditVerificationNotice(cleared
      ? `服务器当前状态为“${STATUS_TEXT[latest.status] || '状态待确认'}”或审核历史已有变化；本次不会重复提交审核。`
      : '服务器状态或审核历史已变化，但本地恢复标记无法清除；请只读核实，不会再次提交审核。');
    setShowAuditModal(false);
    if (cleared) appStore.addNotification({ title: '审核状态已变化', message: `服务器当前状态为“${STATUS_TEXT[latest.status] || '状态待确认'}”，未重复提交审核。`, type: 'warning' });
  }, [appStore, clearAuditRecoveryMarker, isCurrentRecovery, setTopic]);

  const verifyAuditStatus = useCallback(async (pendingOverride?: TopicAuditRecovery) => {
    const pending = pendingOverride ?? pendingTopicAuditRecoveryRef.current;
    if (!pending || !isCurrentRecovery(pending)) return;
    const verificationKey = getAuditVerificationKey(pending);
    if (auditVerificationInFlightRef.current.has(verificationKey)) return;
    auditVerificationInFlightRef.current.add(verificationKey);
    setVerifyingAudit(true);
    setAuditNeedsVerification(true);
    setAuditVerificationNotice('正在只读核实审核结果；核实期间不会再次提交。');
    try {
      const latest = await getTopic(pending.topicId);
      applyAuditReadback(pending, latest);
    } catch (error) {
      if (isCurrentRecovery(pending)) {
        auditRecoveryOutcomeRef.current = pending.kind === 'invalid' ? 'invalid' : 'unknown';
        setAuditRecoveryOutcome(auditRecoveryOutcomeRef.current);
        setAuditNeedsVerification(true);
        setAuditVerificationNotice(`审核结果暂时无法确认（${getUserFacingErrorMessage(error, '服务暂不可用')}）。为避免重复提交，审核控件已锁定；请重新只读核实。`);
      }
    } finally {
      auditVerificationInFlightRef.current.delete(verificationKey);
      const scopeKeyPrefix = `${getAuditScopeKey(pending.userId, pending.topicId)}:`;
      const hasCurrentScopeVerification = [...auditVerificationInFlightRef.current]
        .some((key) => key.startsWith(scopeKeyPrefix));
      if (isCurrentIdentity(pending.topicId, pending.userId) && !hasCurrentScopeVerification) setVerifyingAudit(false);
    }
  }, [applyAuditReadback, isCurrentIdentity, isCurrentRecovery]);

  const verifyAuditStatusRef = useRef(verifyAuditStatus);
  verifyAuditStatusRef.current = verifyAuditStatus;
  useEffect(() => {
    const pending = pendingTopicAuditRecovery;
    if (auditRecoveryReadyScope !== topicAuditRecoveryScope || !topic
      || Number(topic.id) !== Number(id) || !pending) {
      auditRecoveryVerificationStartedRef.current = '';
      return;
    }
    const verificationKey = `${topicAuditRecoveryScope}:${pending.kind === 'write' ? pending.requestId : pending.reason}`;
    if (auditRecoveryVerificationStartedRef.current === verificationKey) return;
    auditRecoveryVerificationStartedRef.current = verificationKey;
    void verifyAuditStatusRef.current(pending);
  }, [auditRecoveryReadyScope, id, pendingTopicAuditRecovery, topic, topicAuditRecoveryScope]);

  const openAuditModal = useCallback(() => {
    if (!pendingTopicAuditRecoveryRef.current) {
      setAuditVerificationNotice('');
      setAuditNeedsVerification(false);
      updateAuditRecoveryState(null, null);
    }
    setShowAuditModal(true);
  }, [updateAuditRecoveryState]);

  const makeAuditRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `audit-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const submitAuditWrite = useCallback(async (pending: PendingTopicAuditWrite, retry: boolean) => {
    if (!canAudit || !isCurrentRecovery(pending)) return;
    try {
      if (retry) {
        const latest = await getTopic(pending.topicId);
        if (!isCurrentRecovery(pending)) return;
        const result = resolveTopicAuditRecovery(pending, latest);
        if (result !== 'unchanged') {
          applyAuditReadback(pending, latest);
          return;
        }
        try {
          if (typeof window === 'undefined') throw new Error('当前环境无法读取审核恢复记录。');
          persistTopicAuditRecovery(window.sessionStorage, pending);
        } catch (error) {
          if (!isCurrentRecovery(pending)) return;
          auditRecoveryOutcomeRef.current = 'unknown';
          setAuditRecoveryOutcome('unknown');
          setAuditNeedsVerification(true);
          setAuditVerificationNotice(`${getUserFacingErrorMessage(error, '审核恢复记录无法安全确认')}；本次未重试提交。`);
          return;
        }
      }

      if (!isCurrentRecovery(pending)) return;
      try {
        await auditTopic(pending.topicId, { status: pending.target, comment: pending.comment, assignee_id: pending.assigneeId });
      } catch (error) {
        if (!isCurrentRecovery(pending)) return;
        const status = getAuditResponseStatus(error);
        if (status === 0 || status === 408 || status === 429 || status >= 500) {
          auditRecoveryOutcomeRef.current = 'unknown';
          setAuditRecoveryOutcome('unknown');
          setAuditNeedsVerification(true);
          setAuditVerificationNotice('审核请求未收到明确结果，正在只读核实；核实前不会再次提交。');
          await verifyAuditStatus(pending);
          return;
        }
        const cleared = clearAuditRecoveryMarker(pending);
        if (!isCurrentIdentity(pending.topicId, pending.userId)) return;
        setAuditNeedsVerification(!cleared);
        if (!cleared) {
          auditRecoveryOutcomeRef.current = 'unknown';
          setAuditRecoveryOutcome('unknown');
          setAuditVerificationNotice('审核请求已被服务端拒绝，但本地恢复标记无法清除；正在只读核实当前状态。');
          await verifyAuditStatus(pending);
        } else {
          setAuditVerificationNotice('');
          appStore.addNotification({ title: '审核失败', message: getUserFacingErrorMessage(error, '审核失败，请检查权限或当前状态后重试。'), type: 'error' });
        }
        return;
      }

      if (!isCurrentRecovery(pending)) return;
      auditRecoveryOutcomeRef.current = 'unknown';
      setAuditRecoveryOutcome('unknown');
      setAuditNeedsVerification(true);
      setAuditVerificationNotice('审核已提交，正在只读核实审核历史；核实前不会再次提交。');
      await verifyAuditStatus(pending);
    } catch (error) {
      if (isCurrentRecovery(pending)) {
        auditRecoveryOutcomeRef.current = 'unknown';
        setAuditRecoveryOutcome('unknown');
        setAuditNeedsVerification(true);
        setAuditVerificationNotice(`审核结果暂时无法确认（${getUserFacingErrorMessage(error, '服务暂不可用')}）；请只读核实后再继续。`);
      }
    }
  }, [appStore, applyAuditReadback, canAudit, clearAuditRecoveryMarker, isCurrentIdentity, isCurrentRecovery, verifyAuditStatus]);

  const withAuditSubmission = useCallback(async (topicId: number, userId: number, operation: () => Promise<void>) => {
    const scopeKey = getAuditScopeKey(userId, topicId);
    if (auditSubmissionInFlightRef.current.has(scopeKey)) return;
    auditSubmissionInFlightRef.current.add(scopeKey);
    setAuditSubmitting(true);
    try {
      await operation();
    } finally {
      auditSubmissionInFlightRef.current.delete(scopeKey);
      if (isCurrentIdentity(topicId, userId)) setAuditSubmitting(false);
    }
  }, [isCurrentIdentity]);

  const handleAudit = useCallback(async () => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会执行审核或其它写入。');
      return;
    }
    if (auditNeedsVerification || verifyingAudit || !canAudit || auditRecoveryReadyScope !== topicAuditRecoveryScope) return;
    const requestedTopicId = Number(id);
    const requestedUserId = Number(currentUserId);
    if (!Number.isSafeInteger(requestedTopicId) || requestedTopicId <= 0 || !Number.isSafeInteger(requestedUserId) || requestedUserId <= 0) return;
    const scopeKey = getAuditScopeKey(requestedUserId, requestedTopicId);
    if (auditSubmissionInFlightRef.current.has(scopeKey)) return;
    const recovery = pendingTopicAuditRecoveryRef.current;
    if (recovery) {
      if (recovery.kind === 'write' && auditRecoveryOutcomeRef.current === 'retryable') setShowAuditRetryConfirm(true);
      return;
    }
    await withAuditSubmission(requestedTopicId, requestedUserId, async () => {
      try {
        const latest = await getTopic(requestedTopicId);
        if (!isCurrentIdentity(requestedTopicId, requestedUserId)) return;
        setTopic(latest);
        if (latest.status !== 'pending') {
          setAuditVerificationNotice(`服务器当前状态为“${STATUS_TEXT[latest.status] || '状态待确认'}”，未提交审核。`);
          return;
        }
        const baselineHistoryId = topicHistoryHighWatermark(latest);
        if (baselineHistoryId === null) {
          setAuditVerificationNotice('暂时无法读取审核历史，无法安全保存恢复记录；本次未提交审核。');
          return;
        }
        const pending: PendingTopicAuditWrite = {
          kind: 'write',
          version: 1,
          requestId: makeAuditRequestId(),
          userId: requestedUserId,
          topicId: requestedTopicId,
          beforeStatus: 'pending',
          beforeAssigneeId: Number(latest.assignee_id) || 0,
          baselineHistoryId,
          target: auditData.status,
          comment: auditData.comment,
          assigneeId: Number(auditData.assignee_id) || 0,
          createdAt: Date.now(),
        };
        try {
          if (typeof window === 'undefined') throw new Error('当前环境无法保存审核恢复记录。');
          persistTopicAuditRecovery(window.sessionStorage, pending);
        } catch (error) {
          if (isCurrentIdentity(requestedTopicId, requestedUserId)) {
            setAuditVerificationNotice(`${getUserFacingErrorMessage(error, '审核恢复记录无法安全保存')}；本次未提交审核。`);
          }
          return;
        }
        if (!isCurrentIdentity(requestedTopicId, requestedUserId)) return;
        updateAuditRecoveryState(pending, 'unknown');
        auditRecoveryVerificationStartedRef.current = `${topicAuditRecoveryScope}:${pending.requestId}`;
        setAuditNeedsVerification(true);
        setAuditVerificationNotice('审核恢复记录已保存，正在提交审核；核实前不会再次提交。');
        await submitAuditWrite(pending, false);
      } catch (error) {
        if (isCurrentIdentity(requestedTopicId, requestedUserId)) {
          setAuditVerificationNotice(`审核前无法读取当前状态（${getUserFacingErrorMessage(error, '服务暂不可用')}）；本次未提交审核。`);
        }
      }
    });
  }, [auditData.assignee_id, auditData.comment, auditData.status, auditNeedsVerification, auditRecoveryReadyScope, canAudit, currentUserId, id, isCurrentIdentity, setTopic, setTopicSaveRecoveryNotice, submitAuditWrite, topicAuditRecoveryScope, topicSaveRecoveryModeRef, updateAuditRecoveryState, verifyingAudit, withAuditSubmission]);

  const confirmAuditRetry = useCallback(() => {
    const pending = pendingTopicAuditRecoveryRef.current;
    setShowAuditRetryConfirm(false);
    if (!pending || pending.kind !== 'write' || auditRecoveryOutcomeRef.current !== 'retryable') return;
    void withAuditSubmission(pending.topicId, pending.userId, () => submitAuditWrite(pending, true));
  }, [submitAuditWrite, withAuditSubmission]);

  return {
    showAuditModal,
    setShowAuditModal,
    auditSubmitting,
    auditNeedsVerification,
    auditVerificationNotice,
    verifyingAudit,
    pendingTopicAuditRecovery,
    auditRecoveryOutcome,
    auditRecoveryReadyScope,
    showAuditRetryConfirm,
    setShowAuditRetryConfirm,
    auditData,
    setAuditData,
    hasPendingAuditRecovery: auditSubmitting || pendingTopicAuditRecovery !== null
      || auditRecoveryReadyScope !== topicAuditRecoveryScope,
    openAuditModal,
    verifyAuditStatus,
    handleAudit,
    confirmAuditRetry,
  };
}
