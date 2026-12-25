import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, FileText } from 'lucide-react';
import { auditTopic, deleteTopic, getTopic, getTopicDeleteStatus, getTopics, TopicApiError, updateTopicStatus } from '../../api/topics';
import { showRealtimeToast } from '../../components/RealtimeToast';
import { useDebounce } from '../../hooks/useDebounce';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { usePermission } from '../../hooks/usePermission';
import { useRealtimeSync } from '../../hooks/useRealtimeSync';
import { useSocket } from '../../hooks/useSocket';
import { dateKeyBjt, parseStoredBjt } from '../../../shared/time/index.js';
import { useAppStore } from '../../store';
import { createListFetchController } from '../../utils/listFetchNotify';
import { createBatchMutationNotice } from '../../utils/batch-mutation-feedback';
import type { Topic } from '../../types';
import { topicStatusLabel } from '../../components/topics/topicStatusLabel';
import { getKanbanTopicDestination } from '../../platform/kanban-navigation';
import { celebrateMilestone } from '../../utils/confetti';
import { sortFieldLabels } from './presentation';
import type { SortDir, SortField } from './presentation';

export function useTopicsPage() {
  const [topics, setTopics] = useState<Topic[]>([]);
  const topicsRef = useRef(topics);
  const [total, setTotal] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [limit] = useState(15);
  const [sortField, setSortField] = useState<SortField>('submitted_at');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [sortAnnouncement, setSortAnnouncement] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [batchActionLoading, setBatchActionLoading] = useState(false);
  const [batchDeleteConfirmationOpen, setBatchDeleteConfirmationOpen] = useState(false);
  const [batchRefreshNotice, setBatchRefreshNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Topic | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteVerificationIds, setDeleteVerificationIds] = useState<Set<number>>(new Set());
  const [deleteVerificationLoading, setDeleteVerificationLoading] = useState(false);
  const [statusVerificationIds, setStatusVerificationIds] = useState<Set<number>>(new Set());
  const [statusVerificationLoading, setStatusVerificationLoading] = useState(false);
  const deleteInFlightRef = useRef(false);
  const statusVerificationInFlightRef = useRef(false);
  const pendingTopicDeleteIdsRef = useRef(new Set<number>());
  const uncertainTopicDeleteIdsRef = useRef(new Set<number>());
  const uncertainTopicStatusWritesRef = useRef(new Map<number, { before: Topic['status']; target: Topic['status'] }>());
  const realtimeDeletedTopicIdsRef = useRef(new Set<number>());
  const completedTopicDeleteIdsRef = useRef(new Set<number>());
  const batchActionInFlightRef = useRef(false);

  const navigate = useNavigate();
  const addNotification = useAppStore((state) => state.addNotification);

  const setTopicDeleteUncertain = (id: number, uncertain: boolean) => {
    const next = new Set(uncertainTopicDeleteIdsRef.current);
    if (uncertain) next.add(id);
    else next.delete(id);
    uncertainTopicDeleteIdsRef.current = next;
    setDeleteVerificationIds(next);
  };

  const setTopicStatusWriteUncertain = (id: number, write: { before: Topic['status']; target: Topic['status'] } | null) => {
    const next = new Map(uncertainTopicStatusWritesRef.current);
    if (write) next.set(id, write);
    else next.delete(id);
    uncertainTopicStatusWritesRef.current = next;
    setStatusVerificationIds(new Set(next.keys()));
  };

  const applyTopicSnapshot = (latest: Topic) => {
    topicsRef.current = topicsRef.current.map((topic) => topic.id === latest.id ? latest : topic);
    setTopics((current) => current.map((topic) => topic.id === latest.id ? latest : topic));
  };

  const completeTopicDelete = (id: number, notify = true) => {
    if (completedTopicDeleteIdsRef.current.has(id)) return;
    completedTopicDeleteIdsRef.current.add(id);
    setTopicDeleteUncertain(id, false);
    const wasVisible = topicsRef.current.some((topic) => topic.id === id);
    topicsRef.current = topicsRef.current.filter((topic) => topic.id !== id);
    setTopics((current) => current.filter((topic) => topic.id !== id));
    if (wasVisible) setTotal((current) => Math.max(0, current - 1));
    setSelected((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setDeleteTarget((current) => current?.id === id ? null : current);
    if (notify) {
      addNotification({ title: '删除成功', message: '已确认选题不存在，列表已同步。', type: 'success' });
    }
  };
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFromUrl = searchParams.get('status') || '';
  const view = searchParams.get('view') === 'board' ? 'board' : 'list';
  const [statusFilter, setStatusFilter] = useState(statusFromUrl);
  const debouncedSearch = useDebounce(searchTerm, 400);
  const socket = useSocket();
  const { hasPermission } = usePermission();
  const [newTopicIds, setNewTopicIds] = useState<Set<number>>(new Set());
  const newTopicIdsRef = useRef(new Set<number>());
  const canCreateTopic = hasPermission('topic:create');

  const sortedTopics = useMemo(() => {
    return [...topics].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'title':
          cmp = (a.title || '').localeCompare(b.title || '');
          break;
        case 'deadline':
          cmp = (a.deadline || '9999-12-31').slice(0, 10).localeCompare((b.deadline || '9999-12-31').slice(0, 10));
          break;
        case 'status':
          cmp = (a.status || '').localeCompare(b.status || '');
          break;
        case 'submitted_at':
          cmp = (parseStoredBjt(a.submitted_at)?.getTime() ?? Number.MAX_SAFE_INTEGER) - (parseStoredBjt(b.submitted_at)?.getTime() ?? Number.MAX_SAFE_INTEGER);
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [sortDir, sortField, topics]);

  const spotlightTopics = useMemo(
    () => sortedTopics.filter((topic) => topic.status === 'pending' || isOverdue(topic) || newTopicIds.has(topic.id)).slice(0, 3),
    [newTopicIds, sortedTopics],
  );

  const pendingCount = topics.filter((topic) => topic.status === 'pending').length;
  const activeCount = topics.filter((topic) => ['production', 'shooting', 'publishing'].includes(topic.status)).length;
  const overdueCount = topics.filter((topic) => isOverdue(topic)).length;

  const allSelected = sortedTopics.length > 0 && sortedTopics.every((topic) => selected.has(topic.id));

  const fetchControllerRef = useRef(createListFetchController());

  const fetchTopics = useCallback(async () => {
    const controller = fetchControllerRef.current;
    const requestId = controller.begin();
    setLoading(true);
    try {
      const result = await getTopics({
        status: statusFilter,
        search: debouncedSearch,
        page: view === 'board' ? 1 : page,
        limit: view === 'board' ? 200 : limit,
      });
      if (!controller.isCurrent(requestId)) {
        return null;
      }
      topicsRef.current = result.data;
      setTopics(result.data);
      setTotal(result.total);
      setLoadError(null);
      setBatchRefreshNotice(null);
      controller.markSettledSuccess();
      return true;
    } catch (error) {
      if (!controller.isCurrent(requestId)) {
        return null;
      }
      const message = getUserFacingErrorMessage(error, '获取选题列表失败，请稍后重试。');
      setLoadError(message);
      return false;
    } finally {
      if (controller.isCurrent(requestId)) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, limit, page, statusFilter, view]);

  const resolveAmbiguousTopicStatusWrite = async (
    id: number,
    before: Topic['status'],
    target: Topic['status'],
  ): Promise<'applied' | 'retryable' | 'changed' | 'missing' | 'unknown'> => {
    try {
      const latest = await getTopic(id);
      applyTopicSnapshot(latest);
      setTopicStatusWriteUncertain(id, null);
      if (latest.status === target) {
        setSelected((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
        return 'applied';
      }
      if (latest.status === before) return 'retryable';
      setSelected((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      return 'changed';
    } catch (error) {
      if (error instanceof TopicApiError && error.status === 404) {
        setTopicStatusWriteUncertain(id, null);
        completeTopicDelete(id, false);
        return 'missing';
      }
      setTopicStatusWriteUncertain(id, { before, target });
      return 'unknown';
    }
  };

  const verifyTopicStatusWrites = async (ids: number[]) => {
    if (statusVerificationInFlightRef.current || ids.length === 0) return;
    statusVerificationInFlightRef.current = true;
    setStatusVerificationLoading(true);
    let applied = 0;
    let unchanged = 0;
    let changed = 0;
    let missing = 0;
    let unresolved = 0;
    try {
      for (const id of ids) {
        const pendingWrite = uncertainTopicStatusWritesRef.current.get(id);
        if (!pendingWrite) continue;
        const outcome = await resolveAmbiguousTopicStatusWrite(id, pendingWrite.before, pendingWrite.target);
        if (outcome === 'applied') applied += 1;
        else if (outcome === 'retryable') unchanged += 1;
        else if (outcome === 'changed') changed += 1;
        else if (outcome === 'missing') missing += 1;
        else unresolved += 1;
      }
    } finally {
      statusVerificationInFlightRef.current = false;
      setStatusVerificationLoading(false);
      const remaining = uncertainTopicStatusWritesRef.current.size;
      if (applied > 0 || unchanged > 0 || changed > 0 || missing > 0 || unresolved > 0) {
        addNotification({
          title: remaining > 0 ? '仍有状态结果待核实' : '只读核实完成',
          message: `确认已按目标更新 ${applied} 项、仍为原状态 ${unchanged} 项、已被其他操作改为新状态 ${changed} 项、记录已不存在 ${missing} 项${remaining > 0 ? `；${remaining} 项仍无法读取` : ''}。核实不会重复发送审核或状态更新。`,
          type: remaining > 0 ? 'warning' : 'info',
        });
      }
      if (applied > 0 || changed > 0 || missing > 0) {
        await fetchTopics();
      }
    }
  };

  useEffect(() => {
    setStatusFilter(statusFromUrl);
    setPage(1);
  }, [statusFromUrl]);

  useEffect(() => {
    void fetchTopics();
  }, [fetchTopics]);

  useRealtimeSync({
    room: 'topics',
    socket,
    events: {
      'topic:created': (data) => {
        setTopics((prev) => {
          if (prev.some((topic) => topic.id === data.id)) {
            return prev;
          }
          const next = [data, ...prev];
          topicsRef.current = next;
          return next;
        });
        newTopicIdsRef.current.add(data.id);
        setNewTopicIds(new Set(newTopicIdsRef.current));
        setTimeout(() => {
          newTopicIdsRef.current.delete(data.id);
          setNewTopicIds(new Set(newTopicIdsRef.current));
        }, 2000);
        showRealtimeToast({
          title: '新选题',
          message: `《${data.title}》已提交`,
          icon: <FileText className="h-5 w-5 text-studio-cyan" />,
        });
      },
      'topic:updated': (data) => {
        topicsRef.current = topicsRef.current.map((topic) => (topic.id === data.id ? data : topic));
        setTopics((prev) => prev.map((topic) => (topic.id === data.id ? data : topic)));
      },
      'topic:deleted': (data) => {
        if (pendingTopicDeleteIdsRef.current.has(data.id) || uncertainTopicDeleteIdsRef.current.has(data.id)) {
          realtimeDeletedTopicIdsRef.current.add(data.id);
          completeTopicDelete(data.id, deleteInFlightRef.current || uncertainTopicDeleteIdsRef.current.has(data.id));
        } else {
          completeTopicDelete(data.id, false);
        }
      },
      'topic:audited': (data) => {
        topicsRef.current = topicsRef.current.map((topic) => (topic.id === data.id ? { ...topic, status: data.status } : topic));
        setTopics((prev) => prev.map((topic) => (topic.id === data.id ? { ...topic, status: data.status } : topic)));
      },
    },
  });

  function isOverdue(topic: Topic) {
    return Boolean(topic.deadline && topic.deadline.slice(0, 10) < dateKeyBjt()) && !['completed', 'rejected'].includes(topic.status);
  }

  const toggleSort = (field: SortField) => {
    const nextDir: SortDir = sortField === field && sortDir === 'asc' ? 'desc' : 'asc';
    setSortField(field);
    setSortDir(nextDir);
    setSortAnnouncement(`选题列表已按${sortFieldLabels[field]}${nextDir === 'asc' ? '升序' : '降序'}排列。`);
  };

  const getSortButtonLabel = (field: SortField) => {
    const label = sortFieldLabels[field];
    if (sortField !== field) return `${label}，未排序；选择后按升序排列`;
    const current = sortDir === 'asc' ? '升序' : '降序';
    const next = sortDir === 'asc' ? '降序' : '升序';
    return `${label}，当前按${current}排列；再次选择切换为${next}排列`;
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortField !== field) {
      return <ArrowUpDown aria-hidden="true" className="h-3 w-3 opacity-40" />;
    }
    return sortDir === 'asc' ? <ArrowUp aria-hidden="true" className="h-3 w-3 text-studio-cyan" /> : <ArrowDown aria-hidden="true" className="h-3 w-3 text-studio-cyan" />;
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(sortedTopics.map((topic) => topic.id)));
    }
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleDelete = async (id: number, notify = true): Promise<'deleted' | 'present' | 'unknown'> => {
    if (uncertainTopicStatusWritesRef.current.has(id)) return 'unknown';
    if (uncertainTopicDeleteIdsRef.current.has(id)) return 'unknown';
    pendingTopicDeleteIdsRef.current.add(id);
    try {
      await deleteTopic(id);
      completeTopicDelete(id, notify);
      return 'deleted';
    } catch (error) {
      if (realtimeDeletedTopicIdsRef.current.has(id) || (error instanceof TopicApiError && error.status === 404)) {
        completeTopicDelete(id, notify);
        return 'deleted';
      }
      if (error instanceof TopicApiError && [400, 401, 403, 422].includes(error.status)) throw error;
      try {
        const status = await getTopicDeleteStatus(id);
        if (status === 'missing') {
          completeTopicDelete(id, notify);
          return 'deleted';
        }
        return 'present';
      } catch {
        if (realtimeDeletedTopicIdsRef.current.has(id)) {
          completeTopicDelete(id, false);
          return 'deleted';
        }
        setTopicDeleteUncertain(id, true);
        return 'unknown';
      }
    } finally {
      pendingTopicDeleteIdsRef.current.delete(id);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleteInFlightRef.current || batchActionInFlightRef.current) {
      return;
    }

    const requestedTopicId = deleteTarget.id;
    if (uncertainTopicStatusWritesRef.current.has(requestedTopicId)) return;
    if (uncertainTopicDeleteIdsRef.current.has(requestedTopicId)) return;
    deleteInFlightRef.current = true;
    setDeleteLoading(true);
    try {
      const outcome = await handleDelete(requestedTopicId);
      if (outcome === 'present') {
        addNotification({ title: '删除未完成', message: '核实后选题仍存在，没有重复发送删除。确认后可再次尝试。', type: 'warning' });
      } else if (outcome === 'unknown') {
        addNotification({ title: '删除结果待核实', message: '暂时无法确认选题是否已删除。已暂停再次删除，请先进行只读核实。', type: 'warning' });
      }
    } catch (error) {
      addNotification({ title: '删除失败', message: getUserFacingErrorMessage(error, '删除选题失败，请检查权限或当前状态后重试。'), type: 'error' });
    } finally {
      deleteInFlightRef.current = false;
      setDeleteLoading(false);
    }
  };

  const verifyTopicDeletes = async (ids: number[]) => {
    if (deleteVerificationLoading || ids.length === 0) return;
    setDeleteVerificationLoading(true);
    let missing = 0;
    let present = 0;
    let unresolved = 0;
    try {
      for (const id of ids) {
        if (!uncertainTopicDeleteIdsRef.current.has(id)) continue;
        if (realtimeDeletedTopicIdsRef.current.has(id)) {
          completeTopicDelete(id, false);
          missing += 1;
          continue;
        }
        try {
          const status = await getTopicDeleteStatus(id);
          setTopicDeleteUncertain(id, false);
          if (status === 'missing') {
            completeTopicDelete(id);
            missing += 1;
          } else {
            present += 1;
          }
        } catch {
          unresolved += 1;
        }
      }
    } finally {
      setDeleteVerificationLoading(false);
      const remaining = uncertainTopicDeleteIdsRef.current.size;
      if (missing > 0 || present > 0 || unresolved > 0) {
        addNotification({
          title: remaining > 0 ? '仍有删除结果待核实' : '只读核实完成',
          message: `已确认 ${missing} 项不存在、${present} 项仍存在${remaining > 0 ? `，${remaining} 项状态仍无法读取` : ''}。核实不会发送删除请求。`,
          type: remaining > 0 ? 'warning' : 'info',
        });
      }
    }
  };

  const finishBatchAction = async (
    action: '删除' | '审核',
    selectedIds: number[],
    failedIds: number[],
    firstError: string,
    status?: 'approved' | 'rejected',
    selectedAfter: number[] = failedIds,
  ) => {
    const notice = createBatchMutationNotice({
      action: action === '删除' ? 'delete' : 'audit',
      selectedIds,
      failedIds,
      firstError,
      ...(status ? { status } : {}),
    });
    setSelected(new Set(selectedAfter));
    addNotification(notice);
    if (selectedIds.length === failedIds.length) return;

    const refreshed = await fetchTopics();
    if (refreshed === false) {
      const failedSummary = failedIds.length > 0 ? `；失败的 ${failedIds.length} 项仍保留选择，可单独重试` : '';
      setBatchRefreshNotice(`服务端已确认批量${action}成功 ${selectedIds.length - failedIds.length}/${selectedIds.length} 项${failedSummary}。选题列表刷新失败；重新加载列表只会读取数据，不会再次执行已成功的操作。`);
    }
  };

  const handleBatchDelete = async () => {
    if (batchActionInFlightRef.current || deleteInFlightRef.current || selected.size === 0) return;
    const ids = Array.from(selected);
    if (ids.some((id) => uncertainTopicDeleteIdsRef.current.has(id))) {
      addNotification({ title: '请先核实删除状态', message: '所选项目中有删除结果待核实的选题；只读核实完成前不会再次执行批量删除。', type: 'warning' });
      return;
    }
    if (ids.some((id) => uncertainTopicStatusWritesRef.current.has(id))) {
      addNotification({ title: '请先核实状态结果', message: '所选项目中有审核或状态更新结果待核实；只读核实完成前不会删除这些记录。', type: 'warning' });
      return;
    }
    batchActionInFlightRef.current = true;
    setBatchActionLoading(true);
    setBatchRefreshNotice(null);
    const succeededIds: number[] = [];
    const failedIds: number[] = [];
    let firstError = '';
    try {
      for (const id of ids) {
        try {
          const outcome = await handleDelete(id, false);
          if (outcome === 'deleted') succeededIds.push(id);
          else {
            failedIds.push(id);
            if (!firstError) firstError = outcome === 'present' ? '核实后选题仍存在，未重复发送删除' : '删除结果待核实，已暂停再次删除';
          }
        } catch (error) {
          failedIds.push(id);
          if (!firstError) firstError = getUserFacingErrorMessage(error, '删除失败，请检查权限或当前状态后重试。');
        }
      }
      await finishBatchAction('删除', ids, failedIds, firstError);
    } finally {
      batchActionInFlightRef.current = false;
      setBatchActionLoading(false);
    }
  };

  const handleBatchAudit = async (status: 'approved' | 'rejected') => {
    if (batchActionInFlightRef.current || selected.size === 0) return;
    const ids = Array.from(selected);
    if (ids.some((id) => uncertainTopicDeleteIdsRef.current.has(id))) {
      addNotification({ title: '请先核实删除状态', message: '所选项目中有删除结果待核实的选题；只读核实完成前不会修改这些选题。', type: 'warning' });
      return;
    }
    if (ids.some((id) => uncertainTopicStatusWritesRef.current.has(id))) {
      addNotification({ title: '请先核实状态结果', message: '所选项目中有审核或状态更新结果待核实；只读核实完成前不会再次审核。', type: 'warning' });
      return;
    }
    batchActionInFlightRef.current = true;
    setBatchActionLoading(true);
    setBatchRefreshNotice(null);
    const succeededIds: number[] = [];
    const failedIds: number[] = [];
    const selectedAfter: number[] = [];
    let firstError = '';
    try {
      for (const id of ids) {
        const current = topicsRef.current.find((topic) => topic.id === id);
        if (!current) {
          failedIds.push(id);
          if (!firstError) firstError = '选题已不在当前列表中，请刷新后确认';
          continue;
        }
        try {
          await auditTopic(id, { status, comment: '批量审核' });
          succeededIds.push(id);
        } catch (error) {
          const definiteRejection = error instanceof TopicApiError
            && error.status >= 400
            && error.status < 500
            && ![408, 425, 429].includes(error.status);
          if (definiteRejection) {
            failedIds.push(id);
            selectedAfter.push(id);
            if (!firstError) firstError = getUserFacingErrorMessage(error, '审核失败，请检查权限或当前状态后重试。');
            continue;
          }

          const outcome = await resolveAmbiguousTopicStatusWrite(id, current.status, status);
          if (outcome === 'applied') {
            succeededIds.push(id);
          } else {
            failedIds.push(id);
            if (outcome === 'retryable' || outcome === 'unknown') selectedAfter.push(id);
            if (!firstError) {
              firstError = outcome === 'retryable'
                ? '只读核实确认状态仍未改变，可由你明确重试'
                : outcome === 'changed'
                  ? '选题状态已被其他操作更新，请刷新后确认'
                  : outcome === 'missing'
                    ? '选题已不存在'
                    : '审核结果及当前状态暂时无法读取，已暂停重试';
            }
          }
        }
      }
      const succeeded = new Set(succeededIds);
      if (succeeded.size > 0) {
        topicsRef.current = topicsRef.current.map((topic) => succeeded.has(topic.id) ? { ...topic, status } : topic);
        setTopics((current) => current.map((topic) => succeeded.has(topic.id) ? { ...topic, status } : topic));
      }
      await finishBatchAction('审核', ids, failedIds, firstError, status, selectedAfter);
    } finally {
      batchActionInFlightRef.current = false;
      setBatchActionLoading(false);
    }
  };

  const retryTopicsList = async () => {
    await fetchTopics();
  };

  const openBoardTopic = async (topic: Topic) => {
    try {
      const { getProduction, getPublishing, getShooting } = await import('../../api/workflow');
      const path = await getKanbanTopicDestination(topic, {
        getProduction: (topicId) => getProduction({ topic_id: topicId, page: 1, limit: 1 }),
        getShooting: (topicId) => getShooting({ topic_id: topicId, page: 1, limit: 1 }),
        getPublishing: (topicId) => getPublishing({ topic_id: topicId, page: 1, limit: 1 }),
      });
      if (!path) {
        addNotification({ title: '暂时无法打开流程详情', message: '该选题还没有对应的流程记录，请从选题详情查看状态。', type: 'warning' });
        navigate(`/topics/${topic.id}`);
        return;
      }
      navigate(path);
    } catch (error) {
      addNotification({ title: '流程详情加载失败', message: getUserFacingErrorMessage(error, '暂时无法打开流程详情，请稍后重试。'), type: 'error' });
      navigate(`/topics/${topic.id}`);
    }
  };

  const handleBoardTransition = async (topic: Topic, status: Topic['status']) => {
    if (uncertainTopicDeleteIdsRef.current.has(topic.id)) {
      addNotification({ title: '请先核实删除状态', message: '该选题的删除结果尚未确认，核实前不会修改状态。', type: 'warning' });
      return;
    }
    if (uncertainTopicStatusWritesRef.current.has(topic.id)) {
      addNotification({ title: '请先核实状态结果', message: '该选题已有审核或状态更新结果待核实；只读核实完成前不会再次修改。', type: 'warning' });
      return;
    }
    try {
      if (topic.status === 'pending' && (status === 'approved' || status === 'rejected')) {
        await auditTopic(topic.id, { status, comment: '' });
      } else {
        await updateTopicStatus(topic.id, status);
      }
      topicsRef.current = topicsRef.current.map((item) => item.id === topic.id ? { ...item, status } : item);
      setTopics((current) => current.map((item) => item.id === topic.id ? { ...item, status } : item));
      addNotification({ title: '状态已更新', message: `《${topic.title}》已更新为${topicStatusLabel(status)}`, type: 'success' });
      if (status === 'shooting' || status === 'completed') celebrateMilestone();
    } catch (error) {
      const definiteRejection = error instanceof TopicApiError
        && error.status >= 400
        && error.status < 500
        && ![408, 425, 429].includes(error.status);
      if (definiteRejection) {
        addNotification({ title: '状态更新失败', message: getUserFacingErrorMessage(error, '请检查权限或当前阶段后重试。'), type: 'error' });
        return;
      }
      const outcome = await resolveAmbiguousTopicStatusWrite(topic.id, topic.status, status);
      if (outcome === 'applied') {
        addNotification({ title: '状态已更新', message: `《${topic.title}》已更新为${topicStatusLabel(status)}；服务端结果已只读确认。`, type: 'success' });
        if (status === 'shooting' || status === 'completed') celebrateMilestone();
      } else if (outcome === 'retryable') {
        addNotification({ title: '状态未更新', message: `只读核实确认《${topic.title}》仍为${topicStatusLabel(topic.status)}。没有自动重试；确认后可再次操作。`, type: 'warning' });
      } else if (outcome === 'changed') {
        addNotification({ title: '选题状态已变化', message: `《${topic.title}》已被其他操作更新为${topicStatusLabel(topicsRef.current.find((item) => item.id === topic.id)?.status)}，请先确认当前状态。`, type: 'warning' });
      } else if (outcome === 'missing') {
        addNotification({ title: '选题已不存在', message: `《${topic.title}》已从服务器移除，列表已同步。`, type: 'warning' });
      } else {
        addNotification({ title: '状态结果待核实', message: `暂时无法确认《${topic.title}》的状态；已暂停重复操作，请先使用页面提示进行只读核实。`, type: 'warning' });
      }
    }
  };

  const setTopicsView = (nextView: 'list' | 'board') => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (nextView === 'board') next.set('view', 'board');
      else next.delete('view');
      return next;
    });
  };

  const updateStatusFilter = (nextStatus: string) => {
    setStatusFilter(nextStatus);
    setPage(1);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (nextStatus) next.set('status', nextStatus);
      else next.delete('status');
      return next;
    }, { replace: true });
  };

  return {
    topics,
    total,
    searchTerm,
    setSearchTerm,
    loading,
    loadError,
    page,
    setPage,
    limit,
    sortField,
    sortDir,
    sortAnnouncement,
    selected,
    setSelected,
    batchActionLoading,
    batchDeleteConfirmationOpen,
    setBatchDeleteConfirmationOpen,
    batchRefreshNotice,
    deleteTarget,
    setDeleteTarget,
    deleteLoading,
    deleteVerificationIds,
    deleteVerificationLoading,
    statusVerificationIds,
    statusVerificationLoading,
    navigate,
    view,
    statusFilter,
    hasPermission,
    newTopicIds,
    canCreateTopic,
    sortedTopics,
    spotlightTopics,
    pendingCount,
    activeCount,
    overdueCount,
    allSelected,
    verifyTopicStatusWrites,
    isOverdue,
    toggleSort,
    getSortButtonLabel,
    SortIcon,
    toggleSelectAll,
    toggleSelect,
    handleDeleteConfirm,
    verifyTopicDeletes,
    handleBatchDelete,
    handleBatchAudit,
    retryTopicsList,
    openBoardTopic,
    handleBoardTransition,
    setTopicsView,
    updateStatusFilter,
  };
}
