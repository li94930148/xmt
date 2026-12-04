import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { WorkflowTemplateDetail } from './useWorkflowTemplateData';
import type { WorkflowTemplateDetailLoadFailure } from '../../components/workflow/WorkflowTemplateRecoveryNotices';

export interface WorkflowTemplateSelectionOptions {
  currentUserId: number | null;
  isCurrentActor: (actorId: number) => boolean;
  canStart: () => boolean;
  fetchDetail: (templateId: number) => Promise<WorkflowTemplateDetail | null>;
  onSelect: (detail: WorkflowTemplateDetail) => void;
}

type DetailReadTicket = {
  actorId: number;
  generation: number;
  templateId: number;
};

export function useWorkflowTemplateSelection(options: WorkflowTemplateSelectionOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const activeActorRef = useRef(options.currentUserId);
  const generationRef = useRef(0);
  const activeRequestRef = useRef<DetailReadTicket | null>(null);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [loadFailure, setLoadFailure] = useState<WorkflowTemplateDetailLoadFailure>(null);

  useLayoutEffect(() => {
    if (activeActorRef.current === options.currentUserId) return;
    activeActorRef.current = options.currentUserId;
    generationRef.current += 1;
    activeRequestRef.current = null;
    setLoadingId(null);
    setLoadFailure(null);
  }, [options.currentUserId]);

  const isCurrentTicket = useCallback((ticket: DetailReadTicket) => (
    activeRequestRef.current === ticket
      && generationRef.current === ticket.generation
      && activeActorRef.current === ticket.actorId
      && optionsRef.current.currentUserId === ticket.actorId
      && optionsRef.current.isCurrentActor(ticket.actorId)
  ), []);

  const loadForEdit = useCallback(async (templateId: number, templateName: string) => {
    const current = optionsRef.current;
    const actorId = current.currentUserId;
    if (!Number.isSafeInteger(actorId) || Number(actorId) <= 0
      || activeActorRef.current !== actorId
      || !current.isCurrentActor(Number(actorId))
      || activeRequestRef.current
      || !current.canStart()) return;

    const ticket: DetailReadTicket = {
      actorId: Number(actorId),
      generation: ++generationRef.current,
      templateId,
    };
    activeRequestRef.current = ticket;
    setLoadingId(templateId);

    try {
      const detail = await current.fetchDetail(templateId);
      if (!isCurrentTicket(ticket)) return;
      if (!detail) {
        setLoadFailure({ id: templateId, name: templateName });
        return;
      }
      setLoadFailure(null);
      optionsRef.current.onSelect(detail);
    } finally {
      if (isCurrentTicket(ticket)) {
        activeRequestRef.current = null;
        setLoadingId(null);
      }
    }
  }, [isCurrentTicket]);

  const dismissLoadFailure = useCallback(() => setLoadFailure(null), []);

  return {
    loadingId,
    loadFailure,
    isInFlight: () => activeRequestRef.current !== null,
    loadForEdit,
    dismissLoadFailure,
  };
}
