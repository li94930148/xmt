import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getTopic, repairCurrentTopicStageRecord, TopicApiError } from '../../api/topics';
import { useAppStore, useAuthStore } from '../../store';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import type { Topic } from '../../types';

type TopicSaveRecoveryMode = 'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid';

type TopicStageRecordRepairOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  topic: Topic | null;
  canEditTopic: boolean;
  topicSaveRecoveryModeRef: MutableRefObject<TopicSaveRecoveryMode>;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
};

const hasValidStageRecordPresence = (topic: Topic) => (
  topic.stage_record_presence
  && (['production', 'shooting', 'publishing'] as const).every((stage) => typeof topic.stage_record_presence?.[stage] === 'boolean')
);

export default function useTopicStageRecordRepair({
  id,
  currentUserId,
  currentTopicIdRef,
  topic,
  canEditTopic,
  topicSaveRecoveryModeRef,
  setTopicSaveRecoveryNotice,
  setTopic,
}: TopicStageRecordRepairOptions) {
  const appStore = useAppStore();
  const [repairingStageRecord, setRepairingStageRecord] = useState(false);
  const [repairVerificationPending, setRepairVerificationPending] = useState(false);
  const repairStageRecordInFlightRef = useRef(false);
  const repairVerificationInFlightRef = useRef(false);

  useEffect(() => { setRepairVerificationPending(false); }, [id, currentUserId]);

  const verifyStageRecordRepair = useCallback(async (topicId: number, actorId: number) => {
    if (repairVerificationInFlightRef.current) return;
    repairVerificationInFlightRef.current = true;
    setRepairingStageRecord(true);
    try {
      const refreshed = await getTopic(topicId, { cache: 'no-store' });
      if (Number(currentTopicIdRef.current) !== topicId || useAuthStore.getState().user?.id !== actorId) return;
      if (!hasValidStageRecordPresence(refreshed)) throw new Error('阶段记录状态不可用');
      setTopic(refreshed);
      setRepairVerificationPending(false);
      appStore.addNotification({ title: '阶段记录已重新读取', message: '已显示当前阶段与记录状态；请根据页面提示决定下一步。', type: 'info' });
    } catch {
      if (Number(currentTopicIdRef.current) !== topicId || useAuthStore.getState().user?.id !== actorId) return;
      setRepairVerificationPending(true);
      appStore.addNotification({ title: '阶段记录待核实', message: '暂时无法读取当前状态；请先只读核实，避免重复操作。', type: 'warning' });
    } finally {
      repairVerificationInFlightRef.current = false;
      if (Number(currentTopicIdRef.current) === topicId && useAuthStore.getState().user?.id === actorId) setRepairingStageRecord(false);
    }
  }, [appStore, currentTopicIdRef, setTopic]);

  const handleRepairStageRecord = useCallback(async () => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会补齐阶段记录。');
      return;
    }
    if (!topic || !canEditTopic || repairStageRecordInFlightRef.current || repairVerificationPending || !currentUserId) return;
    const requestedTopicId = topic.id;
    const actorId = currentUserId;
    repairStageRecordInFlightRef.current = true;
    setRepairingStageRecord(true);
    let result: Awaited<ReturnType<typeof repairCurrentTopicStageRecord>>;
    try {
      result = await repairCurrentTopicStageRecord(requestedTopicId, topic.status);
    } catch (error) {
      if (Number(currentTopicIdRef.current) !== requestedTopicId || useAuthStore.getState().user?.id !== actorId) {
        repairStageRecordInFlightRef.current = false;
        setRepairingStageRecord(false);
        return;
      }
      const status = error instanceof TopicApiError ? error.status : 0;
      if (status === 409) {
        setRepairVerificationPending(true);
        await verifyStageRecordRepair(requestedTopicId, actorId);
      } else if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)) {
        appStore.addNotification({ title: '补齐阶段记录失败', message: getUserFacingErrorMessage(error, '暂时无法补齐阶段记录，请刷新后重试。'), type: 'error' });
      } else {
        setRepairVerificationPending(true);
        await verifyStageRecordRepair(requestedTopicId, actorId);
      }
      repairStageRecordInFlightRef.current = false;
      setRepairingStageRecord(false);
      return;
    }

    try {
      const refreshed = await getTopic(requestedTopicId, { cache: 'no-store' });
      if (Number(currentTopicIdRef.current) !== requestedTopicId || useAuthStore.getState().user?.id !== actorId) return;
      if (!hasValidStageRecordPresence(refreshed)) throw new Error('阶段记录状态不可用');
      setTopic(refreshed);
      appStore.addNotification({
        title: result.created ? '阶段记录已补齐' : '阶段记录已存在',
        message: result.created ? '选题阶段保持不变，操作已记入历史记录。' : '没有重复创建记录，页面已刷新。',
        type: 'success',
      });
    } catch {
      if (Number(currentTopicIdRef.current) !== requestedTopicId || useAuthStore.getState().user?.id !== actorId) return;
      setRepairVerificationPending(true);
      appStore.addNotification({
        title: result.created ? '阶段记录已补齐' : '阶段记录已存在',
        message: '服务端已确认结果，但页面刷新失败；请重新加载确认当前状态，不要重复操作。',
        type: 'warning',
      });
    } finally {
      repairStageRecordInFlightRef.current = false;
      setRepairingStageRecord(false);
    }
  }, [
    appStore,
    canEditTopic,
    currentTopicIdRef,
    currentUserId,
    repairVerificationPending,
    setTopic,
    setTopicSaveRecoveryNotice,
    topic,
    topicSaveRecoveryModeRef,
    verifyStageRecordRepair,
  ]);

  return { repairingStageRecord, repairVerificationPending, verifyStageRecordRepair, handleRepairStageRecord };
}
