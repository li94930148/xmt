import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getPublishingById, getPublishingUpdateStatus, updatePublishing } from '../../api';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAppStore } from '../../store';
import type { Publishing as PublishingType } from '../../types';
import {
  isDefinitivePublishingUpdateRejection,
  loadPendingPublishingUpdateVerification,
  persistPublishingUpdateVerification,
  publishingEditValues,
  publishingUpdateVerificationKey,
  removeStoredPublishingUpdateVerification,
} from './recovery';
import type { PendingPublishingUpdateVerification, PublishingEditValues } from './recovery';
import {
  initialFormData,
  publishingDateFromRecord,
  publishingDateInputValue,
  publishingFormDataFromRecord,
} from './presentation';

type PublishingFormState = typeof initialFormData;

type UsePublishingUpdateRecoveryOptions = {
  authUserId: number | undefined;
  mutationLockRef: MutableRefObject<boolean>;
  createVerificationLockRef: MutableRefObject<boolean>;
  setSavingPublishing: Dispatch<SetStateAction<boolean>>;
  editingPublishing: PublishingType | null;
  setEditingPublishing: Dispatch<SetStateAction<PublishingType | null>>;
  setShowCreateModal: Dispatch<SetStateAction<boolean>>;
  setFormData: Dispatch<SetStateAction<PublishingFormState>>;
  fetchData: (requestedPage?: number) => Promise<boolean>;
  refreshAfterConfirmedMutation: (requestedPage: number, confirmedAction: string) => Promise<boolean>;
};

export function usePublishingUpdateRecovery({
  authUserId,
  mutationLockRef,
  createVerificationLockRef,
  setSavingPublishing,
  editingPublishing,
  setEditingPublishing,
  setShowCreateModal,
  setFormData,
  fetchData,
  refreshAfterConfirmedMutation,
}: UsePublishingUpdateRecoveryOptions) {
  const addNotification = useAppStore((state) => state.addNotification);
  const [pendingUpdateVerification, setPendingUpdateVerification] = useState<PendingPublishingUpdateVerification | null>(
    () => loadPendingPublishingUpdateVerification(authUserId),
  );
  const initialPendingUpdateVerificationRef = useRef(pendingUpdateVerification);
  const [publishingEditConflict, setPublishingEditConflict] = useState(false);
  const [reloadingConflictedPublishing, setReloadingConflictedPublishing] = useState(false);
  const [updateVerificationNotice, setUpdateVerificationNotice] = useState<string | null>(null);
  const updateVerificationLockRef = useRef(false);
  const restoredUpdateVerificationStartedRef = useRef(false);

  const resetForm = useCallback(() => {
    setFormData(initialFormData);
    setEditingPublishing(null);
    setPublishingEditConflict(false);
    setUpdateVerificationNotice(null);
  }, [setEditingPublishing, setFormData]);

  useEffect(() => {
    const key = publishingUpdateVerificationKey(authUserId);
    if (!key) return;
    try {
      if (pendingUpdateVerification && pendingUpdateVerification.userId === authUserId) {
        sessionStorage.setItem(key, JSON.stringify({
          id: pendingUpdateVerification.id,
          userId: pendingUpdateVerification.userId,
          title: pendingUpdateVerification.title,
          page: pendingUpdateVerification.page,
          payload: pendingUpdateVerification.payload,
          original: pendingUpdateVerification.original,
          originalRecord: pendingUpdateVerification.originalRecord,
          status: pendingUpdateVerification.status,
        }));
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // The in-memory write lock remains active if this tab cannot persist recovery state.
    }
  }, [authUserId, pendingUpdateVerification]);

  const restorePublishingEditForm = useCallback((pending: PendingPublishingUpdateVerification, record: PublishingType, payload: PublishingEditValues) => {
    setEditingPublishing(record);
    setFormData({
      topic_id: String(record.topic_id),
      platform: payload.platform !== undefined ? payload.platform : (record.publishing_platform ?? record.platform ?? ''),
      url: payload.url !== undefined ? payload.url : (record.url || ''),
      status: payload.status !== undefined ? payload.status : (record.publishing_status ?? record.status),
      publish_time: payload.publish_time !== undefined
        ? publishingDateInputValue(payload.publish_time)
        : publishingDateFromRecord(record),
      views: payload.views !== undefined ? (payload.views === null ? '' : String(payload.views)) : (record.manual_views == null ? '' : String(record.manual_views)),
      likes: payload.likes !== undefined ? (payload.likes === null ? '' : String(payload.likes)) : (record.manual_likes == null ? '' : String(record.manual_likes)),
      shares: payload.shares !== undefined ? (payload.shares === null ? '' : String(payload.shares)) : (record.manual_shares == null ? '' : String(record.manual_shares)),
      comments: payload.comments !== undefined ? (payload.comments === null ? '' : String(payload.comments)) : (record.manual_comments == null ? '' : String(record.manual_comments)),
    });
    setShowCreateModal(true);
    setPendingUpdateVerification(null);
  }, [setEditingPublishing, setFormData, setShowCreateModal]);

  const resolvePendingPublishingUpdate = useCallback(async (pending: PendingPublishingUpdateVerification) => {
    try {
      const result = await getPublishingUpdateStatus(pending.id, publishingEditValues(pending.payload), pending.original);
      removeStoredPublishingUpdateVerification(pending.userId, pending.id);
      setPendingUpdateVerification(null);
      if (result.status === 'applied') {
        setShowCreateModal(false);
        resetForm();
        setUpdateVerificationNotice(null);
        addNotification({ title: '更新结果已核实', message: `服务器确认发布记录「${pending.title}」已更新，没有重复提交。`, type: 'success' });
        await refreshAfterConfirmedMutation(pending.page, '服务端已确认发布记录更新');
        return;
      }
      if (result.status === 'missing') {
        setShowCreateModal(false);
        resetForm();
        setUpdateVerificationNotice(`发布记录「${pending.title}」已不存在；本次更新未重发。请重新加载列表确认当前数据。`);
        addNotification({ title: '记录已不存在', message: '服务器没有找到这条发布记录；未重复提交更新。', type: 'warning' });
        await fetchData(pending.page);
        return;
      }
      if (result.status === 'unchanged') {
        restorePublishingEditForm(pending, pending.originalRecord, publishingEditValues(pending.payload));
        setUpdateVerificationNotice('服务器仍保留原值；编辑内容已恢复。核对后如需更新，请由你手动再次提交。');
        addNotification({ title: '更新尚未应用', message: '服务器值与保存前一致；表单已保留，可核对后手动重试。', type: 'warning' });
        return;
      }

      restorePublishingEditForm(pending, pending.originalRecord, publishingEditValues(pending.payload));
      setPublishingEditConflict(true);
      setUpdateVerificationNotice('服务器当前值与保存前和提交内容均不一致。你的编辑草稿及原始基线已保留；为避免覆盖其他协作者的改动，当前无法再次保存。请明确选择载入最新记录后再编辑。');
      addNotification({ title: '发布记录需要核对', message: '当前值与保存前和提交内容均不一致；草稿已保留并暂停保存，请载入最新记录后再编辑。', type: 'warning' });
    } catch (error) {
      const readError = getUserFacingErrorMessage(error, '');
      setShowCreateModal(false);
      setPendingUpdateVerification({
        ...pending,
        status: 'uncertain',
        readError: `发布记录更新结果尚未确认，当前状态也无法读取${readError ? `（${readError}）` : ''}。请只读核实，不要重复提交。`,
      });
      addNotification({ title: '更新结果待确认', message: '服务器状态暂时无法读取；发布页面写入已暂停，请先只读核实。', type: 'warning' });
    }
  }, [addNotification, fetchData, refreshAfterConfirmedMutation, resetForm, restorePublishingEditForm, setShowCreateModal]);

  const verifyPendingPublishingUpdate = useCallback(async (pending: PendingPublishingUpdateVerification) => {
    if (updateVerificationLockRef.current || mutationLockRef.current || createVerificationLockRef.current) return;
    updateVerificationLockRef.current = true;
    setPendingUpdateVerification({ ...pending, status: 'checking', readError: null });
    try {
      await resolvePendingPublishingUpdate(pending);
    } finally {
      updateVerificationLockRef.current = false;
    }
  }, [createVerificationLockRef, mutationLockRef, resolvePendingPublishingUpdate]);

  const reloadConflictedPublishing = useCallback(async () => {
    if (!editingPublishing || !publishingEditConflict || reloadingConflictedPublishing) return;
    setReloadingConflictedPublishing(true);
    try {
      const latest = await getPublishingById(editingPublishing.id) as PublishingType | null;
      if (!latest || Number(latest.id) !== editingPublishing.id) {
        throw new Error('服务器返回的发布记录与当前编辑项不一致');
      }
      setEditingPublishing(latest);
      setFormData(publishingFormDataFromRecord(latest));
      setPublishingEditConflict(false);
      setUpdateVerificationNotice('已放弃原编辑草稿并载入服务器最新值。请核对后再编辑。');
      addNotification({ title: '已载入最新记录', message: '原编辑草稿已放弃；表单现在显示服务器最新值。', type: 'warning' });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, '暂时无法读取最新记录。');
      setUpdateVerificationNotice(`最新记录载入失败，原编辑草稿仍保留；保存仍已暂停。${message}`);
      addNotification({ title: '最新记录暂不可用', message, type: 'error' });
    } finally {
      setReloadingConflictedPublishing(false);
    }
  }, [addNotification, editingPublishing, publishingEditConflict, reloadingConflictedPublishing, setEditingPublishing, setFormData]);

  const submitPendingPublishingUpdate = useCallback(async (pending: PendingPublishingUpdateVerification) => {
    if (mutationLockRef.current || updateVerificationLockRef.current || createVerificationLockRef.current) return;
    mutationLockRef.current = true;
    setSavingPublishing(true);
    setUpdateVerificationNotice(null);
    const checking = { ...pending, status: 'checking' as const, readError: null };
    setPendingUpdateVerification(checking);
    try {
      try {
        persistPublishingUpdateVerification(checking);
      } catch {
        setPendingUpdateVerification(null);
        setUpdateVerificationNotice('浏览器无法保存本次恢复信息；发布记录更新未发送。请检查会话存储后重试。');
        addNotification({
          title: '更新操作未发送',
          message: '浏览器无法保存本次恢复信息，发布记录没有更新。请检查会话存储后重试。',
          type: 'error',
        });
        return;
      }
      try {
        await updatePublishing(pending.id, pending.payload);
        removeStoredPublishingUpdateVerification(pending.userId, pending.id);
        setPendingUpdateVerification(null);
        setShowCreateModal(false);
        resetForm();
        addNotification({ title: '更新成功', message: '发布记录已更新。', type: 'success' });
        await refreshAfterConfirmedMutation(pending.page, '服务端已确认发布记录更新');
      } catch (error) {
        if ((error as { status?: unknown } | null)?.status === 409) {
          removeStoredPublishingUpdateVerification(pending.userId, pending.id);
          const serverMessage = getUserFacingErrorMessage(error, '服务器拒绝了本次更新。');
          restorePublishingEditForm(pending, pending.originalRecord, publishingEditValues(pending.payload));
          setPublishingEditConflict(true);
          const followUp = '你的编辑草稿和原始基线均已保留；为避免覆盖其他协作者的改动，保存已暂停。请明确选择“放弃草稿并载入最新记录”后再编辑。';
          setUpdateVerificationNotice(`${serverMessage} ${followUp}`);
          addNotification({ title: '请核对发布记录', message: `${serverMessage} ${followUp}`, type: 'warning' });
        } else if (isDefinitivePublishingUpdateRejection(error)) {
          removeStoredPublishingUpdateVerification(pending.userId, pending.id);
          setPendingUpdateVerification(null);
          addNotification({ title: '更新失败', message: getUserFacingErrorMessage(error, '发布记录更新失败，请检查后重试。'), type: 'error' });
        } else {
          await resolvePendingPublishingUpdate(checking);
        }
      }
    } finally {
      mutationLockRef.current = false;
      setSavingPublishing(false);
    }
  }, [addNotification, createVerificationLockRef, mutationLockRef, refreshAfterConfirmedMutation, resetForm, resolvePendingPublishingUpdate, restorePublishingEditForm, setSavingPublishing, setShowCreateModal]);

  useEffect(() => {
    const pending = initialPendingUpdateVerificationRef.current;
    if (restoredUpdateVerificationStartedRef.current || !pending) return;
    restoredUpdateVerificationStartedRef.current = true;
    initialPendingUpdateVerificationRef.current = null;
    void verifyPendingPublishingUpdate(pending);
  }, [verifyPendingPublishingUpdate]);

  return {
    pendingUpdateVerification,
    publishingEditConflict,
    reloadConflictedPublishing,
    reloadingConflictedPublishing,
    resetForm,
    submitPendingPublishingUpdate,
    updateVerificationNotice,
    verifyPendingPublishingUpdate,
  };
}
