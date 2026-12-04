import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { deleteShooting, getShootingCompletionStatus, getShootingDeleteStatus, updateShooting } from '../api';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { getWorkflowStatusLabel } from '../platform/workflow-status-labels';
import { Shooting } from '../types';
import { celebrateMilestone } from '../utils/confetti';
import {
  loadPendingShootingCompletionVerification,
  loadPendingShootingDeleteVerification,
  persistPendingShootingCompletionVerification,
  persistPendingShootingDeleteVerification,
  removeStoredShootingVerification,
  type PendingShootingCompletionVerification,
  type PendingShootingDeleteVerification,
} from './shootingMutationRecoveryStorage';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type Props = {
  actorId: number | undefined;
  page: number;
  shootings: Shooting[];
  hasOtherPendingWrite: boolean;
  mutationLockRef: MutableRefObject<boolean>;
  fetchData: (page: number) => Promise<boolean>;
  refreshAfterConfirmedMutation: (action: string, page: number) => Promise<boolean>;
  setMutationLoading: Dispatch<SetStateAction<boolean>>;
  setShootings: Dispatch<SetStateAction<Shooting[]>>;
  setTotal: Dispatch<SetStateAction<number>>;
  setPage: Dispatch<SetStateAction<number>>;
  addNotification: (notification: Notification) => void;
  onUncertainOperation: () => void;
};

function isDefinitiveShootingRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![404, 408, 425, 429].includes(status);
}

export function useShootingTransitionWorkflow({
  actorId,
  page,
  shootings,
  hasOtherPendingWrite,
  mutationLockRef,
  fetchData,
  refreshAfterConfirmedMutation,
  setMutationLoading,
  setShootings,
  setTotal,
  setPage,
  addNotification,
  onUncertainOperation,
}: Props) {
  const [pendingDeleteVerification, setPendingDeleteVerification] = useState<PendingShootingDeleteVerification | null>(null);
  const [pendingCompletionVerification, setPendingCompletionVerification] = useState<PendingShootingCompletionVerification | null>(null);
  const [deleteVerificationActorIds, setDeleteVerificationActorIds] = useState<Set<number>>(() => new Set());
  const [deleteVerificationNotice, setDeleteVerificationNotice] = useState<string | null>(null);
  const [completionVerificationActorIds, setCompletionVerificationActorIds] = useState<Set<number>>(() => new Set());
  const [completionVerificationNotice, setCompletionVerificationNotice] = useState<string | null>(null);
  const actorIdRef = useRef(actorId);
  actorIdRef.current = actorId;
  const deleteVerificationLocksRef = useRef(new Set<number>());
  const completionVerificationLocksRef = useRef(new Set<number>());
  const restoredDeleteActorRef = useRef<number | undefined | null>(null);
  const restoredCompletionActorRef = useRef<number | undefined | null>(null);
  const deleteVerificationLoading = actorId !== undefined && deleteVerificationActorIds.has(actorId);
  const completionVerificationLoading = actorId !== undefined && completionVerificationActorIds.has(actorId);
  const mutationWritesLocked = Boolean(pendingDeleteVerification || pendingCompletionVerification || hasOtherPendingWrite);

  const verifyDeleteStatus = useCallback(async (
    pending: PendingShootingDeleteVerification,
    operationError?: unknown,
  ) => {
    const userId = actorId;
    if (userId === undefined || actorIdRef.current !== userId || deleteVerificationLocksRef.current.has(userId)) return;
    deleteVerificationLocksRef.current.add(userId);
    setDeleteVerificationActorIds((current) => new Set(current).add(userId));
    setPendingDeleteVerification({ ...pending, readError: null });
    setDeleteVerificationNotice(null);
    try {
      const status = await getShootingDeleteStatus(pending.id);
      if (actorIdRef.current !== userId) return;
      removeStoredShootingVerification(userId, 'delete', pending.id);
      setPendingDeleteVerification(null);
      setPage(pending.page);
      if (status === 'deleted') {
        setShootings((current) => current.filter((item) => item.id !== pending.id));
        setTotal((current) => Math.max(0, current - 1));
        addNotification({ title: '删除已确认', message: `服务器确认“${pending.topicTitle}”已删除；未重复发送删除请求。`, type: 'success' });
        await refreshAfterConfirmedMutation('已只读核实制作计划删除', pending.page);
      } else {
        const operationMessage = getUserFacingErrorMessage(operationError, '');
        setDeleteVerificationNotice(
          `服务器确认“${pending.topicTitle}”仍存在；本次没有重复删除。请核对列表后，再由你决定是否重新发起删除。${operationMessage ? ` ${operationMessage}` : ''}`,
        );
        const refreshed = await fetchData(pending.page);
        if (!refreshed) setDeleteVerificationNotice((current) => `${current || ''} 列表读取失败，可稍后重新加载。`);
      }
    } catch (error) {
      if (actorIdRef.current !== userId) return;
      const operationMessage = getUserFacingErrorMessage(operationError, '');
      const readError = getUserFacingErrorMessage(error, '');
      setPendingDeleteVerification({
        ...pending,
        readError: `删除请求未获确认${operationMessage ? `（${operationMessage}）` : ''}，制作计划状态也暂时无法读取${readError ? `（${readError}）` : ''}。请只读重试核实，不要重复删除。`,
      });
    } finally {
      deleteVerificationLocksRef.current.delete(userId);
      setDeleteVerificationActorIds((current) => {
        if (!current.has(userId)) return current;
        const next = new Set(current);
        next.delete(userId);
        return next;
      });
    }
  }, [actorId, addNotification, fetchData, refreshAfterConfirmedMutation, setPage, setShootings, setTotal]);

  useEffect(() => {
    if (restoredDeleteActorRef.current === actorId) return;
    restoredDeleteActorRef.current = actorId;
    const pending = loadPendingShootingDeleteVerification(actorId);
    setPendingDeleteVerification(pending);
    setDeleteVerificationNotice(null);
    if (pending && actorId !== undefined) void verifyDeleteStatus(pending);
  }, [actorId, verifyDeleteStatus]);

  const verifyCompletionStatus = useCallback(async (
    pending: PendingShootingCompletionVerification,
    operationError?: unknown,
  ) => {
    const userId = actorId;
    if (userId === undefined || actorIdRef.current !== userId || completionVerificationLocksRef.current.has(userId)) return;
    completionVerificationLocksRef.current.add(userId);
    setCompletionVerificationActorIds((current) => new Set(current).add(userId));
    setPendingCompletionVerification({ ...pending, readError: null });
    setCompletionVerificationNotice(null);
    try {
      const status = await getShootingCompletionStatus(pending.id);
      if (actorIdRef.current !== userId) return;
      removeStoredShootingVerification(userId, 'completion', pending.id);
      setPendingCompletionVerification(null);
      setPage(pending.page);
      if (status.state === 'completed') {
        setShootings((current) => current.map((item) => item.id === pending.id ? { ...item, status: 'completed' } : item));
        addNotification({ title: '完成已确认', message: `服务器确认“${pending.topicTitle}”已完成；未重复提交完成操作。`, type: 'success' });
        celebrateMilestone();
        await refreshAfterConfirmedMutation('已只读核实成片制作完成', pending.page);
      } else if (status.state === 'missing') {
        setShootings((current) => current.filter((item) => item.id !== pending.id));
        setTotal((current) => Math.max(0, current - 1));
        setCompletionVerificationNotice(`服务器未找到“${pending.topicTitle}”这条制作计划；本次没有重复提交完成操作。列表已更新，请核对关联状态。`);
        const refreshed = await fetchData(pending.page);
        if (!refreshed) setCompletionVerificationNotice((current) => `${current || ''} 列表读取失败，可稍后重新加载。`);
      } else {
        setShootings((current) => current.map((item) => item.id === pending.id ? { ...item, status: status.status } : item));
        const operationMessage = getUserFacingErrorMessage(operationError, '');
        setCompletionVerificationNotice(
          `服务器确认“${pending.topicTitle}”当前状态为“${getWorkflowStatusLabel('shooting', status.status)}”；本次没有重复提交完成操作。请核对后，再由你决定是否重新确认。${operationMessage ? ` ${operationMessage}` : ''}`,
        );
        const refreshed = await fetchData(pending.page);
        if (!refreshed) setCompletionVerificationNotice((current) => `${current || ''} 列表读取失败，可稍后重新加载。`);
      }
    } catch (error) {
      if (actorIdRef.current !== userId) return;
      const operationMessage = getUserFacingErrorMessage(operationError, '');
      const readError = getUserFacingErrorMessage(error, '');
      setPendingCompletionVerification({
        ...pending,
        readError: `完成操作结果未获确认${operationMessage ? `（${operationMessage}）` : ''}，制作计划状态也暂时无法读取${readError ? `（${readError}）` : ''}。请只读重试核实，不要重复提交完成操作。`,
      });
    } finally {
      completionVerificationLocksRef.current.delete(userId);
      setCompletionVerificationActorIds((current) => {
        if (!current.has(userId)) return current;
        const next = new Set(current);
        next.delete(userId);
        return next;
      });
    }
  }, [actorId, addNotification, fetchData, refreshAfterConfirmedMutation, setPage, setShootings, setTotal]);

  useEffect(() => {
    if (restoredCompletionActorRef.current === actorId) return;
    restoredCompletionActorRef.current = actorId;
    const pending = loadPendingShootingCompletionVerification(actorId);
    setPendingCompletionVerification(pending);
    setCompletionVerificationNotice(null);
    if (pending && actorId !== undefined) void verifyCompletionStatus(pending);
  }, [actorId, verifyCompletionStatus]);

  const handleDelete = async (id: number): Promise<boolean> => {
    if (mutationLockRef.current || mutationWritesLocked) return false;
    if (actorId === undefined) {
      addNotification({ title: '删除暂不可用', message: '当前登录身份尚未确认，请刷新后再试。', type: 'error' });
      return false;
    }
    const pending: PendingShootingDeleteVerification = {
      id,
      topicTitle: shootings.find((item) => item.id === id)?.topic_title || '该制作计划',
      page,
      readError: null,
    };
    try {
      persistPendingShootingDeleteVerification(actorId, pending);
    } catch (error) {
      addNotification({ title: '删除未发送', message: getUserFacingErrorMessage(error, '无法安全保存删除恢复信息；本次没有发送删除请求。'), type: 'error' });
      return false;
    }
    mutationLockRef.current = true;
    setMutationLoading(true);
    try {
      await deleteShooting(id);
      if (actorIdRef.current !== actorId) return false;
      removeStoredShootingVerification(actorId, 'delete', id);
      addNotification({ title: '删除成功', message: '服务端已确认制作计划删除', type: 'success' });
      const remaining = shootings.length === 1 && page > 1 ? page - 1 : page;
      setShootings((current) => current.filter((shooting) => shooting.id !== id));
      setTotal((current) => Math.max(0, current - 1));
      if (remaining !== page) setPage(remaining);
      await refreshAfterConfirmedMutation('制作计划删除', remaining);
      return true;
    } catch (error) {
      if (actorIdRef.current !== actorId) return false;
      if (!isDefinitiveShootingRejection(error)) {
        onUncertainOperation();
        await verifyDeleteStatus(pending, error);
        return false;
      }
      removeStoredShootingVerification(actorId, 'delete', id);
      addNotification({ title: '删除失败', message: getUserFacingErrorMessage(error, '制作计划删除失败，请检查后重试。'), type: 'error' });
      return false;
    } finally {
      mutationLockRef.current = false;
      setMutationLoading(false);
    }
  };

  const handleComplete = async (shooting: Shooting): Promise<boolean> => {
    if (mutationLockRef.current || mutationWritesLocked) return false;
    if (actorId === undefined) {
      addNotification({ title: '完成暂不可用', message: '当前登录身份尚未确认，请刷新后再试。', type: 'error' });
      return false;
    }
    setCompletionVerificationNotice(null);
    const pending: PendingShootingCompletionVerification = {
      id: shooting.id,
      topicTitle: shooting.topic_title || '该制作计划',
      page,
      readError: null,
    };
    try {
      persistPendingShootingCompletionVerification(actorId, pending);
    } catch (error) {
      addNotification({ title: '完成未发送', message: getUserFacingErrorMessage(error, '无法安全保存完成恢复信息；本次没有发送状态更新。'), type: 'error' });
      return false;
    }
    mutationLockRef.current = true;
    setMutationLoading(true);
    try {
      await updateShooting(shooting.id, { topic_id: shooting.topic_id, status: 'completed' });
      if (actorIdRef.current !== actorId) return false;
      removeStoredShootingVerification(actorId, 'completion', shooting.id);
      addNotification({ title: '完成成功', message: '服务端已确认成片制作完成，已流转到发布管理环节', type: 'success' });
      setShootings((current) => current.map((item) => item.id === shooting.id ? { ...item, status: 'completed' } : item));
      celebrateMilestone();
      await refreshAfterConfirmedMutation('成片制作完成', page);
      return true;
    } catch (error) {
      if (actorIdRef.current !== actorId) return false;
      if (!isDefinitiveShootingRejection(error)) {
        onUncertainOperation();
        await verifyCompletionStatus(pending, error);
        return false;
      }
      removeStoredShootingVerification(actorId, 'completion', shooting.id);
      addNotification({ title: '操作失败', message: getUserFacingErrorMessage(error, '成片制作暂时无法完成，请稍后重试。'), type: 'error' });
      return false;
    } finally {
      mutationLockRef.current = false;
      setMutationLoading(false);
    }
  };

  return {
    pendingDeleteVerification,
    pendingCompletionVerification,
    deleteVerificationLoading,
    deleteVerificationNotice,
    completionVerificationLoading,
    completionVerificationNotice,
    mutationWritesLocked,
    handleDelete,
    handleComplete,
    verifyDeleteStatus,
    verifyCompletionStatus,
  };
}
