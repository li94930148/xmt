import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FilePenLine,
  Lightbulb,
  MessageSquareText,
  PenLine,
  Send,
  Sparkles,
  Video,
} from 'lucide-react';
import { getHomeActivity, getHomeAttention, getInspirations } from '../api';
import type { HomeActivitySummary, HomeAttentionSummary, HomePipelineTopic } from '../api';
import type { Inspiration } from '../types';
import { useAuthStore } from '../store';
import { usePermission } from '../hooks/usePermission';
import { useActionableMessages } from '../hooks/useActionableMessages';
import PageHeader from '../components/studio/PageHeader';
import PageShell from '../components/studio/PageShell';
import { StudioSkeletonCard } from '../components/studio/Skeleton';
import { formatBeijingDate, formatBeijingTime } from '../lib/dateFormat';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { orderHomeTasks } from '../lib/homeTaskOrdering';
import { getPlatformLabel } from '../platform/platform-labels';
import { getProductionVersionRoomId } from '../collaboration/core/events';
import { HomeAttentionPanel } from '../components/home/HomeAttentionPanel';
import HomeActionButton from '../components/home/HomeActionButton';
import { HomeGlassPanel } from '../components/home/HomePrimitives';
import { homeStageToneClasses, type HomeTone } from '../components/home/homeTokens';
import { HomePriorityTaskPanel, type HomeTaskItem } from '../components/home/HomePriorityTaskPanel';
import { HomeRecentChangesPanel, type HomeRecentChange, type HomeCreatorMetricsState } from '../components/home/HomeRecentChangesPanel';
import { useHomeCrossModuleReady } from '../hooks/useHomeCrossModuleReady';
import { formatStageElapsed } from '../components/home/homeFormatters';

type StagePreview = {
  title: string;
  stageEnteredAt?: string | null;
  detail?: string;
};

type StageConfig = {
  id: string;
  label: string;
  count: number | null;
  icon: typeof Clock3;
  tone: HomeTone;
  path: string;
  items: StagePreview[];
};

type HomeActivityState = {
  userId: number | null;
  role: string | undefined;
  token: string | null;
  data: HomeActivitySummary | null;
  error: string;
  loading: boolean;
};

type HomeDashboardIdentity = {
  userId: number | null;
  role: string | undefined;
  token: string | null;
};

const HomeCrossModuleOverview = lazy(() => import('../components/home/HomeCrossModuleOverview'));
const HOME_CREATOR_METRICS_DELAY_MS = 400;

const retrospectiveStatusText = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
} as const;

function latestTopicPreviews(items: HomePipelineTopic[]): StagePreview[] {
  return items.slice(0, 3).map((item) => ({
    title: item.title,
    stageEnteredAt: item.stage_entered_at ?? null,
    detail: item.status === 'approved' ? '已通过 · 待开始创作' : undefined,
  }));
}

export default function Home() {
  const [inspirations, setInspirations] = useState<Inspiration[]>([]);
  const [inspirationTotal, setInspirationTotal] = useState<number | null>(null);
  const [attention, setAttention] = useState<HomeAttentionSummary | null>(null);
  const [dashboardIdentity, setDashboardIdentity] = useState<HomeDashboardIdentity>({ userId: null, role: undefined, token: null });
  const [recentActivityState, setRecentActivityState] = useState<HomeActivityState>({ userId: null, role: undefined, token: null, data: null, error: '', loading: true });
  const [recentActivityReload, setRecentActivityReload] = useState(0);
  const [creatorMetricsState, setCreatorMetricsState] = useState<HomeCreatorMetricsState>({ userId: -1, status: 'loading' });
  const [creatorMetricsReload, setCreatorMetricsReload] = useState(0);
  const [attentionError, setAttentionError] = useState('');
  const [attentionLoading, setAttentionLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadIssues, setLoadIssues] = useState<string[]>([]);
  const [dashboardReload, setDashboardReload] = useState(0);
  const [showChanges, setShowChanges] = useState(true);
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const currentUserId = user?.id;
  const { loading: permissionsLoading, hasPermission } = usePermission();
  const dashboardMatchesCurrentIdentity = dashboardIdentity.userId === (currentUserId ?? null)
    && dashboardIdentity.role === user?.role
    && dashboardIdentity.token === token;
  const canCreateTopic = !permissionsLoading && hasPermission('topic:create');
  const canWriteProduction = !permissionsLoading && hasPermission('production:update');
  const canViewCreatorMetrics = !permissionsLoading && hasPermission('creator:data:view');
  const isManagementRole = user?.role === 'admin' || user?.role === 'director';
  const actionableMessages = useActionableMessages(isManagementRole);
  const homeCrossModuleReady = useHomeCrossModuleReady(!loading && !permissionsLoading && dashboardMatchesCurrentIdentity && isManagementRole);

  useEffect(() => {
    if (!user || permissionsLoading) return;

    const requestIdentity: HomeDashboardIdentity = { userId: user.id, role: user.role, token };
    let cancelled = false;
    const fetchDashboard = async () => {
      setLoading(true);
      setDashboardIdentity({ userId: null, role: undefined, token: null });
      setInspirations([]);
      setInspirationTotal(null);
      setAttention(null);
      setLoadIssues([]);
      setAttentionError('');
      setAttentionLoading(true);
      const requests = await Promise.allSettled([
        getInspirations({ limit: 4 }),
        getHomeAttention(),
      ]);

      if (cancelled) return;
      const [ideaResult, attentionResult] = requests;
      const failedSections = ideaResult.status === 'rejected' ? ['灵感池'] : [];
      if (attentionResult.status === 'fulfilled' && !attentionResult.value.retrospectives.available) failedSections.push('复盘');
      if (attentionResult.status === 'fulfilled' && !attentionResult.value.my_retro_actions.available) failedSections.push('复盘行动项');

      setInspirations(ideaResult.status === 'fulfilled' ? ideaResult.value.data : []);
      setInspirationTotal(ideaResult.status === 'fulfilled' ? ideaResult.value.total : null);
      if (attentionResult.status === 'fulfilled') setAttention(attentionResult.value);
      else {
        setAttention(null);
        setAttentionError(getUserFacingErrorMessage(attentionResult.reason, '工作台摘要暂时无法读取，请重试。'));
      }
      setAttentionLoading(false);

      setLoadIssues(failedSections);
      setDashboardIdentity(requestIdentity);
      setLoading(false);
    };

    void fetchDashboard();
    return () => { cancelled = true; };
  }, [dashboardReload, permissionsLoading, token, user]);

  useEffect(() => {
    if (!user) {
      setRecentActivityState({ userId: null, role: undefined, token: null, data: null, error: '', loading: true });
      return;
    }
    if (permissionsLoading) return;

    const requestUserId = user.id;
    const requestRole = user.role;
    const requestToken = token;
    let cancelled = false;
    setRecentActivityState((current) => ({
      userId: requestUserId,
      role: requestRole,
      token: requestToken,
      data: current.userId === requestUserId && current.role === requestRole && current.token === requestToken ? current.data : null,
      error: '',
      loading: true,
    }));
    getHomeActivity()
      .then((summary) => {
        if (!cancelled) setRecentActivityState((current) => current.userId === requestUserId && current.role === requestRole && current.token === requestToken
          ? { ...current, data: summary, error: '' }
          : current);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = getUserFacingErrorMessage(error, '最近变化暂时无法读取，请重试。');
        setRecentActivityState((current) => current.userId === requestUserId && current.role === requestRole && current.token === requestToken
          ? { ...current, error: message }
          : current);
      })
      .finally(() => {
        if (!cancelled) setRecentActivityState((current) => current.userId === requestUserId && current.role === requestRole && current.token === requestToken
          ? { ...current, loading: false }
          : current);
      });

    return () => { cancelled = true; };
  }, [permissionsLoading, recentActivityReload, token, user]);

  useEffect(() => {
    if (currentUserId === undefined || permissionsLoading || loading) return;

    if (!canViewCreatorMetrics) {
      setCreatorMetricsState({ userId: currentUserId, status: 'empty' });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setCreatorMetricsState({ userId: currentUserId, status: 'loading' });
    const timer = window.setTimeout(() => {
      void import('../api/creatorCenter')
        .then(({ getDouyinDashboard }) => cancelled ? null : getDouyinDashboard(undefined, controller.signal))
        .then((data) => {
          if (!cancelled && data) setCreatorMetricsState({ userId: currentUserId, status: 'ready', data });
        })
        .catch((error: unknown) => {
          if (cancelled || controller.signal.aborted) return;
          const message = error instanceof Error ? error.message : '';
          const noAvailableAccount = /未找到已同步抖音账号|尚未完成标准化同步/.test(message);
          setCreatorMetricsState({ userId: currentUserId, status: noAvailableAccount ? 'empty' : 'error' });
        });
    }, HOME_CREATOR_METRICS_DELAY_MS);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [canViewCreatorMetrics, creatorMetricsReload, currentUserId, loading, permissionsLoading]);

  const tasks = useMemo<HomeTaskItem[]>(() => {
    const result: HomeTaskItem[] = [];
    if (isManagementRole && actionableMessages.count > 0) {
      result.push({
        id: 'actionable-messages',
        category: 'message',
        title: '待处理消息',
        context: actionableMessages.messages[0]?.title || `${actionableMessages.count} 条消息有后续操作`,
        meta: `${actionableMessages.count} 条未读消息可直接跟进`,
        path: '/messages?filter=actionable',
        action: '处理消息',
        tone: 'violet',
        icon: MessageSquareText,
      });
    }
    if (isManagementRole && attention?.sync_anomalies.available) {
      attention.sync_anomalies.tasks.forEach((item) => result.push({
        id: `sync-anomaly-${item.id}`,
        category: 'sync',
        title: item.status === 'failed' ? '同步失败' : '同步未完整',
        context: item.account_name,
        meta: `${item.owner_name ? `${item.owner_name} · ` : ''}${formatBeijingDate(item.start_time)} ${formatBeijingTime(item.start_time, { hour: '2-digit', minute: '2-digit' })} · ${item.failed_count} 项未同步`,
        path: `/analytics/creator-center?account_id=${encodeURIComponent(item.account_uid)}`,
        action: '查看同步',
        tone: item.status === 'failed' ? 'coral' : 'amber',
        icon: CircleAlert,
      }));
    }
    (attention?.topics || []).forEach((topic) => {
      const label = topic.is_overdue ? '已逾期' : topic.is_stalled ? '阶段卡点' : '截止临近';
      result.push({
        id: `attention-${topic.id}`,
        category: 'attention',
        title: label,
        context: topic.title,
        meta: `${topic.assignee_name ? `负责人：${topic.assignee_name}` : '负责人待认领'} · ${topic.deadline ? `截止 ${formatBeijingDate(topic.deadline)}` : '进入选题查看下一步'}`,
        path: `/topics/${topic.id}`,
        action: '跟进选题',
        tone: topic.is_overdue ? 'coral' : topic.is_stalled ? 'amber' : 'primary',
        icon: CircleAlert,
      });
    });
    if (attention?.production_reviews.available) {
      attention.production_reviews.tasks.forEach((item) => result.push({
        id: `production-review-${item.id}`,
        category: 'production-review',
        title: '待审核稿件',
        context: item.topic_title,
        meta: `${item.version || '当前版本'} · ${item.assignee_name ? `选题负责人：${item.assignee_name}` : '选题负责人待确认'} · ${formatBeijingDate(item.updated_at)} ${formatBeijingTime(item.updated_at, { hour: '2-digit', minute: '2-digit' })}`,
        path: `/production/${item.id}?action=review`,
        action: '审核稿件',
        tone: 'amber',
        icon: FilePenLine,
      }));
    }
    if (hasPermission('topic:audit')) {
      (attention?.topic_stages.pending.topics || []).forEach((topic) => result.push({
        id: `audit-${topic.id}`,
        category: 'review',
        title: '审核选题',
        context: topic.title,
        meta: `${topic.creator_name || '团队成员'} · ${formatBeijingDate(topic.created_at)}`,
        path: `/topics/${topic.id}?action=audit`,
        action: '开始审核',
        tone: 'amber',
        icon: MessageSquareText,
      }));
    }

    (attention?.my_drafts.tasks || []).forEach((item) => result.push({
        id: `production-${item.id}`,
        category: 'draft',
        title: item.status === 'rejected' ? '处理退回稿件' : '继续写稿',
        context: item.topic_title || `创作记录 #${item.id}`,
        meta: `${item.version || '当前版本'} · ${formatBeijingTime(item.updated_at)}`,
        path: `/production/${item.id}`,
        action: item.status === 'rejected' ? '处理退回' : '继续写稿',
        tone: item.status === 'rejected' ? 'coral' : 'cyan',
        icon: FilePenLine,
        saveDocId: getProductionVersionRoomId(item.id, String(item.version)),
    }));

    (attention?.my_retro_actions.tasks || []).forEach((item) => result.push({
      id: `retro-action-${item.id}`,
      category: 'retro-action',
      title: '复盘行动项',
      context: item.title,
      meta: `${item.retro_title} · ${item.status === 'doing' ? '进行中' : '待处理'} · ${item.due_date ? `截止 ${formatBeijingDate(item.due_date)}` : '未设置截止日期'}`,
      path: `/retrospectives/${item.retro_id}`,
      action: '去处理',
      tone: 'violet',
      icon: CheckCircle2,
    }));

    if (hasPermission('workflow:publishing')) {
      (attention?.today_publishing.tasks || []).forEach((item) => result.push({
        id: `today-publishing-${item.id}`,
        category: 'publishing',
        title: '今日发布',
        context: `${item.topic_title} · ${getPlatformLabel(item.platform) || '平台待确认'}`,
        meta: `${formatBeijingDate(item.publish_time)} ${formatBeijingTime(item.publish_time, { hour: '2-digit', minute: '2-digit' })}`,
        path: `/publishing/${item.id}`,
        action: '去发布',
        tone: 'primary',
        icon: Send,
      }));
    }

    const role = user?.role;
    const isReviewFirst = role === 'admin' || role === 'director' || hasPermission('topic:audit') || hasPermission('production:update');
    return orderHomeTasks(result, { isManagementRole, isReviewFirst });
  }, [actionableMessages.count, actionableMessages.messages, attention, hasPermission, isManagementRole, user?.role]);

  const canReviewTopics = hasPermission('topic:audit');
  const canReviewProductions = hasPermission('production:update');
  const taskHeading = isManagementRole ? '团队今日重点' : canReviewTopics || canReviewProductions ? '审核与内容推进' : '我的今日任务';
  const baseTaskDescription = isManagementRole
    ? '优先处理待办消息和数据异常，再跟进团队选题与审核事项'
    : canReviewTopics || canReviewProductions
      ? '优先处理待审核内容，再跟进团队卡点和发布安排'
      : '优先继续自己的稿件，再跟进临近事项和发布安排';
  let taskDescription = !isManagementRole && hasPermission('workflow:publishing') && (attention?.today_publishing.total || 0) > 0
    ? `${baseTaskDescription} · 今日待处理发布 ${attention?.today_publishing.total} 项`
    : baseTaskDescription;
  if (!isManagementRole && attention?.production_reviews.available && attention.production_reviews.total > 0) taskDescription += ` · 待审稿件 ${attention.production_reviews.total} 篇（按现有权限范围）`;
  if (attention?.my_retro_actions.available && attention.my_retro_actions.total > 0) taskDescription += ` · 我的复盘行动项 ${attention.my_retro_actions.total} 项`;

  const reloadAttention = async () => {
    const requestIdentity: HomeDashboardIdentity = { userId: user?.id ?? null, role: user?.role, token };
    const isRequestCurrent = () => {
      const currentAuth = useAuthStore.getState();
      return currentAuth.user?.id === requestIdentity.userId
        && currentAuth.user?.role === requestIdentity.role
        && currentAuth.token === requestIdentity.token;
    };
    if (!user || !isRequestCurrent()) return;

    setAttentionLoading(true);
    setAttentionError('');
    try {
      const summary = await getHomeAttention();
      if (!isRequestCurrent()) return;
      setAttention(summary);
      setLoadIssues((current) => {
        const remaining = current.filter((section) => section !== '复盘' && section !== '复盘行动项');
        if (!summary.retrospectives.available) remaining.push('复盘');
        if (!summary.my_retro_actions.available) remaining.push('复盘行动项');
        return remaining;
      });
    } catch (error) {
      if (!isRequestCurrent()) return;
      setAttentionError(getUserFacingErrorMessage(error, '工作台摘要暂时无法读取，请重试。'));
    } finally {
      if (isRequestCurrent()) setAttentionLoading(false);
    }
  };
  const attentionTotal = attention?.counts.total ?? null;
  const taskSourcesUnavailable = Boolean(attentionError)
    || Boolean(attention && !attention.my_retro_actions.available)
    || Boolean(isManagementRole && actionableMessages.error);
  const taskSourcesLoading = Boolean(isManagementRole && actionableMessages.loading && !actionableMessages.messages.length && actionableMessages.count === 0);
  const currentRecentActivity = recentActivityState.userId === (currentUserId ?? null)
    && recentActivityState.role === user?.role
    && recentActivityState.token === token
    ? recentActivityState
    : { userId: currentUserId ?? null, role: user?.role, token, data: null, error: '', loading: true };
  const recentChanges = useMemo<HomeRecentChange[]>(() => (currentRecentActivity.data?.events || []).map((event) => ({
    id: event.id,
    type: event.label,
    title: event.title,
    detail: event.detail,
    time: event.occurred_at,
    path: event.path,
    tone: event.kind === 'version' ? 'cyan' : event.kind === 'review' ? 'violet' : event.kind === 'reply' ? 'primary' : 'amber',
  })), [currentRecentActivity.data]);
  const currentCreatorMetrics = canViewCreatorMetrics && creatorMetricsState.userId === user?.id
    ? creatorMetricsState
    : null;

  const stages: StageConfig[] = [
    { id: 'ideas', label: '灵感池', count: inspirationTotal, icon: Lightbulb, tone: 'amber', path: '/inspirations', items: inspirations.slice(0, 3).map((item) => ({ title: item.title })) },
    { id: 'pending', label: '待审', count: attention?.topic_stages.pending.total ?? null, icon: Clock3, tone: 'cyan', path: '/topics?status=pending', items: latestTopicPreviews(attention?.topic_stages.pending.topics || []) },
    { id: 'production', label: '创作中', count: attention?.topic_stages.production.total ?? null, icon: PenLine, tone: 'violet', path: '/topics?status=creation', items: latestTopicPreviews(attention?.topic_stages.production.topics || []) },
    { id: 'shooting', label: '成片', count: attention?.topic_stages.shooting.total ?? null, icon: Video, tone: 'success', path: '/topics?status=shooting', items: latestTopicPreviews(attention?.topic_stages.shooting.topics || []) },
    { id: 'publishing', label: '待发', count: attention?.topic_stages.publishing.total ?? null, icon: Send, tone: 'amber', path: '/topics?status=publishing', items: latestTopicPreviews(attention?.topic_stages.publishing.topics || []) },
    { id: 'completed', label: '已发', count: attention?.topic_stages.completed.total ?? null, icon: CheckCircle2, tone: 'primary', path: '/topics?status=completed', items: latestTopicPreviews(attention?.topic_stages.completed.topics || []) },
    { id: 'review', label: '复盘', count: attention?.retrospectives.available ? attention.retrospectives.total : null, icon: Sparkles, tone: 'violet', path: '/retrospectives', items: attention?.retrospectives.available ? attention.retrospectives.tasks.map((item) => ({
      title: item.title,
      detail: `周期 ${item.period_start}—${item.period_start.slice(0, 4) === item.period_end.slice(0, 4) ? item.period_end.slice(5) : item.period_end} · ${retrospectiveStatusText[item.status]}`,
    })) : [] },
  ];

  if (loading || permissionsLoading || !dashboardMatchesCurrentIdentity) {
    return <PageShell><span className="sr-only" role="status" aria-live="polite" aria-atomic="true">正在加载工作台…</span><StudioSkeletonCard /><div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]"><StudioSkeletonCard /><StudioSkeletonCard /></div><StudioSkeletonCard /></PageShell>;
  }

  return (
    <PageShell>
      <PageHeader
        title="工作台"
        description={`你好，${user?.name || user?.username || '伙伴'}。今天做什么、卡在哪里、谁需要处理，都在这里。`}
        actions={<><HomeActionButton onClick={() => navigate('/inspirations')}><Lightbulb className="h-4 w-4" />记灵感</HomeActionButton>{canWriteProduction ? <HomeActionButton onClick={() => navigate('/production?action=write')}><PenLine className="h-4 w-4" />写两句</HomeActionButton> : null}{canCreateTopic ? <HomeActionButton variant="primary" onClick={() => navigate('/topics/add')}><PenLine className="h-4 w-4" />新建选题</HomeActionButton> : null}</>}
      />

      {loadIssues.length > 0 ? <HomeGlassPanel className="flex flex-wrap items-center justify-between gap-4 border-studio-coral/35 p-5" role="alert"><div className="min-w-0"><p className="text-sm font-semibold text-studio-coral-contrast">工作台部分数据暂时无法读取</p><p className="mt-1 text-sm text-studio-text-secondary">{loadIssues.join('、')}不可用；其它已成功读取的数据仍可查看。请重试补全工作台信息。</p></div><HomeActionButton variant="ghost" onClick={() => setDashboardReload((current) => current + 1)}>重新加载工作台</HomeActionButton></HomeGlassPanel> : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <HomePriorityTaskPanel
          tasks={tasks}
          taskHeading={taskHeading}
          taskDescription={taskDescription}
          currentUserId={currentUserId}
          canCreateTopic={canCreateTopic}
          taskSourcesUnavailable={taskSourcesUnavailable}
          taskSourcesLoading={taskSourcesLoading}
          actionableMessageError={isManagementRole ? actionableMessages.error : ''}
          actionableMessagesLoading={actionableMessages.loading}
          onNavigate={navigate}
          onReloadMessages={actionableMessages.reload}
        />
        <HomeAttentionPanel
          summary={attention}
          error={attentionError}
          loading={attentionLoading}
          isManagementRole={isManagementRole}
          total={attentionTotal}
          crossModuleContent={isManagementRole ? homeCrossModuleReady ? <Suspense fallback={<div className="min-h-24" aria-busy="true" role="status">正在整理跨模块待处理事项…</div>}><HomeCrossModuleOverview
            summary={attention}
            isManagementRole
            hasTopicAudit={!permissionsLoading && hasPermission('topic:audit')}
            hasPublishingAccess={!permissionsLoading && hasPermission('workflow:publishing')}
            actionableMessageCount={!actionableMessages.loading && !actionableMessages.error ? actionableMessages.count : null}
            onNavigate={(path) => navigate(path)}
          /></Suspense> : <div className="min-h-24" aria-busy="true" role="status">正在整理跨模块待处理事项…</div> : null}
          onNavigate={navigate}
          onRetry={() => void reloadAttention()}
        />
      </div>

      <HomeGlassPanel className="overflow-visible">
        <div className="border-b border-studio-border-soft px-5 py-4"><h2 className="text-base font-semibold text-studio-text-primary">内容流</h2><p className="mt-1 text-xs text-studio-text-muted">从灵感到复盘，一眼看清每个阶段</p></div>
        <div className="overflow-x-auto p-4"><div className="grid min-w-[1050px] grid-cols-7 gap-2">{stages.map((stage, index) => <div key={stage.id} className="relative min-w-0">{index < stages.length - 1 ? <ChevronRight className="absolute -right-3 top-7 z-10 h-4 w-4 text-studio-text-muted" /> : null}<button type="button" onClick={() => navigate(stage.path)} className="h-full w-full rounded-card border border-studio-border-soft bg-studio-surface-soft/45 p-3 text-left transition hover:-translate-y-0.5 hover:border-studio-border-active hover:bg-studio-surface-elevated/65"><div className="flex items-center justify-between gap-2"><div className={`flex h-8 w-8 items-center justify-center rounded-button ${homeStageToneClasses[stage.tone as keyof typeof homeStageToneClasses] || homeStageToneClasses.primary}`}><stage.icon className="h-4 w-4" /></div><span className="xmt-data-number text-xl font-semibold text-studio-text-primary">{stage.count ?? '—'}</span></div><p className="mt-3 text-sm font-semibold text-studio-text-primary">{stage.label}</p><div className="mt-3 space-y-2">{stage.count === null ? <p className="text-xs text-studio-coral-contrast">暂时无法读取</p> : stage.items.length > 0 ? stage.items.map((item, itemIndex) => <div key={`${item.title}-${itemIndex}`}><p className="line-clamp-2 text-xs leading-snug text-studio-text-secondary">{item.title}</p>{item.detail ? <p className="line-clamp-2 text-[10px] leading-snug text-studio-text-secondary">{item.detail}</p> : null}{item.stageEnteredAt !== undefined ? <p className="line-clamp-2 text-[10px] leading-snug text-studio-text-secondary">{formatStageElapsed(item.stageEnteredAt)}</p> : null}</div>) : <p className="text-xs text-studio-text-secondary">当前没有内容</p>}</div></button></div>)}</div></div>
      </HomeGlassPanel>

      <HomeRecentChangesPanel
        activity={{ data: currentRecentActivity.data, error: currentRecentActivity.error, loading: currentRecentActivity.loading }}
        changes={recentChanges}
        creatorMetrics={currentCreatorMetrics}
        showChanges={showChanges}
        showPublishingNotice={hasPermission('workflow:publishing') && (attention?.today_publishing.total || 0) > tasks.filter((task) => task.category === 'publishing').length}
        pendingPublishingCount={attention?.today_publishing.total ?? null}
        onToggle={() => setShowChanges((current) => !current)}
        onRefreshActivity={() => setRecentActivityReload((current) => current + 1)}
        onRefreshCreatorMetrics={() => setCreatorMetricsReload((current) => current + 1)}
        onNavigate={navigate}
      />
    </PageShell>
  );
}
