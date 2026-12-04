import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getTopic } from '../../api/topics';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAppStore, useAuthStore } from '../../store';
import type { Topic } from '../../types';
import {
  cloneTopicDetailDraft,
  createTopicDetailDraft,
  topicDetailDraftEquals,
  type TopicDetailAggregateDraft,
} from '../topicDetailAggregateDraft';
import {
  clearInvalidTopicDetailSaveRecovery,
  markTopicDetailSaveRecoveryUncertain,
  persistTopicDetailSaveRecovery,
  removeTopicDetailSaveRecovery,
  topicMatchesDetailSaveTarget,
  type TopicDetailSaveRecovery,
} from '../topicDetailSaveRecovery';

export type TopicDetailSaveRecoveryMode = 'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid';
type SaveRecoveryOutcome = 'confirmed' | 'retryable' | 'conflict' | 'unknown';
type AggregatePersistCommand = (
  snapshot: TopicDetailAggregateDraft,
  revision: number,
  versionAction?: 'minor' | 'major',
) => Promise<void>;

type TopicDetailSaveRecoveryOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  draftRef: MutableRefObject<TopicDetailAggregateDraft>;
  baselineDraftRef: MutableRefObject<TopicDetailAggregateDraft | null>;
  aggregateRevisionRef: MutableRefObject<number>;
  aggregatePersistCommandRef: MutableRefObject<AggregatePersistCommand>;
  pendingTopicVersionActionRef: MutableRefObject<'minor' | 'major' | null>;
  isAggregateSaving: boolean;
  applyDraft: (draft: TopicDetailAggregateDraft) => void;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  setIsTopicDirty: Dispatch<SetStateAction<boolean>>;
  setEditTitle: Dispatch<SetStateAction<boolean>>;
  setEditDetails: Dispatch<SetStateAction<boolean>>;
  setEditDescription: Dispatch<SetStateAction<boolean>>;
  setEditOutline: Dispatch<SetStateAction<boolean>>;
  setTopicSaveFeedback: Dispatch<SetStateAction<string | null>>;
};

function getSaveScopeKey(userId: number, topicId: number) {
  return `${userId}:${topicId}`;
}

export default function useTopicDetailSaveRecovery({
  id,
  currentUserId,
  currentTopicIdRef,
  draftRef,
  baselineDraftRef,
  aggregateRevisionRef,
  aggregatePersistCommandRef,
  pendingTopicVersionActionRef,
  isAggregateSaving,
  applyDraft,
  setTopic,
  setIsTopicDirty,
  setEditTitle,
  setEditDetails,
  setEditDescription,
  setEditOutline,
  setTopicSaveFeedback,
}: TopicDetailSaveRecoveryOptions) {
  const appStore = useAppStore();
  const [topicSaveRecoveryMode, setTopicSaveRecoveryModeState] = useState<TopicDetailSaveRecoveryMode>('none');
  const topicSaveRecoveryModeRef = useRef<TopicDetailSaveRecoveryMode>('none');
  const topicSaveRecoveryRef = useRef<TopicDetailSaveRecovery | null>(null);
  const topicSaveConflictTopicRef = useRef<Topic | null>(null);
  const topicSaveVerificationInFlightRef = useRef(new Set<string>());
  const retryingTopicSaveRef = useRef(new Set<string>());
  const [verifyingTopicSave, setVerifyingTopicSave] = useState(false);
  const [topicSaveRecoveryNotice, setTopicSaveRecoveryNotice] = useState('');
  const reconcileTopicSaveReadbackRef = useRef<(
    recovery: TopicDetailSaveRecovery,
    latest: Topic,
    saveRevision?: number,
  ) => SaveRecoveryOutcome>(() => 'conflict');

  const setTopicSaveRecovery = useCallback((recovery: TopicDetailSaveRecovery | null, mode: TopicDetailSaveRecoveryMode) => {
    topicSaveRecoveryRef.current = recovery;
    topicSaveRecoveryModeRef.current = mode;
    setTopicSaveRecoveryModeState(mode);
  }, []);

  const isCurrentSaveScope = useCallback((topicId: number, userId: number) => (
    Number(currentTopicIdRef.current) === topicId
    && Number(useAuthStore.getState().user?.id) === userId
  ), [currentTopicIdRef]);

  const isCurrentSaveRecovery = useCallback((recovery: TopicDetailSaveRecovery) => (
    isCurrentSaveScope(recovery.topicId, recovery.userId)
    && topicSaveRecoveryRef.current === recovery
  ), [isCurrentSaveScope]);

  const closeEditors = useCallback(() => {
    setEditTitle(false);
    setEditDetails(false);
    setEditDescription(false);
    setEditOutline(false);
  }, [setEditDescription, setEditDetails, setEditOutline, setEditTitle]);

  const openEditors = useCallback(() => {
    setEditTitle(true);
    setEditDetails(true);
    setEditDescription(true);
    setEditOutline(true);
  }, [setEditDescription, setEditDetails, setEditOutline, setEditTitle]);

  useEffect(() => {
    topicSaveConflictTopicRef.current = null;
    setTopicSaveRecovery(null, 'none');
    setTopicSaveRecoveryNotice('');
    setTopicSaveFeedback(null);
    setVerifyingTopicSave(false);
  }, [currentUserId, id, setTopicSaveFeedback, setTopicSaveRecovery]);

  const reconcileTopicSaveReadback = useCallback((
    recovery: TopicDetailSaveRecovery,
    latest: Topic,
    saveRevision?: number,
  ): SaveRecoveryOutcome => {
    if (!isCurrentSaveScope(recovery.topicId, recovery.userId)) return 'conflict';
    setTopic(latest);
    const latestDraft = createTopicDetailDraft(latest);
    baselineDraftRef.current = cloneTopicDetailDraft(latestDraft);
    topicSaveConflictTopicRef.current = null;

    if (topicMatchesDetailSaveTarget(latest, recovery.target)) {
      if (!removeTopicDetailSaveRecovery(recovery)) {
        setTopicSaveRecovery(recovery, 'unknown');
        setTopicSaveRecoveryNotice('只读核实已确认服务端内容与本次保存一致，但本地恢复记录未能清除；写入保持锁定，请修复浏览器存储后再次只读核实。');
        return 'unknown';
      }
      setTopicSaveRecovery(null, 'none');
      setTopicSaveRecoveryNotice('');
      setTopicSaveFeedback(null);
      if (saveRevision === undefined || aggregateRevisionRef.current === saveRevision) {
        applyDraft(latestDraft);
        setIsTopicDirty(false);
        closeEditors();
      } else {
        setIsTopicDirty(!topicDetailDraftEquals(draftRef.current, latestDraft));
      }
      appStore.addNotification({
        title: recovery.versionAction ? '版本已核实保存' : '选题信息已核实保存',
        message: '只读核实已确认服务端保存成功；没有重复提交。',
        type: 'success',
      });
      return 'confirmed';
    }

    applyDraft(recovery.target);
    openEditors();
    setIsTopicDirty(true);

    if (topicMatchesDetailSaveTarget(latest, recovery.baseline)) {
      const retryable = { ...recovery, phase: 'uncertain' as const };
      markTopicDetailSaveRecoveryUncertain(retryable);
      setTopicSaveRecovery(retryable, 'retryable');
      setTopicSaveRecoveryNotice('只读核实确认服务端仍是保存前内容。本次没有自动重发；核对本地修改后，点击“按原操作重试”才会再次提交。');
      return 'retryable';
    }

    topicSaveConflictTopicRef.current = latest;
    setTopicSaveRecovery(recovery, 'conflict');
    setTopicSaveRecoveryNotice('服务端内容已发生变化；本地修改已保留。请采用服务端内容，或明确保留本地修改后再决定是否保存。');
    return 'conflict';
  }, [aggregateRevisionRef, appStore, applyDraft, baselineDraftRef, closeEditors, draftRef, isCurrentSaveScope, openEditors, setIsTopicDirty, setTopic, setTopicSaveFeedback, setTopicSaveRecovery]);
  reconcileTopicSaveReadbackRef.current = reconcileTopicSaveReadback;

  const verifyTopicDetailSave = useCallback(async (
    recoveryOverride?: TopicDetailSaveRecovery,
    saveRevision?: number,
  ): Promise<SaveRecoveryOutcome> => {
    const recovery = recoveryOverride ?? topicSaveRecoveryRef.current;
    if (!recovery || !isCurrentSaveRecovery(recovery)) return 'unknown';
    const scopeKey = getSaveScopeKey(recovery.userId, recovery.topicId);
    if (topicSaveVerificationInFlightRef.current.has(scopeKey)) return 'unknown';
    topicSaveVerificationInFlightRef.current.add(scopeKey);
    setVerifyingTopicSave(true);
    try {
      const latest = await getTopic(recovery.topicId);
      if (!isCurrentSaveRecovery(recovery)) return 'unknown';
      return reconcileTopicSaveReadbackRef.current(recovery, latest, saveRevision);
    } catch {
      if (isCurrentSaveRecovery(recovery)) {
        setTopicSaveRecovery(recovery, 'unknown');
        setTopicSaveRecoveryNotice('保存结果仍暂时无法确认。当前修改已保留，选题写入已锁定；请稍后再次只读核实。');
      }
      return 'unknown';
    } finally {
      topicSaveVerificationInFlightRef.current.delete(scopeKey);
      const hasCurrentScopeVerification = [...topicSaveVerificationInFlightRef.current].some((key) => key === scopeKey);
      if (isCurrentSaveScope(recovery.topicId, recovery.userId) && !hasCurrentScopeVerification) setVerifyingTopicSave(false);
    }
  }, [isCurrentSaveRecovery, isCurrentSaveScope, setTopicSaveRecovery]);

  const adoptServerForUnreadableTopicRecovery = useCallback(async () => {
    if (topicSaveRecoveryModeRef.current !== 'invalid' || !Number.isSafeInteger(currentUserId) || Number(currentUserId) <= 0) return;
    const requestedTopicId = Number(id);
    const requestedUserId = Number(currentUserId);
    if (!Number.isSafeInteger(requestedTopicId) || requestedTopicId <= 0 || !isCurrentSaveScope(requestedTopicId, requestedUserId)) return;
    const scopeKey = getSaveScopeKey(requestedUserId, requestedTopicId);
    if (topicSaveVerificationInFlightRef.current.has(scopeKey)) return;
    topicSaveVerificationInFlightRef.current.add(scopeKey);
    setVerifyingTopicSave(true);
    try {
      const latest = await getTopic(requestedTopicId);
      if (!isCurrentSaveScope(requestedTopicId, requestedUserId)) return;
      const latestDraft = createTopicDetailDraft(latest);
      setTopic(latest);
      if (!clearInvalidTopicDetailSaveRecovery(requestedUserId, requestedTopicId)) {
        setTopicSaveRecovery(null, 'invalid');
        setTopicSaveRecoveryNotice('服务端内容已重新读取，但本地恢复记录仍未能清除；当前修改保持不变、写入继续锁定，请修复浏览器存储后再次重新读取。');
        return;
      }
      baselineDraftRef.current = cloneTopicDetailDraft(latestDraft);
      applyDraft(latestDraft);
      aggregateRevisionRef.current = 0;
      setIsTopicDirty(false);
      closeEditors();
      setTopicSaveRecovery(null, 'none');
      setTopicSaveRecoveryNotice('已重新读取并采用服务端内容；之前无法读取的本地恢复记录已清除。');
    } catch {
      if (isCurrentSaveScope(requestedTopicId, requestedUserId)) {
        setTopicSaveRecoveryNotice('服务端内容暂时无法读取，恢复记录仍保留；核实完成前不会写入。');
      }
    } finally {
      topicSaveVerificationInFlightRef.current.delete(scopeKey);
      const hasCurrentScopeVerification = [...topicSaveVerificationInFlightRef.current].some((key) => key === scopeKey);
      if (isCurrentSaveScope(requestedTopicId, requestedUserId) && !hasCurrentScopeVerification) setVerifyingTopicSave(false);
    }
  }, [aggregateRevisionRef, applyDraft, baselineDraftRef, closeEditors, currentUserId, id, isCurrentSaveScope, setIsTopicDirty, setTopic, setTopicSaveRecovery]);

  const adoptServerTopicSaveConflict = useCallback(() => {
    const latest = topicSaveConflictTopicRef.current;
    const recovery = topicSaveRecoveryRef.current;
    if (!latest || !recovery || topicSaveRecoveryModeRef.current !== 'conflict' || !isCurrentSaveRecovery(recovery)) return;
    const latestDraft = createTopicDetailDraft(latest);
    if (!removeTopicDetailSaveRecovery(recovery)) {
      setTopicSaveRecovery(recovery, 'conflict');
      setTopicSaveRecoveryNotice('本地恢复记录未能清除；服务端内容尚未采用，写入保持锁定。请修复浏览器存储后重试。');
      return;
    }
    setTopicSaveRecovery(null, 'none');
    setTopicSaveRecoveryNotice('已采用服务端最新内容；本地修改已清除，没有发送写入。');
    baselineDraftRef.current = cloneTopicDetailDraft(latestDraft);
    applyDraft(latestDraft);
    setIsTopicDirty(false);
    closeEditors();
    topicSaveConflictTopicRef.current = null;
  }, [applyDraft, baselineDraftRef, closeEditors, isCurrentSaveRecovery, setIsTopicDirty, setTopicSaveRecovery]);

  const continueWithLocalTopicSaveConflict = useCallback(() => {
    const latest = topicSaveConflictTopicRef.current;
    const recovery = topicSaveRecoveryRef.current;
    if (!latest || !recovery || topicSaveRecoveryModeRef.current !== 'conflict' || !isCurrentSaveRecovery(recovery)) return;
    const rebased = {
      ...recovery,
      baseline: createTopicDetailDraft(latest),
      versionAction: null,
      phase: 'uncertain' as const,
    };
    try {
      persistTopicDetailSaveRecovery(rebased);
    } catch (error) {
      setTopicSaveRecoveryNotice(getUserFacingErrorMessage(error, '本地恢复记录无法安全保存；写入仍保持锁定。'));
      return;
    }
    baselineDraftRef.current = cloneTopicDetailDraft(rebased.baseline);
    applyDraft(rebased.target);
    setIsTopicDirty(true);
    openEditors();
    topicSaveConflictTopicRef.current = null;
    setTopicSaveRecovery(rebased, 'retryable');
    setTopicSaveRecoveryNotice('已保留本地修改并以最新服务端内容为基线；只有点击“按当前本地内容保存”才会写入。');
  }, [applyDraft, baselineDraftRef, isCurrentSaveRecovery, openEditors, setIsTopicDirty, setTopicSaveRecovery]);

  const retryTopicDetailSaveExplicitly = useCallback(async () => {
    const recovery = topicSaveRecoveryRef.current;
    if (!recovery || topicSaveRecoveryModeRef.current !== 'retryable' || isAggregateSaving || !isCurrentSaveRecovery(recovery)) return;
    const scopeKey = getSaveScopeKey(recovery.userId, recovery.topicId);
    if (retryingTopicSaveRef.current.has(scopeKey)) return;
    retryingTopicSaveRef.current.add(scopeKey);
    setTopicSaveFeedback(null);
    try {
      await aggregatePersistCommandRef.current(recovery.target, aggregateRevisionRef.current, recovery.versionAction ?? undefined);
    } catch (error) {
      if (isCurrentSaveScope(recovery.topicId, recovery.userId)) {
        const detail = getUserFacingErrorMessage(error, '请稍后再次核实保存结果。');
        setTopicSaveFeedback(`保存未完成，本地修改仍保留：${detail}`);
      }
    } finally {
      retryingTopicSaveRef.current.delete(scopeKey);
      if (isCurrentSaveScope(recovery.topicId, recovery.userId)) pendingTopicVersionActionRef.current = null;
    }
  }, [aggregatePersistCommandRef, aggregateRevisionRef, isAggregateSaving, isCurrentSaveRecovery, isCurrentSaveScope, pendingTopicVersionActionRef, setTopicSaveFeedback]);

  return {
    topicSaveRecoveryMode,
    topicSaveRecoveryModeRef,
    topicSaveRecoveryRef,
    retryingTopicSaveRef,
    verifyingTopicSave,
    topicSaveRecoveryNotice,
    setTopicSaveRecoveryNotice,
    setTopicSaveRecovery,
    reconcileTopicSaveReadbackRef,
    verifyTopicDetailSave,
    adoptServerForUnreadableTopicRecovery,
    adoptServerTopicSaveConflict,
    continueWithLocalTopicSaveConflict,
    retryTopicDetailSaveExplicitly,
  };
}
