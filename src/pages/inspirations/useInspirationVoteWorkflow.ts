import { useAuthStore } from '../../store';
import { getInspirationDetailForRecovery, getInspirationVoteRequest, voteInspiration } from '../../api';
import type { Inspiration } from '../../api/inspirations';
import {
  persistInspirationVote,
  readStoredInspirationVote,
  voteRecoveryKey,
} from '../inspirationRecoveryStorage';
import type { useInspirationRecoveryReadbacks } from './useInspirationRecoveryReadbacks';
import type { useInspirationVoteRecoveryState } from './useInspirationVoteRecoveryState';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type Props = {
  actorId: number | undefined;
  inspirations: Inspiration[];
  addNotification: (notification: Notification) => void;
  recoveryReadbacks: ReturnType<typeof useInspirationRecoveryReadbacks>;
  voteRecoveryState: ReturnType<typeof useInspirationVoteRecoveryState>;
  syncInspirationPatch: (id: number, patch: Partial<Inspiration>) => void;
  finishConfirmedDelete: (id: number) => void;
};

export function useInspirationVoteWorkflow({
  actorId,
  inspirations,
  addNotification,
  recoveryReadbacks,
  voteRecoveryState,
  syncInspirationPatch,
  finishConfirmedDelete,
}: Props) {
  const {
    voteInFlightRef,
    voteUncertainRef,
    voteVerificationInFlightRef,
    voteRequestsRef,
    setVoteAnimatingIds,
    setVotePendingIds,
    setVoteVerificationIds,
    setVoteRetryIds,
    clearVoteRecovery,
  } = voteRecoveryState;

  const handleVote = async (id: number) => {
    const previous = inspirations.find((item) => item.id === id);
    const userId = actorId;
    if (!previous || userId === undefined) return;
    const key = voteRecoveryKey(userId, id);
    if (voteInFlightRef.current.has(key) || voteUncertainRef.current.has(key)) return;

    let pending = voteRequestsRef.current.get(key) || readStoredInspirationVote(userId, id);
    if (pending?.needsVerification) {
      voteUncertainRef.current.add(key);
      setVoteVerificationIds((current) => new Set(current).add(id));
      return;
    }
    const nextVoted = pending?.desiredVoted ?? !previous.voted;
    if (!pending) {
      pending = {
        clientRequestId: crypto.randomUUID(),
        userId,
        inspirationId: id,
        desiredVoted: nextVoted,
        needsVerification: true,
      };
    } else {
      pending.needsVerification = true;
    }
    voteRequestsRef.current.set(key, pending);
    if (!persistInspirationVote(pending)) {
      voteRequestsRef.current.delete(key);
      addNotification({
        title: '无法安全提交点赞',
        message: '浏览器暂时无法保存本次请求编号；为避免响应丢失后重复切换，请检查浏览器存储后重试。',
        type: 'error',
      });
      return;
    }

    voteInFlightRef.current.add(key);
    setVotePendingIds((current) => new Set(current).add(id));
    setVoteRetryIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    const delta = nextVoted === previous.voted ? 0 : nextVoted ? 1 : -1;

    syncInspirationPatch(id, { voted: nextVoted, votes: Math.max(0, previous.votes + delta) });
    setVoteAnimatingIds((items) => new Set(items).add(id));
    setTimeout(() => {
      setVoteAnimatingIds((items) => {
        const next = new Set(items);
        next.delete(id);
        return next;
      });
    }, 300);

    try {
      const result = await voteInspiration(id, {
        clientRequestId: pending.clientRequestId,
        voted: pending.desiredVoted,
      });
      if (useAuthStore.getState().user?.id !== userId) return;
      syncInspirationPatch(id, {
        voted: result.voted,
        ...(typeof result.votes === 'number' ? { votes: result.votes } : {}),
      });
      clearVoteRecovery(pending);
    } catch {
      if (useAuthStore.getState().user?.id !== userId) return;
      try {
        const requestStatus = await getInspirationVoteRequest(pending.clientRequestId);
        if (useAuthStore.getState().user?.id !== userId) return;
        if (requestStatus && 'deleted' in requestStatus) {
          finishConfirmedDelete(id);
          clearVoteRecovery(pending);
          return;
        }
        if (requestStatus && requestStatus.inspirationId !== id) throw new Error('VOTE_REQUEST_TARGET_MISMATCH');
        if (requestStatus) {
          syncInspirationPatch(id, { voted: requestStatus.voted, votes: requestStatus.votes });
          clearVoteRecovery(pending);
          addNotification(requestStatus.voted === pending.desiredVoted
            ? { title: '投票结果已核实', message: requestStatus.voted ? '服务端已保存点赞，列表状态已同步。' : '服务端已保存取消点赞，列表状态已同步。', type: 'success' }
            : { title: '点赞状态已核实', message: `服务器当前为${requestStatus.voted ? '已点赞' : '未点赞'}，列表已同步；如需更改，可重新操作。`, type: 'info' });
          return;
        }

        const latest = await getInspirationDetailForRecovery(id);
        if (useAuthStore.getState().user?.id !== userId) return;
        syncInspirationPatch(id, { voted: latest.inspiration.voted, votes: latest.inspiration.votes });
        pending.needsVerification = false;
        persistInspirationVote(pending);
        voteRequestsRef.current.set(key, pending);
        voteUncertainRef.current.delete(key);
        setVoteVerificationIds((current) => {
          if (!current.has(id)) return current;
          const next = new Set(current);
          next.delete(id);
          return next;
        });
        setVoteRetryIds((current) => new Set(current).add(id));
        addNotification({
          title: '点赞状态已核实，可安全重试',
          message: '服务器尚未找到这次请求；再次操作会沿用原请求编号，不会重复切换状态。',
          type: 'info',
        });
      } catch {
        if (useAuthStore.getState().user?.id !== userId) return;
        pending.needsVerification = true;
        persistInspirationVote(pending);
        voteRequestsRef.current.set(key, pending);
        voteUncertainRef.current.add(key);
        setVoteVerificationIds((current) => new Set(current).add(id));
        addNotification({
          title: '点赞结果待确认',
          message: '请求未获确认，且请求结果与当前状态暂时无法读取。已保存原请求编号并暂停再次操作；请只读重试核实。',
          type: 'warning',
        });
      }
    } finally {
      voteInFlightRef.current.delete(key);
      if (useAuthStore.getState().user?.id === userId) {
        setVotePendingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const verifyVoteState = (id: number) => {
    const userId = actorId;
    if (userId === undefined) return;
    const key = voteRecoveryKey(userId, id);
    if (voteVerificationInFlightRef.current.has(key)) return;
    const pending = voteRequestsRef.current.get(key) || readStoredInspirationVote(userId, id);
    if (!pending) return;
    voteRequestsRef.current.set(key, pending);
    void recoveryReadbacks.verifyVote(pending, {
      onStart: () => {
        voteVerificationInFlightRef.current.add(key);
        setVotePendingIds((current) => new Set(current).add(id));
      },
      onDeleted: () => {
        finishConfirmedDelete(id);
        clearVoteRecovery(pending);
        addNotification({ title: '点赞记录已核实', message: '对应灵感已删除，已清理本地待确认状态。', type: 'info' });
      },
      onRequestStatus: (requestStatus) => {
        syncInspirationPatch(id, { voted: requestStatus.voted, votes: requestStatus.votes });
        clearVoteRecovery(pending);
        addNotification({
          title: '点赞状态已核实',
          message: requestStatus.voted ? '服务器显示当前已点赞，列表已同步。' : '服务器显示当前未点赞，列表已同步。',
          type: 'info',
        });
      },
      onDetailStatus: (latest) => {
        syncInspirationPatch(id, { voted: latest.inspiration.voted, votes: latest.inspiration.votes });
        pending.needsVerification = false;
        persistInspirationVote(pending);
        voteRequestsRef.current.set(key, pending);
        voteUncertainRef.current.delete(key);
        setVoteVerificationIds((current) => {
          if (!current.has(id)) return current;
          const next = new Set(current);
          next.delete(id);
          return next;
        });
        setVoteRetryIds((current) => new Set(current).add(id));
        addNotification({
          title: '点赞状态已核实，可安全重试',
          message: '服务器尚未找到这次请求；再次操作会沿用原请求编号，不会重复切换状态。',
          type: 'info',
        });
      },
      onError: () => {
        pending.needsVerification = true;
        persistInspirationVote(pending);
        voteRequestsRef.current.set(key, pending);
        voteUncertainRef.current.add(key);
        addNotification({
          title: '仍无法核实点赞状态',
          message: '本次只读读取未成功；点赞操作仍保持暂停，请稍后重试核实。',
          type: 'error',
        });
      },
      onFinish: () => {
        voteVerificationInFlightRef.current.delete(key);
        setVotePendingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      },
    });
  };

  return { handleVote, verifyVoteState };
}
