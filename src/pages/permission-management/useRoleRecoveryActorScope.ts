import { useCallback, useLayoutEffect, useState } from 'react';
import type { SetStateAction } from 'react';
import {
  loadPendingRoleCreateVerification,
  loadPendingRoleDeleteVerification,
  loadPendingRoleVerification,
  type PendingRoleCreateVerification,
  type PendingRoleDeleteVerification,
  type PendingRoleVerification,
} from './roleRecoveryStorage.js';

interface RoleRecoveryActorState {
  actorId: number | undefined;
  generation: number;
  pendingRoleVerification: PendingRoleVerification | null;
  pendingRoleCreateVerification: PendingRoleCreateVerification | null;
  pendingRoleDeleteVerification: PendingRoleDeleteVerification | null;
}

function readActorRecoveryState(actorId: number | undefined, generation: number): RoleRecoveryActorState {
  return {
    actorId,
    generation,
    pendingRoleVerification: loadPendingRoleVerification(actorId),
    pendingRoleCreateVerification: loadPendingRoleCreateVerification(actorId),
    pendingRoleDeleteVerification: loadPendingRoleDeleteVerification(actorId),
  };
}

function resolveState<T>(action: SetStateAction<T>, current: T): T {
  return typeof action === 'function' ? (action as (previous: T) => T)(current) : action;
}

export function useRoleRecoveryActorScope(actorId: number | undefined) {
  const [scope, setScope] = useState(() => readActorRecoveryState(actorId, 0));

  useLayoutEffect(() => {
    setScope((current) => current.actorId === actorId ? current : readActorRecoveryState(actorId, current.generation + 1));
  }, [actorId]);

  const setPendingRoleVerification = useCallback((action: SetStateAction<PendingRoleVerification | null>) => {
    setScope((current) => current.actorId === actorId && current.generation === scope.generation
      ? { ...current, pendingRoleVerification: resolveState(action, current.pendingRoleVerification) }
      : current);
  }, [actorId, scope.generation]);

  const setPendingRoleCreateVerification = useCallback((action: SetStateAction<PendingRoleCreateVerification | null>) => {
    setScope((current) => current.actorId === actorId && current.generation === scope.generation
      ? { ...current, pendingRoleCreateVerification: resolveState(action, current.pendingRoleCreateVerification) }
      : current);
  }, [actorId, scope.generation]);

  const setPendingRoleDeleteVerification = useCallback((action: SetStateAction<PendingRoleDeleteVerification | null>) => {
    setScope((current) => current.actorId === actorId && current.generation === scope.generation
      ? { ...current, pendingRoleDeleteVerification: resolveState(action, current.pendingRoleDeleteVerification) }
      : current);
  }, [actorId, scope.generation]);

  const actorScopeReady = scope.actorId === actorId;
  return {
    actorScopeReady,
    pendingRoleVerification: actorScopeReady ? scope.pendingRoleVerification : null,
    setPendingRoleVerification,
    pendingRoleCreateVerification: actorScopeReady ? scope.pendingRoleCreateVerification : null,
    setPendingRoleCreateVerification,
    pendingRoleDeleteVerification: actorScopeReady ? scope.pendingRoleDeleteVerification : null,
    setPendingRoleDeleteVerification,
  };
}
