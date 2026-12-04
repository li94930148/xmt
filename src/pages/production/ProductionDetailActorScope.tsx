import { Fragment, type ReactNode } from 'react';

type ProductionDetailActorScopeProps = {
  actorId: number | undefined;
  children: ReactNode;
};

export function ProductionDetailActorScope({ actorId, children }: ProductionDetailActorScopeProps) {
  return <Fragment key={actorId ?? 'signed-out'}>{children}</Fragment>;
}
