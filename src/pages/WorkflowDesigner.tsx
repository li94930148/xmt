import { useState, useRef } from 'react';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { usePermission } from '../hooks/usePermission';
import { useAppStore, useAuthStore } from '../store';
import { Plus } from 'lucide-react';
import EmptyState from '../components/EmptyState';
import { ConfirmModal, LoadingState, PageHeader } from '../components/common';
import { findFirstInvalidWorkflowNode } from './workflowDesigner/nodePresentation';
import WorkflowTemplateEditorModal from './workflowDesigner/WorkflowTemplateEditorModal';
import { ReactBitsPageScene } from '../features/reactbits-appearance/slots/ReactBitsPageScene';
import { ReactBitsHeadingSlot } from '../features/reactbits-appearance/slots/ReactBitsHeadingSlot';
import { ReactBitsCardSlot } from '../features/reactbits-appearance/ReactBitsCardSlot';
import { ReactBitsButtonSlot } from '../features/reactbits-appearance/ReactBitsButtonSlot';
import WorkflowTemplateSummaryCard from '../components/workflow/WorkflowTemplateSummaryCard';
import WorkflowTemplateRecoveryNotices, {
  WorkflowTemplateRecoveryFooter,
} from '../components/workflow/WorkflowTemplateRecoveryNotices';
import {
  WORKFLOW_TEMPLATE_DELETE_RECOVERY_VERSION,
  type WorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecoveryRead,
} from './workflowTemplateDeleteRecovery';
import {
  type WorkflowTemplateUpdateRecoveryRead,
} from './workflowTemplateUpdateRecovery';
import {
  markUpdateRecoveryRejected,
  persistDeleteRecovery,
  persistUpdateRecovery,
  readDeleteRecoveryForActor,
  readUpdateRecoveryForActor,
  removeDeleteRecovery,
  removeUpdateRecovery,
} from './workflowDesigner/workflowTemplateRecoveryBrowserStorage';
import type { WorkflowTemplateCreatePayload } from './workflowTemplateCreateRecovery';
import {
  useWorkflowTemplateData,
  type WorkflowTemplate,
} from './workflowDesigner/useWorkflowTemplateData';
import { useWorkflowTemplateSelection } from './workflowDesigner/useWorkflowTemplateSelection';
import { emptyWorkflowTemplateFormData, useWorkflowTemplateEditorState } from './workflowDesigner/useWorkflowTemplateEditorState';
import { useWorkflowTemplateUpdatePreparation } from './workflowDesigner/useWorkflowTemplateUpdatePreparation';
import { useWorkflowTemplateDeleteRecovery } from './workflowDesigner/useWorkflowTemplateDeleteRecovery';
import { useWorkflowTemplateDeleteFlow } from './workflowDesigner/useWorkflowTemplateDeleteFlow';
import {
  useWorkflowTemplateUpdateRecovery,
  workflowTemplateUpdateRecoveryPlaceholder,
} from './workflowDesigner/useWorkflowTemplateUpdateRecovery';
import { useWorkflowTemplateUpdateFlow } from './workflowDesigner/useWorkflowTemplateUpdateFlow';
import { useWorkflowTemplateCreateFlow } from './workflowDesigner/useWorkflowTemplateCreateFlow';
import { useWorkflowTemplateRecoveryActorScope } from './workflowDesigner/useWorkflowTemplateRecoveryActorScope';
import {
  canDeleteWorkflowTemplate,
  canStartWorkflowTemplateCreate,
  canStartWorkflowTemplateUpdate,
  getWorkflowTemplateActionDisabledReason,
  isWorkflowTemplateActionBlocked,
  isWorkflowTemplateActionBlockedWithoutPreparation,
} from './workflowDesigner/workflowTemplateActionPolicy';

export default function WorkflowDesigner() {
  const styles = useThemeStyles();
  const appStore = useAppStore();
  const { hasPermission } = usePermission();
  const token = useAuthStore((state) => state.token);
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const [initialUpdateRecovery] = useState<WorkflowTemplateUpdateRecoveryRead>(
    () => readUpdateRecoveryForActor(useAuthStore.getState().user?.id),
  );
  const [initialDeleteRecovery] = useState<WorkflowTemplateDeleteRecoveryRead>(
    () => readDeleteRecoveryForActor(useAuthStore.getState().user?.id),
  );
  const initialValidUpdateRecovery = initialUpdateRecovery && initialUpdateRecovery !== 'invalid'
    ? initialUpdateRecovery
    : null;
  const {
    templates,
    loading,
    templateListLoadFailed,
    templateListRefreshing,
    confirmedTemplateRefreshFailure,
    setConfirmedTemplateRefreshFailure,
    shadowLogs,
    fetchTemplates,
    fetchTemplateDetail,
    removeTemplateFromList,
    templateListReadInFlight,
  } = useWorkflowTemplateData({ currentUserId, token });
  const templateMutationInFlight = useRef(false);
  const editorState = useWorkflowTemplateEditorState({
    initialEditingTemplate: initialValidUpdateRecovery ? workflowTemplateUpdateRecoveryPlaceholder(initialValidUpdateRecovery) : null,
    initialFormData: initialValidUpdateRecovery?.payload ?? emptyWorkflowTemplateFormData(),
  });
  const {
    editingTemplate,
    setEditingTemplate,
    showCreateForm,
    setShowCreateForm,
    formData,
    setFormData,
    startCreate,
    selectTemplate,
    restoreUpdate,
    restoreCreate,
    resetAfterCreate,
    resetEditor,
    setName,
    setDescription,
    addNode,
    updateNode,
    removeNode,
  } = editorState;
  const [deleteTarget, setDeleteTarget] = useState<WorkflowTemplate | null>(null);
  const [deleteTargetActorId, setDeleteTargetActorId] = useState<number | null>(null);
  const recoveryActorScope = useWorkflowTemplateRecoveryActorScope({
    currentUserId,
    initialUpdateRecovery,
    initialDeleteRecovery,
    isCurrentActor: (actorId) => useAuthStore.getState().user?.id === actorId,
    restoreUpdate: (recovery) => restoreUpdate(workflowTemplateUpdateRecoveryPlaceholder(recovery), recovery.payload),
    clearEditingTemplate: () => setEditingTemplate(null),
    clearDeleteTarget: () => {
      setDeleteTarget(null);
      setDeleteTargetActorId(null);
    },
  });
  const {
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
    updateRecoveryActorReady,
  } = recoveryActorScope;
  const templateSelection = useWorkflowTemplateSelection({
    currentUserId,
    isCurrentActor: (actorId) => useAuthStore.getState().user?.id === actorId,
    canStart: () => !templateListReadInFlight.current && !templateMutationInFlight.current,
    fetchDetail: fetchTemplateDetail,
    onSelect: selectTemplate,
  });
  const { loadingId: templateDetailLoadingId, loadFailure: templateDetailLoadFailure } = templateSelection;

  const createFlow = useWorkflowTemplateCreateFlow({
    actor: {
      currentUserId,
      token,
      isCurrentActor: (actorId) => useAuthStore.getState().user?.id === actorId,
    },
    list: {
      fetchTemplates,
      readInFlightRef: templateListReadInFlight,
      isRefreshing: () => templateListRefreshing,
      setConfirmedRefreshFailure: setConfirmedTemplateRefreshFailure,
    },
    writeGate: {
      canStart: (mode) => canStartWorkflowTemplateCreate(mode, {
        canManageTemplates: hasPermission('system:template'),
        templateListLoadFailed,
        templateListRefreshing,
        confirmedTemplateRefreshFailure: Boolean(confirmedTemplateRefreshFailure),
        templateDetailLoading: templateDetailLoadingId !== null,
        templateListReadInFlight: Boolean(templateListReadInFlight.current),
        pendingUpdateRecovery: Boolean(pendingUpdateRecovery),
        updateRecoveryInvalid,
        pendingDeleteRecovery: Boolean(pendingDeleteRecovery),
        deleteRecoveryInvalid,
      }),
    },
    mutation: { inFlightRef: templateMutationInFlight },
    editor: {
      restoreFromRecovery: (recovery, invalid) => {
        const updateStored = readUpdateRecoveryForActor(currentUserId);
        const updateRecovery = updateStored && updateStored !== 'invalid' ? updateStored : null;
        if (updateRecovery) {
          restoreUpdate(workflowTemplateUpdateRecoveryPlaceholder(updateRecovery), updateRecovery.payload);
          return;
        }
        restoreCreate(recovery?.payload ?? null, invalid);
      },
      resetAfterCreate,
    },
    addNotification: (notice) => appStore.addNotification(notice),
  });
  const {
    pendingRecovery: pendingCreateRecovery,
    recoveryState: createRecoveryState,
    recoveryInvalid: createRecoveryInvalid,
    recoveryNotice: createRecoveryNotice,
    saving: creatingTemplate,
    isVerifyingRecovery: isTemplateCreateVerificationInFlight,
    create: createTemplate,
    retry: retryTemplateCreate,
    verifyTemplateCreateStatus,
  } = createFlow;

  const { clearTemplateDeleteRecovery, verifyTemplateDeleteStatus } = useWorkflowTemplateDeleteRecovery({
    currentUserId,
    token,
    pendingRecovery: pendingDeleteRecovery,
    pendingRecoveryRef: pendingDeleteRecoveryRef,
    recoveryState: deleteRecoveryState,
    isCurrentRecovery: isCurrentTemplateDeleteRecovery,
    isCurrentActor: isCurrentTemplateDeleteActor,
    removeRecovery: removeDeleteRecovery,
    setPendingRecovery: setPendingDeleteRecovery,
    setRecoveryState: setDeleteRecoveryState,
    setRecoveryInvalid: setDeleteRecoveryInvalid,
    setRecoveryNotice: setDeleteRecoveryNotice,
    setDeleteTarget,
    removeTemplateFromList,
    fetchTemplates,
    setConfirmedTemplateRefreshFailure,
    addNotification: (notice) => appStore.addNotification(notice),
  });

  const deleteFlow = useWorkflowTemplateDeleteFlow({
    actor: {
      currentUserId,
      token,
      isCurrentActor: isCurrentTemplateDeleteActor,
    },
    list: {
      removeTemplate: removeTemplateFromList,
      fetchTemplates,
      setConfirmedRefreshFailure: setConfirmedTemplateRefreshFailure,
    },
    writeGate: {
      canDelete: () => canDeleteWorkflowTemplate({
        canManageTemplates: hasPermission('system:template'),
        templateListLoadFailed,
        templateListRefreshing,
        confirmedTemplateRefreshFailure: Boolean(confirmedTemplateRefreshFailure),
        templateDetailLoading: templateDetailLoadingId !== null,
        templateListReadInFlight: Boolean(templateListReadInFlight.current),
        pendingCreateRecovery: Boolean(pendingCreateRecovery),
        createRecoveryInvalid,
        pendingUpdateRecovery: Boolean(pendingUpdateRecovery),
        updateRecoveryInvalid,
        pendingDeleteRecovery: Boolean(pendingDeleteRecovery),
        deleteRecoveryInvalid,
      }),
    },
    mutation: { inFlightRef: templateMutationInFlight },
    recovery: {
      pendingRef: pendingDeleteRecoveryRef,
      setPending: (recovery) => {
        pendingDeleteRecoveryRef.current = recovery;
        setPendingDeleteRecovery(recovery);
      },
      setState: setDeleteRecoveryState,
      setNotice: setDeleteRecoveryNotice,
      isCurrent: isCurrentTemplateDeleteRecovery,
      persist: persistDeleteRecovery,
      clear: clearTemplateDeleteRecovery,
      verify: verifyTemplateDeleteStatus,
    },
    editor: { setDeleteTarget },
    addNotification: (notice) => appStore.addNotification(notice),
  });
  const deleteLoading = deleteFlow.deleting;

  const {
    releaseRejectedTemplateUpdate,
    verifyTemplateUpdateStatus,
    isVerifyingRecovery: isTemplateUpdateVerificationInFlight,
    clearRecoveryMarker: clearTemplateUpdateRecoveryMarker,
  } = useWorkflowTemplateUpdateRecovery({
    currentUserId,
    token,
    pendingRecovery: pendingUpdateRecovery,
    pendingRecoveryRef: pendingUpdateRecoveryRef,
    updateRecoveryState,
    recoveryNotice: updateRecoveryNotice,
    pendingCreateRecovery,
    isCurrentRecovery: isCurrentTemplateUpdateRecovery,
    isCurrentActor: isCurrentTemplateUpdateActor,
    markRejected: markUpdateRecoveryRejected,
    removeRecovery: removeUpdateRecovery,
    setPendingRecovery: setPendingUpdateRecovery,
    setRecoveryState: setUpdateRecoveryState,
    setRecoveryInvalid: setUpdateRecoveryInvalid,
    setRecoveryNotice: setUpdateRecoveryNotice,
    setEditingTemplate,
    setFormData,
    setShowCreateForm,
    restoreCreate,
    fetchTemplateDetail,
    fetchTemplates,
    setConfirmedTemplateRefreshFailure,
    addNotification: (notice) => appStore.addNotification(notice),
  });

  const updateFlow = useWorkflowTemplateUpdateFlow({
    actor: {
      currentUserId,
      token,
      isCurrentActor: isCurrentTemplateUpdateActor,
    },
    list: {
      readInFlightRef: templateListReadInFlight,
      isRefreshing: () => templateListRefreshing,
    },
    writeGate: {
      canStart: (mode) => canStartWorkflowTemplateUpdate(mode, {
        canManageTemplates: hasPermission('system:template'),
        templateListLoadFailed,
        templateListRefreshing,
        confirmedTemplateRefreshFailure: Boolean(confirmedTemplateRefreshFailure),
        templateDetailLoading: templateDetailLoadingId !== null,
        templateListReadInFlight: Boolean(templateListReadInFlight.current),
        pendingCreateRecovery: Boolean(pendingCreateRecovery),
        createRecoveryInvalid,
        pendingDeleteRecovery: Boolean(pendingDeleteRecovery),
        deleteRecoveryInvalid,
        creatingTemplate,
        deleteLoading,
      }),
    },
    mutation: { inFlightRef: templateMutationInFlight },
    recovery: {
      pending: pendingUpdateRecovery,
      pendingRef: pendingUpdateRecoveryRef,
      state: updateRecoveryState,
      isCurrent: isCurrentTemplateUpdateRecovery,
      setPending: (recovery) => {
        pendingUpdateRecoveryRef.current = recovery;
        setPendingUpdateRecovery(recovery);
      },
      setState: setUpdateRecoveryState,
      setInvalid: setUpdateRecoveryInvalid,
      setNotice: setUpdateRecoveryNotice,
      verify: verifyTemplateUpdateStatus,
      releaseRejected: releaseRejectedTemplateUpdate,
    },
    storage: { persist: persistUpdateRecovery },
    editor: {
      restoreForSubmission: (recovery) => {
        restoreUpdate(workflowTemplateUpdateRecoveryPlaceholder(recovery), recovery.payload);
      },
    },
    addNotification: (notice) => appStore.addNotification(notice),
  });
  const savingTemplate = creatingTemplate || updateFlow.saving;

  const actionState = {
    canManageTemplates: hasPermission('system:template'),
    templateListLoadFailed,
    templateListRefreshing,
    confirmedTemplateRefreshFailure: Boolean(confirmedTemplateRefreshFailure),
    templateDetailLoading: templateDetailLoadingId !== null,
    templateListReadInFlight: Boolean(templateListReadInFlight.current),
    pendingCreateRecovery: Boolean(pendingCreateRecovery),
    createRecoveryInvalid,
    pendingUpdateRecovery: Boolean(pendingUpdateRecovery),
    updateRecoveryInvalid,
    pendingDeleteRecovery: Boolean(pendingDeleteRecovery),
    deleteRecoveryInvalid,
    savingTemplate,
    deleteLoading,
    preparingTemplateUpdate: false,
  };
  const isTemplateActionBlockedWithoutPreparation = () => isWorkflowTemplateActionBlockedWithoutPreparation(actionState);
  const updatePreparation = useWorkflowTemplateUpdatePreparation({
    currentUserId,
    editingTemplate,
    formData,
    isCurrentActor: isCurrentTemplateUpdateActor,
    canStart: () => !isTemplateActionBlockedWithoutPreparation()
      && !templateListReadInFlight.current
      && !templateMutationInFlight.current,
    invalidNodeReason: () => findFirstInvalidWorkflowNode(formData.nodes, shadowLogs)?.reason ?? null,
    update: updateFlow.update,
    addNotification: (notice) => appStore.addNotification(notice),
  });
  const preparingTemplateUpdate = updatePreparation.preparing;
  const isTemplateActionBlocked = () => isWorkflowTemplateActionBlocked({ ...actionState, preparingTemplateUpdate });

  const resetEditorState = resetEditor;

  const handleRetryPendingTemplateUpdate = async () => {
    if (!pendingUpdateRecovery || pendingUpdateRecovery.rejected || updateRecoveryState !== 'not_found' || !hasPermission('system:template')) return;
    await updateFlow.retry();
  };

  const handleCreate = async () => {
    if (isTemplateActionBlocked() || templateListReadInFlight.current || templateMutationInFlight.current
      || pendingCreateRecovery || createRecoveryInvalid) return;

    const invalidNode = findFirstInvalidWorkflowNode(formData.nodes, shadowLogs);
    if (invalidNode) {
      appStore.addNotification({ title: '流程配置不可保存', message: invalidNode.reason, type: 'error' });
      return;
    }
    if (!currentUserId) {
      appStore.addNotification({ title: '无法安全创建', message: '当前登录账号尚未确认，请刷新后重试。', type: 'error' });
      return;
    }

    const payload: WorkflowTemplateCreatePayload = {
      name: formData.name,
      description: formData.description,
      nodes: formData.nodes.map((node) => ({ ...node })),
    };
    await createTemplate(payload);
  };

  const handleRetryPendingCreate = async () => {
    if (!pendingCreateRecovery || createRecoveryState !== 'not_found' || !hasPermission('system:template')) return;
    await retryTemplateCreate();
  };

  const handleUpdate = updatePreparation.prepare;

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleteTargetActorId !== currentUserId
      || isTemplateActionBlocked() || templateListReadInFlight.current || templateMutationInFlight.current) return;

    const target = deleteTarget;
    if (!currentUserId || !isCurrentTemplateDeleteActor(currentUserId)) {
      appStore.addNotification({ title: '无法安全删除', message: '当前登录账号尚未确认，本次删除未提交。请刷新后重试。', type: 'error' });
      return;
    }
    const recovery: WorkflowTemplateDeleteRecovery = {
      version: WORKFLOW_TEMPLATE_DELETE_RECOVERY_VERSION,
      actorId: currentUserId,
      templateId: target.id,
      name: target.name,
    };
    await deleteFlow.confirmDelete(recovery);
  };

  const loadTemplateForEdit = async (id: number, name: string) => {
    if (isTemplateActionBlocked() || templateListReadInFlight.current || templateMutationInFlight.current
      || templateSelection.isInFlight()) return;
    await templateSelection.loadForEdit(id, name);
  };

  const authScopeReady = createFlow.actorScopeReady && updateRecoveryActorReady;
  const showEditor = authScopeReady && (
    (pendingUpdateRecovery?.actorId === currentUserId && Boolean(editingTemplate))
    || (showCreateForm && (!pendingCreateRecovery || pendingCreateRecovery.actorId === currentUserId))
    || (!pendingUpdateRecovery && Boolean(editingTemplate))
  );
  const templateActionsBlocked = !authScopeReady || isTemplateActionBlocked();
  const templateActionDisabledReason = getWorkflowTemplateActionDisabledReason({ ...actionState, preparingTemplateUpdate });

  if (loading) {
    return <LoadingState type="page" text="正在加载审批流模板..." />;
  }

  return (
    <ReactBitsPageScene page="workflow" fallbackClassName="bg-gradient-to-br from-studio-surface-soft/30 to-studio-primary/20">
    <div className="space-y-6">
      <PageHeader
        title={<ReactBitsHeadingSlot>审批流设计</ReactBitsHeadingSlot>}
        description="自定义选题审批流程"
        actions={
          hasPermission('system:template') ? (
            <ReactBitsButtonSlot
              variant="primary"
              disabled={templateActionsBlocked}
              title={templateActionsBlocked ? templateActionDisabledReason : undefined}
              aria-label={templateActionsBlocked ? `新建模板，${templateActionDisabledReason}` : undefined}
              onClick={() => {
                startCreate();
              }}
              className="rounded-xl"
            >
              <Plus className="w-4 h-4" />
              新建模板
            </ReactBitsButtonSlot>
          ) : null
        }
      />

      <WorkflowTemplateRecoveryNotices
        templateListRefreshing={templateListRefreshing}
        templateListLoadFailed={templateListLoadFailed}
        confirmedTemplateRefreshFailure={confirmedTemplateRefreshFailure}
        onReloadTemplates={() => void fetchTemplates()}
        updateRecoveryInvalid={updateRecoveryInvalid}
        authScopeReady={authScopeReady}
        createRecoveryNotice={createRecoveryNotice}
        pendingCreateRecovery={Boolean(pendingCreateRecovery)}
        createRecoveryInvalid={createRecoveryInvalid}
        deleteRecoveryInvalid={deleteRecoveryInvalid}
        pendingDeleteRecovery={pendingDeleteRecovery}
        deleteRecoveryState={deleteRecoveryState}
        deleteRecoveryNotice={deleteRecoveryNotice}
        deleteLoading={deleteLoading}
        canManageTemplates={hasPermission('system:template')}
        onVerifyDelete={(recovery) => void verifyTemplateDeleteStatus(recovery)}
        templateDetailLoadFailure={templateDetailLoadFailure}
        templateActionsBlocked={templateActionsBlocked}
        templateActionDisabledReason={templateActionDisabledReason}
        templateDetailLoadingId={templateDetailLoadingId}
        onReloadTemplateDetail={(templateId, templateName) => void loadTemplateForEdit(templateId, templateName)}
        onDismissTemplateDetailFailure={templateSelection.dismissLoadFailure}
      />

      {templates.length === 0 && !templateListLoadFailed ? (
        <ReactBitsCardSlot semantic="workflow-summary" className={styles.card}>
          <EmptyState
            title="暂无审批流模板"
            description="当前还没有可用的审批流模板，创建后会显示在这里。"
          />
        </ReactBitsCardSlot>
      ) : null}

      {templates.length > 0 ? (
        <div className="grid gap-4">
          {templates.map((template) => (
            <WorkflowTemplateSummaryCard
              key={template.id}
              template={template}
              canManage={hasPermission('system:template')}
              actionsDisabled={templateActionsBlocked}
              disabledReason={templateActionDisabledReason}
              onEdit={() => void loadTemplateForEdit(template.id, template.name)}
              onDelete={() => {
                if (!currentUserId || isTemplateActionBlocked() || templateListReadInFlight.current || templateMutationInFlight.current) return;
                setDeleteTargetActorId(currentUserId);
                setDeleteTarget(template);
              }}
            />
          ))}
        </div>
      ) : null}

      <WorkflowTemplateEditorModal
        open={showEditor}
        loading={preparingTemplateUpdate || savingTemplate || (!pendingCreateRecovery && !pendingUpdateRecovery && templateActionsBlocked)}
        locked={Boolean(pendingCreateRecovery) || createRecoveryInvalid || Boolean(pendingUpdateRecovery) || updateRecoveryInvalid}
        onCancel={resetEditorState}
        onSubmit={editingTemplate ? handleUpdate : handleCreate}
        isEditing={Boolean(editingTemplate)}
        formData={formData}
        shadowLogs={shadowLogs}
        onNameChange={setName}
        onDescriptionChange={setDescription}
        onAddNode={addNode}
        onUpdateNode={updateNode}
        onRemoveNode={removeNode}
        footer={pendingUpdateRecovery || pendingCreateRecovery || updateRecoveryInvalid || createRecoveryInvalid ? (
          <WorkflowTemplateRecoveryFooter
            updateRecovery={pendingUpdateRecovery}
            updateRecoveryState={updateRecoveryState}
            updateRecoveryNotice={updateRecoveryNotice}
            updateVerifyInFlight={isTemplateUpdateVerificationInFlight(pendingUpdateRecovery)}
            createRecovery={pendingCreateRecovery}
            createRecoveryState={createRecoveryState}
            createRecoveryNotice={createRecoveryNotice}
            createVerifyInFlight={isTemplateCreateVerificationInFlight}
            updateRecoveryInvalid={updateRecoveryInvalid}
            createRecoveryInvalid={createRecoveryInvalid}
            canManageTemplates={hasPermission('system:template')}
            savingTemplate={savingTemplate}
            onRetryUpdate={() => void handleRetryPendingTemplateUpdate()}
            onVerifyUpdate={(recovery) => void verifyTemplateUpdateStatus(recovery)}
            onClearUpdate={clearTemplateUpdateRecoveryMarker}
            onRetryCreate={() => void handleRetryPendingCreate()}
            onVerifyCreate={(recovery, allowConflict) => void verifyTemplateCreateStatus(recovery, allowConflict)}
          />
        ) : undefined}
      />

      <ConfirmModal
        open={Boolean(deleteTarget) && currentUserId !== null && deleteTargetActorId === currentUserId}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteTargetActorId(null);
        }}
        onConfirm={handleDeleteConfirm}
        loading={templateActionsBlocked}
        variant="danger"
        title="确认删除"
        confirmText="确认删除"
        cancelText="取消"
        description={
          templateActionsBlocked ? templateActionDisabledReason : deleteTarget ? `确定删除审批流模板“${deleteTarget.name}”吗？` : ''
        }
      />
    </div>
    </ReactBitsPageScene>
  );
}
