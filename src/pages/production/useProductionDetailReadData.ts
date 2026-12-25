import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import type { Production as ProductionType, Topic } from '../../types';
import type { VersionSupersededPayload } from '../../collaboration/core/events';
import type { HistoryVersion } from './productionDetailVersions';
import { INVALID_PRODUCTION_LINK_MESSAGE, parseProductionRouteId } from './productionRouteId';

type ProductionEditorData = { content: string; status: string };
type Notice = { title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' };
type WorkflowApi = typeof import('../../api/workflow');
type TopicApi = typeof import('../../api/topics');

type Setters = {
  setProduction: Dispatch<SetStateAction<ProductionType | null>>;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  setHistory: Dispatch<SetStateAction<HistoryVersion[]>>;
  setLinkedHistoryVersion: Dispatch<SetStateAction<HistoryVersion | null>>;
  setHistoryPage: Dispatch<SetStateAction<number>>;
  setHistoryTotal: Dispatch<SetStateAction<number>>;
  setHistoryLoading: Dispatch<SetStateAction<boolean>>;
  setHistoryLoadError: Dispatch<SetStateAction<boolean>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setDetailLoadError: Dispatch<SetStateAction<string>>;
  setRecoveryReadInFlight: Dispatch<SetStateAction<boolean>>;
  setEditData: Dispatch<SetStateAction<ProductionEditorData>>;
  setSelectedVersionId: Dispatch<SetStateAction<string>>;
  setSuperseded: Dispatch<SetStateAction<VersionSupersededPayload | null>>;
  setConfirmedVersionRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedReviewRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedStatusRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedDeleteRefreshPending: Dispatch<SetStateAction<boolean>>;
};

type Options = {
  id: string | undefined;
  requestedVersion: string;
  authUserIdRef: MutableRefObject<number | undefined>;
  currentProductionIdRef: MutableRefObject<string | undefined>;
  statusTransitionVerificationLockRef: MutableRefObject<boolean>;
  persistedContentRef: MutableRefObject<string>;
  latestEditContentRef: MutableRefObject<string>;
  confirmedRefreshLockRef: MutableRefObject<boolean>;
  loadProductionApi: () => Promise<WorkflowApi>;
  loadTopicApi: () => Promise<TopicApi>;
  setProductionContentDocument: (
    production: Pick<ProductionType, 'id' | 'topic_title'>,
    isCurrentScope?: () => boolean,
  ) => Promise<boolean>;
  addNotification: (notification: Notice) => void;
  setters: Setters;
};

export function useProductionDetailReadData(options: Options) {
  const detailRequestRef = useRef(0);
  const recoveryReadRequestRef = useRef<number | null>(null);
  const actorGenerationRef = useRef(0);
  const { id, requestedVersion } = options;
  const {
    authUserIdRef,
    currentProductionIdRef,
    statusTransitionVerificationLockRef,
    persistedContentRef,
    latestEditContentRef,
    confirmedRefreshLockRef,
    loadProductionApi,
    loadTopicApi,
    setProductionContentDocument,
    addNotification,
    setters,
  } = options;
  const {
    setProduction,
    setTopic,
    setHistory,
    setLinkedHistoryVersion,
    setHistoryPage,
    setHistoryTotal,
    setHistoryLoading,
    setHistoryLoadError,
    setLoading,
    setDetailLoadError,
    setRecoveryReadInFlight,
    setEditData,
    setSelectedVersionId,
    setSuperseded,
    setConfirmedVersionRefreshPending,
    setConfirmedReviewRefreshPending,
    setConfirmedStatusRefreshPending,
    setConfirmedDeleteRefreshPending,
  } = setters;

  useEffect(() => useAuthStore.subscribe((state, previous) => {
    if (state.user?.id === previous.user?.id) return;
    actorGenerationRef.current += 1;
    detailRequestRef.current += 1;
    recoveryReadRequestRef.current = null;
    setRecoveryReadInFlight(false);
  }), [setRecoveryReadInFlight]);

  const fetchData = useCallback(async (fetchOptions?: { notifyOnFailure?: boolean; recovery?: boolean }) => {
    if (!id) return 'stale' as const;
    const productionId = parseProductionRouteId(id);
    if (productionId === null) {
      setDetailLoadError(INVALID_PRODUCTION_LINK_MESSAGE);
      setLoading(false);
      return 'failed' as const;
    }

    const requestId = ++detailRequestRef.current;
    const requestUserId = authUserIdRef.current;
    const actorGeneration = actorGenerationRef.current;
    const isCurrentRequest = () => requestId === detailRequestRef.current
      && actorGeneration === actorGenerationRef.current
      && currentProductionIdRef.current === id
      && authUserIdRef.current === requestUserId;
    if (fetchOptions?.recovery) {
      recoveryReadRequestRef.current = requestId;
      setRecoveryReadInFlight(true);
    } else if (!statusTransitionVerificationLockRef.current) {
      recoveryReadRequestRef.current = null;
      setRecoveryReadInFlight(false);
    }
    setLoading(true);
    setDetailLoadError('');
    setHistoryLoading(false);
    setHistoryLoadError(false);
    setLinkedHistoryVersion(null);

    try {
      const [workflowApi, topicApi] = await Promise.all([loadProductionApi(), loadTopicApi()]);
      const productionData = fetchOptions?.recovery
        ? await workflowApi.getProductionByIdForRecovery(productionId)
        : await workflowApi.getProductionById(productionId);
      if (!isCurrentRequest()) return 'stale' as const;

      const currentVersion = productionData.version || 'v1.0';
      const exactHistoryRequest = requestedVersion && requestedVersion !== currentVersion
        ? workflowApi.getProductionHistory(productionId, 1, 1, true, requestedVersion)
          .then((result) => result.data.find((entry) => entry.version === requestedVersion) || null)
          .catch(() => null)
        : Promise.resolve(null);
      const linkedTopicId = Number.isSafeInteger(productionData.topic_id) && productionData.topic_id > 0
        ? productionData.topic_id
        : null;
      const [topicResult, historyResult, exactHistoryVersion] = await Promise.all([
        linkedTopicId === null
          ? Promise.resolve({ data: null as Topic | null, error: null as unknown })
          : topicApi.getTopic(linkedTopicId)
            .then((data) => ({ data, error: null as unknown }))
            .catch((error: unknown) => ({ data: null as Topic | null, error })),
        workflowApi.getProductionHistory(productionId)
          .then((data) => ({ data, failed: false }))
          .catch(() => ({ data: { data: [] as HistoryVersion[], total: 0, page: 1, limit: 20 }, failed: true })),
        exactHistoryRequest,
      ]);
      if (!isCurrentRequest()) return 'stale' as const;

      setDetailLoadError('');
      setProduction(productionData);
      persistedContentRef.current = productionData.content || '';
      setEditData({ content: productionData.content || '', status: productionData.status });
      latestEditContentRef.current = productionData.content || '';
      setTopic(topicResult.data);
      const historyData = historyResult.data;
      setHistoryLoadError(historyResult.failed || Boolean(requestedVersion && requestedVersion !== currentVersion && !exactHistoryVersion));
      setHistory(historyData.data);
      setLinkedHistoryVersion(exactHistoryVersion);
      setHistoryPage(historyData.page);
      setHistoryTotal(historyData.total);
      setSelectedVersionId(exactHistoryVersion ? `history-${exactHistoryVersion.id}` : 'current');
      setSuperseded(null);
      confirmedRefreshLockRef.current = false;
      setConfirmedVersionRefreshPending(false);
      setConfirmedReviewRefreshPending(false);
      setConfirmedStatusRefreshPending(false);
      setConfirmedDeleteRefreshPending(false);
      if (linkedTopicId === null) {
        addNotification({
          title: '关联选题编号无效',
          message: '创作记录已读取，但没有有效的关联选题编号。请检查该记录的选题关联后再执行后续流转。',
          type: 'warning',
        });
      } else if (topicResult.error) {
        addNotification({
          title: '关联选题暂不可用',
          message: `创作记录已读取，但关联选题加载失败：${getUserFacingErrorMessage(topicResult.error, '请稍后重试。')}`,
          type: 'warning',
        });
      }
      if (requestedVersion && requestedVersion !== currentVersion && !exactHistoryVersion) {
        addNotification({ title: '创作来源版本暂不可用', message: `没有找到 ${requestedVersion}，当前创作稿仍可正常查看。`, type: 'warning' });
      }
      try {
        const documentApplied = await setProductionContentDocument(productionData, isCurrentRequest);
        if (!isCurrentRequest()) return 'stale' as const;
        if (!documentApplied) {
          addNotification({ title: '协作文档视图未同步', message: '创作详情已读取成功，但协作文档视图未能切换；可以继续查看当前稿件并稍后重试。', type: 'warning' });
        }
      } catch {
        if (!isCurrentRequest()) return 'stale' as const;
        addNotification({ title: '协作文档视图未同步', message: '创作详情已读取成功，但协作文档视图未能切换；可以继续查看当前稿件并稍后重试。', type: 'warning' });
      }
      return 'success' as const;
    } catch (error) {
      if (!isCurrentRequest()) return 'stale' as const;
      const message = getUserFacingErrorMessage(error, '暂时无法读取创作详情，请检查连接后重试。');
      setDetailLoadError(message);
      if (fetchOptions?.notifyOnFailure !== false) {
        addNotification({ title: '获取创作详情失败', message, type: 'error' });
      }
      return 'failed' as const;
    } finally {
      if (isCurrentRequest()) setLoading(false);
      if (fetchOptions?.recovery && recoveryReadRequestRef.current === requestId && isCurrentRequest()) {
        recoveryReadRequestRef.current = null;
        setRecoveryReadInFlight(false);
      }
    }
  }, [
    addNotification,
    authUserIdRef,
    confirmedRefreshLockRef,
    currentProductionIdRef,
    id,
    latestEditContentRef,
    loadProductionApi,
    loadTopicApi,
    persistedContentRef,
    requestedVersion,
    setProductionContentDocument,
    setConfirmedDeleteRefreshPending,
    setConfirmedReviewRefreshPending,
    setConfirmedStatusRefreshPending,
    setConfirmedVersionRefreshPending,
    setDetailLoadError,
    setEditData,
    setHistory,
    setHistoryLoading,
    setHistoryLoadError,
    setHistoryPage,
    setHistoryTotal,
    setLinkedHistoryVersion,
    setLoading,
    setProduction,
    setRecoveryReadInFlight,
    setSelectedVersionId,
    setSuperseded,
    setTopic,
    statusTransitionVerificationLockRef,
  ]);

  return { fetchData, detailRequestRef, recoveryReadRequestRef };
}
