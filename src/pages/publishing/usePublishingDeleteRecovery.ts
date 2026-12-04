import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { deletePublishing, getPublishingDeleteStatus } from '../../api';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAppStore } from '../../store';
import type { Publishing as PublishingType } from '../../types';
import {
  isDefinitivePublishingDeleteRejection,
  loadPendingPublishingDeleteVerification,
  persistPublishingDeleteVerification,
  removeStoredPublishingDeleteVerification,
} from './recovery';
import type { PendingPublishingDeleteVerification, PublishingDeleteRecoveryRead } from './recovery';

type UsePublishingDeleteRecoveryOptions = {
  authUserId: number | undefined;
  otherWritesLocked: boolean;
  page: number;
  publishings: PublishingType[];
  setPage: Dispatch<SetStateAction<number>>;
  setPublishings: Dispatch<SetStateAction<PublishingType[]>>;
  setTotal: Dispatch<SetStateAction<number>>;
  fetchData: (requestedPage?: number) => Promise<boolean>;
  refreshAfterConfirmedMutation: (requestedPage: number, confirmedAction: string) => Promise<boolean>;
};

export function usePublishingDeleteRecovery({
  authUserId,
  otherWritesLocked,
  page,
  publishings,
  setPage,
  setPublishings,
  setTotal,
  fetchData,
  refreshAfterConfirmedMutation,
}: UsePublishingDeleteRecoveryOptions) {
  const addNotification = useAppStore((state) => state.addNotification);
  const [deleteTarget, setDeleteTarget] = useState<PublishingType | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteRecoveryReadState, setDeleteRecoveryReadState] = useState<PublishingDeleteRecoveryRead>(
    () => loadPendingPublishingDeleteVerification(authUserId),
  );
  const pendingDeleteVerification = deleteRecoveryReadState.kind === 'pending' ? deleteRecoveryReadState.pending : null;
  const deleteRecoveryReadError = deleteRecoveryReadState.kind === 'blocked' ? deleteRecoveryReadState.message : null;
  const deleteRecoveryActorId = deleteRecoveryReadState.userId;
  const initialRequestedPageRef = useRef(pendingDeleteVerification?.page ?? 1);
  const [deleteVerificationNotice, setDeleteVerificationNotice] = useState<string | null>(null);
  const [deleteVerificationLoading, setDeleteVerificationLoading] = useState(false);
  const deleteLockRef = useRef(false);
  const deleteVerificationLockRef = useRef(false);
  const restoredDeleteVerificationStartedRef = useRef(false);
  const authUserIdRef = useRef(authUserId);
  authUserIdRef.current = authUserId;
  const deleteRecoveryActorRef = useRef(authUserId);

  const setPendingDeleteVerification = useCallback((pending: PendingPublishingDeleteVerification | null) => {
    setDeleteRecoveryReadState(pending
      ? { kind: 'pending', userId: pending.userId, pending }
      : { kind: 'none', userId: authUserId });
  }, [authUserId]);

  const rereadDeleteRecovery = useCallback(() => {
    restoredDeleteVerificationStartedRef.current = false;
    setDeleteRecoveryReadState(loadPendingPublishingDeleteVerification(authUserId));
  }, [authUserId]);

  const deleteWritesLocked = Boolean(
    !Number.isSafeInteger(authUserId) || deleteRecoveryActorId !== authUserId || deleteRecoveryReadError
    || pendingDeleteVerification?.userId === authUserId,
  );
  const publishingWritesLocked = Boolean(otherWritesLocked || deleteWritesLocked);

  useEffect(() => {
    if (deleteRecoveryActorRef.current === authUserId) return;
    deleteRecoveryActorRef.current = authUserId;
    restoredDeleteVerificationStartedRef.current = false;
    setDeleteRecoveryReadState(loadPendingPublishingDeleteVerification(authUserId));
  }, [authUserId]);

  const verifyDeleteStatus = useCallback(async (
    pending: PendingPublishingDeleteVerification,
    operationError?: unknown,
  ) => {
    if (authUserIdRef.current !== pending.userId || authUserId !== pending.userId) return;
    if (deleteVerificationLockRef.current) return;
    deleteVerificationLockRef.current = true;
    setDeleteVerificationLoading(true);
    setPendingDeleteVerification({ ...pending, readError: null });
    setDeleteVerificationNotice(null);
    try {
      const status = await getPublishingDeleteStatus(pending.id);
      if (authUserIdRef.current !== pending.userId) return;
      if (!removeStoredPublishingDeleteVerification(pending.userId, pending.id)) {
        setPendingDeleteVerification({
          ...pending,
          readError: '服务器状态已读取，但恢复标记无法安全清理；为避免重复操作，发布页面继续锁定。请只读重试核实。',
        });
        return;
      }
      setPendingDeleteVerification(null);
      setPage(pending.page);
      if (status === 'deleted') {
        const wasVisible = publishings.some((item) => item.id === pending.id);
        setPublishings((current) => current.filter((item) => item.id !== pending.id));
        if (wasVisible) setTotal((current) => Math.max(0, current - 1));
        addNotification({ title: '删除已确认', message: `服务器确认发布记录「${pending.title}」已删除；未重复发送请求。`, type: 'success' });
        await refreshAfterConfirmedMutation(pending.page, `已只读核实发布记录「${pending.title}」已删除`);
      } else {
        const operationMessage = getUserFacingErrorMessage(operationError, '');
        setDeleteVerificationNotice(
          `服务器确认发布记录「${pending.title}」仍存在；本次没有重复删除。请核对当前记录后，再由你决定是否重新发起删除。${operationMessage ? ` ${operationMessage}` : ''}`,
        );
        const refreshed = await fetchData(pending.page);
        if (!refreshed) setDeleteVerificationNotice((current) => `${current || ''} 列表刷新失败，可稍后重新加载。`);
      }
    } catch (error) {
      if (authUserIdRef.current !== pending.userId) return;
      const operationMessage = getUserFacingErrorMessage(operationError, '');
      const readError = getUserFacingErrorMessage(error, '');
      setPendingDeleteVerification({
        ...pending,
        readError: `删除请求未获确认${operationMessage ? `（${operationMessage}）` : ''}，发布记录状态也暂时无法读取${readError ? `（${readError}）` : ''}。请只读重试核实，不要重复删除。`,
      });
    } finally {
      deleteVerificationLockRef.current = false;
      setDeleteVerificationLoading(false);
    }
  }, [addNotification, authUserId, fetchData, publishings, refreshAfterConfirmedMutation, setPage, setPendingDeleteVerification, setPublishings, setTotal]);

  useEffect(() => {
    if (restoredDeleteVerificationStartedRef.current || !pendingDeleteVerification
      || pendingDeleteVerification.userId !== authUserId || deleteRecoveryActorId !== authUserId) return;
    restoredDeleteVerificationStartedRef.current = true;
    void verifyDeleteStatus(pendingDeleteVerification);
  }, [authUserId, deleteRecoveryActorId, pendingDeleteVerification, verifyDeleteStatus]);

  const handleDelete = useCallback(async (id: number): Promise<boolean> => {
    if (publishingWritesLocked || !Number.isSafeInteger(authUserId) || Number(authUserId) < 1) return false;
    const pending: PendingPublishingDeleteVerification = {
      id,
      userId: Number(authUserId),
      title: publishings.find((publishing) => publishing.id === id)?.topic_title || '未命名发布内容',
      page,
      readError: null,
    };
    try {
      persistPublishingDeleteVerification(authUserId, pending);
    } catch {
      const message = '浏览器无法保存本次恢复信息；发布记录删除未发送。请检查会话存储后重试。';
      setDeleteVerificationNotice(message);
      addNotification({ title: '删除操作未发送', message, type: 'error' });
      return false;
    }
    try {
      await deletePublishing(id);
    } catch (error) {
      if (isDefinitivePublishingDeleteRejection(error)) {
        if (!removeStoredPublishingDeleteVerification(pending.userId, id)) {
          restoredDeleteVerificationStartedRef.current = true;
          await verifyDeleteStatus({ ...pending, readError: '删除请求已被服务器拒绝，但恢复标记暂时无法清理。' }, error);
          return false;
        }
        addNotification({ title: '删除失败', message: getUserFacingErrorMessage(error, '发布记录删除失败，请检查后重试。'), type: 'error' });
        return false;
      }
      restoredDeleteVerificationStartedRef.current = true;
      setDeleteTarget(null);
      await verifyDeleteStatus(pending, error);
      return false;
    }

    if (!removeStoredPublishingDeleteVerification(pending.userId, id)) {
      restoredDeleteVerificationStartedRef.current = true;
      setDeleteTarget(null);
      await verifyDeleteStatus({ ...pending, readError: '服务器已返回删除成功，但恢复标记尚未安全清理。' });
      return false;
    }
    setPendingDeleteVerification(null);

    const deletedRecord = publishings.find((publishing) => publishing.id === id);
    if (deletedRecord) {
      setPublishings((current) => current.filter((publishing) => publishing.id !== id));
      setTotal((current) => Math.max(0, current - 1));
    }
    addNotification({
      title: '删除成功',
      message: '服务端已确认发布记录删除',
      type: 'success',
    });

    const requestedPage = deletedRecord && publishings.length === 1 && page > 1 ? page - 1 : page;
    if (requestedPage !== page) setPage(requestedPage);
    await refreshAfterConfirmedMutation(requestedPage, '服务端已确认发布记录删除；该行已从当前页面移除，汇总可能尚未更新');
    return true;
  }, [addNotification, authUserId, page, publishings, publishingWritesLocked, refreshAfterConfirmedMutation, setPage, setPendingDeleteVerification, setPublishings, setTotal, verifyDeleteStatus]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget || publishingWritesLocked || deleteLockRef.current) return;
    deleteLockRef.current = true;
    setDeleteLoading(true);
    try {
      const deleted = await handleDelete(deleteTarget.id);
      if (deleted) setDeleteTarget(null);
    } finally {
      deleteLockRef.current = false;
      setDeleteLoading(false);
    }
  }, [deleteTarget, handleDelete, publishingWritesLocked]);

  const requestDelete = useCallback((publishing: PublishingType) => {
    setDeleteVerificationNotice(null);
    setDeleteTarget(publishing);
  }, []);

  const cancelDelete = useCallback(() => {
    if (!deleteLockRef.current) setDeleteTarget(null);
  }, []);

  return {
    cancelDelete,
    deleteLoading,
    deleteRecoveryReadError,
    deleteTarget,
    deleteVerificationLoading,
    deleteVerificationNotice,
    handleDeleteConfirm,
    initialRequestedPage: initialRequestedPageRef.current,
    pendingDeleteVerification,
    publishingWritesLocked,
    rereadDeleteRecovery,
    requestDelete,
    verifyDeleteStatus,
  };
}
