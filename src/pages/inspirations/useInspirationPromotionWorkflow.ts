import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import { getInspirationDetailForRecovery, promoteInspiration } from '../../api';
import type { Inspiration } from '../../api/inspirations';
import { useAuthStore } from '../../store';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { findSimilarTopicsByTitle, normalizeTopicTitle, type SimilarTopic } from '../../utils/topic-title-similarity';
import {
  persistInspirationPromotionRecovery,
  removeInspirationPromotionRecovery,
  type PendingInspirationPromotion,
} from '../inspirationPromotionRecovery';
import type { useInspirationRecoveryReadbacks } from './useInspirationRecoveryReadbacks';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type PromotionReview = {
  inspirationId: number;
  title: string;
  topics: SimilarTopic[];
  checkFailed: boolean;
} | null;
type Props = {
  actorId: number | undefined;
  mountedRef: MutableRefObject<boolean>;
  recoveryReady: boolean;
  recoveryStorageBlocked: boolean;
  inspirations: Inspiration[];
  promoteInFlightRef: MutableRefObject<Set<number>>;
  promotionUncertainRef: MutableRefObject<Set<number>>;
  promotionRequestsRef: MutableRefObject<Map<number, PendingInspirationPromotion>>;
  promotionVerificationInFlightRef: MutableRefObject<Set<number>>;
  promotionReviewRef: MutableRefObject<number | null>;
  reviewedPromotionTitles: MutableRefObject<Set<string>>;
  setPromotingIds: Dispatch<SetStateAction<Set<number>>>;
  setPromotionVerificationIds: Dispatch<SetStateAction<Set<number>>>;
  setSimilarTopicReview: Dispatch<SetStateAction<PromotionReview>>;
  addNotification: (notification: Notification) => void;
  recoveryReadbacks: ReturnType<typeof useInspirationRecoveryReadbacks>;
  syncInspirationPatch: (id: number, patch: Partial<Inspiration>) => void;
  closeDetail: () => void;
  navigate: NavigateFunction;
};

export function useInspirationPromotionWorkflow({
  actorId,
  mountedRef,
  recoveryReady,
  recoveryStorageBlocked,
  inspirations,
  promoteInFlightRef,
  promotionUncertainRef,
  promotionRequestsRef,
  promotionVerificationInFlightRef,
  promotionReviewRef,
  reviewedPromotionTitles,
  setPromotingIds,
  setPromotionVerificationIds,
  setSimilarTopicReview,
  addNotification,
  recoveryReadbacks,
  syncInspirationPatch,
  closeDetail,
  navigate,
}: Props) {
  const handlePromote = async (id: number) => {
    if (!recoveryReady || recoveryStorageBlocked || !Number.isSafeInteger(actorId)
      || promoteInFlightRef.current.has(id) || promotionReviewRef.current === id || promotionUncertainRef.current.has(id)) return;
    const inspiration = inspirations.find((item) => item.id === id);
    if (!inspiration) return;
    const isCurrentActor = () => mountedRef.current && useAuthStore.getState().user?.id === actorId;
    const reviewKey = `${id}:${normalizeTopicTitle(inspiration.title)}`;
    promoteInFlightRef.current.add(id);
    setPromotingIds((current) => new Set(current).add(id));
    try {
      if (!reviewedPromotionTitles.current.has(reviewKey)) {
        try {
          const topics = await findSimilarTopicsByTitle(inspiration.title);
          if (!isCurrentActor()) return;
          if (topics.length > 0) {
            promotionReviewRef.current = id;
            setSimilarTopicReview({ inspirationId: id, title: inspiration.title, topics, checkFailed: false });
            return;
          }
        } catch {
          if (!isCurrentActor()) return;
          promotionReviewRef.current = id;
          setSimilarTopicReview({ inspirationId: id, title: inspiration.title, topics: [], checkFailed: true });
          return;
        }
        reviewedPromotionTitles.current.add(reviewKey);
      }

      const pending: PendingInspirationPromotion = {
        schemaVersion: 1,
        userId: Number(actorId),
        inspirationId: id,
        operationId: window.crypto.randomUUID(),
      };
      if (!persistInspirationPromotionRecovery(window.sessionStorage, pending)) {
        addNotification({ title: '转为选题未发送', message: '本机无法保存待核实标记，本次没有发送转换请求。请检查浏览器存储权限后重试。', type: 'error' });
        return;
      }
      promotionRequestsRef.current.set(id, pending);
      promotionUncertainRef.current.add(id);

      const result = await promoteInspiration(id);
      if (!isCurrentActor()) return;
      removeInspirationPromotionRecovery(window.sessionStorage, pending);
      promotionRequestsRef.current.delete(id);
      promotionUncertainRef.current.delete(id);
      addNotification({
        title: '转为选题成功',
        message: `已创建选题 #${result.topicId}`,
        type: 'success',
      });
      syncInspirationPatch(id, { status: 'promoted', topic_id: result.topicId });
      closeDetail();
      navigate(`/topics/${result.topicId}`, { state: { mobileReturnTo: '/inspirations' } });
    } catch {
      if (!isCurrentActor()) return;
      const pendingRecovery = promotionRequestsRef.current.get(id);
      if (!pendingRecovery) {
        addNotification({ title: '转为选题失败', message: '本次转换请求未发送；可以在确认相似选题后重试。', type: 'error' });
        return;
      }
      try {
        const latest = await getInspirationDetailForRecovery(id);
        if (!isCurrentActor()) return;
        const current = latest.inspiration;
        if (current.topic_id) {
          removeInspirationPromotionRecovery(window.sessionStorage, pendingRecovery);
          promotionRequestsRef.current.delete(id);
          promotionUncertainRef.current.delete(id);
          syncInspirationPatch(id, { status: current.status, topic_id: current.topic_id });
          addNotification({ title: '转选题结果已核实', message: `服务器已关联选题 #${current.topic_id}，现在为你打开。`, type: 'success' });
          closeDetail();
          navigate(`/topics/${current.topic_id}`, { state: { mobileReturnTo: '/inspirations' } });
        } else if (current.status === 'promoted') {
          promotionUncertainRef.current.add(id);
          setPromotionVerificationIds((items) => new Set(items).add(id));
          addNotification({ title: '关联选题待核实', message: '服务器显示该灵感已转为选题，但暂时没有可确认的关联编号；请重试只读核实，不要重复转化。', type: 'warning' });
        } else {
          if (removeInspirationPromotionRecovery(window.sessionStorage, pendingRecovery)) {
            promotionRequestsRef.current.delete(id);
            promotionUncertainRef.current.delete(id);
            addNotification({ title: '转为选题失败', message: '服务器当前尚未建立选题关联，可以在确认相似选题后安全重试。', type: 'error' });
          } else {
            promotionUncertainRef.current.add(id);
            setPromotionVerificationIds((items) => new Set(items).add(id));
            addNotification({ title: '转为选题结果待确认', message: '服务器尚未建立选题关联，但本机恢复标记仍未能核验清除；请先只读核实。', type: 'warning' });
          }
        }
      } catch (error) {
        if (!isCurrentActor()) return;
        promotionUncertainRef.current.add(id);
        setPromotionVerificationIds((items) => new Set(items).add(id));
        addNotification({
          title: '转选题结果待确认',
          message: `操作结果无法确认（${getUserFacingErrorMessage(error, '读取失败')}），且服务器状态暂时无法读取。已暂停再次转化；请只读核实，不要重复操作。`,
          type: 'warning',
        });
      }
    } finally {
      if (isCurrentActor()) {
        promoteInFlightRef.current.delete(id);
        setPromotingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const verifyPromotionState = (id: number) => {
    if (promotionVerificationInFlightRef.current.has(id)) return;
    const pending = promotionRequestsRef.current.get(id);
    if (!pending || !promotionUncertainRef.current.has(id)) return;
    void recoveryReadbacks.verifyPromotion(pending.userId, id, {
      onStart: () => {
        promotionVerificationInFlightRef.current.add(id);
        setPromotingIds((current) => new Set(current).add(id));
      },
      onRead: (latest) => {
      const current = latest.inspiration;
      if (current.topic_id) {
        removeInspirationPromotionRecovery(window.sessionStorage, pending);
        promotionRequestsRef.current.delete(id);
        promotionUncertainRef.current.delete(id);
        setPromotionVerificationIds((items) => {
          const next = new Set(items);
          next.delete(id);
          return next;
        });
        syncInspirationPatch(id, { status: current.status, topic_id: current.topic_id });
        addNotification({ title: '转选题状态已核实', message: `已确认关联选题 #${current.topic_id}，现在为你打开。`, type: 'success' });
        closeDetail();
        navigate(`/topics/${current.topic_id}`, { state: { mobileReturnTo: '/inspirations' } });
      } else if (current.status === 'promoted') {
        addNotification({ title: '关联选题仍待核实', message: '服务器显示该灵感已转为选题，但关联编号仍不可用；请稍后只读重试或联系管理员核对。', type: 'warning' });
      } else {
        if (removeInspirationPromotionRecovery(window.sessionStorage, pending)) {
          promotionRequestsRef.current.delete(id);
          promotionUncertainRef.current.delete(id);
          setPromotionVerificationIds((items) => {
            const next = new Set(items);
            next.delete(id);
            return next;
          });
          addNotification({ title: '转选题状态已核实', message: '服务器尚未建立选题关联，已恢复安全重试入口。', type: 'info' });
        } else {
          addNotification({ title: '恢复状态仍待处理', message: '服务器尚未建立选题关联，但本机核实标记未能清除；为避免重复转换，请稍后重新核实。', type: 'warning' });
        }
      }
      },
      onError: () => {
      addNotification({ title: '仍无法核实转选题状态', message: '本次只读读取未成功；再次转化仍保持暂停，请稍后重试核实。', type: 'error' });
      },
      onFinish: () => {
        promotionVerificationInFlightRef.current.delete(id);
        setPromotingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      },
    });
  };

  return { handlePromote, verifyPromotionState };
}
