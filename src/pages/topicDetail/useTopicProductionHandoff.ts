import { useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { Topic } from '../../types';
import { useAuthStore, useAppStore } from '../../store';
import { getTopic, updateTopicStatus } from '../../api/topics';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import {
  readTopicProductionCreateRecovery,
  type TopicProductionCreateRecoveryRead,
  type TopicProductionHandoffAction,
} from '../../utils/topicProductionHandoff';

type TopicSaveRecoveryMode = 'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid';

type Props = {
  topic: Topic | null;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  handoffRouteRef: MutableRefObject<{ id: string | undefined; revision: number }>;
  handoffPageMountedRef: MutableRefObject<boolean>;
  handoffRecoveryScope: string;
  handoffRecovery: TopicProductionCreateRecoveryRead | null;
  handoffRecoveryLoaded: boolean;
  setHandoffRecoverySnapshot: Dispatch<SetStateAction<{
    scope: string;
    recovery: TopicProductionCreateRecoveryRead;
  } | null>>;
  topicSaveRecoveryModeRef: MutableRefObject<TopicSaveRecoveryMode>;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  navigate: NavigateFunction;
};

export default function useTopicProductionHandoff({
  topic,
  currentUserId,
  currentTopicIdRef,
  handoffRouteRef,
  handoffPageMountedRef,
  handoffRecoveryScope,
  handoffRecovery,
  handoffRecoveryLoaded,
  setHandoffRecoverySnapshot,
  topicSaveRecoveryModeRef,
  setTopicSaveRecoveryNotice,
  setTopic,
  navigate,
}: Props) {
  const addNotification = useAppStore((state) => state.addNotification);
  const [startingProduction, setStartingProduction] = useState(false);
  const startProductionInFlight = useRef(false);
  const handleStartProduction = async (action: TopicProductionHandoffAction = 'start') => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会开始创作。');
      return;
    }
    if (!handoffRecoveryLoaded) return;
    if (action === 'start' && handoffRecovery) return;
    if (!topic || !currentUserId || startProductionInFlight.current) return;
    const actorId = currentUserId;
    const requestedTopicId = topic.id;
    const routeRevision = handoffRouteRef.current.revision;
    let accountChanged = false;
    const unsubscribe = useAuthStore.subscribe((state) => { if (state.user?.id !== actorId) accountChanged = true; });
    const isCurrentScope = () => !accountChanged && handoffPageMountedRef.current
      && useAuthStore.getState().user?.id === actorId && Number(currentTopicIdRef.current) === requestedTopicId
      && handoffRouteRef.current.revision === routeRevision;
    startProductionInFlight.current = true;
    setStartingProduction(true);
    try {
      const [topicProductionHandoff, workflowApi] = await Promise.all([
        import('../../utils/topicProductionHandoff'),
        import('../../api/workflow'),
      ]);
      if (!isCurrentScope()) return;
      const result = await topicProductionHandoff.startOrResumeTopicProduction(topic, {
        advanceTopic: updateTopicStatus,
        getTopicStatus: async (topicId) => (await getTopic(topicId)).status,
        listProductions: async (topicId) => workflowApi.getProduction({ topic_id: topicId }),
        createDraft: (input, requestId) => workflowApi.createProduction(input, requestId),
        getCreateStatus: workflowApi.getProductionCreateStatus,
        getProductionById: workflowApi.getProductionById,
        userId: currentUserId,
        isCurrentScope,
      }, action);
      if (!isCurrentScope()) return;
      if (result.advanced) setTopic((current) => current ? { ...current, status: 'production' } : current);
      if (result.kind === 'opened') {
        setHandoffRecoverySnapshot({ scope: handoffRecoveryScope, recovery: null });
        if (result.created || result.advanced) {
          addNotification({
            title: result.verified ? '创作结果已核实' : result.created ? '创作已建立' : '已进入创作',
            message: result.verified
              ? '服务端已确认创作稿存在；没有重复创建。'
              : result.created
                ? '已带入选题大纲，可以直接开始写稿。'
                : '选题阶段已同步，继续已有稿件。',
            type: 'success',
          });
        }
        navigate(`/production/${result.productionId}`);
      } else if (result.kind === 'deleted') {
        setHandoffRecoverySnapshot({ scope: handoffRecoveryScope, recovery: null });
        addNotification({
          title: '原创作稿已删除',
          message: result.message,
          type: 'warning',
        });
      } else {
        const recovery = result.kind === 'invalid-recovery' ? 'invalid' : result.recovery;
        setHandoffRecoverySnapshot({ scope: handoffRecoveryScope, recovery });
        addNotification({
          title: result.kind === 'retryable' ? '创作尚未创建' : '创作结果待确认',
          message: result.message,
          type: result.kind === 'retryable' ? 'warning' : 'error',
        });
      }
    } catch (error) {
      if (!isCurrentScope()) return;
      setHandoffRecoverySnapshot({
        scope: handoffRecoveryScope,
        recovery: readTopicProductionCreateRecovery(currentUserId, topic?.id),
      });
      addNotification({ title: '开始创作失败', message: getUserFacingErrorMessage(error, '暂时无法开始创作，请稍后重试。'), type: 'error' });
    } finally {
      unsubscribe();
      startProductionInFlight.current = false;
      if (handoffPageMountedRef.current) {
        if (!isCurrentScope() && useAuthStore.getState().user?.id === actorId
          && Number(currentTopicIdRef.current) === requestedTopicId && handoffRouteRef.current.revision === routeRevision) {
          setHandoffRecoverySnapshot({ scope: handoffRecoveryScope, recovery: readTopicProductionCreateRecovery(actorId, requestedTopicId) });
        }
        setStartingProduction(false);
      }
    }
  };

  return { startingProduction, handleStartProduction };
}
