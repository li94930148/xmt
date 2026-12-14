import { lazy, Suspense, useCallback, useMemo, useRef, useState, useEffect } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useParams, useNavigate } from 'react-router-dom';
import { useAppStore, useAuthStore } from '../store';
import type { WorkflowDocumentVersion } from '../api';
import { ChevronLeft, Calendar, MapPin, Camera, User as UserIcon, CheckCircle, Clock, FileText, ArrowRight, PanelRight, PanelRightClose } from 'lucide-react';
import { getCollaborationRoomId } from '../collaboration/core/events';
import { createShootingEditorAdapter } from '../editor/adapters/shootingEditorAdapter';
import { getTimelineView, recordTimelineEvent } from '../editor/timeline/unifiedContentTimeline';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { formatBeijingTime, formatBeijingDate } from '../lib/utils';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { setCurrentContentDocument } from '../content/orchestrator/currentContentDocument';
import { editorStateLabel, useEditorEventState } from '../editor/state/editorStateManager';
import type { ContentEditorRuntimeHandle } from '../editor/contracts/contentEditorAdapter';
import { useEditorLeaveGuard } from '../hooks/useEditorLeaveGuard';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import { useCompactEditorToolbar } from '../hooks/useCompactEditorToolbar';
import { getWorkflowStatusLabel } from '../platform/workflow-status-labels';
import { workflowScriptSourceLabel, workflowScriptSourceReference, workflowScriptSourceTimestamp } from '../utils/workflow-script-source';
import { productionSourceSnapshotHref } from '../lib/productionSourceSnapshot';
import ActionButton from '../components/studio/ActionButton';
import GlassPanel from '../components/studio/GlassPanel';
import { usePermission } from '../hooks/usePermission';
import LoadingState from '../components/common/LoadingState';
import { useShootingDetailStatusWorkflow, type ShootingDetailData } from './useShootingDetailStatusWorkflow';
import { useShootingDetailScriptSaveWorkflow } from './useShootingDetailScriptSaveWorkflow';
import { classifyShootingDetailReadFailure } from './shootingDetailReadState';

const ContentEditor = lazy(() => import('../components/ContentEditor'));
const EditorLeaveFailureDialog = lazy(() => import('../components/editor/EditorLeaveFailureDialog'));
const SanitizedTopicHtml = lazy(() => import('../components/topic/SanitizedTopicHtml'));
const loadShootingWorkflowApi = () => import('../api/workflow');

type ShootingScriptEditBaseline = {
  shootingId: number;
  content: string;
  sourceProductionId: number | null;
  sourceVersion: string | null;
};

const WORKFLOW_STEPS = [
  { key: 'topic', label: '选题提交', icon: FileText },
  { key: 'production', label: '创作审核', icon: FileText },
  { key: 'shooting', label: '成片制作', icon: Camera },
  { key: 'publishing', label: '发布管理', icon: ArrowRight },
];

export default function ShootingDetail() {
  const { id } = useParams();
  const currentShootingIdRef = useRef(id);
  currentShootingIdRef.current = id;
  const navigate = useNavigate();
  const appStore = useAppStore();
  const addNotification = useAppStore((state) => state.addNotification);
  const authUserId = useAuthStore((state) => state.user?.id);
  const styles = useThemeStyles();
  const compactEditorToolbar = useCompactEditorToolbar();
  const { hasPermission } = usePermission();

  const [shooting, setShooting] = useState<ShootingDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailReadFailure, setDetailReadFailure] = useState<{
    recordId: string;
    failure: ReturnType<typeof classifyShootingDetailReadFailure>;
  } | null>(null);
  const [detailReadRetrySequence, setDetailReadRetrySequence] = useState(0);
  const detailRequestSequenceRef = useRef(0);
  const scriptVersionRequestSequenceRef = useRef(0);
  const hasLocalScript = shooting?.script_content !== null && shooting?.script_content !== undefined;
  const sourceProductionId = shooting
    ? hasLocalScript ? shooting.script_source_production_id : shooting.production?.id
    : null;
  const sourceVersion = shooting
    ? hasLocalScript ? shooting.script_source_version : shooting.production?.version
    : null;
  const sourceProduction = shooting
    ? hasLocalScript ? shooting.script_source_production : shooting.production
    : null;
  const sourceSnapshotHref = productionSourceSnapshotHref(sourceProductionId, sourceVersion);
  const sourceProductionTimestamp = workflowScriptSourceTimestamp(sourceProduction);

  // 剧本编辑状态
  const [scriptContent, setScriptContent] = useState('');
  const [scriptBaselineConflict, setScriptBaselineConflict] = useState(false);
  const scriptEditBaselineRef = useRef<ShootingScriptEditBaseline | null>(null);
  const scriptBaselineConflictRef = useRef(false);
  const [scriptVersions, setScriptVersions] = useState<WorkflowDocumentVersion[]>([]);
  const [openScriptPreviewIds, setOpenScriptPreviewIds] = useState<Set<number>>(() => new Set());
  const [scriptVersionsLoading, setScriptVersionsLoading] = useState(false);
  const [scriptVersionsLoadError, setScriptVersionsLoadError] = useState(false);
  const [archiveSyncPending, setArchiveSyncPending] = useState(false);
  const [archiveSyncRetrying, setArchiveSyncRetrying] = useState(false);
  const archiveSyncRetryInFlightRef = useRef(false);
  const archiveSyncSaveSequenceRef = useRef(0);
  const [showSidebar, setShowSidebar] = useState(false);
  const [leaveFailureDialogDismissed, setLeaveFailureDialogDismissed] = useState(false);
  const activeDocId = shooting ? getCollaborationRoomId('shooting', shooting.id) : undefined;
  const syncStatus = useEditorEventState(activeDocId);
  const runtimeHandleRef = useRef<ContentEditorRuntimeHandle | null>(null);
  const statusWorkflowGuardRef = useRef<{
    pendingStatusVerification: unknown;
    statusRecoveryStorageReadBlocked: boolean;
  }>({ pendingStatusVerification: null, statusRecoveryStorageReadBlocked: false });
  const scriptSaveWorkflow = useShootingDetailScriptSaveWorkflow({
    actorId: authUserId,
    recordId: id,
    shooting,
    setShooting,
    currentShootingIdRef,
    scriptContent,
    setScriptContent,
    setScriptVersions,
    setScriptVersionsLoading,
    setScriptVersionsLoadError,
    setArchiveSyncPending,
    runtimeHandleRef,
    statusWorkflowGuardRef,
    addNotification,
  });
  const {
    pendingScriptSaveVerification,
    scriptSaveRecoveryReadBlocked,
    scriptSaveVerificationLoading,
    savingScriptVersion,
    hasPendingScriptSaveForCurrentRecord,
    restoreForLoadedDetail,
    verifyPendingShootingScriptSave,
    handleSaveScriptVersion,
  } = scriptSaveWorkflow;
  const {
    pendingStatusVerification,
    statusChangePending,
    statusVerificationLoading,
    statusRecoveryReadBlocked: statusRecoveryStorageReadBlocked,
    recoveryStorageReadBlocked,
    handleStatusChange,
    restoreStatusAfterDetailFailure,
    restoreStatusForLoadedDetail,
    verifyPendingShootingStatus,
  } = useShootingDetailStatusWorkflow({
    actorId: authUserId,
    recordId: id,
    shooting,
    setShooting,
    runtimeHandleRef,
    hasPendingScriptSave: hasPendingScriptSaveForCurrentRecord,
    scriptSaveRecoveryReadBlocked,
    addNotification,
    loadWorkflowApi: loadShootingWorkflowApi,
  });
  statusWorkflowGuardRef.current = { pendingStatusVerification, statusRecoveryStorageReadBlocked };
  const loadScriptVersions = useCallback(async (recordId: number, detailRequestId?: number) => {
    const requestId = ++scriptVersionRequestSequenceRef.current;
    const isCurrent = () => requestId === scriptVersionRequestSequenceRef.current
      && Number(currentShootingIdRef.current) === recordId
      && (detailRequestId === undefined || detailRequestId === detailRequestSequenceRef.current);
    setScriptVersionsLoading(true);
    setScriptVersionsLoadError(false);
    try {
      const { getShootingScriptVersions } = await loadShootingWorkflowApi();
      const versions = await getShootingScriptVersions(recordId);
      if (!isCurrent()) return null;
      setScriptVersions(versions);
      return versions;
    } catch {
      if (isCurrent()) {
        setScriptVersionsLoadError(true);
        setScriptVersions([]);
      }
      return null;
    } finally {
      if (isCurrent()) setScriptVersionsLoading(false);
    }
  }, []);
  const {
    requestLeave,
    retry: retryLeave,
    discardAndLeave,
    state: leaveGuardState,
    result: leaveGuardResult,
  } = useEditorLeaveGuard({ runtimeHandleRef });

  const handleRuntimeHandleChange = useCallback((handle: ContentEditorRuntimeHandle | null) => {
    runtimeHandleRef.current = handle;
  }, []);

  const pendingRouteStayRef = useRef<(() => void) | null>(null);
  const handleContinueEditing = useCallback(() => {
    pendingRouteStayRef.current?.();
    pendingRouteStayRef.current = null;
    setLeaveFailureDialogDismissed(true);
  }, []);

  const handleRetryLeave = useCallback(() => retryLeave(), [retryLeave]);

  const handleDiscardAndLeave = useCallback(() => discardAndLeave(), [discardAndLeave]);

  const handleRouteNavigationAttempt = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    if (hasPendingScriptSaveForCurrentRecord) {
      appStore.addNotification({ title: '剧本版本结果待核实', message: '请先只读核实服务器详情和版本历史；核实完成前不能离开当前成片记录。', type: 'warning' });
      stay();
      return;
    }
    if (savingScriptVersion) {
      appStore.addNotification({ title: '剧本版本保存尚未完成', message: '版本保存完成前不能离开当前成片记录，请稍候。', type: 'warning' });
      stay();
      return;
    }
    let continued = false;
    const continueOnce = () => {
      if (continued) return;
      continued = true;
      pendingRouteStayRef.current = null;
      proceed();
    };
    pendingRouteStayRef.current = stay;
    setLeaveFailureDialogDismissed(false);
    void requestLeave({ reason: 'route_transition', continuation: continueOnce })
      .then((leaveResult) => {
        if (leaveResult.decision === 'proceeded') continueOnce();
        if (leaveResult.warning === 'collaboration_unconfirmed') {
          appStore.addNotification({
            title: '内容已保存',
            message: '协作交接尚未确认，已按安全保存结果继续导航。',
            type: 'warning',
          });
        }
      })
      .catch(stay);
  }, [appStore, hasPendingScriptSaveForCurrentRecord, requestLeave, savingScriptVersion]);
  useRouteNavigationGuard(Boolean(shooting || hasPendingScriptSaveForCurrentRecord || savingScriptVersion), handleRouteNavigationAttempt);

  useEffect(() => {
    if (!hasPendingScriptSaveForCurrentRecord && !savingScriptVersion) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasPendingScriptSaveForCurrentRecord, savingScriptVersion]);

  const navigateFromShooting = useCallback((to: string) => {
    navigate(to, { state: { mobileReturnTo: `/shooting/${id}` } });
  }, [id, navigate]);

  const retryShootingDetailRead = useCallback(() => {
    setDetailReadFailure((current) => current?.recordId === id ? null : current);
    setDetailReadRetrySequence((current) => current + 1);
  }, [id]);

  useEffect(() => {
    const requestId = ++detailRequestSequenceRef.current;
    scriptVersionRequestSequenceRef.current += 1;
    const fetchData = async () => {
      setLoading(true);
      setShooting(null);
      setDetailReadFailure((current) => current?.recordId === id ? null : current);
      setScriptVersions([]);
      setOpenScriptPreviewIds(new Set());
      setScriptVersionsLoading(false);
      setScriptVersionsLoadError(false);
      try {
        const { getShootingById } = await loadShootingWorkflowApi();
        const result = await getShootingById(parseInt(id!));
        if (requestId !== detailRequestSequenceRef.current || Number(currentShootingIdRef.current) !== Number(id)) return;
        setShooting(result);
        restoreStatusForLoadedDetail(result);
        const scriptRecovery = restoreForLoadedDetail(result.id);
        if (scriptRecovery.kind === 'missing') {
          void loadScriptVersions(result.id, requestId);
        }
        setArchiveSyncPending(result.published_archive_script_sync_pending === true);
        setCurrentContentDocument(
          getCollaborationRoomId('shooting', result.id),
          result.topic_title || `成片 ${result.id}`,
        );

        // 初始化剧本内容：优先使用本地编辑版，其次使用创作管理审核通过的内容
        const content = result.script_content ?? result.production?.content ?? result.production?.content_markdown ?? '';
        const source = workflowScriptSourceReference(
          result.script_content,
          { id: result.script_source_production_id, version: result.script_source_version },
          result.production,
        );
        scriptEditBaselineRef.current = {
          shootingId: result.id,
          content,
          sourceProductionId: source.script_source_production_id ?? null,
          sourceVersion: source.script_source_version ?? null,
        };
        scriptBaselineConflictRef.current = false;
        setScriptBaselineConflict(false);
        if (scriptRecovery.kind === 'missing') setScriptContent(content);
      } catch (error) {
        if (requestId === detailRequestSequenceRef.current && Number(currentShootingIdRef.current) === Number(id)) {
          setDetailReadFailure({ recordId: id!, failure: classifyShootingDetailReadFailure(error) });
          restoreStatusAfterDetailFailure(error, Number(id));
          restoreForLoadedDetail(Number(id));
          // The in-page read state is the accessible error announcement. Recovery receipts
          // remain the first screen shown when an uncertain write must be reconciled.
        }
      } finally {
        if (requestId === detailRequestSequenceRef.current && Number(currentShootingIdRef.current) === Number(id)) setLoading(false);
      }
    };

    void fetchData();
    return () => {
      detailRequestSequenceRef.current += 1;
      scriptVersionRequestSequenceRef.current += 1;
    };
  }, [detailReadRetrySequence, id, loadScriptVersions, restoreForLoadedDetail, restoreStatusAfterDetailFailure, restoreStatusForLoadedDetail]);

  const shootingEditorAdapter = useMemo(() => {
    if (!shooting) return undefined;
    const room = getCollaborationRoomId('shooting', shooting.id);
    return createShootingEditorAdapter({
      documentId: room,
      collaborationRoom: room,
      initialContent: scriptContent,
      readonly: Boolean(recoveryStorageReadBlocked || pendingStatusVerification || hasPendingScriptSaveForCurrentRecord || savingScriptVersion),
      capabilities: {
        collaboration: true,
        manualSave: false,
        immersive: true,
        pageScroll: false,
      },
      persist: async (content) => {
        if (recoveryStorageReadBlocked) throw new Error('成片恢复记录暂时无法读取，请重新核对后再保存剧本。');
        if (pendingStatusVerification) throw new Error('成片状态仍待核实，确认服务器状态前不能保存剧本。');
        if (hasPendingScriptSaveForCurrentRecord) throw new Error('剧本版本结果仍待核实，确认服务器状态前不能保存剧本。');
        if (scriptBaselineConflictRef.current) throw new Error('成片剧本基线冲突尚未处理，自动保存已暂停。');
        const baseline = scriptEditBaselineRef.current;
        if (!baseline || baseline.shootingId !== shooting.id || Number(currentShootingIdRef.current) !== shooting.id) {
          throw new Error('成片详情基线与当前记录不一致；本次没有提交剧本。');
        }
        const saveSequence = ++archiveSyncSaveSequenceRef.current;
        const source = workflowScriptSourceReference(
          shooting.script_content,
          { id: shooting.script_source_production_id, version: shooting.script_source_version },
          shooting.production,
        );
        const { updateShooting } = await loadShootingWorkflowApi();
        let result: Awaited<ReturnType<typeof updateShooting>>;
        try {
          result = await updateShooting(shooting.id, {
            script_content: content,
            expected_content: baseline.content,
            expected_source_production_id: baseline.sourceProductionId,
            expected_source_version: baseline.sourceVersion,
            ...source,
          });
        } catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          if (status === 409) {
            scriptBaselineConflictRef.current = true;
            setScriptBaselineConflict(true);
            addNotification({
              title: '成片剧本基线冲突',
              message: '服务器中的剧本或来源已变化。本机草稿仍保留，自动保存已暂停；请先复制草稿，再刷新核对最新记录。',
              type: 'warning',
            });
          }
          throw error;
        }
        scriptEditBaselineRef.current = {
          shootingId: shooting.id,
          content,
          sourceProductionId: source.script_source_production_id ?? null,
          sourceVersion: source.script_source_version ?? null,
        };
        if (saveSequence === archiveSyncSaveSequenceRef.current) {
          setArchiveSyncPending(result.archiveSync === 'pending');
        }
      },
    });
  }, [hasPendingScriptSaveForCurrentRecord, pendingStatusVerification, recoveryStorageReadBlocked, savingScriptVersion, scriptContent, shooting]);

  const handleRetryPublishedArchiveSync = async () => {
    if (!shooting || recoveryStorageReadBlocked || pendingStatusVerification || hasPendingScriptSaveForCurrentRecord || archiveSyncRetryInFlightRef.current || syncStatus === 'saving') return;
    archiveSyncRetryInFlightRef.current = true;
    setArchiveSyncRetrying(true);
    try {
      const { syncShootingPublishedArchive } = await loadShootingWorkflowApi();
      const result = await syncShootingPublishedArchive(shooting.id);
      setArchiveSyncPending(false);
      appStore.addNotification({
        title: result.archiveSync === 'skipped' ? '归档无需更新' : '归档已同步',
        message: result.message,
        type: 'success',
      });
    } catch (error) {
      appStore.addNotification({ title: '归档仍待同步', message: getUserFacingErrorMessage(error, '发布归档暂时无法同步，请稍后重试。'), type: 'warning' });
    } finally {
      archiveSyncRetryInFlightRef.current = false;
      setArchiveSyncRetrying(false);
    }
  };

  const statusColors: Record<string, string> = {
    planned: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
    pending: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
    in_progress: 'bg-studio-primary-soft text-studio-primary-contrast border-studio-border-soft',
    completed: 'bg-studio-success-soft text-studio-success-contrast border-studio-border-soft',
    cancelled: 'bg-studio-surface-soft text-studio-text-muted border-studio-border-soft',
  };

  const getStepStatus = (stepKey: string) => {
    if (!shooting) return 'pending';
    const stepOrder = ['topic', 'production', 'shooting', 'publishing'];
    const currentIdx = stepOrder.indexOf('shooting');
    const stepIdx = stepOrder.indexOf(stepKey);
    if (stepIdx < currentIdx) return 'completed';
    if (stepIdx === currentIdx) return 'current';
    return 'pending';
  };

  const timelineView = useMemo(() => {
    if (!shooting) {
      return getTimelineView(getCollaborationRoomId('shooting', 0), { versionEvents: [] });
    }

    return getTimelineView(getCollaborationRoomId('shooting', shooting.id), {
      versionEvents: sourceProduction && sourceProductionTimestamp !== null ? [{
        id: `production-version-${sourceProduction.id}`,
        timestamp: sourceProductionTimestamp,
        version: sourceProduction.version,
        status: sourceProduction.status,
        operatorName: sourceProduction.operator_name,
        label: '关联创作版本',
      }] : [],
    });
  }, [shooting, sourceProduction, sourceProductionTimestamp]);

  useEffect(() => {
    if (!shooting) return;
    if (!sourceProduction) return;
    if (sourceProductionTimestamp === null) return;

    recordTimelineEvent({
      id: `shooting:${shooting.id}:production-version:${sourceProduction.id}`,
      docId: getCollaborationRoomId('shooting', shooting.id),
      timestamp: sourceProductionTimestamp,
      type: 'version',
      source: 'version',
      userId: sourceProduction.operator_name || undefined,
      payload: {
        version: sourceProduction.version,
        status: sourceProduction.status,
        label: '关联创作版本',
      },
    });
  }, [shooting, sourceProduction, sourceProductionTimestamp]);

  if (loading || (shooting && shooting.id !== Number(id))) {
    return <LoadingState type="inline" text="正在加载拍摄计划…" className="flex h-64 w-full justify-center" />;
  }

  if (!shooting) {
    if (recoveryStorageReadBlocked) {
      return (
        <section role="alert" data-testid="shooting-recovery-storage-blocked" className="flex flex-col items-start gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft p-5 text-sm text-studio-amber-contrast">
          <div>
            <p className="font-medium">成片恢复记录暂时无法读取</p>
            <p className="mt-1">为避免重复提交，剧本、版本和状态写入已暂停。请重新读取恢复记录后再继续。</p>
          </div>
          <ActionButton type="button" variant="secondary" onClick={() => window.location.reload()}>重新读取恢复记录</ActionButton>
        </section>
      );
    }
    if (hasPendingScriptSaveForCurrentRecord && pendingScriptSaveVerification) {
      return (
        <section role="alert" data-testid="shooting-script-save-pending-verification" className="flex flex-col items-start gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft p-5 text-sm text-studio-amber-contrast">
          <div>
            <p className="font-medium">剧本版本结果尚未确认</p>
            <p className="mt-1">当前详情无法读取。版本、剧本和状态写入保持锁定；只读核实成功前不会重发版本请求。</p>
            {pendingScriptSaveVerification.readError && <p className="mt-1 text-xs">读取失败：{pendingScriptSaveVerification.readError}</p>}
          </div>
          <ActionButton type="button" variant="secondary" disabled={scriptSaveVerificationLoading} onClick={() => void verifyPendingShootingScriptSave(pendingScriptSaveVerification)}>
            {scriptSaveVerificationLoading ? '正在核实…' : '只读核实保存状态'}
          </ActionButton>
        </section>
      );
    }
    if (pendingStatusVerification) {
      return (
        <section role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft p-5 text-sm text-studio-amber-contrast">
          <div>
            <p className="font-medium">成片状态尚未确认</p>
            <p className="mt-1">当前详情无法读取。状态、剧本和版本写入保持锁定；只读核实成功前不会重发状态更新。</p>
            {pendingStatusVerification.readError && <p className="mt-1 text-xs">读取失败：{pendingStatusVerification.readError}</p>}
          </div>
          <ActionButton type="button" variant="secondary" disabled={statusVerificationLoading} onClick={() => void verifyPendingShootingStatus(pendingStatusVerification)}>
            {statusVerificationLoading ? '正在核实…' : '只读核实状态'}
          </ActionButton>
        </section>
      );
    }
    const readFailure = detailReadFailure && detailReadFailure.recordId === id ? detailReadFailure.failure : null;
    if (!readFailure) {
      return <LoadingState type="inline" text="正在加载拍摄计划…" className="flex h-64 w-full justify-center" />;
    }
    if (readFailure.kind === 'not_found') {
      return (
        <div role="alert" className="flex h-64 items-center justify-center">
          <p className="text-studio-text-muted">成片制作记录不存在。{readFailure.message}</p>
        </div>
      );
    }
    if (readFailure.kind === 'forbidden') {
      return (
        <section role="alert" className="mx-auto flex min-h-64 max-w-2xl flex-col items-center justify-center gap-2 p-6 text-center">
          <h1 className="text-lg font-semibold text-studio-text-primary">无权查看成片详情</h1>
          <p className="text-sm text-studio-text-muted">{readFailure.message}</p>
        </section>
      );
    }
    const isTemporary = readFailure.kind === 'temporary';
    return (
      <section role="alert" aria-live="polite" className="mx-auto flex min-h-64 max-w-2xl flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold text-studio-text-primary">
          {isTemporary ? '暂时无法读取成片详情' : '成片详情读取失败'}
        </h1>
        <p className="text-sm text-studio-text-muted">{readFailure.message}</p>
        {isTemporary && (
          <ActionButton type="button" variant="primary" onClick={retryShootingDetailRead}>
            重新读取成片详情
          </ActionButton>
        )}
      </section>
    );
  }

  const hasLocalScriptEdit = shooting.script_content !== null && shooting.script_content !== undefined;

  return (
    <div className="flex flex-col gap-3">
      {recoveryStorageReadBlocked && (
        <section role="alert" aria-live="polite" data-testid="shooting-recovery-storage-blocked" className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">成片恢复记录暂时无法读取</p>
            <p className="mt-1">为避免重复提交，剧本编辑、版本保存、状态更新和归档同步已暂停。重新读取恢复记录后再继续。</p>
          </div>
          <ActionButton type="button" variant="secondary" onClick={() => window.location.reload()} className="min-h-10 shrink-0 px-3 py-2 text-xs">重新读取恢复记录</ActionButton>
        </section>
      )}
      {scriptBaselineConflict && (
        <section role="alert" aria-live="polite" data-testid="shooting-script-baseline-conflict" className="rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast">
          <p className="font-medium">成片剧本已在服务器更新</p>
          <p className="mt-1">当前编辑器仍保留本机草稿，自动保存和版本提交已暂停。请先复制草稿，再刷新页面核对最新内容。</p>
        </section>
      )}
      <div className={`shrink-0 border-b ${styles.border} px-3 py-2`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <ActionButton
              type="button"
              variant="icon"
              aria-label="返回制作列表"
              onClick={() => navigateFromShooting('/shooting')}
              className="!h-10 !w-10 !min-h-10 !min-w-10 !p-2"
            >
              <ChevronLeft className={`w-5 h-5 ${styles.textSecondary}`} />
            </ActionButton>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <PageHeading className={`truncate text-base font-semibold ${styles.textPrimary}`}>
                {shooting.topic_title || '成片制作'}
              </PageHeading>
              <span className={`text-xs ${styles.textMuted}`}>
                {workflowScriptSourceLabel(
                  shooting.script_content,
                  shooting.script_source_version,
                  shooting.production?.version,
                )}
              </span>
              {sourceProduction && (
                <span className={`text-xs ${styles.textMuted}`}>
                  {sourceProductionTimestamp === null ? '创作版本时间未记录' : `创作版本时间 ${formatBeijingTime(sourceProductionTimestamp, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
                </span>
              )}
              <span className={`text-xs ${styles.textMuted}`}>{formatBeijingDate(shooting.plan_date)}</span>
              <span className={`text-xs ${styles.textMuted}`}>{formatBeijingTime(shooting.updated_at || shooting.created_at)}</span>
              <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${statusColors[shooting.status] || 'bg-studio-surface-soft text-studio-text-secondary border-studio-border-soft'}`}>
                {getWorkflowStatusLabel('shooting', shooting.status)}
              </span>
              {hasLocalScriptEdit && (
                <span className="rounded-full bg-studio-primary-soft px-2 py-0.5 text-xs text-studio-primary-contrast">本地编辑版</span>
              )}
              <span className={`text-xs ${syncStatus === 'conflicted' ? 'text-studio-coral-contrast' : syncStatus === 'saving' ? 'text-studio-primary-contrast' : styles.textMuted}`}>
                {editorStateLabel(syncStatus)}
              </span>
              <span className={`text-xs ${styles.textMuted}`}>时间轴 {timelineView.timeline.length} 个节点</span>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:shrink-0">
            {hasPermission('workflow:shooting') && (
              <>
                <ActionButton type="button" disabled={recoveryStorageReadBlocked || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord || savingScriptVersion || scriptBaselineConflict || syncStatus === 'conflicted'} onClick={() => void handleSaveScriptVersion('minor')} className="min-h-10 px-3 py-2 text-xs">
                  {savingScriptVersion ? '保存中…' : '小版本保存'}
                </ActionButton>
                <ActionButton type="button" variant="primary" disabled={recoveryStorageReadBlocked || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord || savingScriptVersion || scriptBaselineConflict || syncStatus === 'conflicted'} onClick={() => void handleSaveScriptVersion('major')} className="min-h-10 px-3 py-2 text-xs">
                  大版本保存
                </ActionButton>
              </>
            )}
            <ActionButton
              type="button"
              variant="icon"
              onClick={() => setShowSidebar((prev) => !prev)}
              className="!h-10 !w-10 !min-h-10 !min-w-10 !p-2"
              data-testid="shooting-info-toggle"
              aria-expanded={showSidebar}
              aria-controls={showSidebar ? 'shooting-info-panel' : undefined}
              aria-label={showSidebar ? '收起信息栏' : '展开信息栏'}
              title={showSidebar ? '收起信息栏' : '展开信息栏'}
            >
              {showSidebar ? (
                <PanelRightClose className={`w-4 h-4 ${styles.textSecondary}`} />
              ) : (
                <PanelRight className={`w-4 h-4 ${styles.textSecondary}`} />
              )}
            </ActionButton>
            {shooting.status === 'planned' && (
              <button
                onClick={() => handleStatusChange('in_progress')}
                disabled={recoveryStorageReadBlocked || statusChangePending || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord}
                aria-busy={statusChangePending}
                className="xmt-btn xmt-btn-primary min-h-10 px-3 py-1.5 text-xs"
              >
                <Camera className="w-4 h-4" />
                {statusChangePending ? '正在开始制作…' : '开始制作'}
              </button>
            )}

            {shooting.status === 'in_progress' && (
              <button
                onClick={() => handleStatusChange('completed')}
                disabled={recoveryStorageReadBlocked || statusChangePending || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord}
                aria-busy={statusChangePending}
                className="xmt-btn min-h-10 border border-studio-success/30 bg-studio-success-soft px-3 py-1.5 text-xs font-medium text-studio-success-contrast hover:bg-studio-success/12"
              >
                <CheckCircle className="w-4 h-4" />
                {statusChangePending ? '正在完成制作…' : '完成制作'}
              </button>
            )}

            {shooting.status === 'cancelled' && (
              <button
                onClick={() => handleStatusChange('planned')}
                disabled={recoveryStorageReadBlocked || statusChangePending || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord}
                aria-busy={statusChangePending}
                className="xmt-btn xmt-btn-primary min-h-10 px-3 py-1.5 text-xs"
              >
                <Clock className="w-4 h-4" />
                {statusChangePending ? '正在重新计划…' : '重新计划'}
              </button>
            )}

            {shooting.status === 'completed' && (
              <span className="flex items-center gap-1.5 rounded-lg border border-studio-border-soft bg-studio-success-soft px-3 py-1.5 text-xs text-studio-success-contrast">
                <CheckCircle className="w-4 h-4" />
                已完成
              </span>
            )}
          </div>
        </div>
      </div>

      {pendingStatusVerification && (
        <section
          role="alert"
          aria-live="polite"
          data-testid="shooting-status-pending-verification"
          className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-medium">成片状态尚未确认</p>
            <p className="mt-1">
              {pendingStatusVerification.status === 'ready'
                ? `服务器仍为“${getWorkflowStatusLabel('shooting', pendingStatusVerification.previousStatus)}”。请明确确认后重试，系统不会自动重复提交。`
                : statusVerificationLoading
                  ? '正在只读核实服务器状态；此期间状态、剧本和版本写入均已锁定。'
                  : '上次更新结果不确定。请只读核实服务器状态；此期间状态、剧本和版本写入均已锁定。'}
            </p>
            {pendingStatusVerification.readError && <p className="mt-1 text-xs">上次核实未成功：{pendingStatusVerification.readError}</p>}
          </div>
          {pendingStatusVerification.status === 'ready' ? (
            <ActionButton
              type="button"
              variant="secondary"
              disabled={statusChangePending || statusVerificationLoading}
              onClick={() => void handleStatusChange(pendingStatusVerification.targetStatus, true)}
              className="min-h-10 shrink-0 px-3 py-2 text-xs"
            >
              {statusChangePending ? '正在重试…' : `确认后重试：${getWorkflowStatusLabel('shooting', pendingStatusVerification.targetStatus)}`}
            </ActionButton>
          ) : (
            <ActionButton
              type="button"
              variant="secondary"
              disabled={statusVerificationLoading || statusChangePending}
              onClick={() => void verifyPendingShootingStatus(pendingStatusVerification)}
              className="min-h-10 shrink-0 px-3 py-2 text-xs"
            >
              {statusVerificationLoading ? '正在核实…' : '只读核实状态'}
            </ActionButton>
          )}
        </section>
      )}

      {hasPendingScriptSaveForCurrentRecord && pendingScriptSaveVerification && (
        <section
          role="alert"
          aria-live="polite"
          data-testid="shooting-script-save-pending-verification"
          className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-medium">剧本版本结果尚未确认</p>
            <p className="mt-1">
              {pendingScriptSaveVerification.readError || (scriptSaveVerificationLoading
                ? `正在只读核实「${pendingScriptSaveVerification.topicTitle}」的剧本详情和版本历史；核实期间已暂停编辑、版本保存、状态更新和离开。`
                : `「${pendingScriptSaveVerification.topicTitle}」的剧本版本保存结果尚未确认；请先只读核实，系统不会自动重发。`)}
            </p>
          </div>
          <ActionButton
            type="button"
            variant="secondary"
            disabled={savingScriptVersion || scriptSaveVerificationLoading}
            onClick={() => void verifyPendingShootingScriptSave(pendingScriptSaveVerification)}
            className="min-h-10 shrink-0 px-3 py-2 text-xs"
          >
            {scriptSaveVerificationLoading ? '正在核实…' : '只读核实保存状态'}
          </ActionButton>
        </section>
      )}

      {archiveSyncPending && (
        <section
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between"
        >
          <p>成片剧本已保存，但发布归档尚未更新。重试只会同步已保存内容，不会改写剧本。</p>
          {shooting.can_sync_published_archive ? (
            <button
              type="button"
              onClick={() => void handleRetryPublishedArchiveSync()}
              disabled={recoveryStorageReadBlocked || Boolean(pendingStatusVerification) || hasPendingScriptSaveForCurrentRecord || archiveSyncRetrying || syncStatus === 'saving'}
              className="xmt-btn xmt-btn-warning min-h-10 shrink-0 px-3 py-2 text-xs disabled:opacity-50"
            >
              {archiveSyncRetrying ? '同步中...' : syncStatus === 'saving' ? '等待剧本保存...' : '重试同步归档'}
            </button>
          ) : (
            <p className="text-xs text-studio-text-muted">请联系有成片制作权限的成员重试归档同步。</p>
          )}
        </section>
      )}

      {hasPermission('production:view') && sourceSnapshotHref && sourceProductionId && sourceVersion ? (
        <GlassPanel
          role="region"
          aria-label="创作来源版本"
          className="flex min-w-0 flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between xl:hidden"
        >
          <div className="min-w-0">
            <p className="text-xs font-medium text-studio-text-secondary">创作来源版本</p>
            <p className="mt-1 truncate text-sm text-studio-text-primary">当前成片剧本引用创作 {sourceVersion}</p>
          </div>
          <ActionButton
            type="button"
            variant="secondary"
            className="min-h-10 w-full shrink-0 px-3 py-2 text-xs sm:w-auto"
            onClick={() => navigateFromShooting(sourceSnapshotHref)}
          >
            查看创作版本 {sourceVersion}
          </ActionButton>
        </GlassPanel>
      ) : null}

      <div className="flex flex-col gap-3 xl:flex-row">
        {showSidebar && (
          <aside id="shooting-info-panel" aria-label="成片制作信息" className={`${styles.bgSecondary} border ${styles.border} w-full shrink-0 rounded-2xl xl:order-last xl:w-80`}>
            <div className={`flex items-center justify-between border-b ${styles.border} px-5 py-4`}>
              <div>
                <p className={`text-xs uppercase tracking-[0.24em] ${styles.textMuted}`}>信息栏</p>
                <h2 className={`mt-1 text-sm font-semibold ${styles.textPrimary}`}>成片制作状态</h2>
              </div>
              <ActionButton
                type="button"
                variant="icon"
                aria-label="收起信息栏"
                title="收起信息栏"
                onClick={() => setShowSidebar(false)}
                className="!h-10 !w-10 !min-h-10 !min-w-10 !p-2"
              >
                <PanelRightClose className={`w-4 h-4 ${styles.textSecondary}`} />
              </ActionButton>
            </div>
            <div className="space-y-5 p-5">
              <section className="space-y-2">
                <p className={`text-xs uppercase tracking-[0.18em] ${styles.textMuted}`}>版本入口</p>
                <div className={`rounded-xl ${styles.bgTertiary} p-3`}>
                  <p className={`text-sm font-medium ${styles.textPrimary}`}>
                    剧本来源版本：{shooting.script_source_version || shooting.production?.version || '-'}
                  </p>
                  <p className={`mt-1 text-xs ${styles.textMuted}`}>版本已纳入统一时间轴，当前页保留本地剧本编辑版。</p>
                </div>
                {hasPermission('production:view') && sourceSnapshotHref ? <button
                  onClick={() => navigateFromShooting(sourceSnapshotHref)}
                  className={`w-full rounded-lg px-3 py-2 text-xs ${styles.buttonSecondary}`}
                >查看创作版本 {sourceVersion}</button> : null}
              </section>
              <section className="space-y-2">
                <p className={`text-xs uppercase tracking-[0.18em] ${styles.textMuted}`}>选题关联</p>
                <p className={`text-sm ${styles.textPrimary}`}>{shooting.topic_title || '-'}</p>
              </section>
              <section className="space-y-2">
                <p className={`text-xs uppercase tracking-[0.18em] ${styles.textMuted}`}>制作信息</p>
                <p className={`flex items-center gap-2 text-sm ${styles.textSecondary}`}>
                  <Calendar className="h-4 w-4" />
                  {formatBeijingDate(shooting.plan_date)}
                </p>
                <p className={`flex items-center gap-2 text-sm ${styles.textSecondary}`}>
                  <MapPin className="h-4 w-4" />
                  {shooting.location || '-'}
                </p>
                <p className={`flex items-center gap-2 text-sm ${styles.textSecondary}`}>
                  <UserIcon className="h-4 w-4" />
                  {shooting.operator_name || '-'}
                </p>
              </section>
              <section className="space-y-2">
                <p className={`text-xs uppercase tracking-[0.18em] ${styles.textMuted}`}>审核流程状态</p>
                <div className="space-y-2">
                  {WORKFLOW_STEPS.map((step) => {
                    const stepStatus = getStepStatus(step.key);
                    const Icon = step.icon;
                    return (
                      <div key={step.key} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${styles.bgTertiary}`}>
                        <Icon className={`h-4 w-4 ${stepStatus === 'current' ? 'text-studio-primary' : styles.textMuted}`} />
                        <span className={stepStatus === 'current' ? 'text-studio-primary-contrast' : styles.textSecondary}>
                          {step.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
              <section className="space-y-2">
                <p className={`text-xs uppercase tracking-[0.18em] ${styles.textMuted}`}>设备清单</p>
                <p className={`whitespace-pre-wrap text-sm ${styles.textSecondary}`}>{shooting.equipment || '-'}</p>
              </section>
            </div>
          </aside>
        )}

        <div className="min-w-0 flex-1">
          <Suspense fallback={<LoadingState type="inline" text="正在加载剧本编辑器…" className="flex min-h-[300px] w-full justify-center" />}>
            <ContentEditor
              ariaLabel="拍摄剧本正文"
              value={scriptContent}
              onChange={setScriptContent}
              mode="rich"
              collaborationKey={getCollaborationRoomId('shooting', shooting.id)}
              persistenceStatus={syncStatus}
              immersive
              toolbarVariant={compactEditorToolbar ? 'basic' : 'full'}
              className="h-full"
              adapter={shootingEditorAdapter}
              onRuntimeHandleChange={handleRuntimeHandleChange}
              placeholder="开始编写剧本..."
            />
          </Suspense>
        </div>
      </div>

      <GlassPanel role="region" aria-label="剧本版本历史" className="p-4 sm:p-5">
        <div>
          <h2 className="text-sm font-semibold text-studio-text-primary">剧本版本历史</h2>
          <p className="mt-1 text-xs text-studio-text-secondary">自动保存更新当前稿；仅小版本和大版本操作会留档。</p>
        </div>
        {scriptVersionsLoadError ? (
          <div role="alert" data-testid="shooting-script-history-error" className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-studio-danger/30 bg-studio-danger/10 p-3 text-sm text-studio-coral-contrast">
            <span>版本历史读取失败，列表可能不完整；已保存的剧本仍可正常使用，请重试读取。</span>
            <ActionButton type="button" disabled={scriptVersionsLoading || savingScriptVersion || hasPendingScriptSaveForCurrentRecord} onClick={() => shooting && void loadScriptVersions(shooting.id)} className="px-3 py-2">重新加载版本历史</ActionButton>
          </div>
        ) : scriptVersionsLoading ? (
          <p role="status" className="mt-3 text-sm text-studio-text-secondary">正在加载版本历史…</p>
        ) : scriptVersions.length > 0 ? (
          <ol className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {scriptVersions.map((version) => (
              <li key={version.id} className="rounded-xl border border-studio-border-soft bg-studio-surface-soft/60 p-3">
                <p className="text-sm font-medium text-studio-text-primary">{version.is_baseline ? '历史原稿（时间未记录）' : `${version.version} · ${version.change_type === 'major' ? '大版本' : '小版本'}`}</p>
                <p className="mt-1 text-xs text-studio-text-secondary">{version.is_baseline ? '旧内容未记录操作人和时间' : `${version.operator_name || '系统记录'} · ${version.created_at || '时间未记录'}`}</p>
                {hasPermission('production:view') && productionSourceSnapshotHref(version.source_production_id, version.source_production_version) ? (
                  <button
                    type="button"
                    onClick={() => navigateFromShooting(productionSourceSnapshotHref(version.source_production_id, version.source_production_version)!)}
                    className="mt-2 inline-flex min-h-10 items-center rounded-lg px-2 text-xs font-medium text-studio-cyan-contrast hover:bg-studio-surface-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-focus-ring"
                  >
                    来源创作稿：{version.source_production_version} · 查看
                  </button>
                ) : (
                  <p className="mt-2 text-xs text-studio-text-secondary">该版本的创作来源未记录</p>
                )}
                <details
                  className="mt-2"
                  onToggle={(event) => {
                    const isOpen = event.currentTarget.open;
                    setOpenScriptPreviewIds((current) => {
                      const next = new Set(current);
                      if (isOpen) next.add(version.id);
                      else next.delete(version.id);
                      return next;
                    });
                  }}
                >
                  <summary className="min-h-10 cursor-pointer py-1 text-xs font-medium text-studio-primary-contrast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-focus-ring">查看此版本正文</summary>
                  {openScriptPreviewIds.has(version.id) ? (
                    <Suspense fallback={<div role="status" className="mt-2 rounded-lg border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-secondary">正在准备安全预览…</div>}>
                      <SanitizedTopicHtml
                        html={version.content}
                        className="editor-content-preview tiptap mt-2 max-h-80 overflow-auto rounded-lg border border-studio-border-soft bg-studio-surface-soft p-4 text-sm leading-relaxed text-studio-text-primary"
                      />
                    </Suspense>
                  ) : null}
                </details>
              </li>
            ))}
          </ol>
        ) : <p className="mt-3 rounded-xl border border-studio-border-soft bg-studio-surface-soft/50 p-3 text-xs text-studio-text-secondary">暂无已保存版本</p>}
      </GlassPanel>

      {leaveGuardState === 'waiting_confirmation' && !leaveFailureDialogDismissed ? (
        <Suspense fallback={null}>
          <EditorLeaveFailureDialog
            open
            state={leaveGuardState}
            result={leaveGuardResult}
            onContinueEditing={handleContinueEditing}
            onRetry={handleRetryLeave}
            onDiscardAndLeave={handleDiscardAndLeave}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
