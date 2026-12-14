import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { createPublishing, getPublishingCreateStatus } from '../../api';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { getTopicAssociationPermissionMessage } from '../../lib/topicAssociation';
import { useAppStore } from '../../store';
import {
  loadPendingPublishingCreateVerification,
  persistPublishingCreateVerification,
  publishingCreateVerificationKey,
  removeStoredPublishingCreateVerification,
  isDefinitivePublishingCreateRejection,
} from './recovery';
import type { PendingPublishingCreateVerification } from './recovery';
import { initialFormData } from './presentation';
import type { Publishing as PublishingType } from '../../types';

type PublishingFormState = typeof initialFormData;

type UsePublishingCreateRecoveryOptions = {
  authUserId: number | undefined;
  mutationLockRef: MutableRefObject<boolean>;
  setSavingPublishing: Dispatch<SetStateAction<boolean>>;
  setShowCreateModal: Dispatch<SetStateAction<boolean>>;
  setEditingPublishing: Dispatch<SetStateAction<PublishingType | null>>;
  setFormData: Dispatch<SetStateAction<PublishingFormState>>;
  refreshAfterConfirmedMutation: (requestedPage: number, confirmedAction: string) => Promise<boolean>;
};

export function usePublishingCreateRecovery({
  authUserId,
  mutationLockRef,
  setSavingPublishing,
  setShowCreateModal,
  setEditingPublishing,
  setFormData,
  refreshAfterConfirmedMutation,
}: UsePublishingCreateRecoveryOptions) {
  const addNotification = useAppStore((state) => state.addNotification);
  const [pendingCreateVerification, setPendingCreateVerification] = useState<PendingPublishingCreateVerification | null>(
    () => loadPendingPublishingCreateVerification(authUserId),
  );
  const initialPendingCreateVerificationRef = useRef(pendingCreateVerification);
  const [createVerificationLoading, setCreateVerificationLoading] = useState(false);
  const createVerificationLockRef = useRef(false);
  const restoredCreateVerificationStartedRef = useRef(false);

  useEffect(() => {
    const key = publishingCreateVerificationKey(authUserId);
    if (!key) return;
    const pending = pendingCreateVerification;
    try {
      if (pending && pending.userId === authUserId) {
        sessionStorage.setItem(key, JSON.stringify({
          clientRequestId: pending.clientRequestId,
          userId: pending.userId,
          payload: pending.payload,
          page: pending.page,
          status: pending.status,
        }));
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // The in-memory request key still makes same-tab retries idempotent.
    }
  }, [authUserId, pendingCreateVerification]);

  const finishPublishingCreate = useCallback(async (
    pending: PendingPublishingCreateVerification,
    publishingId: number,
    verified: boolean,
  ) => {
    removeStoredPublishingCreateVerification(pending.userId, pending.clientRequestId);
    setPendingCreateVerification(null);
    setShowCreateModal(false);
    setEditingPublishing(null);
    setFormData(initialFormData);
    addNotification(verified
      ? { title: '创建结果已核实', message: `服务器确认发布记录 #${publishingId} 已创建，没有重复提交。`, type: 'success' }
      : { title: '创建成功', message: '发布记录已添加，没有重复创建。', type: 'success' });
    await refreshAfterConfirmedMutation(1, '服务端已确认发布记录创建');
  }, [addNotification, refreshAfterConfirmedMutation, setEditingPublishing, setFormData, setShowCreateModal]);

  const resolvePendingPublishingCreate = useCallback(async (pending: PendingPublishingCreateVerification) => {
    try {
      const status = await getPublishingCreateStatus(pending.clientRequestId);
      if (status.status === 'created') {
        await finishPublishingCreate(pending, status.publishingId, true);
      } else if (status.status === 'deleted') {
        removeStoredPublishingCreateVerification(pending.userId, pending.clientRequestId);
        setPendingCreateVerification(null);
        setShowCreateModal(false);
        setEditingPublishing(null);
        setFormData(initialFormData);
        addNotification({ title: '原请求对应记录已删除', message: '已核实这条发布记录已删除，不会因重试而重新创建。', type: 'info' });
      } else {
        setPendingCreateVerification({ ...pending, status: 'ready', readError: null });
        setShowCreateModal(false);
        addNotification({
          title: '创建结果尚未确认',
          message: '服务器暂未找到这条发布记录；原内容与请求编号已保留，可使用同一编号安全重试。',
          type: 'warning',
        });
      }
    } catch (error) {
      const readError = getUserFacingErrorMessage(error, '');
      setPendingCreateVerification({
        ...pending,
        status: 'uncertain',
        readError: `发布记录创建结果尚未确认，状态暂时无法读取${readError ? `（${readError}）` : ''}。请只读核实，不要另建一条。`,
      });
      setShowCreateModal(false);
      addNotification({
        title: '创建结果待确认',
        message: '写入状态暂时无法读取。已暂停发布页面的其它写入，请先只读核实，避免重复创建。',
        type: 'warning',
      });
    }
  }, [addNotification, finishPublishingCreate, setEditingPublishing, setFormData, setShowCreateModal]);

  const verifyPendingPublishingCreate = useCallback(async (pending: PendingPublishingCreateVerification) => {
    if (createVerificationLockRef.current || mutationLockRef.current) return;
    createVerificationLockRef.current = true;
    setCreateVerificationLoading(true);
    setPendingCreateVerification({ ...pending, status: 'checking', readError: null });
    try {
      await resolvePendingPublishingCreate(pending);
    } finally {
      createVerificationLockRef.current = false;
      setCreateVerificationLoading(false);
    }
  }, [mutationLockRef, resolvePendingPublishingCreate]);

  const submitPendingPublishingCreate = useCallback(async (pending: PendingPublishingCreateVerification) => {
    if (mutationLockRef.current || createVerificationLockRef.current) return;
    mutationLockRef.current = true;
    setSavingPublishing(true);
    const checking = { ...pending, status: 'checking' as const, readError: null };
    setPendingCreateVerification(checking);
    try {
      try {
        persistPublishingCreateVerification(checking);
      } catch {
        setPendingCreateVerification(null);
        addNotification({
          title: '创建操作未发送',
          message: '浏览器无法保存本次恢复信息，发布记录没有创建。请检查会话存储后重试。',
          type: 'error',
        });
        return;
      }
      try {
        const result = await createPublishing(pending.payload, pending.clientRequestId);
        await finishPublishingCreate(pending, Number(result.publishingId), false);
      } catch (error) {
        if (isDefinitivePublishingCreateRejection(error) && pending.status !== 'ready') {
          removeStoredPublishingCreateVerification(pending.userId, pending.clientRequestId);
          setPendingCreateVerification(null);
          setFormData({
            topic_id: String(pending.payload.topic_id),
            platform: pending.payload.platform || '',
            url: pending.payload.url || '',
            status: pending.payload.status || 'pending',
            publish_time: pending.payload.publish_time || '',
            views: pending.payload.views == null ? '' : String(pending.payload.views),
            likes: pending.payload.likes == null ? '' : String(pending.payload.likes),
            shares: pending.payload.shares == null ? '' : String(pending.payload.shares),
            comments: pending.payload.comments == null ? '' : String(pending.payload.comments),
          });
          setShowCreateModal(true);
          const associationMessage = getTopicAssociationPermissionMessage(error);
          addNotification({
            title: associationMessage ? '无权关联此选题' : '创建失败',
            message: associationMessage ?? getUserFacingErrorMessage(error, '发布记录创建失败，请检查后重试。'),
            type: 'error',
          });
        } else {
          await resolvePendingPublishingCreate(checking);
        }
      }
    } finally {
      mutationLockRef.current = false;
      setSavingPublishing(false);
    }
  }, [addNotification, finishPublishingCreate, mutationLockRef, resolvePendingPublishingCreate, setFormData, setSavingPublishing, setShowCreateModal]);

  useEffect(() => {
    const pending = initialPendingCreateVerificationRef.current;
    if (restoredCreateVerificationStartedRef.current || !pending) return;
    restoredCreateVerificationStartedRef.current = true;
    initialPendingCreateVerificationRef.current = null;
    void verifyPendingPublishingCreate(pending);
  }, [verifyPendingPublishingCreate]);

  return {
    createVerificationLoading,
    createVerificationLockRef,
    pendingCreateVerification,
    submitPendingPublishingCreate,
    verifyPendingPublishingCreate,
  };
}
