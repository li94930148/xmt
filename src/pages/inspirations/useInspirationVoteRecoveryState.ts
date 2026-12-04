import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useAuthStore } from '../../store';
import {
  readStoredInspirationVotes,
  removeStoredInspirationVote,
  voteRecoveryKey,
  type PendingInspirationVote,
} from '../inspirationRecoveryStorage';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type Props = {
  actorId: number | undefined;
  addNotification: (notification: Notification) => void;
};

type VoteState = {
  voteAnimatingIds: Set<number>;
  votePendingIds: Set<number>;
  voteVerificationIds: Set<number>;
  voteRetryIds: Set<number>;
};

type VoteRefs = {
  voteInFlightRef: MutableRefObject<Set<string>>;
  voteUncertainRef: MutableRefObject<Set<string>>;
  voteVerificationInFlightRef: MutableRefObject<Set<string>>;
  voteRequestsRef: MutableRefObject<Map<string, PendingInspirationVote>>;
};

export function useInspirationVoteRecoveryState({ actorId, addNotification }: Props) {
  const [voteAnimatingIds, setVoteAnimatingIds] = useState<Set<number>>(new Set());
  const [votePendingIds, setVotePendingIds] = useState<Set<number>>(new Set());
  const [voteVerificationIds, setVoteVerificationIds] = useState<Set<number>>(new Set());
  const [voteRetryIds, setVoteRetryIds] = useState<Set<number>>(new Set());
  const voteInFlightRef = useRef(new Set<string>());
  const voteUncertainRef = useRef(new Set<string>());
  const voteVerificationInFlightRef = useRef(new Set<string>());
  const voteRequestsRef = useRef(new Map<string, PendingInspirationVote>());
  const voteRecoveryNoticeShownRef = useRef(new Set<number>());

  const clearVoteRecovery = useCallback((pending: PendingInspirationVote) => {
    const key = voteRecoveryKey(pending.userId, pending.inspirationId);
    removeStoredInspirationVote(pending.userId, pending.inspirationId, pending.clientRequestId);
    if (voteRequestsRef.current.get(key)?.clientRequestId === pending.clientRequestId) {
      voteRequestsRef.current.delete(key);
    }
    voteUncertainRef.current.delete(key);
    voteVerificationInFlightRef.current.delete(key);
    if (useAuthStore.getState().user?.id !== pending.userId) return;
    setVoteVerificationIds((current) => {
      if (!current.has(pending.inspirationId)) return current;
      const next = new Set(current);
      next.delete(pending.inspirationId);
      return next;
    });
    setVoteRetryIds((current) => {
      if (!current.has(pending.inspirationId)) return current;
      const next = new Set(current);
      next.delete(pending.inspirationId);
      return next;
    });
  }, []);

  useEffect(() => {
    if (actorId === undefined) {
      voteRequestsRef.current.clear();
      voteInFlightRef.current.clear();
      voteUncertainRef.current.clear();
      voteVerificationInFlightRef.current.clear();
      setVotePendingIds(new Set());
      setVoteVerificationIds(new Set());
      setVoteRetryIds(new Set());
      return;
    }

    const pendingVotes = readStoredInspirationVotes(actorId);
    voteRequestsRef.current = new Map(pendingVotes.map((pending) => [
      voteRecoveryKey(pending.userId, pending.inspirationId),
      pending,
    ]));
    voteInFlightRef.current.clear();
    voteUncertainRef.current = new Set(pendingVotes
      .filter((pending) => pending.needsVerification)
      .map((pending) => voteRecoveryKey(pending.userId, pending.inspirationId)));
    voteVerificationInFlightRef.current.clear();
    setVotePendingIds(new Set());
    setVoteVerificationIds(new Set(pendingVotes
      .filter((pending) => pending.needsVerification)
      .map((pending) => pending.inspirationId)));
    setVoteRetryIds(new Set(pendingVotes
      .filter((pending) => !pending.needsVerification)
      .map((pending) => pending.inspirationId)));

    if (pendingVotes.length > 0 && !voteRecoveryNoticeShownRef.current.has(actorId)) {
      voteRecoveryNoticeShownRef.current.add(actorId);
      const needsVerification = pendingVotes.some((pending) => pending.needsVerification);
      addNotification({
        title: needsVerification ? '上次点赞结果待确认' : '可安全重试上次点赞',
        message: needsVerification
          ? '已恢复上次点赞请求；请先只读核实，确认前不会再次切换点赞状态。'
          : '已恢复上次点赞请求编号；重试会继续使用同一编号，不会重复切换状态。',
        type: 'warning',
      });
    }
  }, [actorId, addNotification]);

  const state: VoteState = { voteAnimatingIds, votePendingIds, voteVerificationIds, voteRetryIds };
  const refs: VoteRefs = { voteInFlightRef, voteUncertainRef, voteVerificationInFlightRef, voteRequestsRef };
  return {
    ...state,
    ...refs,
    setVoteAnimatingIds,
    setVotePendingIds,
    setVoteVerificationIds,
    setVoteRetryIds,
    clearVoteRecovery,
  };
}
