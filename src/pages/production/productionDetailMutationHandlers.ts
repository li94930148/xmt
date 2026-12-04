import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AutosaveFlushResult } from '../../editor/contracts/autosaveCoordinator';
import type { VersionSupersededPayload } from '../../collaboration/core/events';
import type { Production as ProductionType } from '../../types';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { productionStatusLabel } from '../../components/production/productionStatusLabel';
import { celebrateMilestone } from '../../utils/confetti';
import {
  isAmbiguousProductionTransitionError,
  type ProductionTransitionOperation,
  type ProductionTransitionRecovery,
} from './productionTransitionRecovery';

type Notice = { title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' };
type ProductionEditData = { content: string; status: string };
type StatusTransitionVersion = { previousVersion: string; versionAction?: 'minor' | 'major' };
type WorkflowApi = typeof import('../../api/workflow');
type EditorFlush = Pick<AutosaveFlushResult, 'status'>;

type Options = {
  production: ProductionType | null;
  authUserId: number | undefined;
  editStatus: string;
  canEditSelectedVersion: boolean;
  canReviewProduction: boolean;
  superseded: VersionSupersededPayload | null;
  pendingStatusTransitionRef: MutableRefObject<ProductionTransitionRecovery | null>;
  productionMutationLockRef: MutableRefObject<boolean>;
  confirmedRefreshLockRef: MutableRefObject<boolean>;
  persistedContentRef: MutableRefObject<string>;
  latestEditContentRef: MutableRefObject<string>;
  currentProductionIdRef: MutableRefObject<string | undefined>;
  flushProductionEditorBeforeMutation: () => Promise<boolean>;
  getFlushedProductionEditorContent: () => string;
  flushReviewEditor: () => Promise<EditorFlush>;
  prepareStatusTransition: (
    operation: ProductionTransitionOperation,
    previousStatus: string,
    targetStatus: string,
    content: string,
    existing?: ProductionTransitionRecovery,
    version?: StatusTransitionVersion,
  ) => Promise<ProductionTransitionRecovery>;
  verifyPendingStatusTransition: () => Promise<void>;
  updatePendingStatusTransition: (recovery: ProductionTransitionRecovery | null) => void;
  loadProductionApi: () => Promise<WorkflowApi>;
  fetchData: (options?: { notifyOnFailure?: boolean }) => Promise<'success' | 'failed' | 'stale'>;
  setProductionContentDocument: (
    production: Pick<ProductionType, 'id' | 'topic_title'>,
    isCurrentScope?: () => boolean,
  ) => Promise<boolean>;
  addNotification: (notice: Notice) => void;
  setProduction: Dispatch<SetStateAction<ProductionType | null>>;
  setEditData: Dispatch<SetStateAction<ProductionEditData>>;
  setSelectedVersionId: Dispatch<SetStateAction<string>>;
  setSuperseded: Dispatch<SetStateAction<VersionSupersededPayload | null>>;
  setShowDeleteModal: Dispatch<SetStateAction<boolean>>;
  setReviewSubmitPhase: Dispatch<SetStateAction<'preparing' | 'submitting' | null>>;
  setStatusUpdating: Dispatch<SetStateAction<boolean>>;
  setVersionSaving: Dispatch<SetStateAction<'minor' | 'major' | null>>;
  setDeleting: Dispatch<SetStateAction<boolean>>;
  setConfirmedVersionRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedReviewRefreshPending: Dispatch<SetStateAction<boolean>>;
  setConfirmedStatusRefreshPending: Dispatch<SetStateAction<boolean>>;
  getUserFacingErrorMessage: typeof getUserFacingErrorMessage;
  productionStatusLabel: typeof productionStatusLabel;
  celebrateMilestone: typeof celebrateMilestone;
  navigate: (path: string) => void;
};

export function createProductionDetailMutationHandlers(options: Options) {
  const {
    production,
    authUserId,
    editStatus,
    canEditSelectedVersion,
    canReviewProduction,
    superseded,
    pendingStatusTransitionRef,
    productionMutationLockRef,
    confirmedRefreshLockRef,
    persistedContentRef,
    latestEditContentRef,
    currentProductionIdRef,
    flushProductionEditorBeforeMutation,
    getFlushedProductionEditorContent,
    flushReviewEditor,
    prepareStatusTransition,
    verifyPendingStatusTransition,
    updatePendingStatusTransition,
    loadProductionApi,
    fetchData,
    setProductionContentDocument,
    addNotification,
    setProduction,
    setEditData,
    setSelectedVersionId,
    setSuperseded,
    setShowDeleteModal,
    setReviewSubmitPhase,
    setStatusUpdating,
    setVersionSaving,
    setDeleting,
    setConfirmedVersionRefreshPending,
    setConfirmedReviewRefreshPending,
    setConfirmedStatusRefreshPending,
    getUserFacingErrorMessage,
    productionStatusLabel,
    celebrateMilestone,
    navigate,
  } = options;

  const handleVersionedSave = async (versionAction: 'minor' | 'major', confirmedRetry = false) => {
    const pendingRecovery = pendingStatusTransitionRef.current;
    const retryingRecovery = confirmedRetry && pendingRecovery?.phase === 'ready'
      && pendingRecovery.operation === 'version-save' && pendingRecovery.versionAction === versionAction;
    if (pendingRecovery && !retryingRecovery) return;
    if (!production || !canEditSelectedVersion || superseded || productionMutationLockRef.current || confirmedRefreshLockRef.current) return;
    if (retryingRecovery && ((production.version || 'v1.0') !== pendingRecovery.previousVersion
      || production.status !== pendingRecovery.previousStatus || authUserId !== pendingRecovery.userId)) {
      await verifyPendingStatusTransition();
      return;
    }

    productionMutationLockRef.current = true;
    setVersionSaving(versionAction);
    let transitionWriteStarted = false;
    try {
      if (!await flushProductionEditorBeforeMutation()) return;
      const versionedContent = getFlushedProductionEditorContent();
      const baseVersion = production.version || 'v1.0';
      await prepareStatusTransition(
        'version-save',
        production.status,
        production.status,
        versionedContent,
        retryingRecovery ? pendingRecovery : undefined,
        { previousVersion: baseVersion, versionAction },
      );
      transitionWriteStarted = true;
      const result = await (await loadProductionApi()).updateProduction(production.id, {
        topic_id: production.topic_id,
        version: production.version,
        content: versionedContent,
        expected_content: persistedContentRef.current,
        status: editStatus,
        change_type: versionAction,
        version_action: versionAction,
      });

      updatePendingStatusTransition(null);
      const savedVersion = result.version || production.version || 'v1.0';
      confirmedRefreshLockRef.current = true;
      setConfirmedVersionRefreshPending(true);
      setProduction((current) => current?.id === production.id ? {
        ...current,
        version: savedVersion,
        content: versionedContent,
        content_markdown: versionedContent,
        content_json: versionedContent,
        status: editStatus,
      } : current);
      setEditData((current) => ({ ...current, content: versionedContent, status: editStatus }));
      persistedContentRef.current = versionedContent;
      latestEditContentRef.current = versionedContent;
      try {
        await setProductionContentDocument(production, () => currentProductionIdRef.current === String(production.id));
      } catch {
        if (currentProductionIdRef.current === String(production.id)) {
          addNotification({ title: '版本已保存，详情正在刷新', message: '版本写入已完成；协作文档视图未能立即切换，系统会继续读取服务器详情。', type: 'warning' });
        }
      }
      setSelectedVersionId('current');
      setSuperseded(null);

      const refreshed = await fetchData({ notifyOnFailure: false });
      if (refreshed === 'stale') return;
      if (refreshed === 'failed') {
        setConfirmedVersionRefreshPending(true);
        addNotification({
          title: '版本已保存，详情未刷新',
          message: `服务端已确认版本 ${savedVersion}；当前正文已保留。请只重试读取详情，不要重复保存或创建版本。`,
          type: 'warning',
        });
        return;
      }

      addNotification({
        title: versionAction === 'major' ? '已另开新版' : '小修已保存',
        message: `当前版本已更新为 ${savedVersion}`,
        type: 'success',
      });
    } catch (error) {
      if (transitionWriteStarted && isAmbiguousProductionTransitionError(error)) {
        await verifyPendingStatusTransition();
        return;
      }
      if (transitionWriteStarted) updatePendingStatusTransition(null);
      addNotification({
        title: '保存失败',
        message: getUserFacingErrorMessage(error, '创作版本保存失败，请检查后重试。'),
        type: 'error',
      });
    } finally {
      productionMutationLockRef.current = false;
      setVersionSaving(null);
    }
  };

  const handleSubmitReview = async (confirmedRetry = false) => {
    const pendingRecovery = pendingStatusTransitionRef.current;
    const retryingRecovery = confirmedRetry && pendingRecovery?.phase === 'ready'
      && pendingRecovery.operation === 'review-submit' && pendingRecovery.targetStatus === 'review';
    if (pendingRecovery && !retryingRecovery) return;
    if (!production || !canEditSelectedVersion || superseded || productionMutationLockRef.current || confirmedRefreshLockRef.current) return;
    if (retryingRecovery && (production.status !== pendingRecovery.previousStatus || authUserId !== pendingRecovery.userId)) {
      await verifyPendingStatusTransition();
      return;
    }

    productionMutationLockRef.current = true;
    setReviewSubmitPhase('preparing');
    let transitionWriteStarted = false;
    try {
      const flushResult = await flushReviewEditor();
      if (flushResult.status !== 'synced') {
        const message = flushResult.status === 'timed_out'
          ? '编辑器仍在保存，请稍后重试提交审核。'
          : flushResult.status === 'cancelled'
            ? '编辑器保存已中断，请刷新确认正文后再提交审核。'
            : '正文保存未确认，请检查编辑器提示并重试后再提交审核。';
        addNotification({ title: '正文尚未确认保存', message, type: 'error' });
        return;
      }

      const submittedContent = getFlushedProductionEditorContent();
      await prepareStatusTransition(
        'review-submit',
        production.status,
        'review',
        submittedContent,
        retryingRecovery ? pendingRecovery : undefined,
      );
      setReviewSubmitPhase('submitting');
      transitionWriteStarted = true;
      await (await loadProductionApi()).updateProduction(production.id, {
        topic_id: production.topic_id,
        version: production.version,
        content: submittedContent,
        expected_content: persistedContentRef.current,
        status: 'review',
        version_action: 'none',
      });

      updatePendingStatusTransition(null);
      persistedContentRef.current = submittedContent;
      latestEditContentRef.current = submittedContent;
      setProduction((current) => current?.id === production.id ? {
        ...current,
        content: submittedContent,
        content_markdown: submittedContent,
        content_json: submittedContent,
        status: 'review',
      } : current);
      setEditData((current) => ({ ...current, content: submittedContent, status: 'review' }));

      confirmedRefreshLockRef.current = true;
      setConfirmedReviewRefreshPending(true);
      const refreshed = await fetchData({ notifyOnFailure: false });
      if (refreshed === 'stale') return;
      if (refreshed === 'failed') {
        setConfirmedReviewRefreshPending(true);
        addNotification({
          title: '审核已提交，详情未刷新',
          message: '服务端已确认提交审核，创作状态和正文已保留；详情或历史暂未刷新。请只重新读取确认，不要重复提交审核。',
          type: 'warning',
        });
        return;
      }

      addNotification({
        title: '提交成功',
        message: '创作内容已提交审核',
        type: 'success',
      });
    } catch (error) {
      if (transitionWriteStarted && isAmbiguousProductionTransitionError(error)) {
        await verifyPendingStatusTransition();
        return;
      }
      if (transitionWriteStarted) updatePendingStatusTransition(null);
      addNotification({
        title: '提交失败',
        message: getUserFacingErrorMessage(error, '创作内容提交失败，请检查后重试。'),
        type: 'error',
      });
    } finally {
      productionMutationLockRef.current = false;
      setReviewSubmitPhase(null);
    }
  };

  const handleStatusUpdate = async (status: string, confirmedRetry = false) => {
    const canUpdateStatus = canEditSelectedVersion || (status === 'approved' && canReviewProduction);
    const pendingRecovery = pendingStatusTransitionRef.current;
    const retryingRecovery = confirmedRetry && pendingRecovery?.phase === 'ready'
      && pendingRecovery.operation === 'status-update' && pendingRecovery.targetStatus === status;
    if (pendingRecovery && !retryingRecovery) return;
    if (!production || !canUpdateStatus || superseded || productionMutationLockRef.current || confirmedRefreshLockRef.current) return;
    if (retryingRecovery && (production.status !== pendingRecovery.previousStatus || authUserId !== pendingRecovery.userId)) {
      await verifyPendingStatusTransition();
      return;
    }

    productionMutationLockRef.current = true;
    setStatusUpdating(true);
    let transitionWriteStarted = false;
    try {
      const reviewOnlyApproval = status === 'approved' && canReviewProduction && !canEditSelectedVersion;
      let statusUpdateContent = production.content || '';
      if (!reviewOnlyApproval) {
        if (!await flushProductionEditorBeforeMutation()) return;
        statusUpdateContent = getFlushedProductionEditorContent();
      }
      await prepareStatusTransition(
        'status-update',
        production.status,
        status,
        statusUpdateContent,
        retryingRecovery ? pendingRecovery : undefined,
      );
      transitionWriteStarted = true;
      await (await loadProductionApi()).updateProduction(production.id, {
        topic_id: production.topic_id,
        version: production.version,
        content: statusUpdateContent,
        expected_content: persistedContentRef.current,
        status,
        version_action: 'none',
      });

      updatePendingStatusTransition(null);
      confirmedRefreshLockRef.current = true;
      setConfirmedStatusRefreshPending(true);
      persistedContentRef.current = statusUpdateContent;
      latestEditContentRef.current = statusUpdateContent;
      setProduction((current) => current?.id === production.id ? {
        ...current,
        content: statusUpdateContent,
        content_markdown: statusUpdateContent,
        content_json: statusUpdateContent,
        status,
      } : current);
      setEditData((current) => ({ ...current, content: statusUpdateContent, status }));

      if (status === 'approved') celebrateMilestone();

      const refreshed = await fetchData({ notifyOnFailure: false });
      if (refreshed === 'stale') return;
      if (refreshed === 'failed') {
        setConfirmedStatusRefreshPending(true);
        addNotification({
          title: '状态已更新，详情未刷新',
          message: `服务端已确认状态更新为“${productionStatusLabel(status)}”；正文已保留。请只重新读取详情，不要重复更新状态。`,
          type: 'warning',
        });
        return;
      }
      addNotification({
        title: '状态更新成功',
        message: '创作状态已同步',
        type: 'success',
      });
    } catch (error) {
      if (transitionWriteStarted && isAmbiguousProductionTransitionError(error)) {
        await verifyPendingStatusTransition();
        return;
      }
      if (transitionWriteStarted) updatePendingStatusTransition(null);
      addNotification({
        title: '更新失败',
        message: getUserFacingErrorMessage(error, '创作状态更新失败，请检查后重试。'),
        type: 'error',
      });
    } finally {
      productionMutationLockRef.current = false;
      setStatusUpdating(false);
    }
  };

  const handleDelete = async (confirmedRetry = false) => {
    const pendingRecovery = pendingStatusTransitionRef.current;
    const retryingRecovery = confirmedRetry && pendingRecovery?.phase === 'ready' && pendingRecovery.operation === 'delete';
    if (pendingRecovery && !retryingRecovery) return;
    if (!production || productionMutationLockRef.current || confirmedRefreshLockRef.current) return;
    if (retryingRecovery && ((production.version || 'v1.0') !== pendingRecovery.previousVersion
      || production.status !== pendingRecovery.previousStatus || authUserId !== pendingRecovery.userId)) {
      await verifyPendingStatusTransition();
      return;
    }

    productionMutationLockRef.current = true;
    setDeleting(true);
    let transitionWriteStarted = false;
    try {
      if (!await flushProductionEditorBeforeMutation()) return;
      await prepareStatusTransition(
        'delete',
        production.status,
        'deleted',
        getFlushedProductionEditorContent(),
        retryingRecovery ? pendingRecovery : undefined,
        { previousVersion: production.version || 'v1.0' },
      );
      setShowDeleteModal(false);
      transitionWriteStarted = true;
      await (await loadProductionApi()).deleteProduction(production.id);
      updatePendingStatusTransition(null);
      addNotification({ title: '删除成功', message: '创作记录已删除', type: 'success' });
      navigate('/production');
    } catch (error) {
      if (transitionWriteStarted && isAmbiguousProductionTransitionError(error)) {
        await verifyPendingStatusTransition();
        return;
      }
      if (transitionWriteStarted) updatePendingStatusTransition(null);
      addNotification({ title: '删除失败', message: getUserFacingErrorMessage(error, '创作记录删除失败，请检查后重试。'), type: 'error' });
    } finally {
      productionMutationLockRef.current = false;
      setDeleting(false);
    }
  };

  return { handleVersionedSave, handleSubmitReview, handleStatusUpdate, handleDelete };
}
