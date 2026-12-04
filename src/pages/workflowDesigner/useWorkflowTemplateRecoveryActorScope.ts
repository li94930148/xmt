import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  WorkflowTemplateDeleteRecovery,
  WorkflowTemplateDeleteRecoveryRead,
} from '../workflowTemplateDeleteRecovery';
import {
  sameWorkflowTemplateDeleteRecovery,
} from '../workflowTemplateDeleteRecovery';
import type {
  WorkflowTemplateUpdateRecovery,
  WorkflowTemplateUpdateRecoveryRead,
} from '../workflowTemplateUpdateRecovery';
import { sameWorkflowTemplateUpdateRecovery } from '../workflowTemplateUpdateRecovery';
import {
  readDeleteRecoveryForActor,
  readUpdateRecoveryForActor,
} from './workflowTemplateRecoveryBrowserStorage';
import type {
  WorkflowTemplateDeleteRecoveryNoticeState,
  WorkflowTemplateUpdateRecoveryNoticeState,
} from '../../components/workflow/WorkflowTemplateRecoveryNotices';

export interface WorkflowTemplateRecoveryActorScopeOptions {
  currentUserId: number | null;
  initialUpdateRecovery: WorkflowTemplateUpdateRecoveryRead;
  initialDeleteRecovery: WorkflowTemplateDeleteRecoveryRead;
  isCurrentActor: (actorId: number) => boolean;
  restoreUpdate: (recovery: WorkflowTemplateUpdateRecovery) => void;
  clearEditingTemplate: () => void;
  clearDeleteTarget: () => void;
}

function validUpdateRecovery(read: WorkflowTemplateUpdateRecoveryRead) {
  return read && read !== 'invalid' ? read : null;
}

function validDeleteRecovery(read: WorkflowTemplateDeleteRecoveryRead) {
  return read && read !== 'invalid' ? read : null;
}

export function useWorkflowTemplateRecoveryActorScope(options: WorkflowTemplateRecoveryActorScopeOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const initialUpdateRecovery = validUpdateRecovery(options.initialUpdateRecovery);
  const initialDeleteRecovery = validDeleteRecovery(options.initialDeleteRecovery);
  const [pendingUpdateRecovery, setPendingUpdateRecovery] = useState<WorkflowTemplateUpdateRecovery | null>(initialUpdateRecovery);
  const pendingUpdateRecoveryRef = useRef<WorkflowTemplateUpdateRecovery | null>(initialUpdateRecovery);
  pendingUpdateRecoveryRef.current = pendingUpdateRecovery;
  const [updateRecoveryState, setUpdateRecoveryState] = useState<WorkflowTemplateUpdateRecoveryNoticeState>(initialUpdateRecovery ? 'checking' : null);
  const [updateRecoveryInvalid, setUpdateRecoveryInvalid] = useState(options.initialUpdateRecovery === 'invalid');
  const [updateRecoveryNotice, setUpdateRecoveryNotice] = useState<string | null>(null);

  const [pendingDeleteRecovery, setPendingDeleteRecovery] = useState<WorkflowTemplateDeleteRecovery | null>(initialDeleteRecovery);
  const pendingDeleteRecoveryRef = useRef<WorkflowTemplateDeleteRecovery | null>(initialDeleteRecovery);
  pendingDeleteRecoveryRef.current = pendingDeleteRecovery;
  const [deleteRecoveryState, setDeleteRecoveryState] = useState<WorkflowTemplateDeleteRecoveryNoticeState>(initialDeleteRecovery ? 'checking' : null);
  const [deleteRecoveryInvalid, setDeleteRecoveryInvalid] = useState(options.initialDeleteRecovery === 'invalid');
  const [deleteRecoveryNotice, setDeleteRecoveryNotice] = useState<string | null>(null);

  const activeUpdateRecoveryActorRef = useRef<number | null>(options.currentUserId);
  const activeDeleteRecoveryActorRef = useRef<number | null>(options.currentUserId);

  const isCurrentTemplateUpdateRecovery = useCallback((recovery: WorkflowTemplateUpdateRecovery) => {
    const current = optionsRef.current;
    return current.isCurrentActor(recovery.actorId)
      && activeUpdateRecoveryActorRef.current === recovery.actorId
      && sameWorkflowTemplateUpdateRecovery(pendingUpdateRecoveryRef.current, recovery);
  }, []);
  const isCurrentTemplateUpdateActor = useCallback((actorId: number) => {
    const current = optionsRef.current;
    return current.isCurrentActor(actorId) && activeUpdateRecoveryActorRef.current === actorId;
  }, []);
  const isCurrentTemplateDeleteRecovery = useCallback((recovery: WorkflowTemplateDeleteRecovery) => {
    const current = optionsRef.current;
    return current.isCurrentActor(recovery.actorId)
      && activeDeleteRecoveryActorRef.current === recovery.actorId
      && sameWorkflowTemplateDeleteRecovery(pendingDeleteRecoveryRef.current, recovery);
  }, []);
  const isCurrentTemplateDeleteActor = useCallback((actorId: number) => {
    const current = optionsRef.current;
    return current.isCurrentActor(actorId) && activeDeleteRecoveryActorRef.current === actorId;
  }, []);

  useEffect(() => {
    const current = optionsRef.current;
    if (activeUpdateRecoveryActorRef.current === current.currentUserId
      && activeDeleteRecoveryActorRef.current === current.currentUserId) return;

    activeUpdateRecoveryActorRef.current = current.currentUserId;
    activeDeleteRecoveryActorRef.current = current.currentUserId;
    const updateStored = readUpdateRecoveryForActor(current.currentUserId);
    const updateRecovery = validUpdateRecovery(updateStored);
    const deleteStored = readDeleteRecoveryForActor(current.currentUserId);
    const deleteRecovery = validDeleteRecovery(deleteStored);
    pendingUpdateRecoveryRef.current = updateRecovery;
    pendingDeleteRecoveryRef.current = deleteRecovery;
    setPendingUpdateRecovery(updateRecovery);
    setUpdateRecoveryState(updateRecovery ? 'checking' : null);
    setUpdateRecoveryInvalid(updateStored === 'invalid');
    setUpdateRecoveryNotice(null);
    setPendingDeleteRecovery(deleteRecovery);
    setDeleteRecoveryState(deleteRecovery ? 'checking' : null);
    setDeleteRecoveryInvalid(deleteStored === 'invalid');
    setDeleteRecoveryNotice(null);
    current.clearDeleteTarget();
    if (updateRecovery) current.restoreUpdate(updateRecovery);
    else current.clearEditingTemplate();
  }, [options.currentUserId]);

  return {
    pendingUpdateRecovery,
    pendingUpdateRecoveryRef,
    setPendingUpdateRecovery,
    updateRecoveryState,
    setUpdateRecoveryState,
    updateRecoveryInvalid,
    setUpdateRecoveryInvalid,
    updateRecoveryNotice,
    setUpdateRecoveryNotice,
    pendingDeleteRecovery,
    pendingDeleteRecoveryRef,
    setPendingDeleteRecovery,
    deleteRecoveryState,
    setDeleteRecoveryState,
    deleteRecoveryInvalid,
    setDeleteRecoveryInvalid,
    deleteRecoveryNotice,
    setDeleteRecoveryNotice,
    isCurrentTemplateUpdateRecovery,
    isCurrentTemplateUpdateActor,
    isCurrentTemplateDeleteRecovery,
    isCurrentTemplateDeleteActor,
    updateRecoveryActorReady: activeUpdateRecoveryActorRef.current === options.currentUserId,
  };
}
