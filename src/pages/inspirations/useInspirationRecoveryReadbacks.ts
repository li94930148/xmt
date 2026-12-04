import { useCallback, useEffect, useRef } from 'react';
import {
  getInspirationCreateRequest,
  getInspirationDetailForRecovery,
  getInspirationVoteRequest,
} from '../../api';
import { getInspirationDeleteStatus } from '../../api/inspirations';
import type { PendingCommentRequest, PendingInspirationCreate, PendingInspirationVote } from '../inspirationRecoveryStorage';
import { useAuthStore } from '../../store';

export type InspirationReadbackOutcome<T> =
  | { status: 'read'; value: T }
  | { status: 'stale' };

export type InspirationReadbackSession<T> = {
  isCurrent: () => boolean;
  result: Promise<InspirationReadbackOutcome<T>>;
};

export type InspirationVoteReadback =
  | { source: 'request'; status: NonNullable<Awaited<ReturnType<typeof getInspirationVoteRequest>>> }
  | { source: 'detail'; detail: Awaited<ReturnType<typeof getInspirationDetailForRecovery>> };

type VerificationLifecycle = {
  onStart?: () => void;
  onError: (error: unknown) => void;
  onFinish?: () => void;
};

type VerificationHandlers<T> = VerificationLifecycle & { onRead: (value: T) => void };

type CreateVerificationHandlers = VerificationLifecycle & {
  onCreated: (inspiration: Extract<NonNullable<Awaited<ReturnType<typeof getInspirationCreateRequest>>>, { deleted: false }>['inspiration']) => void;
  onDeleted: () => void;
  onNotFound: () => void;
};

type VoteStatus = Extract<NonNullable<Awaited<ReturnType<typeof getInspirationVoteRequest>>>, { inspirationId: number }>;

type VoteVerificationHandlers = VerificationLifecycle & {
  onDeleted: () => void;
  onRequestStatus: (status: VoteStatus) => void;
  onDetailStatus: (detail: Awaited<ReturnType<typeof getInspirationDetailForRecovery>>) => void;
};

export function useInspirationRecoveryReadbacks() {
  const mountedRef = useRef(false);
  const actorGenerationRef = useRef(0);
  const inFlightRef = useRef(new Map<string, symbol>());

  useEffect(() => {
    mountedRef.current = true;
    const inFlight = inFlightRef.current;
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.user?.id === previous.user?.id) return;
      actorGenerationRef.current += 1;
      inFlight.clear();
    });

    return () => {
      mountedRef.current = false;
      actorGenerationRef.current += 1;
      inFlight.clear();
      unsubscribe();
    };
  }, []);

  const startReadback = useCallback(<T,>(
    scope: string,
    actorId: number,
    read: () => Promise<T>,
  ): InspirationReadbackSession<T> | null => {
    if (!mountedRef.current || useAuthStore.getState().user?.id !== actorId || inFlightRef.current.has(scope)) return null;

    const generation = actorGenerationRef.current;
    const requestToken = Symbol(scope);
    inFlightRef.current.set(scope, requestToken);
    const isCurrent = () => mountedRef.current
      && actorGenerationRef.current === generation
      && useAuthStore.getState().user?.id === actorId;

    const result = (async (): Promise<InspirationReadbackOutcome<T>> => {
      try {
        const value = await read();
        return isCurrent() ? { status: 'read', value } : { status: 'stale' };
      } catch (error) {
        if (!isCurrent()) return { status: 'stale' };
        throw error;
      } finally {
        if (inFlightRef.current.get(scope) === requestToken) inFlightRef.current.delete(scope);
      }
    })();

    return { isCurrent, result };
  }, []);

  const readCreate = useCallback((pending: PendingInspirationCreate) => (
    startReadback(
      `create:${pending.userId}:${pending.clientRequestId}`,
      pending.userId,
      () => getInspirationCreateRequest(pending.clientRequestId),
    )
  ), [startReadback]);

  const readVote = useCallback((pending: PendingInspirationVote) => (
    startReadback(`vote:${pending.userId}:${pending.inspirationId}`, pending.userId, async (): Promise<InspirationVoteReadback> => {
      const status = await getInspirationVoteRequest(pending.clientRequestId);
      if (status) return { source: 'request', status };
      return { source: 'detail', detail: await getInspirationDetailForRecovery(pending.inspirationId) };
    })
  ), [startReadback]);

  const readDelete = useCallback((actorId: number, inspirationId: number) => (
    startReadback(`delete:${actorId}:${inspirationId}`, actorId, () => getInspirationDeleteStatus(inspirationId))
  ), [startReadback]);

  const readPromotion = useCallback((actorId: number, inspirationId: number) => (
    startReadback(`promotion:${actorId}:${inspirationId}`, actorId, () => getInspirationDetailForRecovery(inspirationId))
  ), [startReadback]);

  const readComment = useCallback((pending: PendingCommentRequest) => (
    startReadback(
      `comment:${pending.userId}:${pending.inspirationId}`,
      pending.userId,
      () => getInspirationDetailForRecovery(pending.inspirationId),
    )
  ), [startReadback]);

  const runReadback = useCallback(async <T,>(
    session: InspirationReadbackSession<T> | null,
    handlers: VerificationLifecycle,
    onRead: (value: T) => void,
  ): Promise<void> => {
    if (!session) return;
    handlers.onStart?.();
    try {
      const outcome = await session.result;
      if (outcome.status === 'stale' || !session.isCurrent()) return;
      onRead(outcome.value);
    } catch (error) {
      if (session.isCurrent()) handlers.onError(error);
    } finally {
      if (session.isCurrent()) handlers.onFinish?.();
    }
  }, []);

  const verifyCreate = useCallback((pending: PendingInspirationCreate, handlers: CreateVerificationHandlers) => (
    runReadback(readCreate(pending), {
      onStart: handlers.onStart,
      onError: handlers.onError,
      onFinish: handlers.onFinish,
    }, (result) => {
      if (result?.deleted) handlers.onDeleted();
      else if (result) handlers.onCreated(result.inspiration);
      else handlers.onNotFound();
    })
  ), [readCreate, runReadback]);

  const verifyVote = useCallback((pending: PendingInspirationVote, handlers: VoteVerificationHandlers) => (
    runReadback(readVote(pending), {
      onStart: handlers.onStart,
      onError: handlers.onError,
      onFinish: handlers.onFinish,
    }, (result) => {
      if (result.source === 'detail') {
        handlers.onDetailStatus(result.detail);
      } else if ('deleted' in result.status) {
        handlers.onDeleted();
      } else {
        if (result.status.inspirationId !== pending.inspirationId) throw new Error('VOTE_REQUEST_TARGET_MISMATCH');
        handlers.onRequestStatus(result.status);
      }
    })
  ), [readVote, runReadback]);

  const verifyDelete = useCallback((actorId: number, inspirationId: number, handlers: VerificationHandlers<'present' | 'missing'>) => (
    runReadback(readDelete(actorId, inspirationId), handlers, handlers.onRead)
  ), [readDelete, runReadback]);

  const verifyPromotion = useCallback((actorId: number, inspirationId: number, handlers: VerificationHandlers<Awaited<ReturnType<typeof getInspirationDetailForRecovery>>>) => (
    runReadback(readPromotion(actorId, inspirationId), handlers, handlers.onRead)
  ), [readPromotion, runReadback]);

  const verifyComment = useCallback((pending: PendingCommentRequest, handlers: VerificationHandlers<Awaited<ReturnType<typeof getInspirationDetailForRecovery>>>) => (
    runReadback(readComment(pending), handlers, handlers.onRead)
  ), [readComment, runReadback]);

  return { readCreate, readVote, readDelete, readPromotion, readComment, verifyCreate, verifyVote, verifyDelete, verifyPromotion, verifyComment };
}
