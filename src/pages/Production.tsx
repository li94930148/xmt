import { useState, useEffect, useRef } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppStore, useAuthStore } from '../store';
import type { Topic } from '../types';
import { Plus } from 'lucide-react';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { usePermission } from '../hooks/usePermission';
import ProductionFormModal from './production/ProductionFormModal';
import ProductionListTable from './production/ProductionListTable';
import ProductionListControls from './production/ProductionListControls';
import ProductionListRecoveryNotices from './production/ProductionListRecoveryNotices';
import useProductionListData from './production/useProductionListData';
import useProductionListMutations from './production/useProductionListMutations';

const useAutoResizeTextarea = (value: string, minHeight = 100, maxHeight = 300) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const resize = () => {
      textarea.style.height = 'auto';
      const computedStyle = window.getComputedStyle(textarea);
      const paddingTop = parseInt(computedStyle.paddingTop) || 0;
      const paddingBottom = parseInt(computedStyle.paddingBottom) || 0;
      const scrollHeight = textarea.scrollHeight;
      const newHeight = Math.min(Math.max(scrollHeight + paddingTop + paddingBottom, minHeight), maxHeight);
      textarea.style.height = `${newHeight}px`;
    };

    resize();

    const observer = new MutationObserver(resize);
    if (textarea.parentNode) {
      observer.observe(textarea.parentNode, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    return () => observer.disconnect();
  }, [value, minHeight, maxHeight]);

  return textareaRef;
};

export default function Production() {
  const authUserId = useAuthStore((store) => store.user?.id);
  const authUserName = useAuthStore((store) => store.user?.name);
  const {
    productions,
    setProductions,
    loading,
    listError,
    page,
    setPage,
    total,
    totalPages,
    retryProductionList,
    refreshAfterConfirmedWrite,
    stepPage,
  } = useProductionListData();
  const [topics, setTopics] = useState<Topic[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const mutations = useProductionListMutations({
    authUserId, authUserName, topics, page, setPage, setProductions, refreshAfterConfirmedWrite, retryProductionList,
  });
  const {
    savingRecord, showCreateModal, setShowCreateModal, showEditModal, formData, setFormData,
    editingProduction,
    pendingCreateVerification, pendingUpdateVerification, createVerificationLoading, updateVerificationLockRef,
    updateVerificationNotice, createWritesLocked, closeCreateModal, closeEditModal, handleCreate, handleEdit, handleUpdate,
    submitPendingProductionCreate, verifyPendingProductionCreate, verifyPendingProductionUpdate,
    resolveChangedProductionUpdate, acknowledgeMissingProductionUpdate,
  } = mutations;
  const createTextareaRef = useAutoResizeTextarea(formData.content, 100, 300);
  const editTextareaRef = useAutoResizeTextarea(formData.content, 100, 300);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const addNotification = useAppStore((store) => store.addNotification);
  const { hasPermission, loading: permissionsLoading } = usePermission();
  const styles = useThemeStyles();
  useEffect(() => {
    if (permissionsLoading || searchParams.get('action') !== 'write') return;
    // A browser Back can land on the previous route before this passive effect
    // runs. Never let stale action-query cleanup replace that newer route.
    const currentSearchParams = new URLSearchParams(window.location.search);
    if (window.location.pathname !== '/production'
      || currentSearchParams.get('action') !== 'write'
      || currentSearchParams.toString() !== searchParams.toString()) return;
    const canWrite = hasPermission('production:update');
    const nextSearchParams = new URLSearchParams(searchParams);
    nextSearchParams.delete('action');
    setSearchParams(nextSearchParams, { replace: true });
    if (canWrite && !createWritesLocked) {
      setFormData({ topic_id: '', version: '', content: '', status: 'draft' });
      setShowCreateModal(true);
    }
  }, [createWritesLocked, hasPermission, permissionsLoading, searchParams, setFormData, setSearchParams, setShowCreateModal]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <PageHeading className={`text-2xl font-bold tracking-tight ${styles.textPrimary}`}>创作管理</PageHeading>
          <p className={`${styles.textSecondary} mt-1 text-sm`}>管理创作内容的版本和审核</p>
        </div>
        <button
          onClick={() => { if (!createWritesLocked) setShowCreateModal(true); }}
          disabled={loading || createWritesLocked}
          className={`flex items-center gap-2 px-5 py-2.5 ${styles.buttonPrimary} rounded-xl transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50`}
        >
          <Plus className="w-4 h-4" />
          <span className="font-medium text-sm">添加创作</span>
        </button>
      </div>

      <ProductionListRecoveryNotices
        authUserId={authUserId}
        pendingCreateVerification={pendingCreateVerification}
        pendingUpdateVerification={pendingUpdateVerification}
        savingRecord={savingRecord}
        createVerificationLoading={createVerificationLoading}
        updateVerificationLocked={updateVerificationLockRef.current}
        updateVerificationNotice={updateVerificationNotice}
        onSubmitPendingCreate={submitPendingProductionCreate}
        onVerifyPendingCreate={verifyPendingProductionCreate}
        onVerifyPendingUpdate={verifyPendingProductionUpdate}
        onResolveChangedUpdate={resolveChangedProductionUpdate}
        onAcknowledgeMissingUpdate={acknowledgeMissingProductionUpdate}
      />

      <ProductionListControls
        searchTerm={searchTerm}
        listError={listError}
        onSearchTermChange={setSearchTerm}
        onRetryList={retryProductionList}
      />

      <ProductionListTable
        productions={productions}
        total={total}
        page={page}
        totalPages={totalPages}
        searchTerm={searchTerm}
        loading={loading}
        listError={listError}
        writesLocked={createWritesLocked}
        onPageStep={(direction) => stepPage(direction, totalPages)}
        onOpen={(productionId) => navigate(`/production/${productionId}`)}
        onEdit={handleEdit}
      />

      {showCreateModal ? (
        <ProductionFormModal
          mode="create"
          open={showCreateModal}
          formData={formData}
          topics={topics}
          selectedTopic={topics.find((topic) => Number(topic.id) === Number(formData.topic_id)) ?? null}
          saving={savingRecord}
          locked={createWritesLocked}
          textareaRef={createTextareaRef}
          onClose={closeCreateModal}
          onSubmit={handleCreate}
          onFieldChange={(field, value) => setFormData((current) => ({ ...current, [field]: value }))}
          onTopicSelected={(topic) => setTopics((current) => [topic, ...current.filter((item) => Number(item.id) !== Number(topic.id))])}
        />
      ) : null}
      {showEditModal ? (
        <ProductionFormModal
          mode="edit"
          open={showEditModal}
          formData={formData}
          topics={topics}
          selectedTopic={topics.find((topic) => Number(topic.id) === Number(formData.topic_id))
            ?? (editingProduction ? { id: editingProduction.topic_id, title: editingProduction.topic_title || '当前选题' } : null)}
          saving={savingRecord}
          locked={createWritesLocked}
          textareaRef={editTextareaRef}
          onClose={closeEditModal}
          onSubmit={handleUpdate}
          onFieldChange={(field, value) => setFormData((current) => ({ ...current, [field]: value }))}
          onTopicSelected={(topic) => setTopics((current) => [topic, ...current.filter((item) => Number(item.id) !== Number(topic.id))])}
        />
      ) : null}
    </div>
  );
}
