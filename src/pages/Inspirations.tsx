import { useState, useEffect, useCallback, useRef, useId } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useNavigate } from 'react-router-dom';
import { useAppStore, useAuthStore } from '../store';
import type { Inspiration, InspirationComment } from '../api/inspirations';
import ConfirmModal from '../components/common/ConfirmModal';
import LoadingState from '../components/common/LoadingState';
import { InspirationCreationDialog, InspirationDetailDialog } from './InspirationDialogs';
import { InspirationCardGrid } from './InspirationCardGrid';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { useModalLifecycle } from '../components/common/useModalLifecycle';
import { usePermission } from '../hooks/usePermission';
import { useDebounce } from '../hooks/useDebounce';
import { useSocket } from '../hooks/useSocket';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import { showRealtimeToast } from '../components/RealtimeToast';
import SimilarTopicReview from '../components/topics/SimilarTopicReview';
import { normalizeTopicTitle, type SimilarTopic } from '../utils/topic-title-similarity';
import ActionButton from '../components/studio/ActionButton';
import {
  readAllInspirationPromotionRecoveries,
  type PendingInspirationPromotion,
} from './inspirationPromotionRecovery';
import {
  commentRecoveryKey,
  removeStoredCommentRequest,
  removeStoredInspirationVote,
  voteRecoveryKey,
  type PendingCommentRequest,
  type PendingInspirationCreate,
} from './inspirationRecoveryStorage';
import { useInspirationRecoveryReadbacks } from './inspirations/useInspirationRecoveryReadbacks';
import { INSPIRATION_PAGE_SIZE, useInspirationListData } from './inspirations/useInspirationListData';
import { useInspirationVoteRecoveryState } from './inspirations/useInspirationVoteRecoveryState';
import { useInspirationVoteWorkflow } from './inspirations/useInspirationVoteWorkflow';
import { useInspirationPromotionWorkflow } from './inspirations/useInspirationPromotionWorkflow';
import { useInspirationCommentWorkflow } from './inspirations/useInspirationCommentWorkflow';
import { useInspirationDeleteWorkflow } from './inspirations/useInspirationDeleteWorkflow';
import { useInspirationCreateWorkflow } from './inspirations/useInspirationCreateWorkflow';
import { useInspirationDetailWorkflow, type InspirationDetailData } from './inspirations/useInspirationDetailWorkflow';
import {
  Plus,
  Search,
  Lightbulb,
  Filter,
} from 'lucide-react';

const categories = [
  { value: '', label: '全部' },
  { value: '口播', label: '口播' },
  { value: '带货', label: '带货' },
  { value: '科普', label: '科普' },
  { value: '故事', label: '故事' },
  { value: '其他', label: '其他' },
];

type PendingCommentLeaveAttempt =
  | { kind: 'detail' }
  | { kind: 'route'; proceed: () => void; stay: () => void };

export default function Inspirations() {
  const userId = useAuthStore((state) => state.user?.id);
  return <InspirationPage key={userId ?? 'anonymous'} />;
}

function InspirationPage() {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingInspiration, setCreatingInspiration] = useState(false);
  const [createRecoveryPending, setCreateRecoveryPending] = useState(false);
  const [createRecoveryUncertain, setCreateRecoveryUncertain] = useState(false);
  const [createStorageError, setCreateStorageError] = useState<string | null>(null);
  const [createVerificationInFlight, setCreateVerificationInFlight] = useState(false);
  const [formData, setFormData] = useState({ title: '', description: '', category: '其他' });
  const [promotingIds, setPromotingIds] = useState<Set<number>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<number>>(new Set());
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [deleteVerificationIds, setDeleteVerificationIds] = useState<Set<number>>(new Set());
  const [deleteVerifyingIds, setDeleteVerifyingIds] = useState<Set<number>>(new Set());
  const [newItemIds, setNewItemIds] = useState<Set<number>>(new Set());
  const [recentCommentIds, setRecentCommentIds] = useState<Set<number>>(new Set());
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const createDialogRef = useRef<HTMLDivElement>(null);
  const createDialogTitleId = useId();
  const detailDialogRef = useRef<HTMLDivElement>(null);
  const detailDialogTitleId = useId();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<InspirationDetailData>(null);
  const [commentText, setCommentText] = useState('');
  const [commentSubmittingIds, setCommentSubmittingIds] = useState<Set<number>>(new Set());
  const [commentUncertainKeys, setCommentUncertainKeys] = useState<Set<string>>(new Set());
  const [commentRecoveryStorageWarningKeys, setCommentRecoveryStorageWarningKeys] = useState<Set<string>>(new Set());
  const [pendingCommentLeaveAttempt, setPendingCommentLeaveAttempt] = useState<PendingCommentLeaveAttempt | null>(null);
  const [commentVerifyingKeys, setCommentVerifyingKeys] = useState<Set<string>>(new Set());
  const [similarTopicReview, setSimilarTopicReview] = useState<{
    inspirationId: number;
    title: string;
    topics: SimilarTopic[];
    checkFailed: boolean;
  } | null>(null);
  const [promotionVerificationIds, setPromotionVerificationIds] = useState<Set<number>>(new Set());
  const [promotionRecoveryReady, setPromotionRecoveryReady] = useState(false);
  const [promotionRecoveryStorageBlocked, setPromotionRecoveryStorageBlocked] = useState(false);
  const addNotification = useAppStore((state) => state.addNotification);
  const navigate = useNavigate();
  const authStore = useAuthStore();
  const authUserId = authStore.user?.id;
  const voteRecoveryState = useInspirationVoteRecoveryState({ actorId: authUserId, addNotification });
  const {
    voteAnimatingIds,
    votePendingIds,
    voteVerificationIds,
    voteRetryIds,
    voteInFlightRef,
    voteUncertainRef,
    voteRequestsRef,
    setVoteVerificationIds,
    setVoteRetryIds,
    clearVoteRecovery,
  } = voteRecoveryState;
  const recoveryReadbacks = useInspirationRecoveryReadbacks();
  const styles = useThemeStyles();
  const { hasPermission } = usePermission();
  const canDeleteAnyInspiration = hasPermission('inspiration:delete');
  const canPromoteInspiration = hasPermission('inspiration:promote');
  const debouncedSearch = useDebounce(searchTerm, 400);
  const {
    inspirations,
    setInspirations,
    loading,
    listError,
    page,
    setPage,
    displayedPage,
    total,
    refreshListRef,
    fetchInspirations,
  } = useInspirationListData({ userId: authUserId, search: debouncedSearch, category: categoryFilter });
  const socket = useSocket();
  const newItemIdsRef = useRef(new Set<number>());
  const createInFlightRef = useRef(false);
  const createRequestRef = useRef<PendingInspirationCreate | null>(null);
  const deleteInFlightRef = useRef(new Set<number>());
  const deleteUncertainRef = useRef(new Set<number>());
  const deleteVerificationInFlightRef = useRef(new Set<number>());
  const deleteRealtimeConfirmedRef = useRef(new Set<number>());
  const promoteInFlightRef = useRef(new Set<number>());
  const promotionUncertainRef = useRef(new Set<number>());
  const promotionRequestsRef = useRef(new Map<number, PendingInspirationPromotion>());
  const promotionVerificationInFlightRef = useRef(new Set<number>());
  const commentInFlightRef = useRef(new Set<number>());
  const commentUncertainRef = useRef(new Set<string>());
  const commentVerificationInFlightRef = useRef(new Set<string>());
  const commentRequestByKeyRef = useRef(new Map<string, PendingCommentRequest>());
  const promotionReviewRef = useRef<number | null>(null);
  const selectedIdRef = useRef<number | null>(null);
  const detailRequestSequence = useRef(0);
  const reviewedPromotionTitles = useRef(new Set<string>());

  const activeCommentRecoveryKey = selectedId !== null && authStore.user
    ? commentRecoveryKey(authStore.user.id, selectedId)
    : null;
  const activeCommentUncertain = Boolean(activeCommentRecoveryKey && commentUncertainKeys.has(activeCommentRecoveryKey));
  const activeCommentRecoveryStorageWarning = Boolean(activeCommentRecoveryKey && commentRecoveryStorageWarningKeys.has(activeCommentRecoveryKey));
  const activeCommentVerifying = Boolean(activeCommentRecoveryKey && commentVerifyingKeys.has(activeCommentRecoveryKey));
  const hasLocalOnlyCommentDraft = Boolean(
    activeCommentRecoveryKey
      && activeCommentRecoveryStorageWarning
      && !activeCommentUncertain
      && commentText.trim(),
  );

  function finishConfirmedDelete(id: number) {
    deleteUncertainRef.current.delete(id);
    setDeleteVerificationIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setInspirations((prev) => prev.filter((item) => item.id !== id));
    void refreshListRef.current();
    if (authUserId !== undefined) {
      const requestKey = commentRecoveryKey(authUserId, id);
      commentUncertainRef.current.delete(requestKey);
      commentVerificationInFlightRef.current.delete(requestKey);
      commentRequestByKeyRef.current.delete(requestKey);
      removeStoredCommentRequest(authUserId, id);
      setCommentUncertainKeys((current) => {
        if (!current.has(requestKey)) return current;
        const next = new Set(current);
        next.delete(requestKey);
        return next;
      });
      setCommentVerifyingKeys((current) => {
        if (!current.has(requestKey)) return current;
        const next = new Set(current);
        next.delete(requestKey);
        return next;
      });
    }
    if (authUserId !== undefined) {
      const key = voteRecoveryKey(authUserId, id);
      const pending = voteRequestsRef.current.get(key);
      if (pending) clearVoteRecovery(pending);
      else removeStoredInspirationVote(authUserId, id);
      voteRequestsRef.current.delete(key);
      voteInFlightRef.current.delete(key);
      voteUncertainRef.current.delete(key);
    }
    setVoteVerificationIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setVoteRetryIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    promotionUncertainRef.current.delete(id);
    setPromotionVerificationIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    if (selectedIdRef.current === id) {
      detailRequestSequence.current += 1;
      selectedIdRef.current = null;
      setSelectedId(null);
      setDetailData(null);
    }
  }

  const syncInspirationPatch = useCallback((id: number, patch: Partial<Inspiration>) => {
    setInspirations((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    setDetailData((prev) =>
      prev && prev.inspiration.id === id
        ? { ...prev, inspiration: { ...prev.inspiration, ...patch } }
        : prev
    );
  }, [setInspirations]);

  const { handleVote, verifyVoteState } = useInspirationVoteWorkflow({
    actorId: authUserId,
    inspirations,
    addNotification,
    recoveryReadbacks,
    voteRecoveryState,
    syncInspirationPatch,
    finishConfirmedDelete,
  });

  useRealtimeSync({
    room: 'inspirations',
    socket,
    events: {
      'inspiration:created': (data: Inspiration) => {
        void fetchInspirations();
        newItemIdsRef.current.add(data.id);
        setNewItemIds(new Set(newItemIdsRef.current));
        setTimeout(() => {
          newItemIdsRef.current.delete(data.id);
          setNewItemIds(new Set(newItemIdsRef.current));
        }, 2000);
        showRealtimeToast({
          title: '新灵感',
          message: `「${data.title}」已添加到灵感池`,
          icon: <Lightbulb className="w-5 h-5 text-studio-amber" />,
        });
      },
      'inspiration:voted': (data: { id: number; votes: number; userId: number }) => {
        if (data.userId === authStore.user?.id) return;
        syncInspirationPatch(data.id, { votes: data.votes });
      },
      'inspiration:commented': (data: {
        inspirationId: number;
        comment: InspirationComment;
        comment_count: number;
      }) => {
        syncInspirationPatch(data.inspirationId, { comment_count: data.comment_count });

        if (data.comment.creator_id !== authStore.user?.id) {
          setRecentCommentIds((prev) => {
            const next = new Set(prev);
            next.add(data.inspirationId);
            return next;
          });
          setTimeout(() => {
            setRecentCommentIds((prev) => {
              const next = new Set(prev);
              next.delete(data.inspirationId);
              return next;
            });
          }, 6000);
        }

        setDetailData((prev) => {
          if (!prev || prev.inspiration.id !== data.inspirationId) return prev;
          if (prev.comments.some((comment) => comment.id === data.comment.id)) return prev;
          return {
            inspiration: { ...prev.inspiration, comment_count: data.comment_count },
            comments: [...prev.comments, data.comment],
          };
        });
      },
      'inspiration:deleted': (data: { id: number }) => {
        const wasUncertain = deleteUncertainRef.current.has(data.id);
        if (deleteInFlightRef.current.has(data.id) || wasUncertain) {
          deleteRealtimeConfirmedRef.current.add(data.id);
        }
        finishConfirmedDelete(data.id);
        if (wasUncertain) {
          addNotification({ title: '删除状态已核实', message: '实时更新确认该灵感已删除，列表已同步。', type: 'success' });
          if (!deleteVerificationInFlightRef.current.has(data.id)) deleteRealtimeConfirmedRef.current.delete(data.id);
        }
      },
    },
  });

  const { openDetail, dismissDetail } = useInspirationDetailWorkflow({
    actorId: authUserId,
    mountedRef,
    selectedIdRef,
    detailRequestSequence,
    commentRequestByKeyRef,
    commentUncertainRef,
    setSelectedId,
    setDetailLoading,
    setDetailData,
    setCommentText,
    setCommentUncertainKeys,
    setRecentCommentIds,
    addNotification,
    syncInspirationPatch,
  });

  const closeDetail = () => {
    if (hasLocalOnlyCommentDraft) {
      setPendingCommentLeaveAttempt({ kind: 'detail' });
      return;
    }
    dismissDetail();
  };

  const handleCommentRouteNavigationAttempt = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    if (!hasLocalOnlyCommentDraft) {
      proceed();
      return;
    }
    setPendingCommentLeaveAttempt({ kind: 'route', proceed, stay });
  }, [hasLocalOnlyCommentDraft]);

  useRouteNavigationGuard(hasLocalOnlyCommentDraft, handleCommentRouteNavigationAttempt);

  useEffect(() => {
    if (!hasLocalOnlyCommentDraft) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasLocalOnlyCommentDraft]);

  const closeCreateDialog = () => {
    if (createRecoveryPending) return;
    setShowCreateModal(false);
  };

  const handleCreateFieldChange = (field: 'title' | 'description' | 'category', value: string) => {
    setFormData((current) => ({ ...current, [field]: value }));
    setCreateStorageError(null);
  };

  useModalLifecycle(showCreateModal, createDialogRef, closeCreateDialog, !createRecoveryPending);
  useModalLifecycle(selectedId !== null, detailDialogRef, closeDetail, true);

  const { handleCreate, verifyInspirationCreate } = useInspirationCreateWorkflow({
    actorId: authUserId,
    formData,
    createRecoveryUncertain,
    createVerificationInFlight,
    mountedRef,
    createInFlightRef,
    createRequestRef,
    setCreatingInspiration,
    setCreateRecoveryPending,
    setCreateRecoveryUncertain,
    setCreateStorageError,
    setCreateVerificationInFlight,
    setShowCreateModal,
    setFormData,
    addNotification,
    refreshInspirationList: () => refreshListRef.current(),
    recoveryReadbacks,
  });

  const { handleDelete, verifyInspirationDelete } = useInspirationDeleteWorkflow({
    actorId: authUserId,
    mountedRef,
    deleteInFlightRef,
    deleteUncertainRef,
    deleteVerificationInFlightRef,
    deleteRealtimeConfirmedRef,
    setDeletingIds,
    setDeleteVerificationIds,
    setDeleteVerifyingIds,
    addNotification,
    recoveryReadbacks,
    finishConfirmedDelete,
  });

  const { handlePromote, verifyPromotionState } = useInspirationPromotionWorkflow({
    actorId: authUserId,
    mountedRef,
    recoveryReady: promotionRecoveryReady,
    recoveryStorageBlocked: promotionRecoveryStorageBlocked,
    inspirations,
    promoteInFlightRef,
    promotionUncertainRef,
    promotionRequestsRef,
    promotionVerificationInFlightRef,
    promotionReviewRef,
    reviewedPromotionTitles,
    setPromotingIds,
    setPromotionVerificationIds,
    setSimilarTopicReview,
    addNotification,
    recoveryReadbacks,
    syncInspirationPatch,
    closeDetail,
    navigate,
  });

  useEffect(() => {
    promotionRequestsRef.current.clear();
    promotionUncertainRef.current.clear();
    promotionVerificationInFlightRef.current.clear();
    setPromotionVerificationIds(new Set());
    setPromotionRecoveryReady(false);
    setPromotionRecoveryStorageBlocked(false);
    if (!Number.isSafeInteger(authUserId) || Number(authUserId) <= 0) return;

    try {
      const stored = readAllInspirationPromotionRecoveries(window.sessionStorage, Number(authUserId));
      if (stored.state !== 'ready' || stored.invalidIds.length > 0) {
        setPromotionRecoveryStorageBlocked(true);
        setPromotionRecoveryReady(true);
        return;
      }

      const requests = new Map(stored.pending.map((pending) => [pending.inspirationId, pending]));
      promotionRequestsRef.current = requests;
      promotionUncertainRef.current = new Set(requests.keys());
      setPromotionVerificationIds(new Set(requests.keys()));
      setPromotionRecoveryReady(true);
    } catch {
      setPromotionRecoveryStorageBlocked(true);
      setPromotionRecoveryReady(true);
    }
  }, [authUserId]);

  const continueAfterSimilarityReview = () => {
    if (!similarTopicReview) return;
    const { inspirationId, title } = similarTopicReview;
    reviewedPromotionTitles.current.add(`${inspirationId}:${normalizeTopicTitle(title)}`);
    promotionReviewRef.current = null;
    setSimilarTopicReview(null);
    void handlePromote(inspirationId);
  };

  const cancelSimilarityReview = () => {
    promotionReviewRef.current = null;
    setSimilarTopicReview(null);
  };

  const { handleCommentSubmit, verifyCommentState, clearCommentRecovery, clearCommentRecoveryStorageWarning } = useInspirationCommentWorkflow({
    actorId: authUserId,
    selectedId,
    commentText,
    mountedRef,
    selectedIdRef,
    commentInFlightRef,
    commentUncertainRef,
    commentVerificationInFlightRef,
    commentRequestByKeyRef,
    setCommentSubmittingIds,
    setCommentUncertainKeys,
    setCommentRecoveryStorageWarningKeys,
    setCommentVerifyingKeys,
    setCommentText,
    setDetailData,
    addNotification,
    recoveryReadbacks,
    syncInspirationPatch,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div>
          <PageHeading className={styles.pageTitle}>灵感池</PageHeading>
          <p className={`${styles.subtitle} mt-1`}>收集团队灵感，快速互动，再在详情里集中讨论</p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap px-5 py-2.5 ${styles.buttonPrimary} rounded-xl transition-all duration-200 hover:scale-[1.02] active:scale-[0.98]`}
        >
          <Plus className="w-4 h-4" />
          <span className="font-medium text-sm">提交灵感</span>
        </button>
      </div>

      {promotionRecoveryStorageBlocked ? (
        <div role="alert" className="rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast">
          转选题恢复记录暂时无法确认，新的转选题操作已暂停。请检查浏览器存储权限并重新加载页面。
        </div>
      ) : null}

      <div className={`${styles.card} p-4`}>
        <div className="flex flex-col md:flex-row gap-4">
          <div className="relative flex-1">
            <Search className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${styles.textMuted}`} />
            <input
              id="inspiration-search"
              name="search"
              type="text"
              aria-label="搜索灵感"
              value={searchTerm}
              onChange={(event) => { setPage(1); setSearchTerm(event.target.value); }}
              placeholder="搜索灵感..."
              className={`w-full pl-10 pr-4 py-2.5 ${styles.input} text-sm`}
            />
          </div>
          <div className="flex items-center gap-2">
            <Filter className={`w-4 h-4 ${styles.textMuted}`} />
            <select
              id="inspiration-category-filter"
              name="categoryFilter"
              aria-label="按分类筛选灵感"
              value={categoryFilter}
              onChange={(event) => { setPage(1); setCategoryFilter(event.target.value); }}
              className={`px-4 py-2.5 ${styles.input} text-sm`}
            >
              {categories.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {loading && inspirations.length > 0 ? (
        <p role="status" className="text-sm text-studio-text-secondary">正在加载灵感列表，暂时显示上一次结果。</p>
      ) : null}
      {loading && inspirations.length === 0 ? (
        <LoadingState type="inline" text="正在加载灵感列表…" className="flex h-64 w-full justify-center" />
      ) : inspirations.length === 0 && listError ? (
        <div role="alert" className={`${styles.card} flex flex-col items-center gap-3 p-8 text-center`}>
          <p className={styles.textPrimary}>{listError}</p>
          <ActionButton type="button" variant="secondary" onClick={() => void fetchInspirations()}>
            重新加载灵感
          </ActionButton>
        </div>
      ) : inspirations.length === 0 ? (
        <div className={`${styles.card} p-12 text-center`}>
          <Lightbulb className={`w-12 h-12 ${styles.textMuted} mx-auto mb-4`} />
          <h3 className={`text-lg font-medium ${styles.textPrimary} mb-2`}>还没有灵感</h3>
          <p className={`${styles.textSecondary} mb-4`}>点击右上角“提交灵感”开始收集团队创意</p>
        </div>
      ) : (
        <>
        {listError ? (
          <div role="alert" className={`${styles.card} mb-4 flex flex-wrap items-center justify-between gap-3 p-4`}>
            <p className={styles.textPrimary}>{listError}；当前仍显示上一次读取的结果。</p>
            <ActionButton type="button" variant="secondary" onClick={() => void fetchInspirations()}>
              重新加载灵感
            </ActionButton>
          </div>
        ) : null}
        <InspirationCardGrid
          inspirations={inspirations}
          styles={styles}
          newItemIds={newItemIds}
          recentCommentIds={recentCommentIds}
          votePendingIds={votePendingIds}
          voteVerificationIds={voteVerificationIds}
          voteAnimatingIds={voteAnimatingIds}
          voteRetryIds={voteRetryIds}
          promotingIds={promotingIds}
          promotionVerificationIds={promotionVerificationIds}
          deletingIds={deletingIds}
          deleteVerificationIds={deleteVerificationIds}
          deleteVerifyingIds={deleteVerifyingIds}
          canPromoteInspiration={canPromoteInspiration}
          canDeleteAnyInspiration={canDeleteAnyInspiration}
          currentUserId={authStore.user?.id}
          promotionRecoveryReady={promotionRecoveryReady}
          promotionRecoveryStorageBlocked={promotionRecoveryStorageBlocked}
          similarTopicReview={similarTopicReview}
          openDetail={openDetail}
          handleVote={handleVote}
          handlePromote={handlePromote}
          navigateToTopic={(topicId) => navigate(`/topics/${topicId}`, { state: { mobileReturnTo: '/inspirations' } })}
          setPendingDeleteId={setPendingDeleteId}
          verifyVoteState={verifyVoteState}
          verifyInspirationDelete={verifyInspirationDelete}
          verifyPromotionState={verifyPromotionState}
        />
        </>
      )}

      {total > INSPIRATION_PAGE_SIZE ? (
        <nav aria-label="灵感列表分页" className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-studio-text-secondary">共 {total} 条，当前显示第 {displayedPage} / {Math.max(1, Math.ceil(total / INSPIRATION_PAGE_SIZE))} 页</span>
          <ActionButton type="button" variant="secondary" disabled={loading || Boolean(listError) || page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>上一页</ActionButton>
          <ActionButton type="button" variant="secondary" disabled={loading || Boolean(listError) || page >= Math.ceil(total / INSPIRATION_PAGE_SIZE)} onClick={() => setPage((current) => current + 1)}>下一页</ActionButton>
        </nav>
      ) : null}

      <InspirationCreationDialog
        open={showCreateModal}
        dialogRef={createDialogRef}
        titleId={createDialogTitleId}
        formData={formData}
        categories={categories}
        storageError={createStorageError}
        recoveryPending={createRecoveryPending}
        recoveryUncertain={createRecoveryUncertain}
        verificationInFlight={createVerificationInFlight}
        creating={creatingInspiration}
        onClose={closeCreateDialog}
        onFieldChange={handleCreateFieldChange}
        onSubmit={() => { void handleCreate(); }}
        onVerify={() => { void verifyInspirationCreate(); }}
      />
      <InspirationDetailDialog
        open={selectedId !== null}
        dialogRef={detailDialogRef}
        titleId={detailDialogTitleId}
        loading={detailLoading}
        detail={detailData}
        selectedId={selectedId}
        commentText={commentText}
        commentSubmitting={selectedId !== null && commentSubmittingIds.has(selectedId)}
        commentUncertain={activeCommentUncertain}
        recoveryStorageWarning={activeCommentRecoveryStorageWarning}
        commentVerifying={activeCommentVerifying}
        onClose={closeDetail}
        onNavigateToTopic={(topicId) => navigate(`/topics/${topicId}`, { state: { mobileReturnTo: '/inspirations' } })}
        onCommentTextChange={(value) => setCommentText(value)}
        onCommentSubmit={() => { void handleCommentSubmit(); }}
        onVerifyComment={(inspirationId) => { void verifyCommentState(inspirationId); }}
      />
      <SimilarTopicReview
        open={similarTopicReview !== null}
        title={similarTopicReview?.title ?? ''}
        topics={similarTopicReview?.topics ?? []}
        checkFailed={similarTopicReview?.checkFailed}
        continueLabel="仍然转为选题"
        onCancel={cancelSimilarityReview}
        onContinue={continueAfterSimilarityReview}
      />
      <ConfirmModal
        open={pendingCommentLeaveAttempt !== null}
        title="评论草稿尚未发送"
        description="浏览器没有保存恢复信息；如果离开当前页面，这段文字会丢失。请先复制草稿，或确认放弃。"
        confirmText={pendingCommentLeaveAttempt?.kind === 'route' ? '放弃草稿并离开' : '放弃草稿并关闭'}
        cancelText="继续编辑"
        variant="warning"
        onCancel={() => {
          const attempt = pendingCommentLeaveAttempt;
          setPendingCommentLeaveAttempt(null);
          if (attempt?.kind === 'route') attempt.stay();
        }}
        onConfirm={() => {
          const attempt = pendingCommentLeaveAttempt;
          if (!attempt) return;
          if (activeCommentRecoveryKey) {
            const pending = commentRequestByKeyRef.current.get(activeCommentRecoveryKey);
            if (pending) clearCommentRecovery(activeCommentRecoveryKey, pending.clientRequestId);
            else clearCommentRecoveryStorageWarning(activeCommentRecoveryKey);
          }
          setCommentText('');
          setPendingCommentLeaveAttempt(null);
          if (attempt.kind === 'route') attempt.proceed();
          else dismissDetail();
        }}
      />
      <ConfirmModal
        open={pendingDeleteId !== null}
        title="删除这条灵感？"
        description="删除后这条灵感将从灵感池移除，无法恢复。"
        confirmText="删除灵感"
        variant="danger"
        loading={pendingDeleteId !== null && deletingIds.has(pendingDeleteId)}
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          const id = pendingDeleteId;
          if (id === null) return;
          void handleDelete(id).finally(() => setPendingDeleteId(null));
        }}
      />
    </div>
  );
}
