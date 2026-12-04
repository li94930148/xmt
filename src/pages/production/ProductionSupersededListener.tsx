import { useEffect } from 'react';
import { COLLABORATION_EVENTS, type VersionSupersededPayload } from '../../collaboration/core/events';
import { useSocket } from '../../hooks/useSocket';

export default function ProductionSupersededListener({
  productionId,
  version,
  userId,
  onSuperseded,
}: {
  productionId: number;
  version: string;
  userId: number;
  onSuperseded: (payload: VersionSupersededPayload) => void;
}) {
  const socket = useSocket();

  useEffect(() => {
    if (!socket) return undefined;
    const handleSuperseded = (payload: VersionSupersededPayload) => {
      if (payload.productionId !== productionId || payload.fromVersion !== version || payload.createdBy.id === userId) return;
      onSuperseded(payload);
    };
    socket.on(COLLABORATION_EVENTS.VERSION_SUPERSEDED, handleSuperseded);
    return () => { socket.off(COLLABORATION_EVENTS.VERSION_SUPERSEDED, handleSuperseded); };
  }, [onSuperseded, productionId, socket, userId, version]);

  return null;
}
