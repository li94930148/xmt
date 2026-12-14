import { lazy, Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore, useAppStore } from '../store';
import type { Topic } from '../types';
import { ChevronLeft, Clock, CheckCircle, XCircle, AlertTriangle } from 'lucide-react';
import LoadingState from '../components/common/LoadingState';
import DeferredContent from '../components/common/DeferredContent';
import { useModalLifecycle } from '../components/common/useModalLifecycle';
import { createTopicDetailManualAdapter } from '../editor/adapters/topicDetailManualAdapter';
import { getCurrentTopicEditorModePolicy } from '../editor/topic/topicEditorModePolicy';
import { useTopicDetailLeaveGuard } from '../hooks/useTopicDetailLeaveGuard';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { usePermission } from '../hooks/usePermission';
import { formatBeijingTime } from '../lib/utils';
import { dateKeyBjt } from '../../shared/time/index.js';
import {
  buildTopicDetailDescription,
  cloneTopicDetailDraft,
  topicDetailDraftEquals,
  type TopicDetailAggregateDraft,
  type TopicDetailFields,
  type TopicDetailParsedFields,
} from './topicDetailAggregateDraft';
import { canSaveTopicDetailDraft, type TopicDetailEditorBranch } from './topicDetailEditorBranch';
import { readTopicProductionCreateRecovery, type TopicProductionCreateRecoveryRead } from '../utils/topicProductionCreateRecovery';
import { ActionButton } from '../components/studio';
import TopicAuditDialogs from './topicDetail/TopicAuditDialogs';
import TopicMetadataCards from './topicDetail/TopicMetadataCards';
import TopicDescriptionFields from './topicDetail/TopicDescriptionFields';
import TopicDetailOutlineSection from './topicDetail/TopicDetailOutlineSection';
import TopicDetailSaveSection from './topicDetail/TopicDetailSaveSection';
import TopicWorkflowActions from './topicDetail/TopicWorkflowActions';
import useTopicProductionHandoff from './topicDetail/useTopicProductionHandoff';
import useTopicStatusWorkflow from './topicDetail/useTopicStatusWorkflow';
import useTopicStageRecordRepair from './topicDetail/useTopicStageRecordRepair';
import useTopicDetailSaveRecovery from './topicDetail/useTopicDetailSaveRecovery';
import useTopicAssigneeDirectory from './topicDetail/useTopicAssigneeDirectory';
import useTopicAuditWorkflow from './topicDetail/useTopicAuditWorkflow';
import useTopicDetailData from './topicDetail/useTopicDetailData';
import useTopicDetailAggregateSave from './topicDetail/useTopicDetailAggregateSave';
import useTopicDetailManualSave from './topicDetail/useTopicDetailManualSave';

const BaseModal = lazy(() => import('../components/common/BaseModal'));
const ConfirmModal = lazy(() => import('../components/common/ConfirmModal'));
const TopicResourcesPanel = lazy(() => import('../components/topic/TopicResourcesPanel'));
const TopicAssetDimensionsPanel = lazy(() => import('../components/topics/TopicAssetDimensionsPanel'));

type PendingWriteLeaveAttempt = {
  proceed: () => void;
  stay: () => void;
  kind: 'status' | 'audit';
};

export default function TopicDetail() {
  const { id } = useParams<{ id: string }>();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const currentUserRole = useAuthStore((state) => state.user?.role);
  const currentAuthToken = useAuthStore((state) => state.token);
  const currentTopicIdRef = useRef(id);
  currentTopicIdRef.current = id;
  const handoffRouteRef = useRef({ id, revision: 0 });
  if (handoffRouteRef.current.id !== id) handoffRouteRef.current = { id, revision: handoffRouteRef.current.revision + 1 };
  const handoffPageMountedRef = useRef(true);
  useEffect(() => {
    handoffPageMountedRef.current = true;
    return () => { handoffPageMountedRef.current = false; };
  }, []);
  const topicEditorModePolicy = useMemo(() => getCurrentTopicEditorModePolicy(), []);
  const [topic, setTopic] = useState<Topic | null>(null);
  const auditOverlayRef = useRef<HTMLDivElement>(null);
  const [pendingStatusLeaveAttempt, setPendingStatusLeaveAttempt] = useState<PendingWriteLeaveAttempt | null>(null);
  const handoffTopicId = Number(id);
  const handoffRecoveryScope = `${Number(currentUserId) || 0}:${handoffTopicId || 0}`;
  const [handoffRecoverySnapshot, setHandoffRecoverySnapshot] = useState<{
    scope: string;
    recovery: TopicProductionCreateRecoveryRead;
  } | null>(null);
  const handoffRecoveryLoaded = handoffRecoverySnapshot?.scope === handoffRecoveryScope;
  const handoffRecovery = handoffRecoveryLoaded ? handoffRecoverySnapshot.recovery : null;
  const [editTitle, setEditTitle] = useState(false);
  const [editDetails, setEditDetails] = useState(false);
  const [editDescription, setEditDescription] = useState(false);
  const [editOutline, setEditOutline] = useState(false);
  
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState<TopicDetailFields>({ assignee_id: 0, deadline: '', platform: '' });
  const [, setDescription] = useState('');
  const [scriptContent, setScriptContent] = useState('');
  const [parsedFields, setParsedFields] = useState<TopicDetailParsedFields>({ projectBackground: '', targetAudience: '' });
  const [isTopicDirty, setIsTopicDirty] = useState(false);
  const [isAggregateSaving, setIsAggregateSaving] = useState(false);
  const [topicSaveFeedback, setTopicSaveFeedback] = useState<string | null>(null);
  const requestedOutlineCardRef = useRef<HTMLLIElement | null>(null);
  const pendingTopicVersionActionRef = useRef<'minor' | 'major' | null>(null);
  const baselineDraftRef = useRef<TopicDetailAggregateDraft | null>(null);
  const draftRef = useRef<TopicDetailAggregateDraft>({
    title: '', description: '', details: { assignee_id: 0, deadline: '', platform: '' }, outline: '',
    parsedFields: { projectBackground: '', targetAudience: '' },
  });
  const aggregateRevisionRef = useRef(0);
  const aggregatePersistCommandRef = useRef<(
    snapshot: TopicDetailAggregateDraft,
    revision: number,
    versionAction?: 'minor' | 'major',
  ) => Promise<void>>(async () => {
    throw new Error('Topic aggregate save command is not ready');
  });
  
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const appStore = useAppStore();
  const { hasPermission, loading: permissionsLoading, error: permissionsError } = usePermission();
  const requestedOutlineVersion = searchParams.get('outlineVersion')?.trim() || '';
  const contentEditRoles = new Set(['admin', 'editor', 'copywriter', 'post_production', 'camera']);
  const canEditTopicPermission = hasPermission('topic:update');
  const canEditTopic = Boolean(
    !requestedOutlineVersion && topic && canEditTopicPermission
      && (contentEditRoles.has(currentUserRole || '')
        || Number(topic.creator_id) === currentUserId
        || Number(topic.assignee_id) === currentUserId),
  );
  const applyDraft = useCallback((draft: TopicDetailAggregateDraft) => {
    draftRef.current = cloneTopicDetailDraft(draft);
    setTitle(draft.title);
    setDescription(draft.description);
    setDetails(draft.details);
    setParsedFields(draft.parsedFields);
    setScriptContent(draft.outline);
  }, []);
  const {
    topicSaveRecoveryMode,
    topicSaveRecoveryModeRef,
    topicSaveRecoveryRef,
    retryingTopicSaveRef,
    verifyingTopicSave,
    topicSaveRecoveryNotice,
    setTopicSaveRecoveryNotice,
    setTopicSaveRecovery,
    reconcileTopicSaveReadbackRef,
    verifyTopicDetailSave,
    adoptServerForUnreadableTopicRecovery,
    adoptServerTopicSaveConflict,
    continueWithLocalTopicSaveConflict,
    retryTopicDetailSaveExplicitly,
  } = useTopicDetailSaveRecovery({
    id,
    currentUserId,
    currentTopicIdRef,
    draftRef,
    baselineDraftRef,
    aggregateRevisionRef,
    aggregatePersistCommandRef,
    pendingTopicVersionActionRef,
    isAggregateSaving,
    applyDraft,
    setTopic,
    setIsTopicDirty,
    setEditTitle,
    setEditDetails,
    setEditDescription,
    setEditOutline,
    setTopicSaveFeedback,
  });
  const {
    topicLoadFailure,
    setTopicLoadFailure,
    reloadTopicDetail,
    loading,
    outlineVersions,
    setOutlineVersions,
    outlineVersionsLoadState,
    setOutlineVersionsLoadState,
    reloadOutlineVersions,
    topicEditorBranch,
  } = useTopicDetailData({
    id,
    currentUserId,
    currentTopicIdRef,
    topicEditorModePolicy,
    setTopic,
    applyDraft,
    baselineDraftRef,
    aggregateRevisionRef,
    setIsTopicDirty,
    setTopicSaveRecovery,
    setTopicSaveRecoveryNotice,
    reconcileTopicSaveReadbackRef,
  });
  const { persistTopicAggregate } = useTopicDetailAggregateSave({
    id,
    currentUserId,
    canEditTopic,
    currentTopicIdRef,
    topic,
    draftRef,
    baselineDraftRef,
    aggregateRevisionRef,
    aggregatePersistCommandRef,
    topicSaveRecoveryModeRef,
    retryingTopicSaveRef,
    applyDraft,
    setTopic,
    setIsAggregateSaving,
    setIsTopicDirty,
    setTopicSaveRecovery,
    setTopicSaveRecoveryNotice,
    verifyTopicDetailSave,
    setEditTitle,
    setEditDetails,
    setEditDescription,
    setEditOutline,
    setOutlineVersions,
    setOutlineVersionsLoadState,
    notify: appStore.addNotification,
  });
  const userDirectoryScope = `${id ?? ''}:${currentUserId ?? ''}:${currentUserRole ?? ''}:${currentAuthToken ?? ''}`;
  const { users, userDirectoryLoadState, loadUserDirectory } = useTopicAssigneeDirectory({
    id, scope: userDirectoryScope, currentTopicIdRef,
    enabled: !requestedOutlineVersion && Boolean(topic && (
      canEditTopic || (topic.status === 'pending' && hasPermission('topic:audit'))
    )),
  });
  const topicStatusRecoveryScope = `${Number(currentUserId) || 0}:${Number(id) || 0}`;
  const topicAuditRecoveryScope = topicStatusRecoveryScope;
  const {
    statusUpdating,
    pendingTopicStatusWrite,
    statusRecoveryReadyScope,
    statusVerificationNotice,
    verifyingTopicStatus,
    verifyPendingTopicStatusWrite,
    handleUpdateStatus,
  } = useTopicStatusWorkflow({
    id,
    currentUserId,
    currentTopicIdRef,
    topicStatusRecoveryScope,
    topic,
    setTopic,
    setTopicLoadFailure,
    topicSaveRecoveryModeRef,
    setTopicSaveRecoveryNotice,
  });
  const styles = useThemeStyles();
  const canAudit = !requestedOutlineVersion && hasPermission('topic:audit');
  const auditRequested = searchParams.get('action') === 'audit';
  const {
    hasTopicManualRuntimeHandle,
    persistTopicManualBridge,
    handleTopicRuntimeHandleChange,
    performTopicManualSave,
    handleSave,
    handleCreateOutlineVersion,
  } = useTopicDetailManualSave({
    topicEditorBranch,
    editOutline,
    canEditTopic,
    isAggregateSaving,
    topicSaveRecoveryModeRef,
    pendingTopicVersionActionRef,
    aggregateRevisionRef,
    draftRef,
    aggregatePersistCommandRef,
    persistTopicAggregate,
    setTopicSaveRecoveryNotice,
    setTopicSaveFeedback,
    notify: appStore.addNotification,
  });
  const {
    showAuditModal,
    setShowAuditModal,
    auditSubmitting,
    auditNeedsVerification,
    auditVerificationNotice,
    verifyingAudit,
    pendingTopicAuditRecovery,
    auditRecoveryOutcome,
    auditRecoveryReadyScope,
    showAuditRetryConfirm,
    setShowAuditRetryConfirm,
    auditData,
    setAuditData,
    hasPendingAuditRecovery,
    openAuditModal,
    verifyAuditStatus,
    handleAudit,
    confirmAuditRetry,
  } = useTopicAuditWorkflow({
    id,
    currentUserId,
    currentTopicIdRef,
    topicAuditRecoveryScope,
    topic,
    canAudit,
    topicSaveRecoveryModeRef,
    setTopicSaveRecoveryNotice,
    setTopic,
  });
  const auditDismissalAllowed = !auditSubmitting && !auditNeedsVerification && !verifyingAudit;
  const closeAuditModal = useCallback(() => {
    if (!auditDismissalAllowed) return;
    setShowAuditModal(false);
  }, [auditDismissalAllowed, setShowAuditModal]);
  useModalLifecycle(showAuditModal, auditOverlayRef, closeAuditModal, auditDismissalAllowed);
  const { startingProduction, handleStartProduction } = useTopicProductionHandoff({
    topic, currentUserId, currentTopicIdRef, handoffRouteRef, handoffPageMountedRef,
    handoffRecoveryScope, handoffRecovery, handoffRecoveryLoaded, setHandoffRecoverySnapshot, topicSaveRecoveryModeRef,
    setTopicSaveRecoveryNotice, setTopic, navigate,
  });

  const userDirectoryFeedback = userDirectoryLoadState === 'error' ? (
    <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-3 py-2 text-xs text-studio-amber-contrast">
      <span>负责人名单暂不可用。选题详情仍可使用，但负责人姓名或可选名单可能不完整。</span>
      <ActionButton type="button" variant="ghost" onClick={() => void loadUserDirectory(userDirectoryScope)}>重新加载负责人名单</ActionButton>
    </div>
  ) : null;

  useEffect(() => {
    if (!Number.isSafeInteger(handoffTopicId) || handoffTopicId <= 0 || !currentUserId) {
      setHandoffRecoverySnapshot({ scope: handoffRecoveryScope, recovery: null });
      return;
    }
    setHandoffRecoverySnapshot({
      scope: handoffRecoveryScope,
      recovery: readTopicProductionCreateRecovery(currentUserId, handoffTopicId),
    });
  }, [currentUserId, handoffRecoveryScope, handoffTopicId]);

  const requestedOutlineVersionEntry = outlineVersions.find((version) => (
    !version.is_baseline && version.version === requestedOutlineVersion
  ));
  const setRequestedOutlineCardRef = useCallback((node: HTMLLIElement | null) => {
    requestedOutlineCardRef.current = node;
  }, []);

  useEffect(() => {
    if (!requestedOutlineVersionEntry || outlineVersionsLoadState !== 'ready') return;
    requestedOutlineCardRef.current?.scrollIntoView({ block: 'center' });
  }, [outlineVersionsLoadState, requestedOutlineVersionEntry]);

  useEffect(() => {
    if (!auditRequested || loading || permissionsLoading) return;

    if (topic?.status === 'pending' && canAudit) openAuditModal();

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    setSearchParams(nextParams, { replace: true });
  }, [auditRequested, canAudit, loading, openAuditModal, permissionsLoading, searchParams, setSearchParams, topic?.status]);

  const recordDraftChange = (nextDraft: TopicDetailAggregateDraft) => {
    draftRef.current = cloneTopicDetailDraft(nextDraft);
    aggregateRevisionRef.current += 1;
    setIsTopicDirty(!baselineDraftRef.current || !topicDetailDraftEquals(nextDraft, baselineDraftRef.current));
  };

  const isCurrentDraftDirty = useCallback(() => (
    !baselineDraftRef.current || !topicDetailDraftEquals(draftRef.current, baselineDraftRef.current)
  ), []);

  const changeTitle = (nextTitle: string) => {
    const nextDraft = { ...draftRef.current, title: nextTitle };
    setTitle(nextTitle);
    recordDraftChange(nextDraft);
  };

  const changeDetails = (nextDetails: TopicDetailFields) => {
    const nextDraft = { ...draftRef.current, details: { ...nextDetails } };
    setDetails(nextDetails);
    recordDraftChange(nextDraft);
  };

  const changeParsedFields = (nextFields: TopicDetailParsedFields) => {
    const nextDescription = buildTopicDetailDescription(nextFields);
    const nextDraft = { ...draftRef.current, description: nextDescription, parsedFields: { ...nextFields } };
    setParsedFields(nextFields);
    setDescription(nextDescription);
    recordDraftChange(nextDraft);
  };

  const changeOutline = (nextOutline: string) => {
    const nextDraft = { ...draftRef.current, outline: nextOutline };
    setScriptContent(nextOutline);
    recordDraftChange(nextDraft);
  };

  const handleCancel = () => {
    if (topicSaveRecoveryModeRef.current !== 'none') return;
    const baseline = baselineDraftRef.current;
    if (baseline) {
      applyDraft(baseline);
      setIsTopicDirty(false);
    }
    setEditTitle(false);
    setEditDetails(false);
    setEditDescription(false);
    setEditOutline(false);
  };

  const {
    state: topicLeaveState,
    requestLeave: requestTopicLeave,
    saveAndLeave: saveTopicAndLeave,
    discardAndLeave: discardTopicAndLeave,
    continueEditing: continueTopicEditing,
  } = useTopicDetailLeaveGuard({
    isDirty: isCurrentDraftDirty,
    save: performTopicManualSave,
    discard: handleCancel,
  });

  const pendingRouteStayRef = useRef<(() => void) | null>(null);
  const handleRouteNavigationAttempt = useCallback((attempt: RouteNavigationAttempt) => {
    const { proceed, stay } = attempt;
    if (statusUpdating || pendingTopicStatusWrite || statusRecoveryReadyScope !== topicStatusRecoveryScope || hasPendingAuditRecovery) {
      setPendingStatusLeaveAttempt({ proceed, stay, kind: hasPendingAuditRecovery ? 'audit' : 'status' });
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
    void requestTopicLeave(continueOnce)
      .then((result) => {
        if (result.decision === 'proceeded') continueOnce();
      })
      .catch(stay);
  }, [hasPendingAuditRecovery, pendingTopicStatusWrite, requestTopicLeave, statusRecoveryReadyScope, statusUpdating, topicStatusRecoveryScope]);
  useRouteNavigationGuard(
    Boolean(topic && !loading && (isTopicDirty || isAggregateSaving || isCurrentDraftDirty()
      || statusUpdating || pendingTopicStatusWrite || statusRecoveryReadyScope !== topicStatusRecoveryScope
      || hasPendingAuditRecovery)),
    handleRouteNavigationAttempt,
  );

  useEffect(() => {
    const hasPendingStatusRecovery = statusUpdating || pendingTopicStatusWrite !== null
      || statusRecoveryReadyScope !== topicStatusRecoveryScope;
    const hasUnsavedTopicChanges = Boolean(topic && !loading && (
      isTopicDirty || isAggregateSaving || isCurrentDraftDirty()
    ));
    if (!hasPendingStatusRecovery && !hasPendingAuditRecovery && !hasUnsavedTopicChanges) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasPendingAuditRecovery, isAggregateSaving, isCurrentDraftDirty, isTopicDirty, loading, pendingTopicStatusWrite, statusRecoveryReadyScope, statusUpdating, topic, topicStatusRecoveryScope]);

  const leaveWithPendingStatusRecovery = useCallback(() => {
    const attempt = pendingStatusLeaveAttempt;
    setPendingStatusLeaveAttempt(null);
    if (!attempt) return;
    let continued = false;
    const continueOnce = () => {
      if (continued) return;
      continued = true;
      pendingRouteStayRef.current = null;
      attempt.proceed();
    };
    pendingRouteStayRef.current = attempt.stay;
    void requestTopicLeave(continueOnce)
      .then((result) => {
        if (result.decision === 'proceeded') continueOnce();
      })
      .catch(attempt.stay);
  }, [pendingStatusLeaveAttempt, requestTopicLeave]);

  const handleContinueTopicEditing = useCallback(() => {
    continueTopicEditing();
    pendingRouteStayRef.current?.();
    pendingRouteStayRef.current = null;
  }, [continueTopicEditing]);

  const handleReturnToTopics = useCallback(() => {
    navigate('/topics');
  }, [navigate]);

  const statusColors: Record<string, string> = {
    pending: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
    approved: 'bg-studio-success-soft text-studio-success-contrast border-studio-border-soft',
    rejected: 'bg-studio-coral-soft text-studio-coral-contrast border-studio-border-soft',
    production: 'bg-studio-primary-soft text-studio-primary-contrast border-studio-border-soft',
    shooting: 'bg-studio-violet-soft text-studio-violet-contrast border-studio-border-soft',
    publishing: 'bg-studio-cyan-soft text-studio-cyan-contrast border-studio-border-soft',
    completed: 'bg-studio-surface-soft text-studio-text-secondary border-studio-border-soft',
  };

  const statusText: Record<string, string> = {
    pending: '待审核',
    approved: '已通过',
    rejected: '已驳回',
    production: '创作中',
    shooting: '成片制作',
    publishing: '发布中',
    completed: '已完成',
  };

  const canStartProduction = !requestedOutlineVersion && hasPermission('production:update');
  const canManageTopicResources = !requestedOutlineVersion && canEditTopicPermission && hasPermission('resource:view');
  const {
    repairingStageRecord,
    repairVerificationPending,
    verifyStageRecordRepair,
    handleRepairStageRecord,
  } = useTopicStageRecordRepair({
    id,
    currentUserId,
    currentTopicIdRef,
    topic,
    canEditTopic,
    topicSaveRecoveryModeRef,
    setTopicSaveRecoveryNotice,
    setTopic,
  });
  const topicDetailManualAdapter = useMemo(() => createTopicDetailManualAdapter({
    documentId: `topic:${topic?.id ?? id ?? 'unbound'}`,
    initialContent: baselineDraftRef.current?.outline || '',
    readonly: !canEditTopic || !editOutline || topicSaveRecoveryMode !== 'none',
    persist: persistTopicManualBridge,
  }), [canEditTopic, editOutline, id, persistTopicManualBridge, topic?.id, topicSaveRecoveryMode]);
  const isOverdue = Boolean(topic?.deadline && topic.deadline.slice(0, 10) < dateKeyBjt() && topic.status !== 'completed' && topic.status !== 'rejected');

  const beginEditingTopic = () => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不能开始新的编辑。');
      return;
    }
    if (!permissionsLoading && !canEditTopic) {
      appStore.addNotification({
        title: '暂不可编辑',
        message: '当前账号仅可查看此选题，如需修改请联系负责人。',
        type: 'warning',
      });
      return;
    }

    setEditTitle(true);
    setEditDetails(true);
    setEditDescription(true);
    setEditOutline(true);
  };

  if (loading || (topic && topic.id !== Number(id))) {
    return <LoadingState type="inline" text="正在加载选题详情…" className="flex h-64 w-full justify-center" />;
  }

  if (!topic) {
    if (topicLoadFailure === 'forbidden') {
      return (
        <section role="alert" className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-card border border-studio-border-soft bg-studio-surface p-6 text-center">
          <p className="text-base font-semibold text-studio-text-primary">你没有权限查看此选题</p>
          <p className="text-sm text-studio-text-secondary">当前账号无法访问这条记录。你可以返回选题列表查看自己有权限的内容，或联系负责人确认分工。</p>
          <div className="flex flex-wrap justify-center gap-2">
            <ActionButton type="button" variant="primary" className="min-h-11" onClick={reloadTopicDetail}>重新检查访问权限</ActionButton>
            <ActionButton type="button" variant="secondary" className="min-h-11" onClick={() => navigate('/topics')}>返回选题列表</ActionButton>
          </div>
        </section>
      );
    }

    if (topicLoadFailure === 'not-found') {
      return (
        <section role="status" className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-card border border-studio-border-soft bg-studio-surface p-6 text-center">
          <p className="text-base font-semibold text-studio-text-primary">选题不存在或已不可见</p>
          <p className="text-sm text-studio-text-secondary">请返回选题列表确认当前可访问的内容。</p>
          <ActionButton type="button" variant="secondary" className="min-h-11" onClick={() => navigate('/topics')}>返回选题列表</ActionButton>
        </section>
      );
    }

    if (topicLoadFailure === 'unavailable') {
      return (
        <section role="alert" className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-card border border-studio-coral/30 bg-studio-coral/10 p-6 text-center">
          <p className="text-base font-semibold text-studio-coral-contrast">选题详情暂时无法读取</p>
          <p className="text-sm text-studio-text-secondary">当前无法确认该选题是否存在；读取失败不代表选题已删除。你可以重新加载，或返回列表稍后再试。</p>
          <div className="flex flex-wrap justify-center gap-2">
            <ActionButton type="button" variant="primary" className="min-h-11" onClick={reloadTopicDetail}>重新加载选题详情</ActionButton>
            <ActionButton type="button" variant="secondary" className="min-h-11" onClick={() => navigate('/topics')}>返回选题列表</ActionButton>
          </div>
        </section>
      );
    }

    return <p role="status" className="py-8 text-center text-studio-text-secondary">正在读取选题详情…</p>;
  }

  const isEditing = editTitle || editDetails || editDescription || editOutline;
  const topicEditBlockedNotice = !isEditing || canEditTopic
    ? null
    : permissionsLoading
      ? '正在重新确认编辑权限。确认前保存已暂停，当前草稿会保留。'
      : permissionsError
        ? '暂时无法确认当前编辑权限；保存已锁定，当前草稿会保留。请重新连接后再试，或联系管理员。'
        : '编辑权限已被收回；当前草稿已保留，编辑和保存已锁定。请先复制要保留的内容，再取消编辑或联系管理员恢复权限。';
  const canPersistTopicDraft = canSaveTopicDetailDraft(
    topicEditorBranch,
    editOutline,
    hasTopicManualRuntimeHandle,
  );
  // Only readonly varies while this page is active. The renderer mode was
  // captured after Topic load, which prevents a dirty draft from hot-switching.
  const activeTopicEditorBranch: TopicDetailEditorBranch = {
    ...topicEditorBranch,
    readonly: !canEditTopic || !editOutline || topicSaveRecoveryMode !== 'none',
  };
  const statusWriteLocked = pendingTopicStatusWrite !== null || statusRecoveryReadyScope !== topicStatusRecoveryScope;
  const auditRecoveryWritePending = pendingTopicAuditRecovery !== null || auditRecoveryReadyScope !== topicAuditRecoveryScope;
  const auditFieldsDisabled = auditSubmitting || auditNeedsVerification || verifyingAudit || auditRecoveryWritePending || !canAudit;
  const auditSubmitDisabled = auditSubmitting || auditNeedsVerification || verifyingAudit || !canAudit
    || auditRecoveryReadyScope !== topicAuditRecoveryScope
    || (pendingTopicAuditRecovery !== null && (pendingTopicAuditRecovery.kind !== 'write' || auditRecoveryOutcome !== 'retryable'));

  return (
    <div
      className="space-y-6"
      data-topic-dirty={isTopicDirty ? 'true' : 'false'}
      data-topic-manual-runtime={hasTopicManualRuntimeHandle ? 'ready' : 'unavailable'}
      data-topic-leave-state={topicLeaveState}
      data-topic-status-recovery={pendingTopicStatusWrite?.kind ?? 'none'}
      data-topic-editor-mode={topicEditorBranch.topicEditorMode}
    >
      <div className="flex items-center gap-4">
        <button
          onClick={handleReturnToTopics}
          className="flex items-center gap-2 text-studio-text-secondary transition-colors hover:text-studio-text-primary"
        >
          <ChevronLeft className="w-5 h-5" />
          返回列表
        </button>
      </div>

      <div className={`${styles.bgSecondary} rounded-xl p-6 ${styles.border}`}>
        <div className="flex items-start justify-between mb-6">
          <div>
            <div className="flex items-center gap-3 mb-2">
              {editTitle ? (
                <>
                  <label htmlFor="topic-title" className="sr-only">选题标题</label>
                  <input
                    id="topic-title"
                    name="topic-title"
                    type="text"
                    value={title}
                    readOnly={topicSaveRecoveryMode !== 'none' || !canEditTopic}
                    onChange={(e) => changeTitle(e.target.value)}
                    className={`text-2xl font-bold ${styles.textPrimary} ${styles.bgInput} border border-studio-primary rounded-lg px-3 py-1 focus:outline-none focus:ring-2 focus:ring-studio-primary w-96`}
                    autoFocus
                  />
                </>
              ) : (
                <PageHeading
                  className={`text-2xl font-bold ${styles.textPrimary} cursor-pointer hover:text-studio-primary transition-colors`}
                  onClick={() => {
                    if (canEditTopic && topicSaveRecoveryMode === 'none') setEditTitle(true);
                  }}
                >
                  {title}
                </PageHeading>
              )}
              {isOverdue && (
                <span className="flex items-center gap-1 rounded-full border border-studio-coral/30 bg-studio-coral/15 px-2 py-1 text-xs text-studio-coral-contrast">
                  <AlertTriangle className="w-3 h-3" />
                  已逾期
                </span>
              )}
            </div>
            <span className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm border ${statusColors[topic.status]}`}>
              {topic.status === 'pending' && <Clock className="w-4 h-4" />}
              {topic.status === 'approved' && <CheckCircle className="w-4 h-4" />}
              {topic.status === 'rejected' && <XCircle className="w-4 h-4" />}
              {statusText[topic.status]}
            </span>
          </div>
        </div>

        <TopicMetadataCards
          topic={topic}
          users={users}
          assigneeId={details.assignee_id}
          deadline={details.deadline}
          platform={details.platform}
          editDetails={editDetails}
          canEditTopic={canEditTopic}
          saveRecoveryActive={topicSaveRecoveryMode !== 'none'}
          isOverdue={isOverdue}
          userDirectoryLoadState={userDirectoryLoadState}
          userDirectoryFeedback={userDirectoryFeedback}
          showUserDirectoryFeedback={!showAuditModal}
          onAssigneeChange={(assigneeId) => changeDetails({ ...details, assignee_id: assigneeId })}
          onDeadlineChange={(deadline) => changeDetails({ ...details, deadline })}
          onPlatformChange={(platform) => changeDetails({ ...details, platform })}
          onStartEditing={() => setEditDetails(true)}
        />

        <TopicDescriptionFields
          projectBackground={parsedFields.projectBackground}
          targetAudience={parsedFields.targetAudience}
          editDescription={editDescription}
          canEditDescription={canEditTopic && topicSaveRecoveryMode === 'none' && isEditing}
          saveRecoveryActive={topicSaveRecoveryMode !== 'none'}
          onProjectBackgroundChange={(value) => changeParsedFields({ ...parsedFields, projectBackground: value })}
          onTargetAudienceChange={(value) => changeParsedFields({ ...parsedFields, targetAudience: value })}
          onStartEditing={() => setEditDescription(true)}
        />

        <TopicDetailOutlineSection
          topicId={topic.id}
          styles={styles}
          scriptContent={scriptContent}
          editOutline={editOutline}
          isEditing={isEditing}
          canEditTopic={canEditTopic}
          saveRecoveryActive={topicSaveRecoveryMode !== 'none'}
          editorBranch={activeTopicEditorBranch}
          usesRuntimeManualSave={topicEditorBranch.usesRuntimeManualSave}
          hasManualRuntimeHandle={hasTopicManualRuntimeHandle}
          manualAdapter={topicDetailManualAdapter}
          onOutlineChange={changeOutline}
          onRuntimeHandleChange={handleTopicRuntimeHandleChange}
          onStartEditing={() => setEditOutline(true)}
          versions={outlineVersions}
          versionsLoadState={outlineVersionsLoadState}
          requestedVersion={requestedOutlineVersion}
          createVersionDisabled={isAggregateSaving || topicSaveRecoveryMode !== 'none' || !canPersistTopicDraft}
          onCreateVersion={(kind) => void handleCreateOutlineVersion(kind)}
          onReloadVersions={() => void reloadOutlineVersions(topic)}
          requestedVersionCardRef={setRequestedOutlineCardRef}
        />

        <TopicDetailSaveSection
          isEditing={isEditing}
          isAggregateSaving={isAggregateSaving}
          saveDisabled={isAggregateSaving || topicSaveRecoveryMode !== 'none' || !canPersistTopicDraft || !canEditTopic}
          cancelDisabled={topicSaveRecoveryMode !== 'none'}
          permissionWriteBlockedNotice={topicEditBlockedNotice}
          cancelClassName={`px-4 py-2 ${styles.bgTertiary} ${styles.hoverBg} ${styles.textPrimary} rounded-lg transition-colors flex items-center gap-2`}
          onSave={handleSave}
          onCancel={handleCancel}
          feedback={topicSaveFeedback}
          recoveryMode={topicSaveRecoveryMode}
          recovery={topicSaveRecoveryRef.current}
          verifying={verifyingTopicSave}
          recoveryNotice={topicSaveRecoveryNotice}
          onVerify={() => void verifyTopicDetailSave()}
          onRetry={() => void retryTopicDetailSaveExplicitly()}
          onAdoptServer={adoptServerTopicSaveConflict}
          onKeepLocal={continueWithLocalTopicSaveConflict}
          onReadAgain={() => void adoptServerForUnreadableTopicRecovery()}
        />
        <DeferredContent fallback={<LoadingState type="section" text="正在准备关联资料…" className="min-h-32" />}>
          <Suspense fallback={<LoadingState type="section" text="正在加载关联资料…" className="min-h-32" />}>
            <TopicResourcesPanel topicId={topic.id} canManage={canEditTopic && canManageTopicResources && topicSaveRecoveryMode === 'none'} />
          </Suspense>
        </DeferredContent>
        <DeferredContent fallback={<LoadingState type="section" text="正在准备内容维度…" className="min-h-32" />}>
          <Suspense fallback={<LoadingState type="section" text="正在加载内容维度…" className="min-h-32" />}>
            <TopicAssetDimensionsPanel key={topic.id} topicId={topic.id} canManage={canEditTopic && topicSaveRecoveryMode === 'none'} />
          </Suspense>
        </DeferredContent>

        <TopicWorkflowActions
          topic={topic}
          canStartProduction={canStartProduction}
          canAudit={canAudit}
          canEditTopic={canEditTopic}
          isEditing={isEditing}
          permissionsLoading={permissionsLoading}
          saveRecoveryActive={topicSaveRecoveryMode !== 'none'}
          handoffRecoveryLoaded={handoffRecoveryLoaded}
          handoffRecovery={handoffRecovery}
          startingProduction={startingProduction}
          repairingStageRecord={repairingStageRecord}
          repairVerificationPending={repairVerificationPending}
          statusUpdating={statusUpdating}
          statusWriteLocked={statusWriteLocked}
          verifyingTopicStatus={verifyingTopicStatus}
          pendingTopicStatusWrite={pendingTopicStatusWrite}
          statusVerificationNotice={statusVerificationNotice}
          onVerifyStageRecord={() => { if (currentUserId) void verifyStageRecordRepair(topic.id, currentUserId); }}
          onRepairStageRecord={() => void handleRepairStageRecord()}
          onVerifyProduction={() => void handleStartProduction('verify')}
          onRetryProduction={() => void handleStartProduction('retry')}
          onStartProduction={() => void handleStartProduction()}
          onAudit={openAuditModal}
          onBeginEditing={beginEditingTopic}
          onAdvanceStatus={(status) => { void handleUpdateStatus(status); }}
          onVerifyStatus={() => void verifyPendingTopicStatusWrite()}
        />
      </div>

      <div className={`${styles.bgSecondary} rounded-xl p-6 ${styles.border}`}>
        <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4`}>历史记录</h2>
        {topic.history && topic.history.length > 0 ? (
          <div className="space-y-3">
            {topic.history.map((record) => (
              <div key={record.id} className={`${styles.bgTertiary} rounded-lg p-4`}>
                <div className="flex items-center justify-between mb-2">
                  <span className={`${styles.textPrimary} font-medium`}>{record.operator_name}</span>
                  <span className={`${styles.textSecondary} text-sm`}>{formatBeijingTime(record.created_at)}</span>
                </div>
                <p className={`${styles.textPrimary}`}>{record.comment}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className={`${styles.textSecondary} text-center py-8`}>暂无历史记录</p>
        )}
      </div>

      <TopicAuditDialogs
        showAuditModal={showAuditModal}
        auditOverlayRef={auditOverlayRef}
        auditSubmitting={auditSubmitting}
        verifyingAudit={verifyingAudit}
        auditNeedsVerification={auditNeedsVerification}
        auditVerificationNotice={auditVerificationNotice}
        verifyAuditStatus={verifyAuditStatus}
        auditData={auditData}
        setAuditData={setAuditData}
        auditFieldsDisabled={auditFieldsDisabled}
        auditSubmitDisabled={auditSubmitDisabled}
        userDirectoryLoadState={userDirectoryLoadState}
        users={users}
        userDirectoryFeedback={userDirectoryFeedback}
        styles={styles}
        closeAuditModal={closeAuditModal}
        handleAudit={handleAudit}
        pendingTopicAuditRecovery={pendingTopicAuditRecovery}
        auditRecoveryOutcome={auditRecoveryOutcome}
        showAuditRetryConfirm={showAuditRetryConfirm}
        setShowAuditRetryConfirm={setShowAuditRetryConfirm}
        canAudit={canAudit}
        confirmAuditRetry={confirmAuditRetry}
      />

      {topicLeaveState === 'dirty' || topicLeaveState === 'saving' || topicLeaveState === 'failed' ? (
        <Suspense fallback={<LoadingState type="inline" text="正在打开未保存提示…" className="sr-only" />}>
        <BaseModal
          open={topicLeaveState === 'dirty' || topicLeaveState === 'saving' || topicLeaveState === 'failed'}
          onClose={handleContinueTopicEditing}
          title={topicLeaveState === 'failed' ? '保存失败，无法离开' : '存在未保存的修改'}
          description={topicLeaveState === 'failed'
            ? topicSaveRecoveryMode !== 'none'
              ? '上次保存结果尚未处理；请留在此页面完成只读核实或明确处理本地草稿。'
              : '保存未完成。您可以重试保存，放弃本次修改后离开，或继续编辑。'
            : topicSaveRecoveryMode !== 'none'
              ? '上次保存结果尚未处理；请先完成只读核实或明确处理本地草稿。'
              : '离开前请选择保存当前选题修改，或明确放弃本次修改。'}
          size="sm"
          closeOnOverlayClick={topicLeaveState !== 'saving'}
          closeOnEscape={topicLeaveState !== 'saving'}
          footer={
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={handleContinueTopicEditing}
                disabled={topicLeaveState === 'saving'}
                className={`rounded-xl px-4 py-2.5 text-sm disabled:opacity-60 ${styles.buttonSecondary}`}
              >
                继续编辑
              </button>
              <button
                type="button"
                onClick={() => { void discardTopicAndLeave(); }}
                disabled={topicLeaveState === 'saving' || topicSaveRecoveryMode !== 'none'}
                className="xmt-btn xmt-btn-danger rounded-xl disabled:opacity-60"
              >
                放弃离开
              </button>
              <button
                type="button"
                onClick={() => { void saveTopicAndLeave(); }}
                disabled={topicLeaveState === 'saving' || topicSaveRecoveryMode !== 'none'}
                className="xmt-btn xmt-btn-primary rounded-xl disabled:opacity-60"
              >
                {topicLeaveState === 'saving' ? '正在保存…' : '保存并离开'}
              </button>
            </div>
          }
        >
          <p className={`text-sm leading-6 ${styles.textSecondary}`}>
            系统检测到当前选题还有未保存的修改。保存完成后会自动前往你刚才选择的页面。
          </p>
        </BaseModal>
        </Suspense>
      ) : null}

      {pendingStatusLeaveAttempt !== null ? (
        <Suspense fallback={<LoadingState type="inline" text="正在打开确认窗口…" className="sr-only" />}>
        <ConfirmModal
          open={pendingStatusLeaveAttempt !== null}
          title={pendingStatusLeaveAttempt?.kind === 'audit' ? '审核结果尚未核实' : '阶段更新结果尚未核实'}
          description={pendingStatusLeaveAttempt?.kind === 'audit'
            ? '离开后，系统会保留本次审核结果、审核意见和恢复记录。重新打开此选题时会先只读读取服务器状态，不会自动重发审核。'
            : '离开后，系统会保留本次阶段核实记录。重新打开此选题时会先只读读取服务器状态，不会自动重发阶段更新。'}
          confirmText="离开并保留核实记录"
          cancelText={pendingStatusLeaveAttempt?.kind === 'audit' ? '留在本页核实审核' : '留在本页核实'}
          variant="warning"
          onCancel={() => {
            pendingStatusLeaveAttempt?.stay();
            setPendingStatusLeaveAttempt(null);
          }}
          onConfirm={leaveWithPendingStatusRecovery}
        />
        </Suspense>
      ) : null}
    </div>
  );
}
