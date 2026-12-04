import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { createInspirition, getInspirationCreateRequest } from '../../api';
import type { Inspiration } from '../../api/inspirations';
import { useAuthStore } from '../../store';
import {
  persistInspirationCreate,
  readStoredInspirationCreate,
  removeStoredInspirationCreate,
  type PendingInspirationCreate,
} from '../inspirationRecoveryStorage';
import type { useInspirationRecoveryReadbacks } from './useInspirationRecoveryReadbacks';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type InspirationForm = { title: string; description: string; category: string };
type Props = {
  actorId: number | undefined;
  formData: InspirationForm;
  createRecoveryUncertain: boolean;
  createVerificationInFlight: boolean;
  mountedRef: MutableRefObject<boolean>;
  createInFlightRef: MutableRefObject<boolean>;
  createRequestRef: MutableRefObject<PendingInspirationCreate | null>;
  setCreatingInspiration: Dispatch<SetStateAction<boolean>>;
  setCreateRecoveryPending: Dispatch<SetStateAction<boolean>>;
  setCreateRecoveryUncertain: Dispatch<SetStateAction<boolean>>;
  setCreateStorageError: Dispatch<SetStateAction<string | null>>;
  setCreateVerificationInFlight: Dispatch<SetStateAction<boolean>>;
  setShowCreateModal: Dispatch<SetStateAction<boolean>>;
  setFormData: Dispatch<SetStateAction<InspirationForm>>;
  addNotification: (notification: Notification) => void;
  refreshInspirationList: () => Promise<void>;
  recoveryReadbacks: ReturnType<typeof useInspirationRecoveryReadbacks>;
};

export function useInspirationCreateWorkflow({
  actorId,
  formData,
  createRecoveryUncertain,
  createVerificationInFlight,
  mountedRef,
  createInFlightRef,
  createRequestRef,
  setCreatingInspiration,
  setCreateRecoveryPending,
  setCreateRecoveryUncertain,
  setCreateStorageError,
  setCreateVerificationInFlight,
  setShowCreateModal,
  setFormData,
  addNotification,
  refreshInspirationList,
  recoveryReadbacks,
}: Props) {
  useEffect(() => {
    if (actorId === undefined) return;
    const pending = readStoredInspirationCreate(actorId);
    if (!pending) return;
    createRequestRef.current = pending;
    setFormData({ title: pending.title, description: pending.description, category: pending.category });
    setShowCreateModal(true);
    setCreateRecoveryPending(true);
    setCreateRecoveryUncertain(pending.needsVerification);
    addNotification({
      title: pending.needsVerification ? '上次创建结果待确认' : '可安全重试上次创建',
      message: pending.needsVerification
        ? '已恢复上次提交内容；请先只读核实，确认前不会再次创建。'
        : '已恢复上次提交内容和请求编号，再次提交不会重复创建。',
      type: 'warning',
    });
  }, [actorId, addNotification, createRequestRef, setCreateRecoveryPending, setCreateRecoveryUncertain, setFormData, setShowCreateModal]);

  const finishInspirationCreate = (created: Inspiration, pending: PendingInspirationCreate, verified: boolean) => {
    void refreshInspirationList();
    removeStoredInspirationCreate(pending.userId, pending.clientRequestId);
    if (createRequestRef.current?.clientRequestId === pending.clientRequestId) createRequestRef.current = null;
    setCreateRecoveryPending(false);
    setCreateRecoveryUncertain(false);
    setShowCreateModal(false);
    setFormData({ title: '', description: '', category: '其他' });
    addNotification(verified
      ? { title: '创建结果已核实', message: `「${created.title}」已在服务器保存，正在刷新列表。`, type: 'success' }
      : { title: '提交成功', message: `「${created.title}」已添加到灵感池`, type: 'success' });
  };

  const finishDeletedInspirationCreate = (pending: PendingInspirationCreate) => {
    removeStoredInspirationCreate(pending.userId, pending.clientRequestId);
    if (createRequestRef.current?.clientRequestId === pending.clientRequestId) createRequestRef.current = null;
    setCreateRecoveryPending(false);
    setCreateRecoveryUncertain(false);
    setShowCreateModal(false);
    setFormData({ title: '', description: '', category: '其他' });
    addNotification({ title: '上次创建记录已删除', message: '已核实原灵感已删除，不会因为重试而重新创建。', type: 'info' });
  };

  const handleCreate = async () => {
    if (createInFlightRef.current) return;
    if (!formData.title.trim()) {
      addNotification({ title: '创建失败', message: '请输入灵感标题', type: 'error' });
      return;
    }
    if (actorId === undefined || createRecoveryUncertain) return;

    const payload = { ...formData };
    let pending = createRequestRef.current || readStoredInspirationCreate(actorId);
    if (pending && (pending.userId !== actorId || pending.title !== payload.title
      || pending.description !== payload.description || pending.category !== payload.category)) {
      addNotification({ title: '上次创建仍待处理', message: '请先使用上次的原内容完成安全重试，再创建新的灵感。', type: 'warning' });
      return;
    }
    if (!pending) {
      pending = {
        clientRequestId: crypto.randomUUID(),
        userId: actorId,
        ...payload,
        needsVerification: true,
      };
    }
    pending.needsVerification = true;
    createRequestRef.current = pending;
    setCreateStorageError(null);
    if (!persistInspirationCreate(pending)) {
      removeStoredInspirationCreate(pending.userId, pending.clientRequestId);
      if (createRequestRef.current?.clientRequestId === pending.clientRequestId) createRequestRef.current = null;
      setCreateRecoveryPending(false);
      setCreateRecoveryUncertain(false);
      setCreateStorageError('浏览器无法确认灵感创建恢复信息已保存；本次未发送。请检查浏览器存储后重试。');
      return;
    }
    setCreateRecoveryPending(true);

    createInFlightRef.current = true;
    setCreatingInspiration(true);
    const isCurrentActor = () => mountedRef.current && useAuthStore.getState().user?.id === pending.userId;
    try {
      const result = await createInspirition(payload, pending.clientRequestId);
      if (!isCurrentActor()) return;
      finishInspirationCreate(result.inspiration, pending, false);
    } catch {
      if (!isCurrentActor()) return;
      try {
        const recovered = await getInspirationCreateRequest(pending.clientRequestId);
        if (!isCurrentActor()) return;
        if (recovered?.deleted) {
          finishDeletedInspirationCreate(pending);
        } else if (recovered) {
          finishInspirationCreate(recovered.inspiration, pending, true);
        } else {
          pending.needsVerification = false;
          persistInspirationCreate(pending);
          setCreateRecoveryUncertain(false);
          addNotification({
            title: '提交结果未确认',
            message: '服务器暂未找到这条灵感；可以使用相同请求编号安全重试。',
            type: 'warning',
          });
        }
      } catch {
        if (!isCurrentActor()) return;
        pending.needsVerification = true;
        persistInspirationCreate(pending);
        setCreateRecoveryUncertain(true);
        addNotification({
          title: '创建结果待确认',
          message: '请求未获确认，且服务器状态暂时无法读取。已暂停再次提交；请先只读核实，避免重复创建。',
          type: 'warning',
        });
      }
    } finally {
      if (isCurrentActor()) {
        createInFlightRef.current = false;
        setCreatingInspiration(false);
      }
    }
  };

  const verifyInspirationCreate = () => {
    const pending = createRequestRef.current || (actorId === undefined ? null : readStoredInspirationCreate(actorId));
    if (!pending || createVerificationInFlight) return;
    createRequestRef.current = pending;
    void recoveryReadbacks.verifyCreate(pending, {
      onStart: () => setCreateVerificationInFlight(true),
      onCreated: (inspiration) => finishInspirationCreate(inspiration, pending, true),
      onDeleted: () => finishDeletedInspirationCreate(pending),
      onNotFound: () => {
        pending.needsVerification = false;
        persistInspirationCreate(pending);
        setCreateRecoveryUncertain(false);
        addNotification({ title: '创建状态已核实', message: '服务器尚未找到这条灵感；可以使用原请求编号安全重试。', type: 'info' });
      },
      onError: () => {
        pending.needsVerification = true;
        persistInspirationCreate(pending);
        setCreateRecoveryUncertain(true);
        addNotification({ title: '仍无法核实创建状态', message: '本次只读读取未成功；创建仍保持暂停，请稍后重试核实。', type: 'error' });
      },
      onFinish: () => setCreateVerificationInFlight(false),
    });
  };

  return { handleCreate, verifyInspirationCreate };
}
