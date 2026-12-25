import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  FileText,
} from 'lucide-react';
import { useAppStore, useAuthStore } from '../store';
import type { Production as ProductionType, Topic } from '../types';
import type { EditorCommandHandle } from '../components/ContentEditor';
import { useWritingFocus } from '../components/layout/WritingFocusContext';
import { buildMissingOutlineSkeleton, extractOutlineHeadings } from '../components/editor/outlineSkeleton';
import { ActionButton, EmptyState, GlassPanel, PageShell, StudioSkeletonCard } from '../components/studio';
import { getCollaborationRoomId, getProductionVersionRoomId } from '../collaboration/core/events';
import { getTimelineView } from '../editor/timeline/unifiedContentTimeline';
import { usePermission } from '../hooks/usePermission';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { parseStoredBjt } from '@shared/time';
import { productionHistoryTimestamp } from '../lib/productionHistoryTime';
import { userSafeDraftKey } from '../platform/safe-draft';
import { editorStateLabel, useEditorEventState } from '../editor/state/editorStateManager';
import type { ContentEditorRuntimeHandle } from '../editor/contracts/contentEditorAdapter';
import { useEditorLeaveGuard } from '../hooks/useEditorLeaveGuard';
import { productionStatusLabel } from '../components/production/productionStatusLabel';
import type { ResourceReference } from '../components/production/resourceReference';
import { buildResourceReferenceHtml } from '../components/production/resourceReference';
import { celebrateMilestone } from '../utils/confetti';
import DeferredContent from '../components/common/DeferredContent';
import type { VersionSupersededPayload } from '../collaboration/core/events';
import {
  createProductionTransitionRecovery,
  NEXT_STATUSES,
  readProductionTransitionRecovery,
  writeProductionTransitionRecovery,
  type ProductionTransitionOperation,
  type ProductionTransitionRecovery,
} from './production/productionTransitionRecovery';
import ProductionVersionSidebar from './production/ProductionVersionSidebar';
import ProductionDetailHeaderCard from './production/ProductionDetailHeaderCard';
import ProductionDetailWorkspace from './production/ProductionDetailWorkspace';
import ProductionDetailDialogs from './production/ProductionDetailDialogs';
import { ProductionDetailActorScope } from './production/ProductionDetailActorScope';
import { useProductionMaterialDraftLeaveGuard } from './production/useProductionMaterialDraftLeaveGuard';
import { useProductionDetailReadData } from './production/useProductionDetailReadData';
import { parseProductionRouteId } from './production/productionRouteId';
import { useProductionAutosaveRecovery } from './production/useProductionAutosaveRecovery';
import { useProductionTransitionRecovery } from './production/useProductionTransitionRecovery';
import { createProductionDetailMutationHandlers } from './production/productionDetailMutationHandlers';
import {
  buildSidebarVersionEntries,
  buildVersionEntries,
  type HistoryVersion,
} from './production/productionDetailVersions';

const ProductionResourcesPanel = lazy(() => import('../components/production/ProductionResourcesPanel'));
const ProductionMaterialHistorySnapshot = lazy(() => import('../components/production/ProductionMaterialHistorySnapshot'));
const ProductionReviewPanel = lazy(() => import('../components/production/ProductionReviewPanel'));
const ErrorState = lazy(() => import('../components/common/ErrorState'));
const ProductionSupersededListener = lazy(() => import('./production/ProductionSupersededListener'));

const loadProductionApi = () => import('../api/workflow');
const loadTopicApi = () => import('../api/topics');
const setProductionContentDocument = async (
  production: Pick<ProductionType, 'id' | 'topic_title'>,
  isCurrentScope: () => boolean = () => true,
) => {
  const { setCurrentContentDocument } = await import('../content/orchestrator/currentContentDocument');
  if (!isCurrentScope()) return false;
  setCurrentContentDocument(
    getCollaborationRoomId('production', production.id),
    production.topic_title || `创作 ${production.id}`,
  );
  return true;
};

const STATUS_TONE: Record<string, 'amber' | 'cyan' | 'success' | 'coral' | 'muted'> = {
  draft: 'amber',
  review: 'cyan',
  approved: 'success',
  rejected: 'coral',
};

export default function ProductionDetail() {
  const actorId = useAuthStore((state) => state.user?.id);
  return (
    <ProductionDetailActorScope actorId={actorId}>
      <ProductionDetailPage />
    </ProductionDetailActorScope>
  );
}

function ProductionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedVersion = searchParams.get('version')?.trim() || '';
  const requestedAction = searchParams.get('action');
  const addNotification = useAppStore((state) => state.addNotification);
  const theme = useAppStore((state) => state.theme);
  const authUser = useAuthStore((state) => state.user);
  const productionDraftKey = id && authUser?.id ? userSafeDraftKey(authUser.id, `production:${id}`) : null;
  const isDark = theme === 'dark';
  const { hasPermission, loading: permissionsLoading } = usePermission();
  const { focused: writingFocused, setFocused: setWritingFocused } = useWritingFocus();
  const authUserIdRef = useRef(authUser?.id);
  authUserIdRef.current = authUser?.id;
  const currentProductionIdRef = useRef(id);
  currentProductionIdRef.current = id;

  const [production, setProduction] = useState<ProductionType | null>(null);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [history, setHistory] = useState<HistoryVersion[]>([]);
  const [linkedHistoryVersion, setLinkedHistoryVersion] = useState<HistoryVersion | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadError, setHistoryLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailLoadError, setDetailLoadError] = useState('');
  const [recoveryReadInFlight, setRecoveryReadInFlight] = useState(false);
  const [confirmedVersionRefreshPending, setConfirmedVersionRefreshPending] = useState(false);
  const [confirmedReviewRefreshPending, setConfirmedReviewRefreshPending] = useState(false);
  const [confirmedStatusRefreshPending, setConfirmedStatusRefreshPending] = useState(false);
  const [confirmedDeleteRefreshPending, setConfirmedDeleteRefreshPending] = useState(false);
  const [pendingStatusTransition, setPendingStatusTransition] = useState<ProductionTransitionRecovery | null>(() => readProductionTransitionRecovery(id, authUser?.id));
  const [statusTransitionReadError, setStatusTransitionReadError] = useState('');
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showSidebar, setShowSidebar] = useState(true);
  const [outlineEditorReady, setOutlineEditorReady] = useState(false);
  const [reviewEditorHandle, setReviewEditorHandle] = useState<EditorCommandHandle | null>(null);
  const [editData, setEditData] = useState({
    content: '',
    status: 'draft',
  });
  const latestEditContentRef = useRef('');
  const pendingStatusTransitionRef = useRef(pendingStatusTransition);
  const statusTransitionVerificationLockRef = useRef(false);
  const productionMutationLockRef = useRef(false);
  const confirmedRefreshLockRef = useRef(false);
  const runtimeHandleRef = useRef<ContentEditorRuntimeHandle | null>(null);
  const outlineEditorHandleRef = useRef<EditorCommandHandle | null>(null);
  const persistedContentRef = useRef('');
  const [reviewSubmitPhase, setReviewSubmitPhase] = useState<'preparing' | 'submitting' | null>(null);
  const [reviewSuggestionAccepting, setReviewSuggestionAccepting] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [versionSaving, setVersionSaving] = useState<'minor' | 'major' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const hasConfirmedRefreshPending = confirmedVersionRefreshPending || confirmedReviewRefreshPending || confirmedStatusRefreshPending || confirmedDeleteRefreshPending;
  const [selectedVersionId, setSelectedVersionId] = useState<string>('current');
  const [superseded, setSuperseded] = useState<VersionSupersededPayload | null>(null);
  const displayedCurrentVersion = production?.version || 'v1.0';

  // The detail API computes this from the same topic-scope ACL used by writes.
  // Do not infer edit scope from operator/creator labels on the client.
  const canEditProduction = production?.can_edit === true;
  const requestedHistoryUnavailable = Boolean(
    production && requestedVersion && requestedVersion !== displayedCurrentVersion && !linkedHistoryVersion,
  );
  const canEditSelectedVersion = Boolean(
    canEditProduction &&
      hasPermission('production:update') &&
      !requestedHistoryUnavailable &&
      selectedVersionId === 'current' &&
      !superseded,
  );
  const {
    recovery: productionAutosaveRecovery,
    recoveryRef: productionAutosaveRecoveryRef,
    recoveryReadError: productionAutosaveRecoveryReadError,
    recoveryBlocked: productionAutosaveRecoveryBlocked,
    recoveryHydrated: productionAutosaveRecoveryHydrated,
    draftBlocked: productionAutosaveDraftBlocked,
    retrying: productionAutosaveRetrying,
    conflictDraft: productionAutosaveConflictDraft,
    persistDraft: persistProductionAutosaveDraft,
    verifyRecovery: verifyProductionAutosaveRecovery,
    retryRecovery: retryProductionAutosave,
    restoreConflictDraft: restoreProductionAutosaveConflictDraft,
    retryDraftStorage: retryProductionAutosaveDraftStorage,
    rereadRecovery: rereadProductionAutosaveRecovery,
    persistEditor: persistProductionEditorAutosave,
  } = useProductionAutosaveRecovery({
    id,
    userId: authUser?.id,
    production,
    canEditSelectedVersion,
    editStatus: editData.status,
    productionDraftKey,
    runtimeHandleRef,
    outlineEditorHandleRef,
    persistedContentRef,
    latestEditContentRef,
    pendingStatusTransitionRef,
    confirmedRefreshLockRef,
    loadProductionApi,
    setProductionContentDocument,
    addNotification,
    setProduction,
    setEditData,
  });
  const hasProductionMutation = reviewSubmitPhase !== null || reviewSuggestionAccepting || statusUpdating || versionSaving !== null || deleting || hasConfirmedRefreshPending || pendingStatusTransition !== null || productionAutosaveRecovery !== null || productionAutosaveRecoveryBlocked || productionAutosaveDraftBlocked || Boolean(productionAutosaveConflictDraft) || productionAutosaveRetrying || Boolean(production && !productionAutosaveRecoveryHydrated);
  const canReviewProduction = Boolean(
    production?.status === 'review' &&
      production.can_edit === true &&
      hasPermission('production:update') &&
      !requestedHistoryUnavailable &&
      selectedVersionId === 'current' &&
      !superseded,
  );
  const canDelete = canEditSelectedVersion && hasPermission('production:delete');
  const activeDocId = production ? getProductionVersionRoomId(production.id, production.version) : undefined;
  const syncStatus = useEditorEventState(activeDocId);
  const { fetchData, detailRequestRef } = useProductionDetailReadData({
    id,
    requestedVersion,
    authUserIdRef,
    currentProductionIdRef,
    statusTransitionVerificationLockRef,
    persistedContentRef,
    latestEditContentRef,
    confirmedRefreshLockRef,
    loadProductionApi,
    loadTopicApi,
    setProductionContentDocument,
    addNotification,
    setters: {
      setProduction,
      setTopic,
      setHistory,
      setLinkedHistoryVersion,
      setHistoryPage,
      setHistoryTotal,
      setHistoryLoading,
      setHistoryLoadError,
      setLoading,
      setDetailLoadError,
      setRecoveryReadInFlight,
      setEditData,
      setSelectedVersionId,
      setSuperseded,
      setConfirmedVersionRefreshPending,
      setConfirmedReviewRefreshPending,
      setConfirmedStatusRefreshPending,
      setConfirmedDeleteRefreshPending,
    },
  });
  const {
    requestLeave,
    retry: retryLeave,
    discardAndLeave,
    state: leaveGuardState,
    result: leaveGuardResult,
  } = useEditorLeaveGuard({ runtimeHandleRef });

  const {
    materialDraftLeaveState,
    materialDraftLeaveDialogOpen,
    materialDraftCopyStatus,
    materialDraftLeaveError,
    leaveFailureDialogDismissed,
    handleMaterialDraftLeaveStateChange,
    handleRegisterMaterialDraftLeaveActions,
    handleSelectVersion,
    handleContinueEditing,
    handleRetryLeave,
    handleDiscardAndLeave,
    handleKeepMaterialDraftEditing,
    handleCopyMaterialDraft,
    handleDiscardMaterialDraftAndLeave,
  } = useProductionMaterialDraftLeaveGuard({
    active: Boolean(production),
    selectedVersionId,
    setSelectedVersionId,
    addNotification,
    requestLeave,
    retryLeave,
    discardAndLeave,
    productionAutosaveRecovery,
    productionAutosaveRecoveryBlocked,
    productionAutosaveDraftBlocked,
    productionAutosaveConflictDraft,
  });

  const handleRuntimeHandleChange = useCallback((handle: ContentEditorRuntimeHandle | null) => {
    runtimeHandleRef.current = handle;
  }, []);
  const handleOutlineEditorChange = useCallback((handle: EditorCommandHandle | null) => {
    outlineEditorHandleRef.current = handle;
    setReviewEditorHandle(handle);
    setOutlineEditorReady(Boolean(handle));
  }, []);
  const handleReviewEditorCommandHandleChange = useCallback((handle: EditorCommandHandle | null) => {
    outlineEditorHandleRef.current = handle;
    setReviewEditorHandle(handle);
  }, []);
  const flushReviewEditor = useCallback(async () => {
    const handle = runtimeHandleRef.current;
    return handle ? handle.flush({ timeoutMs: 15_000 }) : { status: 'failed' as const };
  }, []);
  const getFlushedProductionEditorContent = () => {
    const content = outlineEditorHandleRef.current?.getContent();
    if (content === null || content === undefined) {
      throw new Error('编辑器尚未准备好，正文操作未发送，请稍后重试。');
    }
    if (content !== persistedContentRef.current) {
      throw new Error('正文与最近一次确认保存内容不一致，当前操作未发送；请检查保存状态后重试。');
    }
    latestEditContentRef.current = content;
    return content;
  };
  const flushProductionEditorBeforeMutation = useCallback(async () => {
    if (productionAutosaveRecoveryRef.current || productionAutosaveRecoveryBlocked || productionAutosaveDraftBlocked || productionAutosaveConflictDraft) {
      addNotification({
        title: '稿件恢复尚未完成',
        message: '请先核实服务器正文，并处理保留的本机草稿，再进行状态或版本操作。',
        type: 'warning',
      });
      return false;
    }
    const result = await flushReviewEditor();
    if (result.status === 'synced') return true;

    const message = result.status === 'timed_out'
      ? '编辑器仍在保存，当前操作未执行，请稍后重试。'
      : result.status === 'cancelled'
        ? '编辑器保存已中断，当前操作未执行，请刷新确认正文后重试。'
        : '正文保存未确认，当前操作未执行；请检查保存提示并重试。';
    addNotification({ title: '正文尚未确认保存', message, type: 'error' });
    return false;
  }, [addNotification, flushReviewEditor, productionAutosaveConflictDraft, productionAutosaveDraftBlocked, productionAutosaveRecoveryBlocked, productionAutosaveRecoveryRef]);

  const beginReviewSuggestionAccept = useCallback(() => {
    if (productionMutationLockRef.current || confirmedRefreshLockRef.current || pendingStatusTransitionRef.current) return false;
    productionMutationLockRef.current = true;
    setReviewSuggestionAccepting(true);
    return true;
  }, []);

  const endReviewSuggestionAccept = useCallback(() => {
    productionMutationLockRef.current = false;
    setReviewSuggestionAccepting(false);
  }, []);

  const updatePendingStatusTransition = useCallback((recovery: ProductionTransitionRecovery | null) => {
    const ownerUserId = recovery?.userId ?? authUser?.id;
    writeProductionTransitionRecovery(id, ownerUserId, recovery);
    pendingStatusTransitionRef.current = recovery;
    setPendingStatusTransition(recovery);
  }, [authUser, id]);

  const applyProductionSnapshot = useCallback(async (
    record: ProductionType,
    isCurrentScope: () => boolean = () => currentProductionIdRef.current === String(record.id),
  ) => {
    if (!isCurrentScope()) return;
    const content = String(record.content || '');
    setProduction(record);
    persistedContentRef.current = content;
    latestEditContentRef.current = content;
    setEditData({ content, status: record.status });
    try {
      const documentApplied = await setProductionContentDocument(record, isCurrentScope);
      if (!documentApplied && isCurrentScope()) {
        addNotification({ title: '协作文档视图未同步', message: '服务器稿件已读取成功；协作文档视图未能切换，请稍后重试。', type: 'warning' });
      }
    } catch {
      if (isCurrentScope()) {
        addNotification({ title: '协作文档视图未同步', message: '服务器稿件已读取成功；协作文档视图未能切换，请稍后重试。', type: 'warning' });
      }
    }
  }, [addNotification]);

  const prepareStatusTransition = useCallback(async (
    operation: ProductionTransitionOperation,
    previousStatus: string,
    targetStatus: string,
    content: string,
    existing?: ProductionTransitionRecovery,
    version?: { previousVersion: string; versionAction?: 'minor' | 'major' },
  ) => {
    if (!production) {
      throw new Error('当前账号或创作记录尚未确认，状态操作未发送。');
    }
    const recovery = await createProductionTransitionRecovery({
      id,
      userId: authUser?.id,
      productionId: production.id,
      operation,
      previousStatus,
      targetStatus,
      content,
      existing,
      version,
    });
    updatePendingStatusTransition(recovery);
    return recovery;
  }, [authUser, id, production, updatePendingStatusTransition]);

  const { verifyPendingStatusTransition } = useProductionTransitionRecovery({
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
  });

  const retryHistory = useCallback(async () => {
    const productionId = parseProductionRouteId(id);
    if (productionId === null || historyLoading) return;
    const requestId = detailRequestRef.current;
    setHistoryLoading(true);
    try {
      const api = await loadProductionApi();
      const needsExactVersion = Boolean(requestedVersion && requestedVersion !== displayedCurrentVersion && !linkedHistoryVersion);
      const [result, exact] = await Promise.all([
        api.getProductionHistory(productionId),
        needsExactVersion
          ? api.getProductionHistory(productionId, 1, 1, true, requestedVersion).then((page) => page.data.find((entry) => entry.version === requestedVersion) || null)
          : Promise.resolve(null),
      ]);
      if (requestId !== detailRequestRef.current || currentProductionIdRef.current !== id) return;
      setHistory(result.data);
      setHistoryPage(result.page);
      setHistoryTotal(result.total);
      if (exact) {
        setLinkedHistoryVersion(exact);
        setSelectedVersionId(`history-${exact.id}`);
      }
      setHistoryLoadError(needsExactVersion && !exact);
    } catch {
      if (requestId === detailRequestRef.current && currentProductionIdRef.current === id) setHistoryLoadError(true);
    } finally {
      if (requestId === detailRequestRef.current && currentProductionIdRef.current === id) setHistoryLoading(false);
    }
  }, [detailRequestRef, displayedCurrentVersion, historyLoading, id, linkedHistoryVersion, requestedVersion]);

  const loadMoreHistory = useCallback(async () => {
    if (!id || historyLoading || history.length >= historyTotal) return;
    const requestId = detailRequestRef.current;
    setHistoryLoading(true);
    try {
      const next = await (await loadProductionApi()).getProductionHistory(Number.parseInt(id, 10), historyPage + 1);
      if (requestId !== detailRequestRef.current) return;
      setHistory((existing) => [...existing, ...next.data]);
      setHistoryPage(next.page);
      setHistoryTotal(next.total);
    } catch {
      if (requestId === detailRequestRef.current) addNotification({ title: '加载历史版本失败', message: '请稍后重试', type: 'error' });
    } finally {
      if (requestId === detailRequestRef.current) setHistoryLoading(false);
    }
  }, [addNotification, detailRequestRef, history.length, historyLoading, historyPage, historyTotal, id]);

  useEffect(() => {
    if (!readProductionTransitionRecovery(id, authUser?.id)) void fetchData({ notifyOnFailure: false });
    return () => {
      detailRequestRef.current += 1;
    };
  }, [authUser?.id, detailRequestRef, fetchData, id]);

  useEffect(() => {
    if (requestedAction !== 'review' || loading || permissionsLoading) return;

    if (canReviewProduction) {
      const approvalAction = document.querySelector<HTMLButtonElement>('[data-testid="production-review-approve"]');
      approvalAction?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center',
      });
      approvalAction?.focus({ preventScroll: true });
    }

    setSearchParams((current) => {
      if (current.get('action') !== 'review') return current;
      const next = new URLSearchParams(current);
      next.delete('action');
      return next;
    }, { replace: true });
  }, [canReviewProduction, loading, permissionsLoading, requestedAction, setSearchParams]);

  const versionEntries = useMemo(() => buildVersionEntries(production, history, linkedHistoryVersion), [history, linkedHistoryVersion, production]);

  const selectedVersion = versionEntries.find((entry) => entry.id === selectedVersionId) || versionEntries[0] || null;
  const canFocusWrite = Boolean(selectedVersion?.isCurrent && canEditSelectedVersion && !superseded && !hasProductionMutation);
  const outlineHeadings = useMemo(() => extractOutlineHeadings(topic?.outline || ''), [topic?.outline]);

  useEffect(() => {
    if (writingFocused && !canFocusWrite) setWritingFocused(false);
  }, [canFocusWrite, setWritingFocused, writingFocused]);

  const timelineView = useMemo(() => {
    if (!production) return getTimelineView('production:unknown');
    return getTimelineView(getCollaborationRoomId('production', production.id), {
      versionEvents: versionEntries.filter((entry) => !entry.isCurrent).map((entry) => ({
        id: entry.id,
        timestamp: productionHistoryTimestamp(entry.createdAt),
        type: 'snapshot',
        version: entry.version,
        changeType: entry.changeType,
        operatorName: entry.operatorName,
        status: entry.status,
        label: '历史版本快照',
      })),
      saveEvents: [{ id: `current-${production.id}`, timestamp: parseStoredBjt(production.updated_at || production.created_at)?.getTime(), operatorName: production.operator_name }],
    });
  }, [production, versionEntries]);

  const sidebarVersionEntries = useMemo(() => buildSidebarVersionEntries(versionEntries, selectedVersionId), [selectedVersionId, versionEntries]);

  const startEditing = () => {
    if (!production || pendingStatusTransitionRef.current) return;
    setSelectedVersionId('current');
    latestEditContentRef.current = production.content || editData.content || '';
    setEditData({
      content: latestEditContentRef.current,
      status: production.status,
    });
  };

  const continueFromOutline = () => {
    if (!canFocusWrite || outlineHeadings.length === 0) return;
    const skeleton = buildMissingOutlineSkeleton(outlineHeadings, editData.content);
    if (skeleton.count === 0) {
      addNotification({ title: '大纲小节已在正文中', message: '没有需要补入的新标题', type: 'info' });
      return;
    }
    if (!outlineEditorHandleRef.current?.appendHtml(skeleton.html)) {
      addNotification({ title: '插入失败', message: '编辑器尚未准备好，请稍后重试', type: 'error' });
      return;
    }
    addNotification({ title: '已按大纲补入小节', message: `新增 ${skeleton.count} 个小节，可在正文中继续写`, type: 'success' });
  };

  const { handleVersionedSave, handleSubmitReview, handleStatusUpdate, handleDelete } = createProductionDetailMutationHandlers({
    production,
    authUserId: authUser?.id,
    editStatus: editData.status,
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
  });

  if (loading && !recoveryReadInFlight) {
    return (
      <PageShell>
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">正在加载创作稿件…</span>
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <StudioSkeletonCard />
          <StudioSkeletonCard />
        </div>
        <StudioSkeletonCard />
      </PageShell>
    );
  }

  if (!production) {
    if (pendingStatusTransition) {
      return (
        <PageShell>
          <GlassPanel className="flex flex-wrap items-center justify-between gap-3 border-studio-amber/30 bg-studio-amber/10 p-4" role="alert">
            <div className="min-w-0">
              <p className="font-semibold text-studio-amber-contrast">{pendingStatusTransition.operation === 'delete' ? '删除结果仍待核实' : '上次写入仍待核实'}</p>
              <p className="mt-1 text-sm text-studio-text-secondary">{statusTransitionReadError || (pendingStatusTransition.operation === 'delete' ? '服务器记录状态尚未读取；为避免重复删除，当前页面保持只读。' : '服务器详情尚未读取；为避免重复提交，当前页面保持只读。')}</p>
            </div>
            <ActionButton onClick={() => void verifyPendingStatusTransition()} disabled={pendingStatusTransition.phase === 'checking'} aria-busy={pendingStatusTransition.phase === 'checking'} variant="primary" className="shrink-0">
              {pendingStatusTransition.phase === 'checking' ? '正在只读核实…' : pendingStatusTransition.operation === 'delete' ? '只读核实删除结果' : '只读核实状态'}
            </ActionButton>
          </GlassPanel>
        </PageShell>
      );
    }
    if (detailLoadError) {
      return (
        <PageShell>
          <Suspense fallback={<StudioSkeletonCard />}>
            <ErrorState
              title="暂时无法读取创作详情"
              description={detailLoadError}
              actionText={parseProductionRouteId(id) === null ? '返回创作管理' : loading ? '正在重新读取…' : '重新读取创作详情'}
              onRetry={() => parseProductionRouteId(id) === null ? navigate('/production') : void fetchData({ notifyOnFailure: false })}
            />
          </Suspense>
        </PageShell>
      );
    }
    return (
      <PageShell>
        <EmptyState icon={FileText} title="创作记录不存在" description="该稿件可能已被删除或你暂时没有访问权限。" />
      </PageShell>
    );
  }

  const statusTone = STATUS_TONE[production.status] || 'muted';
  const statusLabel = productionStatusLabel(production.status);
  const syncLabel = editorStateLabel(syncStatus);
  const editorLocked = Boolean(superseded);
  const readOnlyReason = requestedHistoryUnavailable
    ? `引用的历史版本 ${requestedVersion} 暂不可用，本页不会用当前正文替代它。`
    : selectedVersion && !selectedVersion.isCurrent
      ? '当前显示的是历史版本，仅供查看。返回当前版本后，页面会重新按编辑权限判断是否可修改。'
      : editorLocked
        ? null
        : permissionsLoading
          ? '正在确认创作更新权限；确认前只开放正文与版本信息查看。'
          : !hasPermission('production:update')
            ? '当前账号缺少创作更新权限；可以查看正文和版本信息，保存需由具备更新权限且有权操作关联选题的协作者完成。'
            : production.can_edit === false
              ? '当前账号不在这篇稿件的编辑范围内；可以查看正文和版本信息，需由有权操作关联选题的协作者保存。'
              : !canEditProduction
                ? '暂未确认这篇稿件的编辑范围；当前仅开放查看，请稍后重新读取详情。'
                : null;
  const saveMethodLabel = requestedHistoryUnavailable
    ? '引用版本不可用'
    : selectedVersion?.isCurrent
      ? editorLocked
        ? '当前版本已被替代，仅可查看'
        : hasProductionMutation
          ? '保存或状态处理中'
          : permissionsLoading
            ? '正在确认编辑权限'
            : canEditSelectedVersion
              ? '正文自动保存'
              : '只读查看'
      : '历史只读预览';
  const canManageProductionResources = canEditSelectedVersion
    && production?.status !== 'approved'
    && selectedVersionId === 'current'
    && !editorLocked
    && !hasProductionMutation
    && hasPermission('production:update')
    && hasPermission('resource:view');

  const insertResourceReference = (resource: ResourceReference, excerpt?: string): boolean => {
    if (!canManageProductionResources || !selectedVersion?.isCurrent || !outlineEditorHandleRef.current) return false;
    const html = buildResourceReferenceHtml(resource, excerpt);
    return Boolean(html && outlineEditorHandleRef.current.appendHtml(html));
  };
  const showPrimaryWorkflowAction = (canEditSelectedVersion && production.status !== 'approved') || canReviewProduction;
  const primaryWorkflowActionLabel = production.status === 'draft'
    ? reviewSubmitPhase === 'preparing' ? '正在确认正文保存…' : reviewSubmitPhase === 'submitting' ? '正在提交审核…' : '提交审核'
    : statusUpdating ? '状态处理中…' : versionSaving ? '版本保存中…' : deleting ? '正在删除…' : production.status === 'review' ? '审核通过' : '重新编辑';
  const showReturnToCurrent = !requestedHistoryUnavailable && Boolean(selectedVersion && !selectedVersion.isCurrent);

  return (
    <PageShell className={writingFocused ? 'space-y-3' : ''}>
      {authUser?.id ? (
        <Suspense fallback={null}>
          <ProductionSupersededListener
            productionId={production.id}
            version={production.version}
            userId={authUser.id}
            onSuperseded={setSuperseded}
          />
        </Suspense>
      ) : null}
      <style>{`
        .production-preview mark {
          border-radius: 2px;
          padding: 0 2px;
        }
        .production-preview mark[data-color="yellow"],
        .production-preview mark:not([data-color]) { background-color: rgba(248, 184, 78, 0.35); }
        .production-preview mark[data-color="green"] { background-color: rgba(32, 214, 155, 0.3); }
        .production-preview mark[data-color="blue"] { background-color: rgba(79, 124, 255, 0.32); }
        .production-preview mark[data-color="red"] { background-color: rgba(255, 95, 122, 0.3); }
        .production-preview mark[data-color="purple"] { background-color: rgba(139, 92, 246, 0.32); }
        .production-preview mark[data-color="orange"] { background-color: rgba(248, 184, 78, 0.28); }
        .production-preview mark[data-color="gray"] { background-color: rgba(148, 163, 184, 0.22); }
        .production-preview mark[data-color="cyan"] { background-color: rgba(34, 211, 238, 0.28); }
        .production-preview em,
        .production-preview i { font-style: italic; }
        .production-preview p[style*="text-indent"] { text-indent: 2em; }
      `}</style>

      <ProductionDetailHeaderCard
        production={production}
        topicTitle={topic?.title}
        statusLabel={statusLabel}
        statusTone={statusTone}
        syncStatus={syncStatus}
        syncLabel={syncLabel}
        editorLocked={editorLocked}
        supersededVersion={superseded?.toVersion}
        canEditSelectedVersion={canEditSelectedVersion}
        hasProductionMutation={hasProductionMutation}
        writingFocused={writingFocused}
        canFocusWrite={canFocusWrite}
        timelineNodeCount={timelineView.timeline.length}
        outlineHeadingCount={outlineHeadings.length}
        outlineEditorReady={outlineEditorReady}
        showSidebar={showSidebar}
        selectedVersion={selectedVersion}
        showReturnToCurrent={showReturnToCurrent}
        workflowAction={showPrimaryWorkflowAction ? {
          label: primaryWorkflowActionLabel,
          testId: production.status === 'review' ? 'production-review-approve' : undefined,
        } : null}
        showShootingAction={!showPrimaryWorkflowAction && production.status === 'approved'}
        canDelete={canDelete}
        deleting={deleting}
        saveMethodLabel={saveMethodLabel}
        onBack={() => navigate('/production')}
        onNavigateToTopic={() => navigate(`/topics/${production.topic_id}`)}
        onContinueFromOutline={continueFromOutline}
        onEnterFocus={() => setWritingFocused(true)}
        onToggleSidebar={() => setShowSidebar((prev) => !prev)}
        onReturnToCurrent={() => setSelectedVersionId('current')}
        onWorkflowAction={() => production.status === 'draft' ? void handleSubmitReview() : void handleStatusUpdate(NEXT_STATUSES[production.status])}
        onCreateShooting={() => navigate(`/shooting?topicId=${encodeURIComponent(String(production.topic_id))}`)}
        onDelete={() => setShowDeleteModal(true)}
      />

      <div className={writingFocused ? 'hidden' : ''}>
        {selectedVersion?.isCurrent ? (
          <DeferredContent fallback={<StudioSkeletonCard />} rootMargin="280px 0px">
            <Suspense fallback={<StudioSkeletonCard />}>
              <ProductionResourcesPanel
                key={production.id}
                productionId={production.id}
                canManage={canManageProductionResources}
                manuscriptHtml={editData.content}
                referenceReady={outlineEditorReady}
                onInsertReference={insertResourceReference}
                onLeaveStateChange={handleMaterialDraftLeaveStateChange}
                onRegisterLeaveActions={handleRegisterMaterialDraftLeaveActions}
              />
            </Suspense>
          </DeferredContent>
        ) : selectedVersion ? (
          <DeferredContent fallback={<StudioSkeletonCard />} rootMargin="280px 0px">
            <Suspense fallback={<StudioSkeletonCard />}>
              <ProductionMaterialHistorySnapshot
                key={selectedVersion.id}
                version={selectedVersion.version}
                snapshotHtml={selectedVersion.materialDraftSnapshotHtml}
              />
            </Suspense>
          </DeferredContent>
        ) : null}
      </div>

      <div className={`grid items-start gap-6 ${writingFocused ? 'grid-cols-1' : 'xl:grid-cols-[minmax(0,1fr)_320px]'}`}>
        <div className="min-w-0 space-y-5">
        <ProductionDetailWorkspace
          production={production}
          selectedVersion={selectedVersion}
          requestedHistoryUnavailable={requestedHistoryUnavailable}
          requestedVersion={requestedVersion}
          canEditSelectedVersion={canEditSelectedVersion}
          editorLocked={editorLocked}
          autosaveConflictDraft={productionAutosaveConflictDraft}
          editContent={editData.content}
          hasProductionMutation={hasProductionMutation}
          isDark={isDark}
          writingFocused={writingFocused}
          syncStatus={syncStatus}
          recoveryProps={{
            pendingStatusTransition,
            statusTransitionReadError,
            productionMutationLocked: productionMutationLockRef.current,
            statusUpdating,
            reviewSubmitPhase,
            versionSaving,
            deleting,
            onRetryReviewSubmit: () => void handleSubmitReview(true),
            onRetryVersionSave: (action) => void handleVersionedSave(action, true),
            onRetryDelete: () => void handleDelete(true),
            onRetryStatusUpdate: (status) => void handleStatusUpdate(status, true),
            onVerifyStatus: () => void verifyPendingStatusTransition(),
            autosaveRecovery: productionAutosaveRecovery,
            autosaveRecoveryReadError: productionAutosaveRecoveryReadError,
            autosaveRetrying: productionAutosaveRetrying,
            canEditSelectedVersion,
            onRetryAutosave: () => void retryProductionAutosave(),
            onVerifyAutosave: (recovery) => void verifyProductionAutosaveRecovery(recovery),
            autosaveRecoveryBlocked: productionAutosaveRecoveryBlocked,
            onRereadAutosaveRecovery: rereadProductionAutosaveRecovery,
            autosaveDraftBlocked: productionAutosaveDraftBlocked,
            onRetryAutosaveDraftStorage: retryProductionAutosaveDraftStorage,
            autosaveConflictDraft: productionAutosaveConflictDraft,
            onRestoreAutosaveConflict: () => void restoreProductionAutosaveConflictDraft(),
          }}
          noticeProps={{
            production,
            superseded,
            confirmedVersionRefreshPending,
            confirmedReviewRefreshPending,
            confirmedStatusRefreshPending,
            confirmedDeleteRefreshPending,
            statusLabel,
            readOnlyReason,
            writingFocused,
            syncStatus,
            syncLabel,
            selectedVersion,
            loading,
            onViewLatest: () => void fetchData(),
            onRetryConfirmedRead: () => void fetchData({ notifyOnFailure: false, recovery: true }),
            onExitFocus: () => setWritingFocused(false),
            onReturnToCurrent: () => setSelectedVersionId('current'),
          }}
          onPersist={persistProductionEditorAutosave}
          onContentChange={(content) => {
            latestEditContentRef.current = content;
            persistProductionAutosaveDraft(content);
            setEditData((prev) => ({ ...prev, content }));
          }}
          onRuntimeHandleChange={handleRuntimeHandleChange}
          onEditorCommandHandleChange={handleOutlineEditorChange}
          onPreviewEditorCommandHandleChange={handleReviewEditorCommandHandleChange}
          onReturnToCurrent={() => navigate(`/production/${production.id}`)}
        />
        <DeferredContent fallback={<StudioSkeletonCard />} rootMargin="280px 0px">
          <Suspense fallback={<StudioSkeletonCard />}>
            <ProductionReviewPanel
              productionId={production.id}
              version={selectedVersion?.version || production.version}
              currentVersion={Boolean(selectedVersion?.isCurrent && !requestedHistoryUnavailable && !editorLocked)}
              canComment={Boolean(selectedVersion?.isCurrent && !requestedHistoryUnavailable && !editorLocked && hasPermission('workflow:comment'))}
              canAccept={Boolean(selectedVersion?.isCurrent && !requestedHistoryUnavailable && !editorLocked && !hasProductionMutation && canEditSelectedVersion && hasPermission('production:update'))}
              canModerate={hasPermission('comment:delete')}
              currentUserId={authUser?.id ?? null}
              editorHandle={reviewEditorHandle}
              flushEditor={flushReviewEditor}
              mutationsLocked={hasProductionMutation}
              beginAcceptingSuggestion={beginReviewSuggestionAccept}
              endAcceptingSuggestion={endReviewSuggestionAccept}
              onNotice={(title, message, type) => addNotification({ title, message, type })}
            />
          </Suspense>
        </DeferredContent>
        </div>

        <ProductionVersionSidebar
          production={production}
          topicTitle={topic?.title}
          entries={sidebarVersionEntries}
          historyCount={history.length}
          historyTotal={historyTotal}
          historyLoading={historyLoading}
          historyLoadError={historyLoadError}
          selectedVersionId={selectedVersionId}
          showSidebar={showSidebar}
          writingFocused={writingFocused}
          requestedHistoryUnavailable={requestedHistoryUnavailable}
          hasProductionMutation={hasProductionMutation}
          canEditSelectedVersion={canEditSelectedVersion}
          editorLocked={editorLocked}
          isDraft={editData.status === 'draft'}
          versionSaving={versionSaving}
          reviewSubmitPhase={reviewSubmitPhase}
          onToggleSidebar={() => setShowSidebar((prev) => !prev)}
          onSelectVersion={handleSelectVersion}
          onLoadMoreHistory={() => void loadMoreHistory()}
          onRetryHistory={() => void retryHistory()}
          onStartEditing={startEditing}
          onVersionedSave={(action) => { void handleVersionedSave(action); }}
          onSubmitReview={() => { void handleSubmitReview(); }}
          onNavigateToTopic={() => navigate(`/topics/${production.topic_id}`)}
        />
      </div>

      <ProductionDetailDialogs
        showDeleteModal={showDeleteModal}
        deleting={deleting}
        onConfirmDelete={() => handleDelete()}
        onCancelDelete={() => setShowDeleteModal(false)}
        materialDraftLeaveDialogOpen={materialDraftLeaveDialogOpen}
        onKeepMaterialDraftEditing={handleKeepMaterialDraftEditing}
        onCopyMaterialDraft={handleCopyMaterialDraft}
        onDiscardMaterialDraftAndLeave={handleDiscardMaterialDraftAndLeave}
        materialDraftCanDiscard={materialDraftLeaveState.canDiscard}
        materialDraftCopyStatus={materialDraftCopyStatus}
        materialDraftLeaveError={materialDraftLeaveError}
        leaveGuardState={leaveGuardState}
        leaveFailureDialogDismissed={leaveFailureDialogDismissed}
        leaveGuardResult={leaveGuardResult}
        onContinueEditing={handleContinueEditing}
        onRetryLeave={handleRetryLeave}
        onDiscardAndLeave={handleDiscardAndLeave}
      />
    </PageShell>
  );
}
