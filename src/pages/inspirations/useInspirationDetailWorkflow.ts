import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { getInspirationDetail } from '../../api';
import type { Inspiration, InspirationComment } from '../../api/inspirations';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import {
  commentRecoveryKey,
  readStoredCommentRequest,
  type PendingCommentRequest,
} from '../inspirationRecoveryStorage';

export type InspirationDetailData = {
  inspiration: Inspiration;
  comments: InspirationComment[];
} | null;

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type Props = {
  actorId: number | undefined;
  mountedRef: MutableRefObject<boolean>;
  selectedIdRef: MutableRefObject<number | null>;
  detailRequestSequence: MutableRefObject<number>;
  commentRequestByKeyRef: MutableRefObject<Map<string, PendingCommentRequest>>;
  commentUncertainRef: MutableRefObject<Set<string>>;
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setDetailLoading: Dispatch<SetStateAction<boolean>>;
  setDetailData: Dispatch<SetStateAction<InspirationDetailData>>;
  setCommentText: Dispatch<SetStateAction<string>>;
  setCommentUncertainKeys: Dispatch<SetStateAction<Set<string>>>;
  setRecentCommentIds: Dispatch<SetStateAction<Set<number>>>;
  addNotification: (notification: Notification) => void;
  syncInspirationPatch: (id: number, patch: Partial<Inspiration>) => void;
};

export function useInspirationDetailWorkflow({
  actorId,
  mountedRef,
  selectedIdRef,
  detailRequestSequence,
  commentRequestByKeyRef,
  commentUncertainRef,
  setSelectedId,
  setDetailLoading,
  setDetailData,
  setCommentText,
  setCommentUncertainKeys,
  setRecentCommentIds,
  addNotification,
  syncInspirationPatch,
}: Props) {
  const openDetail = useCallback(async (id: number) => {
    const requestSequence = ++detailRequestSequence.current;
    selectedIdRef.current = id;
    setSelectedId(id);
    setDetailLoading(true);
    setCommentText('');
    if (actorId !== undefined) {
      const requestKey = commentRecoveryKey(actorId, id);
      const pending = commentRequestByKeyRef.current.get(requestKey) || readStoredCommentRequest(actorId, id);
      if (pending) {
        commentRequestByKeyRef.current.set(requestKey, pending);
        setCommentText(pending.content);
        if (pending.needsVerification) {
          commentUncertainRef.current.add(requestKey);
          setCommentUncertainKeys((current) => new Set(current).add(requestKey));
        }
      }
    }
    setRecentCommentIds((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });

    try {
      const result = await getInspirationDetail(id);
      if (!mountedRef.current || requestSequence !== detailRequestSequence.current) return;
      setDetailData(result);
      syncInspirationPatch(id, { comment_count: result.comments.length });
    } catch (error) {
      if (!mountedRef.current || requestSequence !== detailRequestSequence.current) return;
      selectedIdRef.current = null;
      addNotification({
        title: '获取灵感详情失败',
        message: getUserFacingErrorMessage(error, '获取灵感详情失败，请检查连接后重试。'),
        type: 'error',
      });
      setSelectedId(null);
    } finally {
      if (mountedRef.current && requestSequence === detailRequestSequence.current) setDetailLoading(false);
    }
  }, [actorId, addNotification, commentRequestByKeyRef, commentUncertainRef, detailRequestSequence, mountedRef,
    selectedIdRef, setCommentText, setCommentUncertainKeys, setDetailData, setDetailLoading, setRecentCommentIds,
    setSelectedId, syncInspirationPatch]);

  const dismissDetail = useCallback(() => {
    detailRequestSequence.current += 1;
    selectedIdRef.current = null;
    setSelectedId(null);
    setDetailData(null);
    setCommentText('');
  }, [detailRequestSequence, selectedIdRef, setCommentText, setDetailData, setSelectedId]);

  return { openDetail, dismissDetail };
}
