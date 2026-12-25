import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle,
  FileText,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  getPublishing,
} from '../api';
import type { PublishingSummary } from '../api/workflow';
import LoadingState from '../components/common/LoadingState';
import ActionButton from '../components/studio/ActionButton';
import MetricCard from '../components/studio/MetricCard';
import PageHeader from '../components/studio/PageHeader';
import PageShell from '../components/studio/PageShell';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { useAppStore, useAuthStore } from '../store';
import { Publishing as PublishingType } from '../types';
import { usePermission } from '../hooks/usePermission';

import {
  initialFormData,
  formMetricValue,
  publishingFormDataFromRecord,
} from './publishing/presentation';
import type {
  PendingPublishingCreateVerification,
  PublishingEditValues,
  PublishingEditPayload,
} from './publishing/recovery';

import PublishingList from './publishing/PublishingList';
import PublishingRecoveryAlerts from './publishing/PublishingRecoveryAlerts';
import { usePublishingDeleteRecovery } from './publishing/usePublishingDeleteRecovery';
import { usePublishingCreateRecovery } from './publishing/usePublishingCreateRecovery';
import { usePublishingUpdateRecovery } from './publishing/usePublishingUpdateRecovery';
import { usePublishingDouyinLink } from './publishing/usePublishingDouyinLink';

const ConfirmModal = lazy(() => import('../components/common/ConfirmModal'));
const PublishingFormDialog = lazy(() => import('./publishing/PublishingFormDialog'));
const PublishingDouyinLinkDialog = lazy(() => import('./publishing/PublishingDouyinLinkDialog'));

export default function Publishing() {
  const authUserId = useAuthStore((state) => state.user?.id);
  const [publishings, setPublishings] = useState<PublishingType[]>([]);
  const [searchTerm, setSearchTermState] = useState('');
  const searchQueryRef = useRef('');
  const searchInputRef = useRef('');
  const searchPendingRef = useRef(false);
  const listRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingPublishing, setEditingPublishing] = useState<PublishingType | null>(null);
  const [formData, setFormData] = useState(initialFormData);
  const [savingPublishing, setSavingPublishing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  // 页大小以服务端返回为准，避免前端写死与后端默认值脱节
  const [pageSize, setPageSize] = useState(50);
  const [summary, setSummary] = useState<PublishingSummary>({ today: 0, pending: 0, published: 0, failed: 0 });
  const mutationLockRef = useRef(false);
  const publishingWritesLockedRef = useRef(true);

  const navigate = useNavigate();
  const addNotification = useAppStore((state) => state.addNotification);
  const { hasAllPermissions, loading: permissionsLoading } = usePermission();
  const canManageDouyinLinks = !permissionsLoading
    && hasAllPermissions(['workflow:publishing', 'creator:data:view']);
  const fetchData = useCallback(async (requestedPage = 1, search = searchQueryRef.current): Promise<boolean> => {
    const requestId = ++listRequestRef.current;
    setLoading(true);
    setListError(null);
    try {
      let result = await getPublishing({ page: requestedPage, list_query: search });
      if (requestId !== listRequestRef.current) return false;
      // 删除末页最后一条后当前页会越界变空，回退到上一页避免出现空白列表
      if (result.data.length === 0 && result.page > 1) {
        result = await getPublishing({ page: result.page - 1, list_query: search });
        if (requestId !== listRequestRef.current) return false;
      }
      setPublishings(result.data);
      setPage(result.page);
      setTotal(result.total);
      setPageSize(result.limit || 50);
      setSummary(result.summary);
      return true;
    } catch (error) {
      if (requestId === listRequestRef.current) setListError(getUserFacingErrorMessage(error, '暂时无法读取发布列表，请稍后重试。'));
      return false;
    } finally {
      if (requestId === listRequestRef.current) setLoading(false);
    }
  }, []);

  const setSearchTerm = useCallback((value: string) => {
    const bounded = value.slice(0, 200);
    if (bounded === searchInputRef.current) return;
    searchInputRef.current = bounded;
    searchQueryRef.current = bounded.trim();
    searchPendingRef.current = true;
    listRequestRef.current += 1;
    setLoading(true);
    setSearchTermState(bounded);
  }, []);

  useEffect(() => {
    if (!searchPendingRef.current) return;
    const timer = window.setTimeout(() => {
      searchPendingRef.current = false;
      void fetchData(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [fetchData, searchTerm]);

  const refreshAfterConfirmedMutation = useCallback(async (requestedPage: number, confirmedAction: string) => {
    const refreshed = await fetchData(requestedPage);
    if (!refreshed) {
      setListError(`${confirmedAction}，但发布列表刷新失败；请重新加载列表确认，不要重复操作。`);
    }
    return refreshed;
  }, [fetchData]);

  const {
    createVerificationLoading,
    createVerificationLockRef,
    pendingCreateVerification,
    submitPendingPublishingCreate,
    verifyPendingPublishingCreate,
  } = usePublishingCreateRecovery({
    authUserId,
    mutationLockRef,
    setSavingPublishing,
    setShowCreateModal,
    setEditingPublishing,
    setFormData,
    refreshAfterConfirmedMutation,
  });
  const {
    pendingUpdateVerification,
    publishingEditConflict,
    reloadConflictedPublishing,
    reloadingConflictedPublishing,
    resetForm,
    submitPendingPublishingUpdate,
    updateVerificationNotice,
    verifyPendingPublishingUpdate,
  } = usePublishingUpdateRecovery({
    authUserId,
    mutationLockRef,
    createVerificationLockRef,
    setSavingPublishing,
    editingPublishing,
    setEditingPublishing,
    setShowCreateModal,
    setFormData,
    fetchData,
    refreshAfterConfirmedMutation,
  });

  const {
    closeDouyinLink,
    douyinLinkVerificationLoading,
    handleDouyinLink,
    handleLinkQueryChange,
    handleReconcileDouyin,
    linkCandidates,
    linkLoading,
    linkQuery,
    linkTarget,
    loadLinkCandidates,
    openDouyinLink,
    otherWritesLocked: douyinWritesLocked,
    pendingDouyinLinkVerification,
    savingDouyinLink,
    syncingDouyin,
    verifyPendingDouyinLink,
  } = usePublishingDouyinLink({
    authUserId,
    page,
    setPage,
    publishingWritesLockedRef,
    fetchData,
    refreshAfterConfirmedMutation,
  });

  const otherWritesLocked = Boolean(
    pendingCreateVerification || pendingUpdateVerification
    || douyinWritesLocked,
  );
  const {
    cancelDelete,
    deleteLoading,
    deleteRecoveryReadError,
    deleteTarget,
    deleteVerificationLoading,
    deleteVerificationNotice,
    handleDeleteConfirm,
    initialRequestedPage,
    pendingDeleteVerification,
    publishingWritesLocked,
    rereadDeleteRecovery,
    requestDelete,
    verifyDeleteStatus,
  } = usePublishingDeleteRecovery({
    authUserId,
    otherWritesLocked,
    page,
    publishings,
    setPage,
    setPublishings,
    setTotal,
    fetchData,
    refreshAfterConfirmedMutation,
  });
  publishingWritesLockedRef.current = publishingWritesLocked;

  useEffect(() => {
    void fetchData(initialRequestedPage);
  }, [fetchData, initialRequestedPage]);

  const handleCreate = async () => {
    if (publishingWritesLocked || mutationLockRef.current || publishingEditConflict) return;
    const manualMetricInputs = [formData.views, formData.likes, formData.shares, formData.comments];
    if (manualMetricInputs.some((value) => value.trim() !== '' && formMetricValue(value) === null)) {
      addNotification({ title: '数据无效', message: '手工补充指标必须是非负整数', type: 'error' });
      return;
    }
    const manualMetrics = {
      views: formMetricValue(formData.views),
      likes: formMetricValue(formData.likes),
      shares: formMetricValue(formData.shares),
      comments: formMetricValue(formData.comments),
    };

    if (editingPublishing) {
      if (authUserId === undefined) {
        addNotification({ title: '更新失败', message: '登录状态尚未确认，请刷新后重试', type: 'error' });
        return;
      }
      const usesDouyinData = editingPublishing.data_source === 'douyin';
      const original: PublishingEditValues = {
        platform: editingPublishing.publishing_platform ?? editingPublishing.platform,
        url: editingPublishing.url || '',
        status: editingPublishing.publishing_status ?? editingPublishing.status,
        publish_time: editingPublishing.publishing_publish_time ?? editingPublishing.publish_time ?? '',
        views: editingPublishing.manual_views ?? null,
        likes: editingPublishing.manual_likes ?? null,
        shares: editingPublishing.manual_shares ?? null,
        comments: editingPublishing.manual_comments ?? null,
      };
      const payload: PublishingEditPayload = {
        platform: usesDouyinData ? undefined : formData.platform,
        url: formData.url,
        status: usesDouyinData ? undefined : formData.status,
        publish_time: usesDouyinData ? undefined : formData.publish_time,
        ...manualMetrics,
        expected_baseline: original,
      };
      await submitPendingPublishingUpdate({
        id: editingPublishing.id,
        userId: authUserId,
        title: editingPublishing.topic_title || `#${editingPublishing.id}`,
        page,
        payload,
        original,
        originalRecord: editingPublishing,
        status: 'checking',
        readError: null,
      });
      return;
    }

    if (!formData.topic_id) {
      addNotification({ title: '创建失败', message: '请选择关联选题', type: 'error' });
      return;
    }
    if (authUserId === undefined) {
      addNotification({ title: '创建失败', message: '登录状态尚未确认，请刷新后重试', type: 'error' });
      return;
    }
    const pending: PendingPublishingCreateVerification = {
      clientRequestId: crypto.randomUUID(),
      userId: authUserId,
      page: 1,
      status: 'checking',
      readError: null,
      payload: {
        topic_id: Number.parseInt(formData.topic_id, 10),
        platform: formData.platform,
        url: formData.url,
        status: formData.status,
        publish_time: formData.publish_time,
        ...manualMetrics,
      },
    };
    await submitPendingPublishingCreate(pending);
  };

  const handleEdit = (publishing: PublishingType) => {
    if (publishingWritesLocked) return;
    resetForm();
    setEditingPublishing(publishing);
    setFormData(publishingFormDataFromRecord(publishing));
    setShowCreateModal(true);
  };

  return (
    <PageShell>
      <PageHeader
        title="发布管理"
        description="每条作品单独统计；抖音官方数据优先，手工补充只填缺项并标明来源。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManageDouyinLinks ? (
              <ActionButton type="button" onClick={() => void handleReconcileDouyin()} disabled={syncingDouyin || publishingWritesLocked}>
                <RefreshCw className={`h-4 w-4 ${syncingDouyin ? 'animate-spin' : ''}`} />
                {syncingDouyin ? '正在关联' : '刷新抖音关联'}
              </ActionButton>
            ) : null}
            <ActionButton
              type="button"
              variant="primary"
              disabled={publishingWritesLocked}
              onClick={() => {
                resetForm();
                setShowCreateModal(true);
              }}
            >
              <Plus className="h-4 w-4" />
              添加发布记录
            </ActionButton>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard title="今日待发布" value={summary.today} icon={Calendar} tone="cyan" />
        <MetricCard title="待确认" value={summary.pending} icon={FileText} tone="amber" />
        <MetricCard title="已发布" value={summary.published} icon={CheckCircle} tone="success" />
        <MetricCard title="发布异常" value={summary.failed} icon={AlertTriangle} tone="coral" />
      </div>

      <PublishingRecoveryAlerts
        authUserId={authUserId}
        listError={listError}
        loading={loading}
        page={page}
        fetchData={fetchData}
        pendingCreateVerification={pendingCreateVerification}
        savingPublishing={savingPublishing}
        createVerificationLoading={createVerificationLoading}
        submitPendingPublishingCreate={submitPendingPublishingCreate}
        verifyPendingPublishingCreate={verifyPendingPublishingCreate}
        pendingUpdateVerification={pendingUpdateVerification}
        verifyPendingPublishingUpdate={verifyPendingPublishingUpdate}
        deleteRecoveryReadError={deleteRecoveryReadError}
        rereadDeleteRecovery={rereadDeleteRecovery}
        pendingDeleteVerification={pendingDeleteVerification}
        deleteVerificationLoading={deleteVerificationLoading}
        verifyDeleteStatus={verifyDeleteStatus}
        pendingDouyinLinkVerification={pendingDouyinLinkVerification}
        douyinLinkVerificationLoading={douyinLinkVerificationLoading}
        verifyPendingDouyinLink={verifyPendingDouyinLink}
        deleteVerificationNotice={deleteVerificationNotice}
        updateVerificationNotice={updateVerificationNotice}
      />

      <PublishingList
        listError={listError}
        loading={loading}
        publishings={publishings}
        searchTerm={searchTerm}
        writesLocked={publishingWritesLocked}
        page={page}
        pageSize={pageSize}
        total={total}
        canManageDouyinLinks={canManageDouyinLinks}
        savingDouyinLink={savingDouyinLink}
        onSearchChange={setSearchTerm}
        onPageChange={(nextPage) => { void fetchData(nextPage); }}
        onAdd={() => { resetForm(); setShowCreateModal(true); }}
        onView={(publishing) => navigate(`/publishing/${publishing.id}`)}
        onOpenDouyinLink={openDouyinLink}
        onEdit={handleEdit}
        onRequestDelete={requestDelete}
      />

      {showCreateModal ? (
        <Suspense fallback={<LoadingState type="inline" text="正在打开发布记录窗口…" />}>
          <PublishingFormDialog
            open={showCreateModal}
            onCancel={() => {
              if (savingPublishing || pendingUpdateVerification) return;
              setShowCreateModal(false);
              resetForm();
            }}
            onSubmit={handleCreate}
            loading={savingPublishing || Boolean(pendingUpdateVerification) || reloadingConflictedPublishing}
            locked={publishingEditConflict}
            editingPublishing={editingPublishing}
            updateVerificationNotice={updateVerificationNotice}
            publishingEditConflict={publishingEditConflict}
            reloadingConflictedPublishing={reloadingConflictedPublishing}
            onDiscardDraft={() => {
              setShowCreateModal(false);
              resetForm();
            }}
            onReloadConflictedPublishing={() => { void reloadConflictedPublishing(); }}
            selectedTopic={editingPublishing ? { id: editingPublishing.topic_id, title: editingPublishing.topic_title || `选题 #${editingPublishing.topic_id}` } : null}
            onTopicSelected={() => undefined}
            formData={formData}
            setFormData={setFormData}
            savingPublishing={savingPublishing}
            publishingWritesLocked={publishingWritesLocked}
          />
        </Suspense>
      ) : null}

      {linkTarget ? (
        <Suspense fallback={<LoadingState type="inline" text="正在打开抖音关联窗口…" />}>
          <PublishingDouyinLinkDialog
            target={linkTarget}
            query={linkQuery}
            candidates={linkCandidates}
            loading={linkLoading}
            saving={savingDouyinLink}
            onClose={closeDouyinLink}
            onQueryChange={handleLinkQueryChange}
            onSearch={() => { if (linkTarget) void loadLinkCandidates(linkTarget, linkQuery); }}
            onLink={(workId) => { void handleDouyinLink(workId); }}
          />
        </Suspense>
      ) : null}

      {deleteTarget ? <Suspense fallback={<LoadingState type="inline" text="正在打开删除确认窗口…" />}><ConfirmModal
        open={Boolean(deleteTarget)}
        onCancel={cancelDelete}
        onConfirm={handleDeleteConfirm}
        loading={deleteLoading || deleteVerificationLoading}
        variant="danger"
        title="确认删除"
        confirmText="确认删除"
        cancelText="取消"
        description={
          deleteTarget
            ? `确定要删除“${deleteTarget.topic_title || '这条发布记录'}”吗？此操作不可撤销。`
            : ''
        }
      /></Suspense> : null}
    </PageShell>
  );
}
