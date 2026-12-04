import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { type RetroAction, type RetrospectiveDetail } from '../api/retrospectives';
import { useAppStore, useAuthStore } from '../store';
import { usePermission } from '../hooks/usePermission';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import { ActionButton, GlassPanel, PageShell } from '../components/studio';
import RetroMetricSnapshotPanel from '../components/retrospectives/RetroMetricSnapshotPanel';
import RetroDetailHeader from '../components/retrospectives/RetroDetailHeader';
import RetroDetailStatusPanels from '../components/retrospectives/RetroDetailStatusPanels';
import RetroDetailReadErrorNotice from '../components/retrospectives/RetroDetailReadErrorNotice';
import RetroDetailUnavailablePanel from '../components/retrospectives/RetroDetailUnavailablePanel';
import RetroSummaryEditor from '../components/retrospectives/RetroSummaryEditor';
import RetroSummaryUpdateRecoveryNotice from '../components/retrospectives/RetroSummaryUpdateRecoveryNotice';
import RetroActionTable from '../components/retrospectives/RetroActionTable';
import RetroDetailConfirmationDialog, { type RetroDetailConfirmationKind } from '../components/retrospectives/RetroDetailConfirmationDialog';

type RetroConfirmation =
  | { kind: Exclude<RetroDetailConfirmationKind, 'leave'> }
  | { kind: 'leave'; attempt: Pick<RouteNavigationAttempt, 'proceed' | 'stay'> };
import RetroDailyRiskPanel from '../components/retrospectives/RetroDailyRiskPanel';
import { RetroDetailOverviewPanel } from '../components/retrospectives/RetroDetailOverviewPanels';
import RetroAssigneeDirectoryNotice from '../components/retrospectives/RetroAssigneeDirectoryNotice';
import { useRetroAssigneeDirectory } from '../components/retrospectives/useRetroAssigneeDirectory';
import {
  RetroActionCreateRecoveryNotice,
  RetroSnapshotRecoveryNotice,
  RetroTransitionRecoveryNotice,
} from '../components/retrospectives/RetrospectiveDetailRecoveryNotices';
import { useRetrospectiveDetailData } from './retrospectiveDetail/useRetrospectiveDetailData';
import { useRetrospectiveSummaryWorkflow } from './retrospectiveDetail/useRetrospectiveSummaryWorkflow';
import { useRetroActionUpdateWorkflow } from './retrospectiveDetail/useRetroActionUpdateWorkflow';
import { useRetroActionCreateWorkflow } from './retrospectiveDetail/useRetroActionCreateWorkflow';
import { useRetroSnapshotWorkflow } from './retrospectiveDetail/useRetroSnapshotWorkflow';
import { useRetroTransitionWorkflow } from './retrospectiveDetail/useRetroTransitionWorkflow';
import { useRetroExportWorkflow } from './retrospectiveDetail/useRetroExportWorkflow';

const RetroActionDetailDrawer = lazy(() => import('../components/retrospectives/RetroActionDetailDrawer'));

export default function RetrospectiveDetailPage() {
  const params = useParams();
  const navigate = useNavigate();
  const addNotification = useAppStore((state) => state.addNotification);
  const currentUser = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const permissionState = usePermission();
  const assigneeDirectory = useRetroAssigneeDirectory({
    currentUser,
    token,
    canViewUsers: permissionState.hasPermission('user:view'),
    permissionsLoading: permissionState.loading,
    refreshPermissions: permissionState.refreshPermissions,
  });
  const retroId = Number(params.id);
  const currentActorId = Number(currentUser?.id || 0);

  const [summary, setSummary] = useState('');
  const summaryBaselineRef = useRef({ retroId: 0, value: '' });
  const [selectedAction, setSelectedAction] = useState<RetroAction | null>(null);
  const [working, setWorking] = useState(false);
  const mutationInFlightRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<RetroConfirmation | null>(null);

  const applySummary = useCallback((next: RetrospectiveDetail, submittedSummary?: string) => {
    const previous = summaryBaselineRef.current;
    const nextValue = next.retrospective.summaryMd || '';
    const expectedValue = submittedSummary ?? previous.value;
    summaryBaselineRef.current = { retroId: next.retrospective.id, value: nextValue };
    setSummary((current) => previous.retroId !== next.retrospective.id || current === expectedValue ? nextValue : current);
  }, []);

  const navigateToList = useCallback(() => navigate('/retrospectives'), [navigate]);
  const {
    currentRetroIdRef,
    detail,
    setDetail,
    dailyRisks,
    detailError,
    dailyRisksError,
    loading,
    loadingRisks,
    loadDetail,
    loadDailyRisks,
  } = useRetrospectiveDetailData({ retroId, onInvalidId: navigateToList, onDetailLoaded: applySummary });
  const summaryIsDirty = Boolean(detail && summary !== (detail.retrospective.summaryMd || ''));
  const { exporting, handleExport } = useRetroExportWorkflow({
    actorId: currentActorId,
    retroId,
    addNotification,
  });

  useEffect(() => {
    if (!summaryIsDirty && !working && !saving) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [summaryIsDirty, saving, working]);

  const handleRouteNavigationAttempt = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    if (mutationInFlightRef.current || working || saving) {
      addNotification({
        title: '操作尚未完成',
        message: '当前复盘操作完成前不能离开，请稍候再试。',
        type: 'warning',
      });
      stay();
      return;
    }

    if (summaryIsDirty) {
      setConfirmation({ kind: 'leave', attempt: { proceed, stay } });
      return;
    }

    proceed();
  }, [addNotification, saving, summaryIsDirty, working]);
  useRouteNavigationGuard(summaryIsDirty || working || saving, handleRouteNavigationAttempt);

  const handleReturnToList = () => {
    if (mutationInFlightRef.current) return;
    navigate('/retrospectives');
  };

  const beginMutation = useCallback(() => {
    if (mutationInFlightRef.current) return false;
    mutationInFlightRef.current = true;
    setWorking(true);
    return true;
  }, []);

  const endMutation = useCallback(() => {
    mutationInFlightRef.current = false;
    setWorking(false);
  }, []);

  const applyDetail = useCallback((next: RetrospectiveDetail, submittedSummary?: string) => {
    if (next.retrospective.id !== currentRetroIdRef.current) return;
    setDetail(next);
    applySummary(next, submittedSummary);
    setSelectedAction((current) => {
      if (!current) return null;
      return next.actions.find((action) => action.id === current.id) || null;
    });
  }, [applySummary, currentRetroIdRef, setDetail]);

  const {
    summaryUpdateRecovery,
    summaryActionError,
    setSummaryActionError,
    verifyPendingSummaryUpdate,
    retryPendingSummaryUpdate,
    refreshPendingSummaryUpdate,
    retrySummaryUpdateRecoveryStorage,
    handleSummaryChange,
    handleSaveSummary,
  } = useRetrospectiveSummaryWorkflow({
    actorId: currentActorId,
    retroId,
    detail,
    summary,
    setSummary,
    currentRetroIdRef,
    applyDetail,
    beginMutation,
    endMutation,
    setSaving,
    addNotification,
  });

  const {
    transitionRecovery,
    transitionRecoveryReady,
    publish: publishTransition,
    archive: archiveTransition,
    verifyTransitionRecovery,
    rereadTransitionRecoveryStorage,
  } = useRetroTransitionWorkflow({
    actorId: currentActorId,
    retroId,
    detail,
    currentRetroIdRef,
    applyDetail,
    beginMutation,
    endMutation,
    addNotification,
  });

  const {
    actionUpdateRecoveries,
    actionDraftResetSignal,
    actionDraftRestoreSignal,
    handleUpdateAction,
    refreshPendingActionUpdate,
    retryPendingActionUpdate,
  } = useRetroActionUpdateWorkflow({
    actorId: currentActorId,
    retroId,
    detail,
    currentRetroIdRef,
    applyDetail,
    beginMutation,
    endMutation,
    addNotification,
  });

  const {
    pendingActionCreate,
    actionCreateRecoveryState,
    actionCreateDraftResetSequence,
    handleCreateAction,
    handleVerifyPendingActionCreate,
    handleRetryPendingActionCreate,
    handleRefreshConfirmedActionCreate,
  } = useRetroActionCreateWorkflow({
    actorId: currentActorId,
    retroId,
    detail,
    currentRetroIdRef,
    applyDetail,
    beginMutation,
    endMutation,
    addNotification,
  });

  const {
    snapshotRecovery,
    verifySnapshotRecovery,
    generateSnapshot,
  } = useRetroSnapshotWorkflow({
    actorId: currentActorId,
    retroId,
    detail,
    currentRetroIdRef,
    applyDetail,
    beginMutation,
    endMutation,
    addNotification,
  });

  const handleGenerateSnapshot = () => {
    if (!detail) return;
    if (snapshotRecovery) return;
    if (detail.snapshots.length > 0) {
      setConfirmation({ kind: 'replace-snapshot' });
      return;
    }
    void generateSnapshot();
  };

  const handlePublish = () => {
    if (!detail) return;
    if (summary !== (detail.retrospective.summaryMd || '')) {
      setSummaryActionError('还有尚未保存的复盘结论，请先点击“保存结论”，再发布复盘。');
      return;
    }
    setConfirmation({ kind: 'publish' });
  };

  const handleArchive = () => {
    if (!detail) return;
    if (summary !== (detail.retrospective.summaryMd || '')) {
      setSummaryActionError(detail.retrospective.status === 'draft' && detail.permissions.canEdit
        ? '还有尚未保存的复盘结论，请先点击“保存结论”，再归档复盘。'
        : '还有尚未保存的复盘结论，当前复盘已只读。请先复制保留本页文字，再确认使用已保存结论后归档。');
      return;
    }
    setConfirmation({ kind: 'archive' });
  };

  if (loading || (detail && detail.retrospective.id !== retroId)) {
    return (
      <PageShell>
        <GlassPanel className="flex h-72 items-center justify-center p-8 text-studio-text-secondary">
          正在加载复盘详情...
        </GlassPanel>
      </PageShell>
    );
  }

  if (!detail) {
    return (
      <PageShell>
        <RetroDetailUnavailablePanel
          message={detailError}
          loading={loading}
          working={working}
          onReload={() => void loadDetail()}
          onReturn={() => navigate('/retrospectives')}
        />
      </PageShell>
    );
  }

  const { retrospective, snapshots, actions, permissions } = detail;
  const canEditSummary = retrospective.status === 'draft' && permissions.canEdit;
  const actionCreateLocked = Boolean(pendingActionCreate) || actionCreateRecoveryState === 'storage_error';
  const actionUpdateRecoveryStates = Object.fromEntries(
    Object.entries(actionUpdateRecoveries).map(([actionId, entry]) => [Number(actionId), entry.state]),
  );
  const actionUpdateConflictDrafts = Object.fromEntries(
    Object.entries(actionUpdateRecoveries)
      .filter(([, entry]) => entry.marker && (entry.state === 'conflict_refresh' || entry.state === 'conflict_reedit'))
      .map(([actionId, entry]) => [Number(actionId), entry.marker?.payload]),
  );
  const selectedActionUpdateRecoveryState = selectedAction
    ? actionUpdateRecoveries[selectedAction.id]?.state
    : undefined;
  const selectedActionUpdateConflictDraft = selectedAction
    ? actionUpdateConflictDrafts[selectedAction.id]
    : undefined;

  return (
    <PageShell>
      <RetroDetailHeader
        title={retrospective.title}
        loading={loading}
        working={working}
        exporting={exporting}
        onReturnToList={handleReturnToList}
        onExport={handleExport}
        onRefresh={loadDetail}
      />

      {detailError ? <RetroDetailReadErrorNotice
        message={detailError}
        hasExistingDetail
        loading={loading}
        working={working}
        onReload={() => void loadDetail()}
        onReturn={() => navigate('/retrospectives')}
      /> : null}

      <RetroTransitionRecoveryNotice
        recovery={transitionRecovery}
        currentRetroId={retroId}
        busy={working}
        onRereadStorage={rereadTransitionRecoveryStorage}
        onRetry={(operation) => operation === 'publish' ? handlePublish() : handleArchive()}
        onVerify={() => void verifyTransitionRecovery()}
      />

      <RetroAssigneeDirectoryNotice
        status={assigneeDirectory.status}
        error={assigneeDirectory.error}
        onRetry={assigneeDirectory.retry}
      />

      <RetroActionCreateRecoveryNotice
        state={actionCreateRecoveryState}
        pending={Boolean(pendingActionCreate)}
        busy={working}
        onRetry={() => void handleRetryPendingActionCreate()}
        onVerify={() => void handleVerifyPendingActionCreate()}
        onRefresh={() => void handleRefreshConfirmedActionCreate()}
      />

      <RetroDetailOverviewPanel detail={detail} />

      <div data-testid="retrospective-detail-columns" className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <RetroSnapshotRecoveryNotice
            state={snapshotRecovery?.state ?? null}
            message={snapshotRecovery?.message}
            canVerify={Boolean(snapshotRecovery?.marker && snapshotRecovery.state !== 'posting' && snapshotRecovery.state !== 'checking')}
            onVerify={() => {
              if (snapshotRecovery?.marker) void verifySnapshotRecovery(snapshotRecovery.marker);
            }}
          />
          <RetroMetricSnapshotPanel
            snapshots={snapshots}
            status={retrospective.status}
            canGenerate={permissions.canEdit}
            loading={working}
            mutationBlocked={snapshotRecovery !== null}
            onGenerate={handleGenerateSnapshot}
          />
          {summaryActionError && summaryIsDirty ? (
            <div role="alert" className="rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-primary">
              {summaryActionError}
            </div>
          ) : null}
          {summaryIsDirty && canEditSummary ? (
            <p role="status" className="text-sm text-studio-text-secondary">复盘结论有未保存的修改，完成后请点击“保存结论”。</p>
          ) : null}
          {summaryIsDirty && !canEditSummary ? (
            <div role="alert" className="space-y-3 rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-primary">
              <p>当前复盘已只读，仍保留本页未保存的结论修改。请先复制保留下面的文字，再核对已保存结论。</p>
              <ActionButton onClick={() => setConfirmation({ kind: 'use-saved-summary' })}>使用已保存结论</ActionButton>
            </div>
          ) : null}
          {summaryUpdateRecovery?.state ? (
            <RetroSummaryUpdateRecoveryNotice
              state={summaryUpdateRecovery.state}
              submitted={summaryUpdateRecovery.marker?.payload}
              current={detail ? {
                title: detail.retrospective.title,
                summaryMd: detail.retrospective.summaryMd || '',
              } : undefined}
              onVerify={summaryUpdateRecovery.marker ? () => void verifyPendingSummaryUpdate(summaryUpdateRecovery.marker!) : undefined}
              onRetry={() => void retryPendingSummaryUpdate()}
              onRetryStorage={summaryUpdateRecovery.marker ? retrySummaryUpdateRecoveryStorage : undefined}
              onRefresh={refreshPendingSummaryUpdate}
            />
          ) : null}
          <RetroSummaryEditor
            value={summary}
            status={retrospective.status}
            canEdit={permissions.canEdit}
            saving={saving}
            locked={working || Boolean(summaryUpdateRecovery?.state
              && summaryUpdateRecovery.state !== 'conflict_reedit'
              && summaryUpdateRecovery.state !== 'superseded_reedit')}
            onChange={handleSummaryChange}
            onSave={handleSaveSummary}
          />
          <RetroDailyRiskPanel
            risks={dailyRisks}
            users={assigneeDirectory.users}
            status={retrospective.status}
            canManageActions={permissions.canManageActions}
            loading={loadingRisks}
            locked={working || actionCreateLocked}
            resetCreateDraftSignal={actionCreateDraftResetSequence}
            error={dailyRisksError}
            onRefresh={() => void loadDailyRisks()}
            onCreateAction={handleCreateAction}
          />
          <RetroActionTable
            actions={actions}
            users={assigneeDirectory.users}
            status={retrospective.status}
            currentUserId={currentUser?.id}
            canManageActions={permissions.canManageActions}
            loading={working || actionCreateLocked}
            onCreate={handleCreateAction}
            onUpdate={handleUpdateAction}
            resetCreateDraftSignal={actionCreateDraftResetSequence}
            onOpenDetail={setSelectedAction}
            actionUpdateRecoveryStates={actionUpdateRecoveryStates}
            actionUpdateConflictDrafts={actionUpdateConflictDrafts}
            restoreActionDraftSignal={actionDraftRestoreSignal}
            onVerifyActionUpdate={(actionId) => { void refreshPendingActionUpdate(actionId); }}
            onRetryActionUpdate={(actionId) => { void retryPendingActionUpdate(actionId); }}
            onRefreshActionUpdate={(actionId) => { void refreshPendingActionUpdate(actionId); }}
            resetActionDraftSignal={actionDraftResetSignal}
          />
        </div>
        <RetroDetailStatusPanels
          retrospective={retrospective}
          permissions={permissions}
          loading={working || !transitionRecoveryReady || transitionRecovery?.retroId === retrospective.id
            && ['needs_check', 'posting', 'checking', 'unknown', 'storage_error'].includes(transitionRecovery.state)}
          onPublish={handlePublish}
          onArchive={handleArchive}
        />
      </div>

      {selectedAction ? <Suspense fallback={null}><RetroActionDetailDrawer
        action={selectedAction}
        users={assigneeDirectory.users}
        currentUserId={currentUser?.id}
        canManageActions={permissions.canManageActions}
        loading={working}
        updateRecoveryState={selectedActionUpdateRecoveryState}
        conflictDraft={selectedActionUpdateConflictDraft}
        restoreActionDraftSignal={actionDraftRestoreSignal}
        onClose={() => setSelectedAction(null)}
        onUpdate={handleUpdateAction}
        onVerifyActionUpdate={(actionId) => { void refreshPendingActionUpdate(actionId); }}
        onRetryActionUpdate={(actionId) => { void retryPendingActionUpdate(actionId); }}
        onRefreshActionUpdate={(actionId) => { void refreshPendingActionUpdate(actionId); }}
      /></Suspense> : null}
      <RetroDetailConfirmationDialog
        kind={confirmation?.kind ?? null}
        loading={working || saving}
        onCancel={() => {
          if (confirmation?.kind === 'leave') confirmation.attempt.stay();
          setConfirmation(null);
        }}
        onConfirm={() => {
          const pending = confirmation;
          setConfirmation(null);
          if (!pending) return;
          if (pending.kind === 'leave') pending.attempt.proceed();
          else if (pending.kind === 'replace-snapshot') void generateSnapshot();
          else if (pending.kind === 'publish') void publishTransition();
          else if (pending.kind === 'archive') void archiveTransition();
          else {
            setSummary(retrospective.summaryMd || '');
            setSummaryActionError(null);
          }
        }}
      />
    </PageShell>
  );
}
