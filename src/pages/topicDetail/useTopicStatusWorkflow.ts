import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getTopic, updateTopicStatus, TopicApiError } from '../../api/topics';
import { STATUS_TEXT } from '../../constants';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { completeTopicStatusRecovery } from '../topicStatusRecovery';
import {
  loadPendingTopicStatusWrite,
  persistPendingTopicStatusWrite,
  removePendingTopicStatusWrite,
  type PendingTopicStatusWrite,
  type TopicStatusRecovery,
} from '../topicStatusRecoveryStorage';
import { celebrateMilestone } from '../../utils/confetti';
import { useAppStore } from '../../store';
import type { Topic } from '../../types';

type TopicStatusWorkflowOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  topicStatusRecoveryScope: string;
  topic: Topic | null;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  setTopicLoadFailure: Dispatch<SetStateAction<'forbidden' | 'not-found' | 'unavailable' | null>>;
  topicSaveRecoveryModeRef: MutableRefObject<'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid'>;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
};

export default function useTopicStatusWorkflow({
  id,
  currentUserId,
  currentTopicIdRef,
  topicStatusRecoveryScope,
  topic,
  setTopic,
  setTopicLoadFailure,
  topicSaveRecoveryModeRef,
  setTopicSaveRecoveryNotice,
}: TopicStatusWorkflowOptions) {
  const appStore = useAppStore();
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [pendingTopicStatusWrite, setPendingTopicStatusWrite] = useState<TopicStatusRecovery | null>(null);
  const [statusRecoveryReadyScope, setStatusRecoveryReadyScope] = useState('');
  const [statusVerificationNotice, setStatusVerificationNotice] = useState('');
  const [verifyingTopicStatus, setVerifyingTopicStatus] = useState(false);
  const statusUpdateInFlightRef = useRef(false);
  const topicStatusVerificationInFlightRef = useRef(false);
  const pendingTopicStatusWriteRef = useRef<TopicStatusRecovery | null>(pendingTopicStatusWrite);
  const statusRecoveryNeedsVerificationRef = useRef(false);

  useEffect(() => {
    const actorId = Number(currentUserId);
    const topicId = Number(id);
    const recovery = Number.isSafeInteger(actorId) && actorId > 0 && Number.isSafeInteger(topicId) && topicId > 0
      ? loadPendingTopicStatusWrite(actorId, topicId)
      : null;
    pendingTopicStatusWriteRef.current = recovery;
    setPendingTopicStatusWrite(recovery);
    setStatusRecoveryReadyScope(topicStatusRecoveryScope);
    statusRecoveryNeedsVerificationRef.current = recovery !== null;
    setStatusVerificationNotice(recovery?.kind === 'invalid'
      ? recovery.reason === 'expired'
        ? '阶段核实记录已过期，正在只读读取当前选题状态；核实前不会再次提交。'
        : '阶段核实记录无法读取，正在只读读取当前选题状态；核实前不会再次提交。'
      : recovery
        ? '正在只读核实上次阶段更新结果；核实前不会再次提交。'
        : '');
  }, [currentUserId, id, topicStatusRecoveryScope]);

  const rememberPendingTopicStatusWrite = useCallback((pending: TopicStatusRecovery | null) => {
    const previous = pendingTopicStatusWriteRef.current;
    if (pending?.kind === 'write') {
      try {
        persistPendingTopicStatusWrite(pending);
      } catch (error) {
        setStatusVerificationNotice(getUserFacingErrorMessage(error, '无法安全保存阶段核实标记；本次未发送状态更新。'));
        return false;
      }
    } else if (!pending && previous) {
      removePendingTopicStatusWrite(previous.userId, previous.topicId);
    }
    pendingTopicStatusWriteRef.current = pending;
    setPendingTopicStatusWrite(pending);
    if (!pending) setStatusVerificationNotice('');
    return true;
  }, []);

  const completePendingTopicStatusWrite = useCallback((completed: TopicStatusRecovery) => completeTopicStatusRecovery(
    pendingTopicStatusWriteRef.current,
    completed,
    (recovery) => removePendingTopicStatusWrite(recovery.userId, recovery.topicId, recovery),
    () => {
      pendingTopicStatusWriteRef.current = null;
      setPendingTopicStatusWrite(null);
      setStatusVerificationNotice('');
    },
  ), []);

  const verifyPendingTopicStatusWrite = useCallback(async (pendingOverride?: TopicStatusRecovery) => {
    const pending = pendingOverride ?? pendingTopicStatusWriteRef.current;
    if (!pending || topicStatusVerificationInFlightRef.current) return;
    if (Number(currentUserId) !== pending.userId) return;
    topicStatusVerificationInFlightRef.current = true;
    setVerifyingTopicStatus(true);
    setStatusVerificationNotice('正在只读核实选题状态；核实期间不会再次提交。');
    try {
      const latest = await getTopic(pending.topicId);
      if (pendingTopicStatusWriteRef.current !== pending) return;
      if (Number(currentTopicIdRef.current) === pending.topicId) {
        setTopic(latest);
      }
      completePendingTopicStatusWrite(pending);

      if (pending.kind === 'invalid') {
        const reason = pending.reason === 'expired' ? '已过期' : '无法读取';
        appStore.addNotification({
          title: '阶段核实记录已处理',
          message: `上次阶段核实记录${reason}；已只读读取服务器当前状态「${STATUS_TEXT[latest.status] ?? latest.status}」。请核对后再继续。`,
          type: 'warning',
        });
        return;
      }

      if (latest.status === pending.target) {
        if (pending.target === 'shooting' || pending.target === 'completed') celebrateMilestone();
        appStore.addNotification({
          title: '状态已更新',
          message: `选题状态已更新为${STATUS_TEXT[pending.target] ?? pending.target}；服务端结果已只读确认。`,
          type: 'success',
        });
      } else if (latest.status === pending.before) {
        appStore.addNotification({
          title: '状态未更新',
          message: `服务器仍显示${STATUS_TEXT[pending.before] ?? pending.before}。没有自动重发；确认后可再次明确操作。`,
          type: 'warning',
        });
      } else {
        appStore.addNotification({
          title: '选题状态已变化',
          message: `服务器当前状态为${STATUS_TEXT[latest.status] ?? latest.status}，已显示最新状态；请确认后再继续。`,
          type: 'warning',
        });
      }
    } catch (error) {
      if (pendingTopicStatusWriteRef.current !== pending) return;
      if (error instanceof TopicApiError && error.status === 404) {
        if (Number(currentTopicIdRef.current) === pending.topicId) {
          setTopic(null);
          setTopicLoadFailure('not-found');
        }
        completePendingTopicStatusWrite(pending);
        return;
      }
      const message = getUserFacingErrorMessage(error, '暂时无法读取选题状态');
      setStatusVerificationNotice(`状态更新结果暂时无法确认（${message}）；状态操作已锁定，请先只读核实。`);
    } finally {
      topicStatusVerificationInFlightRef.current = false;
      setVerifyingTopicStatus(false);
    }
  }, [appStore, completePendingTopicStatusWrite, currentUserId, currentTopicIdRef, setTopic, setTopicLoadFailure]);

  useEffect(() => {
    if (statusRecoveryReadyScope !== topicStatusRecoveryScope || !topic
      || Number(topic.id) !== Number(id) || !statusRecoveryNeedsVerificationRef.current) return;
    statusRecoveryNeedsVerificationRef.current = false;
    const pending = pendingTopicStatusWriteRef.current;
    if (pending) void verifyPendingTopicStatusWrite(pending);
  }, [id, statusRecoveryReadyScope, topic, topicStatusRecoveryScope, verifyPendingTopicStatusWrite]);

  const handleUpdateStatus = useCallback(async (status: Topic['status']) => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会推进阶段。');
      return;
    }
    if (statusRecoveryReadyScope !== topicStatusRecoveryScope) {
      appStore.addNotification({ title: '正在读取阶段状态', message: '请等待上次阶段操作核实记录加载完成后再继续。', type: 'warning' });
      return;
    }
    const currentPending = pendingTopicStatusWriteRef.current;
    if (statusUpdateInFlightRef.current || topicStatusVerificationInFlightRef.current) return;
    if (currentPending) {
      appStore.addNotification({
        title: '状态待核实',
        message: `选题 #${currentPending.topicId} 的阶段更新结果尚未确认；只读核实完成前不会提交其他阶段操作。`,
        type: 'warning',
      });
      return;
    }
    if (!topic) return;
    const requestedTopicId = topic.id;
    const actorId = Number(currentUserId);
    if (!Number.isSafeInteger(actorId) || actorId <= 0) {
      appStore.addNotification({ title: '状态更新暂不可用', message: '当前登录身份尚未确认；本次没有发送阶段更新。', type: 'error' });
      return;
    }
    const pending: PendingTopicStatusWrite = {
      kind: 'write',
      topicId: requestedTopicId,
      userId: actorId,
      before: topic.status,
      target: status,
      createdAt: Date.now(),
    };
    if (!rememberPendingTopicStatusWrite(pending)) {
      appStore.addNotification({ title: '状态更新未发送', message: '阶段核实标记未能安全保存；本次没有提交状态变更。', type: 'error' });
      return;
    }
    statusUpdateInFlightRef.current = true;
    setStatusUpdating(true);
    try {
      try {
        await updateTopicStatus(requestedTopicId, status);
      } catch (error) {
        if (Number(currentTopicIdRef.current) !== requestedTopicId) {
          const responseStatus = error instanceof TopicApiError ? error.status : 0;
          if (responseStatus >= 400 && responseStatus < 500 && ![408, 425, 429].includes(responseStatus)) return;
        }
        const responseStatus = error instanceof TopicApiError ? error.status : 0;
        const definitelyRejected = responseStatus >= 400 && responseStatus < 500
          && ![408, 425, 429].includes(responseStatus);
        if (definitelyRejected) {
          completePendingTopicStatusWrite(pending);
          if (Number(currentTopicIdRef.current) === requestedTopicId) {
            appStore.addNotification({ title: '更新失败', message: getUserFacingErrorMessage(error, '状态更新失败，请检查权限或当前阶段后重试。'), type: 'error' });
          }
          return;
        }
        setStatusVerificationNotice('状态更新响应未确认，正在只读核实；核实前不会再次提交。');
        await verifyPendingTopicStatusWrite(pending);
        return;
      }

      completePendingTopicStatusWrite(pending);
      if (Number(currentTopicIdRef.current) !== requestedTopicId) return;
      if (status === 'shooting' || status === 'completed') celebrateMilestone();
      try {
        const refreshed = await getTopic(requestedTopicId);
        if (Number(currentTopicIdRef.current) !== requestedTopicId) return;
        setTopic(refreshed);
        appStore.addNotification({ title: '状态更新成功', message: '选题状态已更新', type: 'success' });
      } catch {
        if (Number(currentTopicIdRef.current) !== requestedTopicId) return;
        setTopic((current) => current?.id === requestedTopicId ? { ...current, status } : current);
        appStore.addNotification({ title: '状态已更新', message: '状态更新已成功提交，但详情暂时未能刷新；请稍后手动刷新确认最新信息。', type: 'warning' });
      }
    } finally {
      statusUpdateInFlightRef.current = false;
      setStatusUpdating(false);
    }
  }, [
    appStore,
    completePendingTopicStatusWrite,
    currentTopicIdRef,
    currentUserId,
    rememberPendingTopicStatusWrite,
    setTopic,
    setTopicSaveRecoveryNotice,
    statusRecoveryReadyScope,
    topic,
    topicSaveRecoveryModeRef,
    topicStatusRecoveryScope,
    verifyPendingTopicStatusWrite,
  ]);

  return {
    statusUpdating,
    pendingTopicStatusWrite,
    statusRecoveryReadyScope,
    statusVerificationNotice,
    verifyingTopicStatus,
    verifyPendingTopicStatusWrite,
    handleUpdateStatus,
  };
}
