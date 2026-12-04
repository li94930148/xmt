import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { createInspirationComment, getInspirationDetailForRecovery } from '../../api';
import type { Inspiration, InspirationComment } from '../../api/inspirations';
import { useAuthStore } from '../../store';
import {
  commentRecoveryKey,
  commentRequestMatchesStored,
  persistCommentRequest,
  readStoredCommentRequest,
  removeStoredCommentRequest,
  type PendingCommentRequest,
} from '../inspirationRecoveryStorage';
import type { useInspirationRecoveryReadbacks } from './useInspirationRecoveryReadbacks';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type DetailState = { inspiration: Inspiration; comments: InspirationComment[] } | null;
type Props = {
  actorId: number | undefined;
  selectedId: number | null;
  commentText: string;
  mountedRef: MutableRefObject<boolean>;
  selectedIdRef: MutableRefObject<number | null>;
  commentInFlightRef: MutableRefObject<Set<number>>;
  commentUncertainRef: MutableRefObject<Set<string>>;
  commentVerificationInFlightRef: MutableRefObject<Set<string>>;
  commentRequestByKeyRef: MutableRefObject<Map<string, PendingCommentRequest>>;
  setCommentSubmittingIds: Dispatch<SetStateAction<Set<number>>>;
  setCommentUncertainKeys: Dispatch<SetStateAction<Set<string>>>;
  setCommentRecoveryStorageWarningKeys: Dispatch<SetStateAction<Set<string>>>;
  setCommentVerifyingKeys: Dispatch<SetStateAction<Set<string>>>;
  setCommentText: Dispatch<SetStateAction<string>>;
  setDetailData: Dispatch<SetStateAction<DetailState>>;
  addNotification: (notification: Notification) => void;
  recoveryReadbacks: ReturnType<typeof useInspirationRecoveryReadbacks>;
  syncInspirationPatch: (id: number, patch: Partial<Inspiration>) => void;
};

export function useInspirationCommentWorkflow({
  actorId,
  selectedId,
  commentText,
  mountedRef,
  selectedIdRef,
  commentInFlightRef,
  commentUncertainRef,
  commentVerificationInFlightRef,
  commentRequestByKeyRef,
  setCommentSubmittingIds,
  setCommentUncertainKeys,
  setCommentRecoveryStorageWarningKeys,
  setCommentVerifyingKeys,
  setCommentText,
  setDetailData,
  addNotification,
  recoveryReadbacks,
  syncInspirationPatch,
}: Props) {
  const syncCommentSnapshot = (id: number, comments: InspirationComment[], commentCount: number) => {
    syncInspirationPatch(id, { comment_count: commentCount });
    setDetailData((current) => {
      if (!current || current.inspiration.id !== id) return current;
      const merged = new Map(current.comments.map((comment) => [comment.id, comment]));
      comments.forEach((comment) => merged.set(comment.id, comment));
      return {
        inspiration: { ...current.inspiration, comment_count: commentCount },
        comments: [...merged.values()],
      };
    });
  };

  const clearCommentUncertainty = (requestKey: string) => {
    commentUncertainRef.current.delete(requestKey);
    setCommentUncertainKeys((current) => {
      if (!current.has(requestKey)) return current;
      const next = new Set(current);
      next.delete(requestKey);
      return next;
    });
  };

  const clearCommentRecoveryStorageWarning = (requestKey: string) => {
    setCommentRecoveryStorageWarningKeys((current) => {
      if (!current.has(requestKey)) return current;
      const next = new Set(current);
      next.delete(requestKey);
      return next;
    });
  };

  const clearCommentRecovery = (requestKey: string, clientRequestId: string) => {
    const pending = commentRequestByKeyRef.current.get(requestKey);
    if (pending?.clientRequestId === clientRequestId) {
      commentRequestByKeyRef.current.delete(requestKey);
      const [userId, inspirationId] = requestKey.split(':').map(Number);
      if (Number.isFinite(userId) && Number.isFinite(inspirationId)) {
        removeStoredCommentRequest(userId, inspirationId, clientRequestId);
      }
    }
    clearCommentUncertainty(requestKey);
    clearCommentRecoveryStorageWarning(requestKey);
  };

  const handleCommentSubmit = async () => {
    const inspirationId = selectedId;
    const content = commentText.trim();
    const userId = actorId;
    if (!inspirationId || !content || userId === undefined || commentInFlightRef.current.has(inspirationId)) return;

    const requestKey = commentRecoveryKey(userId, inspirationId);
    if (commentUncertainRef.current.has(requestKey)) return;
    let pending = commentRequestByKeyRef.current.get(requestKey) || readStoredCommentRequest(userId, inspirationId);
    if (!pending || pending.userId !== userId || pending.content !== content) {
      if (pending) removeStoredCommentRequest(userId, inspirationId, pending.clientRequestId);
      pending = { clientRequestId: crypto.randomUUID(), content, inspirationId, userId, needsVerification: true };
      commentRequestByKeyRef.current.set(requestKey, pending);
    }
    commentRequestByKeyRef.current.set(requestKey, pending);
    pending.needsVerification = true;
    if (!persistCommentRequest(inspirationId, pending)) {
      // No request has been sent for this attempt, so keep this draft retryable in memory.
      pending.needsVerification = false;
      commentRequestByKeyRef.current.set(requestKey, pending);
      setCommentRecoveryStorageWarningKeys((current) => new Set(current).add(requestKey));
      addNotification({
        title: '本次未发送',
        message: '浏览器无法确认评论恢复信息已保存；本次没有发送评论。请检查浏览器存储后重试。',
        type: 'error',
      });
      return;
    }
    clearCommentRecoveryStorageWarning(requestKey);

    commentInFlightRef.current.add(inspirationId);
    setCommentSubmittingIds((current) => new Set(current).add(inspirationId));
    const isCurrentActor = () => mountedRef.current && useAuthStore.getState().user?.id === userId;
    try {
      const result = await createInspirationComment(inspirationId, content, pending.clientRequestId);
      if (!isCurrentActor()) return;
      syncCommentSnapshot(inspirationId, [result.comment], result.comment_count);
      if (selectedIdRef.current === inspirationId) setCommentText((current) => current.trim() === content ? '' : current);
      clearCommentRecovery(requestKey, pending.clientRequestId);
      addNotification({ title: '评论已发布', message: '你的评论已显示在讨论区。', type: 'success' });
    } catch {
      if (!isCurrentActor()) return;
      try {
        const latest = await getInspirationDetailForRecovery(inspirationId);
        if (!isCurrentActor()) return;
        syncCommentSnapshot(inspirationId, latest.comments, latest.comments.length);
        const confirmed = latest.comments.find((comment) => comment.client_request_id === pending.clientRequestId);
        if (confirmed) {
          if (selectedIdRef.current === inspirationId) setCommentText((current) => current.trim() === content ? '' : current);
          clearCommentRecovery(requestKey, pending.clientRequestId);
          addNotification({ title: '评论结果已核实', message: '服务器已保存这条评论，讨论区已同步。', type: 'success' });
        } else {
          pending.needsVerification = false;
          persistCommentRequest(inspirationId, pending);
          addNotification({
            title: '发表评论失败',
            message: '服务器尚未保存这条评论。重试会沿用同一请求编号，不会重复添加已保存的评论。',
            type: 'error',
          });
        }
      } catch {
        if (!isCurrentActor()) return;
        pending.needsVerification = true;
        const recoveryPersisted = persistCommentRequest(inspirationId, pending)
          || commentRequestMatchesStored(inspirationId, pending);
        setCommentRecoveryStorageWarningKeys((current) => {
          if (current.has(requestKey) === !recoveryPersisted) return current;
          const next = new Set(current);
          if (recoveryPersisted) next.delete(requestKey);
          else next.add(requestKey);
          return next;
        });
        commentUncertainRef.current.add(requestKey);
        setCommentUncertainKeys((current) => new Set(current).add(requestKey));
        addNotification({
          title: '评论结果待确认',
          message: recoveryPersisted
            ? '请求未获确认，且服务器状态暂时无法读取。已暂停再次发表评论；请先只读核实，避免重复操作。'
            : '请求未获确认，服务器状态暂时无法读取，且无法确认恢复编号仍保存在浏览器中。请勿刷新或关闭当前页面；只读核实前已暂停再次发表评论。',
          type: 'warning',
        });
      }
    } finally {
      if (isCurrentActor()) {
        commentInFlightRef.current.delete(inspirationId);
        setCommentSubmittingIds((current) => {
          const next = new Set(current);
          next.delete(inspirationId);
          return next;
        });
      }
    }
  };

  const verifyCommentState = (inspirationId: number) => {
    const userId = actorId;
    if (userId === undefined) return;
    const requestKey = commentRecoveryKey(userId, inspirationId);
    const pending = commentRequestByKeyRef.current.get(requestKey);
    if (!pending || commentVerificationInFlightRef.current.has(requestKey)) return;
    void recoveryReadbacks.verifyComment(pending, {
      onStart: () => {
        commentVerificationInFlightRef.current.add(requestKey);
        setCommentVerifyingKeys((current) => new Set(current).add(requestKey));
      },
      onRead: (latest) => {
      syncCommentSnapshot(inspirationId, latest.comments, latest.comments.length);
      const confirmed = latest.comments.find((comment) => comment.client_request_id === pending.clientRequestId);
      if (confirmed) {
        if (selectedIdRef.current === inspirationId) setCommentText((current) => current.trim() === pending.content ? '' : current);
        clearCommentRecovery(requestKey, pending.clientRequestId);
        addNotification({ title: '评论状态已核实', message: '服务器已保存这条评论，讨论区已同步。', type: 'success' });
      } else {
        pending.needsVerification = false;
        const recoveryPersisted = persistCommentRequest(inspirationId, pending);
        setCommentRecoveryStorageWarningKeys((current) => {
          if (current.has(requestKey) === !recoveryPersisted) return current;
          const next = new Set(current);
          if (recoveryPersisted) next.delete(requestKey);
          else next.add(requestKey);
          return next;
        });
        clearCommentUncertainty(requestKey);
        addNotification({ title: '评论状态已核实', message: '服务器尚未保存这条评论；当前输入已保留，可以安全重试。', type: 'info' });
      }
      },
      onError: () => {
      addNotification({ title: '仍无法核实评论状态', message: '本次只读读取未成功；发表评论仍保持暂停，请稍后重试核实。', type: 'error' });
      },
      onFinish: () => {
        commentVerificationInFlightRef.current.delete(requestKey);
        setCommentVerifyingKeys((current) => {
          if (!current.has(requestKey)) return current;
          const next = new Set(current);
          next.delete(requestKey);
          return next;
        });
      },
    });
  };

  return { handleCommentSubmit, verifyCommentState, clearCommentRecovery, clearCommentRecoveryStorageWarning };
}
