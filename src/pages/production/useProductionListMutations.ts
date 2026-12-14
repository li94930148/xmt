import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { createProduction, getProductionByIdForRecovery, getProductionCreateStatus, updateProduction } from '../../api';
import type { Production as ProductionType, Topic } from '../../types';
import { useAppStore } from '../../store';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { getTopicAssociationPermissionMessage } from '../../lib/topicAssociation';
import type { ProductionFormData } from './ProductionFormModal';
import {
  isDefinitiveProductionCreateRejection,
  isDefinitiveProductionUpdateRejection,
  isProductionUpdateRecord,
  loadPendingProductionCreateVerification,
  loadPendingProductionUpdateVerification,
  matchesProductionUpdateOriginal,
  matchesProductionUpdateTarget,
  persistPendingProductionCreateVerification,
  persistPendingProductionUpdateVerification,
  productionUpdateVerificationKey,
  removeStoredProductionCreateVerification,
  removeStoredProductionUpdateVerification,
  snapshotProductionRecord,
  type PendingProductionCreateVerification,
  type PendingProductionUpdateVerification,
} from './productionListRecovery';

type Props = {
  authUserId: number | undefined;
  authUserName: string | undefined;
  topics: Topic[];
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  setProductions: Dispatch<SetStateAction<ProductionType[]>>;
  refreshAfterConfirmedWrite: (context: string, targetPage?: number) => void;
  retryProductionList: () => void;
};

export default function useProductionListMutations({
  authUserId,
  authUserName,
  topics,
  page,
  setPage,
  setProductions,
  refreshAfterConfirmedWrite,
  retryProductionList,
}: Props) {
  const addNotification = useAppStore((store) => store.addNotification);
  const [savingRecord, setSavingRecord] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [formData, setFormData] = useState<ProductionFormData>({ topic_id: '', version: '', content: '', status: 'draft' });
  const [editingProduction, setEditingProduction] = useState<ProductionType | null>(null);
  const [pendingCreateVerification, setPendingCreateVerification] = useState<PendingProductionCreateVerification | null>(
    () => loadPendingProductionCreateVerification(authUserId),
  );
  const [pendingUpdateVerification, setPendingUpdateVerification] = useState<PendingProductionUpdateVerification | null>(
    () => loadPendingProductionUpdateVerification(authUserId),
  );
  const [updateRecoveryOwnerUserId, setUpdateRecoveryOwnerUserId] = useState(authUserId);
  const [createVerificationLoading, setCreateVerificationLoading] = useState(false);
  const initialPendingCreateVerificationRef = useRef(pendingCreateVerification);
  const initialPendingUpdateVerificationRef = useRef(pendingUpdateVerification);
  const restoredCreateVerificationStartedRef = useRef(false);
  const restoredUpdateVerificationStartedRef = useRef(false);
  const createVerificationLockRef = useRef(false);
  const updateVerificationLockRef = useRef(false);
  const [updateVerificationNotice, setUpdateVerificationNotice] = useState<string | null>(null);
  const createWritesLocked = Boolean(
    (pendingCreateVerification && pendingCreateVerification.userId === authUserId)
    || updateRecoveryOwnerUserId !== authUserId
    || (pendingUpdateVerification && pendingUpdateVerification.userId === authUserId),
  );
  const saveInFlightRef = useRef(false);

  const closeCreateModal = useCallback(() => {
    if (!savingRecord && !createWritesLocked) setShowCreateModal(false);
  }, [savingRecord, createWritesLocked]);
  const closeEditModal = useCallback(() => {
    if (savingRecord || createWritesLocked) return;
    setShowEditModal(false);
    setEditingProduction(null);
  }, [savingRecord, createWritesLocked]);

  const finishProductionCreate = useCallback((pending: PendingProductionCreateVerification, productionId: number, verified: boolean) => {
    removeStoredProductionCreateVerification(pending.userId, pending.clientRequestId);
    setPendingCreateVerification(null);
    setShowCreateModal(false);
    setFormData({ topic_id: '', version: '', content: '', status: 'draft' });
    setPage(1);
    addNotification(verified
      ? { title: '创建结果已核实', message: `服务器确认「${pending.topicTitle}」的创作记录 #${productionId} 已创建，没有重复提交。`, type: 'success' }
      : { title: '创建成功', message: `「${pending.topicTitle}」的创作记录已添加，没有重复创建。`, type: 'success' });
    refreshAfterConfirmedWrite(`创作记录「${pending.topicTitle}」已创建`, 1);
  }, [addNotification, refreshAfterConfirmedWrite, setPage]);

  const resolvePendingProductionUpdate = useCallback(async (pending: PendingProductionUpdateVerification) => {
    try {
      const current = await getProductionByIdForRecovery(pending.id);
      if (!isProductionUpdateRecord(current)) throw new Error('服务器返回的创作记录格式不完整。');
      if (Number(current.id) !== pending.id) throw new Error('服务器返回的创作记录与待核实记录不一致。');
      if (matchesProductionUpdateTarget(current, pending)) {
        removeStoredProductionUpdateVerification(pending.userId, pending.id);
        setPendingUpdateVerification(null);
        setUpdateVerificationNotice(null);
        setProductions((items) => items.map((item) => item.id === pending.id ? { ...item, ...current } : item));
        setShowEditModal(false);
        setEditingProduction(null);
        setFormData({ topic_id: '', version: '', content: '', status: 'draft' });
        addNotification({
          title: '更新结果已核实',
          message: `服务器确认创作记录「${pending.topicTitle}」已更新，没有重复提交。`,
          type: 'success',
        });
        refreshAfterConfirmedWrite(`创作记录「${pending.topicTitle}」已保存`, pending.page);
        return;
      }

      if (matchesProductionUpdateOriginal(current, pending)) {
        removeStoredProductionUpdateVerification(pending.userId, pending.id);
        setPendingUpdateVerification(null);
        setEditingProduction(current);
        setFormData({
          topic_id: String(pending.payload.topic_id),
          version: pending.payload.version,
          content: pending.payload.content,
          status: pending.payload.status,
        });
        setShowEditModal(true);
        setUpdateVerificationNotice('服务器仍保留原记录；本次修改没有自动重试。编辑内容已保留，核对后可由你明确再次点击“更新”。');
        addNotification({ title: '更新尚未应用', message: '服务器记录与保存前一致；编辑内容已保留，没有自动重试。', type: 'warning' });
        return;
      }

      const changed = { ...pending, status: 'changed' as const, readError: '服务器记录在本次保存前后发生了其他变化。请先核对最新记录；系统不会覆盖或自动重试。', observedRecord: current };
      setPendingUpdateVerification(changed);
      setProductions((items) => items.map((item) => item.id === pending.id ? { ...item, ...current } : item));
      setShowEditModal(false);
      addNotification({ title: '服务器记录已变化', message: '本机编辑草稿已保留并锁定写入；请查看最新服务器记录后明确解决。', type: 'warning' });
    } catch (error) {
      if ((error as { status?: unknown } | null)?.status === 404) {
        setShowEditModal(false);
        setPendingUpdateVerification({
          ...pending,
          status: 'missing',
          readError: `服务器当前未找到创作记录「${pending.topicTitle}」。为避免在记录状态未解决时继续写入，创作列表写入仍被锁定；可再次只读核实，或确认记录已不存在以解除限制。`,
        });
        addNotification({ title: '更新结果仍待处理', message: '服务器当前未找到原记录；本次没有重发。确认记录状态后再解除创作列表写入限制。', type: 'warning' });
        return;
      }

      const readError = getUserFacingErrorMessage(error, '暂时无法读取服务器上的创作记录。');
      const uncertain = {
        ...pending,
        status: 'uncertain' as const,
        readError: `创作记录更新结果尚未确认，当前服务器状态也无法读取（${readError}）。写入已锁定；请只读核实，不要重复提交。`,
      };
      setPendingUpdateVerification(uncertain);
      setShowEditModal(false);
      addNotification({ title: '更新结果待确认', message: '服务器状态暂时无法读取；创作列表写入已暂停，请先只读核实。', type: 'warning' });
    }
  }, [addNotification, refreshAfterConfirmedWrite, setProductions]);

  const verifyPendingProductionUpdate = useCallback(async (pending: PendingProductionUpdateVerification) => {
    if (updateVerificationLockRef.current || saveInFlightRef.current || pending.userId !== authUserId) return;
    updateVerificationLockRef.current = true;
    setSavingRecord(true);
    setPendingUpdateVerification({ ...pending, status: 'checking', readError: null });
    try {
      await resolvePendingProductionUpdate(pending);
    } finally {
      updateVerificationLockRef.current = false;
      setSavingRecord(false);
    }
  }, [authUserId, resolvePendingProductionUpdate]);

  const resolvePendingProductionCreate = useCallback(async (pending: PendingProductionCreateVerification) => {
    try {
      const result = await getProductionCreateStatus(pending.clientRequestId);
      if (result.status === 'created') {
        finishProductionCreate(pending, result.productionId, true);
      } else if (result.status === 'deleted') {
        removeStoredProductionCreateVerification(pending.userId, pending.clientRequestId);
        setPendingCreateVerification(null);
        setShowCreateModal(false);
        addNotification({ title: '原请求对应记录已删除', message: '已核实原创作记录已删除，不会因为重试而重新创建。', type: 'info' });
      } else {
        const ready: PendingProductionCreateVerification = { ...pending, status: 'ready', readError: null };
        try {
          persistPendingProductionCreateVerification(ready);
          setPendingCreateVerification(ready);
          setShowCreateModal(false);
          addNotification({
            title: '创建结果尚未确认',
            message: '服务器暂未找到这条创作记录；原表单和请求编号已保留，只有使用同一编号才能安全重试。',
            type: 'warning',
          });
        } catch (storageError) {
          const recoveryError = getUserFacingErrorMessage(storageError, '本机无法安全保存创作恢复信息。');
          setPendingCreateVerification({
            ...pending,
            status: 'uncertain',
            readError: `服务器暂未找到创作记录，但恢复信息无法保存（${recoveryError}）；请先只读核实，不要重新创建。`,
          });
        }
      }
    } catch (error) {
      const readError = getUserFacingErrorMessage(error, '暂时无法核实创作记录创建结果。');
      setPendingCreateVerification({
        ...pending,
        status: 'uncertain',
        readError: `创作记录创建结果尚未确认，状态读取失败（${readError}）。请只读核实，不要另建一条。`,
      });
      setShowCreateModal(false);
      addNotification({
        title: '创建结果待确认',
        message: '写入状态暂时无法读取。已暂停创作列表的其它写入，请先只读核实，避免重复创建。',
        type: 'warning',
      });
    }
  }, [addNotification, finishProductionCreate]);

  const verifyPendingProductionCreate = useCallback(async (pending: PendingProductionCreateVerification) => {
    if (createVerificationLockRef.current || saveInFlightRef.current || pending.userId !== authUserId) return;
    createVerificationLockRef.current = true;
    setCreateVerificationLoading(true);
    setPendingCreateVerification({ ...pending, status: 'checking', readError: null });
    try {
      await resolvePendingProductionCreate(pending);
    } finally {
      createVerificationLockRef.current = false;
      setCreateVerificationLoading(false);
    }
  }, [authUserId, resolvePendingProductionCreate]);

  const submitPendingProductionCreate = useCallback(async (pending: PendingProductionCreateVerification) => {
    if (saveInFlightRef.current || createVerificationLockRef.current || authUserId !== pending.userId) return;
    saveInFlightRef.current = true;
    setSavingRecord(true);
    try {
      const checking: PendingProductionCreateVerification = { ...pending, status: 'checking', readError: null };
      try {
        persistPendingProductionCreateVerification({ ...pending, status: 'uncertain' });
      } catch (storageError) {
        const recoveryError = getUserFacingErrorMessage(storageError, '本机无法安全保存创作恢复信息。');
        if (pendingCreateVerification?.clientRequestId === pending.clientRequestId) {
          setPendingCreateVerification({ ...pending, status: 'ready', readError: recoveryError });
        } else {
          setShowCreateModal(true);
          addNotification({ title: '创建未发送', message: `本机无法安全保存创作恢复信息；本次没有发送创建请求。${recoveryError}`, type: 'error' });
        }
        return;
      }

      setPendingCreateVerification(checking);
      setShowCreateModal(false);
      try {
        const result = await createProduction(pending.payload, pending.clientRequestId);
        const productionId = Number(result.productionId);
        if (!Number.isSafeInteger(productionId) || productionId <= 0) throw new Error('创建响应未包含有效的创作记录编号');
        finishProductionCreate(pending, productionId, false);
      } catch (error) {
        if (isDefinitiveProductionCreateRejection(error)) {
          removeStoredProductionCreateVerification(pending.userId, pending.clientRequestId);
          setPendingCreateVerification(null);
          setFormData({
            topic_id: String(pending.payload.topic_id),
            version: pending.payload.version,
            content: pending.payload.content,
            status: pending.payload.status,
          });
          setShowCreateModal(true);
          const associationMessage = getTopicAssociationPermissionMessage(error);
          addNotification({
            title: associationMessage ? '无权关联此选题' : '创建失败',
            message: associationMessage ?? getUserFacingErrorMessage(error, '创作创建失败，请检查权限或选题状态后重试。'),
            type: 'error',
          });
        } else {
          await resolvePendingProductionCreate(checking);
        }
      }
    } finally {
      saveInFlightRef.current = false;
      setSavingRecord(false);
    }
  }, [addNotification, authUserId, finishProductionCreate, pendingCreateVerification, resolvePendingProductionCreate]);

  useEffect(() => {
    if (initialPendingCreateVerificationRef.current || authUserId === undefined) return;
    const pending = loadPendingProductionCreateVerification(authUserId);
    if (!pending) return;
    initialPendingCreateVerificationRef.current = pending;
    setPendingCreateVerification(pending);
  }, [authUserId]);

  useEffect(() => {
    const pending = initialPendingCreateVerificationRef.current;
    if (restoredCreateVerificationStartedRef.current || !pending) return;
    restoredCreateVerificationStartedRef.current = true;
    initialPendingCreateVerificationRef.current = null;
    setPendingCreateVerification(pending);
    void verifyPendingProductionCreate(pending);
  }, [verifyPendingProductionCreate]);

  useEffect(() => {
    if (authUserId === undefined) return;
    if (updateRecoveryOwnerUserId !== authUserId) {
      const pending = loadPendingProductionUpdateVerification(authUserId);
      initialPendingUpdateVerificationRef.current = pending;
      restoredUpdateVerificationStartedRef.current = false;
      setPendingUpdateVerification(pending);
      setUpdateRecoveryOwnerUserId(authUserId);
      return;
    }
    const key = productionUpdateVerificationKey(authUserId);
    if (!key) return;
    try {
      if (pendingUpdateVerification?.userId === authUserId) {
        persistPendingProductionUpdateVerification(pendingUpdateVerification);
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // Keep the in-memory write lock when recovery storage is unavailable.
    }
  }, [authUserId, pendingUpdateVerification, updateRecoveryOwnerUserId]);

  useEffect(() => {
    if (initialPendingUpdateVerificationRef.current || authUserId === undefined) return;
    const pending = loadPendingProductionUpdateVerification(authUserId);
    if (!pending) return;
    initialPendingUpdateVerificationRef.current = pending;
    setPendingUpdateVerification(pending);
  }, [authUserId]);

  useEffect(() => {
    const pending = initialPendingUpdateVerificationRef.current;
    if (restoredUpdateVerificationStartedRef.current || !pending || pending.userId !== authUserId) return;
    restoredUpdateVerificationStartedRef.current = true;
    initialPendingUpdateVerificationRef.current = null;
    setPendingUpdateVerification(pending);
    void verifyPendingProductionUpdate(pending);
  }, [authUserId, verifyPendingProductionUpdate]);

  const handleCreate = async () => {
    if (saveInFlightRef.current || createWritesLocked) return;
    if (!formData.topic_id) {
      addNotification({ title: '创建失败', message: '请选择关联选题', type: 'error' });
      return;
    }
    if (authUserId === undefined) {
      addNotification({ title: '创建暂不可用', message: '当前登录身份尚未确认，请刷新后再试。', type: 'error' });
      return;
    }
    const topicId = Number.parseInt(formData.topic_id, 10);
    const pending: PendingProductionCreateVerification = {
      clientRequestId: crypto.randomUUID(),
      userId: authUserId,
      payload: {
        topic_id: topicId,
        version: formData.version,
        content: formData.content,
        status: formData.status,
      },
      topicTitle: topics.find((topic) => topic.id === topicId)?.title ?? '当前选题',
      page: 1,
      status: 'uncertain',
      readError: null,
    };
    restoredCreateVerificationStartedRef.current = true;
    await submitPendingProductionCreate(pending);
  };

  const handleEdit = (production: ProductionType) => {
    if (createWritesLocked) return;
    setEditingProduction(production);
    setFormData({
      topic_id: production.topic_id.toString(),
      version: production.version,
      content: production.content,
      status: production.status
    });
    setShowEditModal(true);
  };

  const handleUpdate = async () => {
    if (saveInFlightRef.current || createWritesLocked) return;
    if (!editingProduction || !formData.topic_id) {
      addNotification({ title: '更新失败', message: '请选择关联选题', type: 'error' });
      return;
    }
    if (authUserId === undefined || !Number.isSafeInteger(authUserId) || authUserId <= 0) {
      addNotification({ title: '更新暂不可用', message: '当前登录身份尚未确认；本次没有发送修改。', type: 'error' });
      return;
    }

    const productionToUpdate = editingProduction;
    const nextTopicId = parseInt(formData.topic_id);
    if (typeof authUserName !== 'string' || !authUserName.trim()) {
      addNotification({ title: '更新暂不可用', message: '当前操作人信息尚未确认；本次没有发送修改。', type: 'error' });
      return;
    }
    const original = snapshotProductionRecord(productionToUpdate);
    const targetTopic = topics.find((topic) => Number(topic.id) === nextTopicId);
    if (nextTopicId !== productionToUpdate.topic_id && !targetTopic) {
      addNotification({ title: '更新暂不可用', message: '关联选题信息尚未读取完整；请重新加载选题后再保存。', type: 'error' });
      return;
    }
    const targetTopicTitle = targetTopic?.title ?? productionToUpdate.topic_title ?? '当前选题';
    const currentTargetTopicStatus = targetTopic?.status ?? productionToUpdate.topic_status ?? '';
    const pending: PendingProductionUpdateVerification = {
      id: productionToUpdate.id,
      userId: authUserId,
      page,
      topicTitle: productionToUpdate.topic_title || '该创作记录',
      targetTopicTitle,
      targetTopicStatus: formData.status === 'approved' && productionToUpdate.status !== 'approved'
        && currentTargetTopicStatus === 'production' ? 'shooting' : currentTargetTopicStatus,
      targetOperatorName: authUserName,
      original,
      payload: {
        topic_id: nextTopicId,
        version: formData.version,
        content: formData.content,
        status: formData.status,
      },
      status: 'saving',
      readError: null,
    };
    saveInFlightRef.current = true;
    setSavingRecord(true);
    setUpdateVerificationNotice(null);
    try {
      try {
        persistPendingProductionUpdateVerification(pending);
      } catch (error) {
        addNotification({
          title: '更新未发送',
          message: getUserFacingErrorMessage(error, '创作恢复状态无法安全保存；本次没有发送修改。'),
          type: 'error',
        });
        return;
      }
      setPendingUpdateVerification(pending);

      try {
        const result = await updateProduction(productionToUpdate.id, {
          ...pending.payload,
          expected_content: productionToUpdate.content,
          version_action: 'none',
        });
        if (!result || typeof result !== 'object' || typeof result.message !== 'string' || !result.message.trim()
          || (result.version !== undefined && (typeof result.version !== 'string' || result.version !== pending.payload.version))) {
          throw new Error('更新响应内容无效；正在只读核实服务器状态。');
        }
      } catch (error) {
        if (isDefinitiveProductionUpdateRejection(error)) {
          removeStoredProductionUpdateVerification(pending.userId, pending.id);
          setPendingUpdateVerification(null);
          addNotification({ title: '更新失败', message: getUserFacingErrorMessage(error, '创作更新失败，请检查权限或当前记录后重试。'), type: 'error' });
          return;
        }
        const uncertain = { ...pending, status: 'checking' as const, readError: null };
        setPendingUpdateVerification(uncertain);
        setShowEditModal(false);
        addNotification({ title: '正在核实更新结果', message: '服务器响应不确定；先只读核实创作记录，不会自动重复提交。', type: 'warning' });
        updateVerificationLockRef.current = true;
        try {
          await resolvePendingProductionUpdate(uncertain);
        } finally {
          updateVerificationLockRef.current = false;
        }
        return;
      }

      removeStoredProductionUpdateVerification(pending.userId, pending.id);
      setPendingUpdateVerification(null);
    } catch (error) {
      removeStoredProductionUpdateVerification(pending.userId, pending.id);
      setPendingUpdateVerification(null);
      addNotification({ title: '更新失败', message: getUserFacingErrorMessage(error, '创作更新失败，请检查权限或当前记录后重试。'), type: 'error' });
      return;
    } finally {
      saveInFlightRef.current = false;
      setSavingRecord(false);
    }

    const topicTitle = topics.find((topic) => topic.id === nextTopicId)?.title;
    const confirmedTopicTitle = topicTitle ?? productionToUpdate.topic_title ?? '当前选题';
    setProductions((current) => current.map((production) => production.id === productionToUpdate.id
      ? { ...production, topic_id: nextTopicId, topic_title: topicTitle ?? production.topic_title, version: formData.version, content: formData.content, status: formData.status }
      : production));
    addNotification({ title: '更新成功', message: '创作记录已保存', type: 'success' });
    setShowEditModal(false);
    setEditingProduction(null);
    setFormData({ topic_id: '', version: '', content: '', status: 'draft' });
    refreshAfterConfirmedWrite(`创作记录「${confirmedTopicTitle}」${formData.version.trim() ? `（${formData.version.trim()}）` : ''}已保存`);
  };

  const resolveChangedProductionUpdate = (keepDraft: boolean) => {
    const pending = pendingUpdateVerification;
    const latest = pending?.observedRecord;
    if (!pending || pending.status !== 'changed' || !latest || pending.userId !== authUserId) return;
    removeStoredProductionUpdateVerification(pending.userId, pending.id);
    setPendingUpdateVerification(null);
    setEditingProduction(latest);
    setFormData(keepDraft
      ? {
        topic_id: String(pending.payload.topic_id),
        version: pending.payload.version,
        content: pending.payload.content,
        status: pending.payload.status,
      }
      : {
        topic_id: String(latest.topic_id),
        version: latest.version,
        content: latest.content,
        status: latest.status,
      });
    setUpdateVerificationNotice(keepDraft
      ? '你已选择保留本机草稿并基于服务器最新记录继续。请先核对内容，再明确点击“更新”；后续并发变化仍会被服务器拦截。'
      : '已载入服务器最新记录。本次没有重新提交；如需修改，请先检查后再编辑。');
    setShowEditModal(true);
    addNotification({
      title: keepDraft ? '已保留编辑草稿' : '已载入服务器记录',
      message: keepDraft ? '已将服务器最新正文设为并发检查基线；只有你明确再次点击“更新”才会发送修改。' : '请核对服务器当前记录后再决定是否修改。',
      type: 'info',
    });
  };

  const acknowledgeMissingProductionUpdate = () => {
    const pending = pendingUpdateVerification;
    if (!pending || pending.status !== 'missing' || pending.userId !== authUserId) return;
    removeStoredProductionUpdateVerification(pending.userId, pending.id);
    setPendingUpdateVerification(null);
    setEditingProduction(null);
    setUpdateVerificationNotice('你已确认服务器未找到该记录；本次编辑没有重发，表单内容仍保留在当前页面。需要另建记录时，请先核对草稿再手动保存。');
    addNotification({ title: '记录状态已由你确认', message: '写入限制已解除；本次更新没有重发，表单内容仍保留。', type: 'info' });
    retryProductionList();
  };

  return {
    savingRecord,
    showCreateModal,
    setShowCreateModal,
    showEditModal,
    editingProduction,
    formData,
    setFormData,
    pendingCreateVerification,
    pendingUpdateVerification,
    createVerificationLoading,
    updateVerificationLockRef,
    updateVerificationNotice,
    createWritesLocked,
    closeCreateModal,
    closeEditModal,
    handleCreate,
    handleEdit,
    handleUpdate,
    submitPendingProductionCreate,
    verifyPendingProductionCreate,
    verifyPendingProductionUpdate,
    resolveChangedProductionUpdate,
    acknowledgeMissingProductionUpdate,
  };
}
