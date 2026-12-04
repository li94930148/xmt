import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { Production as ProductionType } from '../../types';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { productionStatusLabel } from '../../components/production/productionStatusLabel';
import { celebrateMilestone } from '../../utils/confetti';
import {
  fingerprintProductionContent,
  readProductionTransitionRecovery,
  type ProductionTransitionRecovery,
} from './productionTransitionRecovery';

type FetchDataOptions = { notifyOnFailure?: boolean; recovery?: boolean };
type FetchDataResult = Promise<'success' | 'failed' | 'stale'>;
type Actor = { id: number } | null;
type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type LoadProductionApi = () => Promise<typeof import('../../api/workflow')>;

type Props = {
  id?: string;
  authUser: Actor;
  authUserIdRef: MutableRefObject<number | undefined>;
  currentProductionIdRef: MutableRefObject<string | undefined>;
  pendingStatusTransitionRef: MutableRefObject<ProductionTransitionRecovery | null>;
  statusTransitionVerificationLockRef: MutableRefObject<boolean>;
  confirmedRefreshLockRef: MutableRefObject<boolean>;
  setPendingStatusTransition: Dispatch<SetStateAction<ProductionTransitionRecovery | null>>;
  updatePendingStatusTransition: (recovery: ProductionTransitionRecovery | null) => void;
  setStatusTransitionReadError: Dispatch<SetStateAction<string>>;
  setRecoveryReadInFlight: Dispatch<SetStateAction<boolean>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setConfirmedVersionRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedStatusRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedDeleteRefreshPending: Dispatch<SetStateAction<boolean>>;
  setShowDeleteModal: Dispatch<SetStateAction<boolean>>;
  addNotification: (notification: Notification) => void;
  applyProductionSnapshot: (record: ProductionType, isCurrentScope?: () => boolean) => Promise<void>;
  fetchData: (options?: FetchDataOptions) => FetchDataResult;
  loadProductionApi: LoadProductionApi;
  navigate: (path: string) => void;
};

export function useProductionTransitionRecovery({
  id,
  authUser,
  authUserIdRef,
  currentProductionIdRef,
  pendingStatusTransitionRef,
  statusTransitionVerificationLockRef,
  confirmedRefreshLockRef,
  setPendingStatusTransition,
  updatePendingStatusTransition,
  setStatusTransitionReadError,
  setRecoveryReadInFlight,
  setLoading,
  setConfirmedVersionRefreshPending,
  setConfirmedStatusRefreshPending,
  setConfirmedDeleteRefreshPending,
  setShowDeleteModal,
  addNotification,
  applyProductionSnapshot,
  fetchData,
  loadProductionApi,
  navigate,
}: Props) {
  const [scopeRevision, setScopeRevision] = useState(0);
  const scopeKey = `${authUser?.id ?? 'signed-out'}:${id ?? ''}`;
  const scopeKeyRef = useRef(scopeKey);
  const scopeGenerationRef = useRef(0);
  useLayoutEffect(() => {
    if (scopeKeyRef.current === scopeKey) return;
    scopeKeyRef.current = scopeKey;
    scopeGenerationRef.current += 1;
  }, [scopeKey]);

  const verifyPendingStatusTransition = useCallback(async () => {
    const recovery = pendingStatusTransitionRef.current;
    const productionId = id ? Number.parseInt(id, 10) : Number.NaN;
    if (!id || !recovery || recovery.phase === 'checking' || statusTransitionVerificationLockRef.current
      || Number(recovery.productionId) !== productionId || !authUser) return;
    if (authUserIdRef.current !== authUser.id || currentProductionIdRef.current !== id) return;
    const requestScopeGeneration = scopeGenerationRef.current;
    const isCurrentScope = () => scopeGenerationRef.current === requestScopeGeneration
      && authUserIdRef.current === recovery.userId
      && currentProductionIdRef.current === id;
    if (recovery.userId !== authUser.id) {
      pendingStatusTransitionRef.current = null;
      setPendingStatusTransition(null);
      setStatusTransitionReadError('当前登录账号与发起操作的账号不同；原账号的核实标记已保留，请重新读取创作详情。');
      await fetchData({ notifyOnFailure: false, recovery: true });
      if (!isCurrentScope()) return;
      return;
    }

    statusTransitionVerificationLockRef.current = true;
    setStatusTransitionReadError('');
    setRecoveryReadInFlight(true);
    pendingStatusTransitionRef.current = { ...recovery, phase: 'checking' };
    setPendingStatusTransition({ ...recovery, phase: 'checking' });
    try {
      const serverRecord = await (await loadProductionApi()).getProductionByIdForRecovery(productionId);
      if (!isCurrentScope()) return;
      if (serverRecord.id !== recovery.productionId) throw new Error('服务器返回的创作记录与当前页面不一致。');
      const serverContent = String(serverRecord.content || '');
      const serverFingerprint = await fingerprintProductionContent(serverContent);
      if (!isCurrentScope()) return;
      await applyProductionSnapshot(serverRecord, isCurrentScope);
      if (!isCurrentScope()) return;

      if (recovery.operation === 'delete') {
        const currentVersion = serverRecord.version || 'v1.0';
        if (serverRecord.status === recovery.previousStatus
          && currentVersion === recovery.previousVersion
          && serverFingerprint === recovery.contentFingerprint) {
          updatePendingStatusTransition({ ...recovery, phase: 'ready' });
          setShowDeleteModal(false);
          addNotification({
            title: '服务器仍保留该创作记录',
            message: '版本、状态和正文已核实未变化；系统没有自动重试删除。确认后才会再次删除。',
            type: 'warning',
          });
          await fetchData({ notifyOnFailure: false, recovery: true });
          return;
        }

        updatePendingStatusTransition(null);
        confirmedRefreshLockRef.current = true;
        setConfirmedDeleteRefreshPending(true);
        addNotification({
          title: '创作记录内容已变化',
          message: '回查发现服务器上的版本、状态或正文已变化，本次删除不会自动重试；请检查最新记录后再决定。',
          type: 'warning',
        });
        const refreshed = await fetchData({ notifyOnFailure: false, recovery: true });
        if (!isCurrentScope()) return;
        if (refreshed === 'failed') {
          addNotification({ title: '详情尚未刷新', message: '已读取到创作记录仍存在；请检查当前稿件后再决定是否删除。', type: 'warning' });
        }
        return;
      }

      if (recovery.operation === 'version-save') {
        const currentVersion = serverRecord.version || 'v1.0';
        if (currentVersion !== recovery.previousVersion) {
          updatePendingStatusTransition(null);
          confirmedRefreshLockRef.current = true;
          setConfirmedVersionRefreshPending(true);
          addNotification({
            title: '服务器已有新版本',
            message: serverFingerprint === recovery.contentFingerprint
              ? `已读取到 ${currentVersion}，正文与本次保存一致；不会重复创建版本。`
              : `版本已从 ${recovery.previousVersion} 变化为 ${currentVersion}，已采用服务器当前稿件，不会重复创建版本。`,
            type: 'success',
          });
          const refreshed = await fetchData({ notifyOnFailure: false, recovery: true });
          if (!isCurrentScope()) return;
          if (refreshed === 'failed') {
            setConfirmedVersionRefreshPending(true);
            addNotification({ title: '新版本已确认，历史未刷新', message: '服务器当前版本已核实；请只重新读取详情，不要再次创建版本。', type: 'warning' });
          }
          return;
        }

        if (serverRecord.status === recovery.previousStatus && serverFingerprint === recovery.contentFingerprint) {
          updatePendingStatusTransition({ ...recovery, phase: 'ready' });
          addNotification({
            title: '服务器仍为原版本',
            message: '当前版本和正文已核实，尚未创建新版本；系统没有自动重试。确认后才会再次保存。',
            type: 'warning',
          });
          await fetchData({ notifyOnFailure: false, recovery: true });
          return;
        }

        updatePendingStatusTransition(null);
        confirmedRefreshLockRef.current = false;
        setConfirmedVersionRefreshPending(false);
        addNotification({
          title: '服务器内容已变化',
          message: '回查发现当前版本或正文与本次保存不一致，已采用服务器最新稿件并取消重试。',
          type: 'warning',
        });
        await fetchData({ notifyOnFailure: false, recovery: true });
        return;
      }

      if (serverRecord.status === recovery.targetStatus && serverFingerprint === recovery.contentFingerprint) {
        updatePendingStatusTransition(null);
        confirmedRefreshLockRef.current = true;
        setConfirmedStatusRefreshPending(true);
        if (recovery.targetStatus === 'approved') celebrateMilestone();
        addNotification({
          title: '服务器已完成状态更新',
          message: `只读回查确认状态为“${productionStatusLabel(recovery.targetStatus)}”，没有重复发送写入。`,
          type: 'success',
        });
        const refreshed = await fetchData({ notifyOnFailure: false, recovery: true });
        if (!isCurrentScope()) return;
        if (refreshed === 'failed') {
          setConfirmedStatusRefreshPending(true);
          addNotification({ title: '状态已确认，详情尚未刷新', message: '服务器状态与正文已核实；请只重试读取详情，不要再次提交状态操作。', type: 'warning' });
        }
        return;
      }

      if (serverRecord.status === recovery.previousStatus && serverFingerprint === recovery.contentFingerprint) {
        const readyRecovery = { ...recovery, phase: 'ready' as const };
        updatePendingStatusTransition(readyRecovery);
        addNotification({
          title: '服务器仍是原状态',
          message: `正文已核实，但状态仍为“${productionStatusLabel(recovery.previousStatus)}”。系统没有自动重试；如确认继续，请使用页面中的明确重试按钮。`,
          type: 'warning',
        });
        await fetchData({ notifyOnFailure: false, recovery: true });
        return;
      }

      updatePendingStatusTransition(null);
      confirmedRefreshLockRef.current = false;
      setConfirmedStatusRefreshPending(false);
      addNotification({
        title: '服务器内容已变化',
        message: '回查发现状态或正文与本次操作不一致，已采用服务器当前内容并取消自动重试；请检查后再决定下一步。',
        type: 'warning',
      });
      await fetchData({ notifyOnFailure: false, recovery: true });
    } catch (error) {
      if (!isCurrentScope()) return;
      if (recovery.operation === 'delete' && (error as Error & { status?: number }).status === 404) {
        updatePendingStatusTransition(null);
        setShowDeleteModal(false);
        addNotification({ title: '删除成功', message: '只读核实确认创作记录已删除，没有重复发送删除请求。', type: 'success' });
        navigate('/production');
        return;
      }
      const uncertainRecovery = { ...recovery, phase: 'uncertain' as const };
      try { updatePendingStatusTransition(uncertainRecovery); } catch { /* Keep the in-memory write lock even if browser storage is unavailable. */ }
      setStatusTransitionReadError(getUserFacingErrorMessage(error, '暂时无法只读核实服务器状态，请稍后重试。'));
      addNotification({
        title: recovery.operation === 'delete' ? '删除结果仍待核实' : '状态仍待核实',
        message: recovery.operation === 'delete'
          ? '服务器上的记录暂时无法确认，页面已锁定后续写入；请稍后只读核实删除结果。'
          : '服务器状态暂时无法确认，页面已锁定后续写入；请稍后使用“只读核实状态”重试。',
        type: 'warning',
      });
    } finally {
      statusTransitionVerificationLockRef.current = false;
      const current = pendingStatusTransitionRef.current;
      const sameRecovery = current?.userId === recovery.userId
        && current.productionId === recovery.productionId
        && current.operation === recovery.operation
        && current.previousStatus === recovery.previousStatus
        && current.targetStatus === recovery.targetStatus
        && current.contentFingerprint === recovery.contentFingerprint
        && current.previousVersion === recovery.previousVersion
        && current.versionAction === recovery.versionAction;
      if (sameRecovery && current.phase === 'checking') {
        const uncertainRecovery = { ...current, phase: 'uncertain' as const };
        pendingStatusTransitionRef.current = uncertainRecovery;
        setPendingStatusTransition(uncertainRecovery);
      }
      if (isCurrentScope()) {
        setLoading(false);
        setRecoveryReadInFlight(false);
      } else {
        setRecoveryReadInFlight(false);
        setScopeRevision((revision) => revision + 1);
      }
    }
  }, [addNotification, applyProductionSnapshot, authUser, authUserIdRef, confirmedRefreshLockRef, currentProductionIdRef, fetchData, id, loadProductionApi, navigate, pendingStatusTransitionRef, scopeGenerationRef, setConfirmedDeleteRefreshPending, setConfirmedStatusRefreshPending, setConfirmedVersionRefreshPending, setLoading, setPendingStatusTransition, setRecoveryReadInFlight, setShowDeleteModal, setStatusTransitionReadError, statusTransitionVerificationLockRef, updatePendingStatusTransition]);

  useEffect(() => {
    const stored = readProductionTransitionRecovery(id, authUser?.id);
    const pending = pendingStatusTransitionRef.current;
    const sameScope = Boolean(pending && pending.userId === authUser?.id && pending.productionId === Number(id));
    if (statusTransitionVerificationLockRef.current && sameScope) return;
    pendingStatusTransitionRef.current = stored;
    setPendingStatusTransition(stored);
    setStatusTransitionReadError('');
    if (!stored) return;
    if (authUser && stored.userId !== authUser.id) {
      pendingStatusTransitionRef.current = null;
      setPendingStatusTransition(null);
      void fetchData({ notifyOnFailure: false, recovery: true });
      return;
    }
    if (statusTransitionVerificationLockRef.current) return;
    if (authUser) void verifyPendingStatusTransition();
  }, [authUser, fetchData, id, scopeRevision, setPendingStatusTransition, setStatusTransitionReadError, statusTransitionVerificationLockRef, updatePendingStatusTransition, verifyPendingStatusTransition, pendingStatusTransitionRef]);

  return { verifyPendingStatusTransition };
}
