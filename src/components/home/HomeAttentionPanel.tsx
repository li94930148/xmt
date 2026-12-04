import { CheckCircle2, ChevronRight, CircleAlert, Clock3 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { HomeAttentionSummary } from '../../api';
import type { TopicStatus } from '../../types';
import { formatBeijingDate } from '../../lib/dateFormat';
import HomeActionButton from './HomeActionButton';
import { HomeEmptyState, HomeGlassPanel, HomeStatusPill } from './HomePrimitives';
import type { HomeTone } from './homeTokens';
import { formatStageElapsed } from './homeFormatters';

const topicStatusText: Record<TopicStatus, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已退回',
  production: '创作中',
  shooting: '成片制作',
  publishing: '待发布',
  completed: '已发布',
};

type HomeAttentionPanelProps = {
  summary: HomeAttentionSummary | null;
  error: string;
  loading: boolean;
  isManagementRole: boolean;
  total: number | null;
  crossModuleContent?: ReactNode;
  onNavigate: (path: string) => void;
  onRetry: () => void;
};

export function HomeAttentionPanel({ summary, error, loading, isManagementRole, total, crossModuleContent, onNavigate, onRetry }: HomeAttentionPanelProps) {
  const topics = summary?.topics || [];
  const tone: HomeTone = total === null ? 'muted' : total > 0 ? 'coral' : summary?.counts.stage_time_unknown ? 'amber' : 'success';

  return (
    <HomeGlassPanel>
      <div className="flex items-center justify-between border-b border-studio-border-soft px-5 py-4"><div><h2 className="text-base font-semibold text-studio-text-primary">{isManagementRole ? '团队工作概览' : summary?.scope === 'all-visible-content' ? '团队选题关注' : '我的选题关注'}</h2><p className="mt-1 text-xs text-studio-text-muted">{isManagementRole ? '选题、审核、发布、同步和待办消息' : summary ? `逾期 ${summary.counts.overdue} · 阶段超过 2 天 ${summary.counts.stalled} · 截止临近 ${summary.counts.due_soon}${summary.counts.stage_time_unknown > 0 ? ` · 阶段时间待确认 ${summary.counts.stage_time_unknown}` : ''}` : '逾期、长时间未推进或即将截止的内容'}</p></div>{isManagementRole ? null : <HomeStatusPill tone={tone}>{total ?? '—'}</HomeStatusPill>}</div>
      {crossModuleContent}
      {isManagementRole ? <div className="flex items-center justify-between px-5 pt-3"><h3 className="text-sm font-semibold text-studio-text-primary">选题卡点</h3><HomeStatusPill tone={tone}>{total ?? '—'}</HomeStatusPill></div> : null}
      {error ? <div className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert"><p className="text-sm text-studio-coral-contrast">{error}</p><HomeActionButton variant="ghost" disabled={loading} onClick={onRetry}>{loading ? '正在重试…' : '重新加载'}</HomeActionButton></div> : loading ? <p className="p-4 text-sm text-studio-text-muted" role="status">正在整理需要关注的内容…</p> : topics.length > 0 ? <div className="space-y-2 p-3">{topics.map((topic) => {
        const reason = topic.is_overdue
          ? `已超过截止时间 · ${formatBeijingDate(topic.deadline)}`
          : topic.is_stalled
            ? `${formatStageElapsed(topic.stage_entered_at)} · 本阶段已超过 2 天`
            : `截止临近 · ${formatBeijingDate(topic.deadline)}`;
        return <button key={topic.id} type="button" onClick={() => onNavigate(`/topics/${topic.id}`)} className="flex w-full items-start gap-3 rounded-card border border-studio-border-soft bg-studio-surface-soft/45 p-3 text-left transition hover:border-studio-border-active hover:bg-studio-surface-elevated/60"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-studio-coral" /><div className="min-w-0 flex-1"><p className="line-clamp-2 text-sm font-semibold text-studio-text-primary">{topic.title}</p><p className="mt-1 text-xs text-studio-coral-contrast">{reason}</p><p className="mt-1 text-xs text-studio-text-muted">{topicStatusText[topic.status as TopicStatus] || '状态待确认'} · {topic.assignee_name || '待认领'}</p></div><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-studio-text-muted" /></button>;
      })}{total !== null && total > topics.length ? <p className="px-1 pt-1 text-xs text-studio-text-muted">先显示最需要处理的 {topics.length} 条，共 {total} 条。</p> : null}</div> : summary && summary.counts.stage_time_unknown > 0 ? <HomeEmptyState icon={Clock3} title="目前没有逾期或已确认卡点内容" description={`${summary.counts.stage_time_unknown} 项内容的当前阶段时间待确认，暂不计入卡点；这不代表它们一定没有卡点。`} /> : <HomeEmptyState icon={CheckCircle2} title="目前没有逾期或卡点内容" description="临近截止事项和超过两天未推进的内容会显示在这里。" />}
    </HomeGlassPanel>
  );
}
