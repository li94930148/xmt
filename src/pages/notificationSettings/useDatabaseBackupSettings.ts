import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getBackupList,
  downloadBackup,
  deleteBackup,
  BackupApiError,
  type BackupFile,
} from '../../api/backup';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import { useBackupCreateRecovery } from '../../hooks/useBackupCreateRecovery';
import {
  backupDeleteRecoveryKey,
  clearBackupDeleteRecovery,
  persistBackupDeleteRecovery,
  readBackupDeleteRecovery,
  type BackupDeleteRecoveryMarker,
} from './backupDeleteRecovery';

type BackupNotice = { title: string; message: string; type: 'success' | 'error' | 'info' };

type UseDatabaseBackupSettingsOptions = {
  actorId: number;
  canManage: boolean;
  active: boolean;
  addNotification: (notification: BackupNotice) => void;
  setRecoveryTab: (tab: 'database') => void;
};

export function useDatabaseBackupSettings({ actorId, canManage, active, addNotification, setRecoveryTab }: UseDatabaseBackupSettingsOptions) {
  const [items, setItems] = useState<BackupFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteRecovery, setDeleteRecovery] = useState<BackupDeleteRecoveryMarker | null>(() => {
    return Number.isSafeInteger(actorId) && actorId > 0 ? readBackupDeleteRecovery(actorId) : null;
  });
  const [deleteVerifying, setDeleteVerifying] = useState(false);
  const [feedback, setFeedback] = useState('');
  const mutationLockRef = useRef(false);
  const deleteVerificationLocksRef = useRef(new Set<string>());
  const validActorId = Number.isSafeInteger(actorId) && actorId > 0 ? actorId : null;

  const loadItems = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setError('');
    try {
      setItems(await getBackupList());
      setFeedback('');
      return true;
    } catch (loadError) {
      setError(getUserFacingErrorMessage(loadError, '备份列表暂时无法加载，请检查连接后重试。'));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const verifyDelete = useCallback(async (marker: BackupDeleteRecoveryMarker) => {
    const currentActorId = Number(useAuthStore.getState().user?.id);
    if (!Number.isSafeInteger(currentActorId) || currentActorId !== marker.actorId) return;
    const operationKey = backupDeleteRecoveryKey(marker.actorId, marker.name);
    if (deleteVerificationLocksRef.current.has(operationKey)) return;
    deleteVerificationLocksRef.current.add(operationKey);
    setDeleteVerifying(true);
    setLoading(true);
    setError('');
    try {
      const currentItems = await getBackupList();
      if (Number(useAuthStore.getState().user?.id) !== marker.actorId) return;
      setItems(currentItems);
      const stillPresent = currentItems.some((item) => item.name === marker.name);
      if (!clearBackupDeleteRecovery(marker)) {
        setDeleteRecovery(marker);
        setDeleteCandidate(null);
        setFeedback(`已读取备份清单，但本机核实记录暂时无法清理。为避免重复删除，${marker.name} 仍保持锁定；请重试只读核实。`);
        return;
      }

      setDeleteRecovery(null);
      setFeedback(stillPresent
        ? `删除请求未收到确认；备份 ${marker.name} 仍在当前清单中。请核对后决定是否再次删除。`
        : `已核实：当前备份清单中不存在 ${marker.name}，没有重复提交删除。`);
      if (stillPresent) {
        setDeleteCandidate(marker.name);
      } else {
        setDeleteCandidate(null);
        addNotification({
          title: '删除状态已核实',
          message: `当前备份清单中不存在 ${marker.name}；没有重复提交删除。`,
          type: 'success',
        });
      }
    } catch (verifyError) {
      if (Number(useAuthStore.getState().user?.id) !== marker.actorId) return;
      setDeleteRecovery(marker);
      setDeleteCandidate(null);
      setError(getUserFacingErrorMessage(verifyError, '备份列表暂时无法读取，请检查连接后重试。'));
      setFeedback('删除结果仍待核实；暂时无法读取备份清单。恢复记录已按当前账号和文件名保存，请只读核实，暂不要重复删除。');
    } finally {
      deleteVerificationLocksRef.current.delete(operationKey);
      if (deleteVerificationLocksRef.current.size === 0) {
        setDeleteVerifying(false);
        setLoading(false);
      }
    }
  }, [addNotification]);

  const refresh = useCallback(async () => {
    const pending = validActorId
      ? deleteRecovery?.actorId === validActorId
        ? deleteRecovery
        : readBackupDeleteRecovery(validActorId)
      : null;
    if (pending) {
      await verifyDelete(pending);
      return;
    }
    await loadItems();
  }, [deleteRecovery, loadItems, validActorId, verifyDelete]);

  const handleBackupConfirmed = useCallback(async (result: { name: string }, recovered: boolean) => {
    addNotification({
      title: recovered ? '备份结果已核实' : '备份成功',
      message: `已创建备份：${result.name}`,
      type: 'success',
    });
    if (!(await loadItems())) {
      setFeedback(`服务端已确认创建备份 ${result.name}，但备份列表刷新失败；请重新加载列表确认，不要重复创建。`);
    }
  }, [addNotification, loadItems]);
  const createRecovery = useBackupCreateRecovery(handleBackupConfirmed);

  const create = useCallback(async () => {
    if (mutationLockRef.current || loading || createRecovery.busy || createRecovery.pending || deleteRecovery || deleteVerifying) return;
    mutationLockRef.current = true;
    setCreating(true);
    setFeedback('');
    try {
      await createRecovery.start();
    } finally {
      mutationLockRef.current = false;
      setCreating(false);
    }
  }, [createRecovery, deleteRecovery, deleteVerifying, loading]);

  const download = useCallback(async (name: string) => {
    try {
      await downloadBackup(name);
      addNotification({ title: '下载成功', message: '备份文件已开始下载', type: 'success' });
    } catch (downloadError) {
      addNotification({ title: '下载失败', message: getUserFacingErrorMessage(downloadError, '备份文件暂时无法下载，请检查连接后重试。'), type: 'error' });
    }
  }, [addNotification]);

  const remove = useCallback(async (name: string) => {
    if (mutationLockRef.current || loading || createRecovery.busy || createRecovery.pending || deleteRecovery || deleteVerifying) return;
    if (!validActorId) {
      addNotification({ title: '未能删除备份', message: '当前登录账号不可用；没有提交删除请求。', type: 'error' });
      return;
    }
    const marker: BackupDeleteRecoveryMarker = { version: 1, actorId: validActorId, name };
    if (!persistBackupDeleteRecovery(marker)) {
      setFeedback(`无法保存 ${name} 的删除核实记录；本次没有提交删除。`);
      return;
    }
    const isCurrentActor = () => Number(useAuthStore.getState().user?.id) === marker.actorId;
    setDeleteRecovery(marker);
    mutationLockRef.current = true;
    setDeleting(name);
    setFeedback('');
    try {
      await deleteBackup(name);
      if (!isCurrentActor()) return;
      const recoveryCleared = clearBackupDeleteRecovery(marker);
      if (recoveryCleared) setDeleteRecovery(null);
      setDeleteCandidate(null);
      setItems((current) => current.filter((item) => item.name !== name));
      addNotification({ title: '删除成功', message: '备份文件已删除', type: 'success' });
      if (!recoveryCleared) {
        setDeleteRecovery(marker);
        await verifyDelete(marker);
      } else if (!(await loadItems())) {
        setFeedback(`服务端已确认删除备份 ${name}，但备份列表刷新失败；请重新加载列表确认，不要重复删除。`);
      }
    } catch (deleteError) {
      if (!isCurrentActor()) return;
      const status = deleteError instanceof BackupApiError ? deleteError.status : null;
      const outcomeMayBeUnknown = status === null || status === 404 || status === 408 || status === 429 || status >= 500;
      if (outcomeMayBeUnknown) {
        await verifyDelete(marker);
      } else if (clearBackupDeleteRecovery(marker)) {
        setDeleteRecovery(null);
        addNotification({ title: '删除失败', message: getUserFacingErrorMessage(deleteError, '备份删除请求被拒绝，请检查权限和文件状态后重试。'), type: 'error' });
      } else {
        setDeleteRecovery(marker);
        setDeleteCandidate(null);
        setFeedback(`删除请求被拒绝，但本机核实记录无法清理。为避免重复删除，${name} 暂时保持锁定；请只读核实。`);
      }
    } finally {
      mutationLockRef.current = false;
      setDeleting(null);
    }
  }, [addNotification, createRecovery, deleteRecovery, deleteVerifying, loadItems, loading, validActorId, verifyDelete]);

  useEffect(() => {
    if (validActorId) {
      const pending = readBackupDeleteRecovery(validActorId);
      setDeleteRecovery(pending);
      if (pending && canManage) setRecoveryTab('database');
    } else {
      setDeleteRecovery(null);
    }
  }, [canManage, setRecoveryTab, validActorId]);

  useEffect(() => {
    if (!active || !canManage) return;
    const pending = readBackupDeleteRecovery(validActorId);
    if (pending) {
      setDeleteRecovery(pending);
      setDeleteCandidate(null);
      void verifyDelete(pending);
    } else {
      setDeleteRecovery(null);
      void loadItems();
    }
  }, [active, canManage, loadItems, validActorId, verifyDelete]);

  return {
    items,
    loading,
    error,
    creating,
    deleteCandidate,
    setDeleteCandidate,
    deleting,
    deleteRecovery,
    deleteVerifying,
    feedback,
    createRecovery,
    mutationLockRef,
    deleteVerificationLocksRef,
    validActorId,
    refresh,
    create,
    download,
    remove,
    verifyDelete,
  };
}
