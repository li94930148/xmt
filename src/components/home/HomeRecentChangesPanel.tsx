import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DouyinDashboardData } from '../../api/creatorCenter';
import type { HomeActivitySummary } from '../../api';
import { formatBeijingDate, formatBeijingTime } from '../../lib/dateFormat';
import HomeActionButton from './HomeActionButton';
import { HomeEmptyState, HomeGlassPanel, HomeStatusPill } from './HomePrimitives';
import type { HomeTone } from './homeTokens';

export type HomeRecentChange = {
  id: string;
  type: string;
  title: string;
  detail: string;
  time: string;
  path: string;
  tone: HomeTone;
};

export type HomeCreatorMetricsState =
  | { userId: number; status: 'loading' | 'empty' | 'error' }
  | { userId: number; status: 'ready'; data: DouyinDashboardData };

type HomeActivityViewState = {
  data: HomeActivitySummary | null;
  error: string;
  loading: boolean;
};

type HomeRecentChangesPanelProps = {
  activity: HomeActivityViewState;
  changes: HomeRecentChange[];
  creatorMetrics: HomeCreatorMetricsState | null;
  showChanges: boolean;
  showPublishingNotice: boolean;
  pendingPublishingCount: number | null;
  onToggle: () => void;
  onRefreshActivity: () => void;
  onRefreshCreatorMetrics: () => void;
  onNavigate: (path: string) => void;
};

export function HomeRecentChangesPanel({
  activity,
  changes,
  creatorMetrics,
  showChanges,
  showPublishingNotice,
  pendingPublishingCount,
  onToggle,
  onRefreshActivity,
  onRefreshCreatorMetrics,
  onNavigate,
}: HomeRecentChangesPanelProps) {
  const creatorData = creatorMetrics?.status === 'ready' ? creatorMetrics.data : null;
  const weeklyPlayGrowth = creatorData?.growth_7d ?? null;
  const weeklyPlays = weeklyPlayGrowth?.plays ?? null;
  const currentFans = creatorData?.metrics.fans_count ?? null;
  const hasCreatorMetric = weeklyPlays !== null || currentFans !== null;

  return (
    <HomeGlassPanel>
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 id="home-recent-changes-title" className="text-base font-semibold text-studio-text-primary">最近变化</h2>
          <p className="mt-1 text-xs text-studio-text-muted">可追溯的稿件版本、批注和选题阶段变化</p>
        </div>
        <HomeActionButton type="button" variant="ghost" aria-label={showChanges ? '收起最近变化' : '展开最近变化'} aria-expanded={showChanges} aria-controls="home-recent-changes-content" onClick={onToggle} className="min-h-10 shrink-0 gap-2 px-3">
          <span>{showChanges ? '收起' : '展开'}</span>
          {showChanges ? <ChevronDown aria-hidden="true" className="h-5 w-5" /> : <ChevronRight aria-hidden="true" className="h-5 w-5" />}
        </HomeActionButton>
        {activity.data && !activity.loading && !activity.error ? <HomeActionButton aria-label="刷新最近变化" variant="ghost" onClick={onRefreshActivity}>刷新</HomeActionButton> : null}
      </div>
      {showPublishingNotice ? <p className="-mt-3 text-xs text-studio-text-muted">今日待发布 {pendingPublishingCount ?? 0} 项，当前任务区显示其中优先事项。</p> : null}
      <div id="home-recent-changes-content" role="region" aria-labelledby="home-recent-changes-title" hidden={!showChanges} className={showChanges ? 'border-t border-studio-border-soft' : undefined}>
        {showChanges ? <>
          {creatorMetrics?.status === 'loading' ? <p className="px-5 py-3 text-xs text-studio-text-muted" role="status">正在读取可用的抖音数据…</p> : null}
          {creatorMetrics?.status === 'error' ? <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" role="alert"><p className="text-sm text-studio-coral-contrast">运营数据暂时无法读取，请重试。</p><HomeActionButton variant="ghost" onClick={onRefreshCreatorMetrics}>重试运营数据</HomeActionButton></div> : null}
          {hasCreatorMetric && creatorData ? <section aria-label="近 7 天播放与粉丝数据" className="border-b border-studio-border-soft px-5 py-4">
            <h3 className="text-sm font-semibold text-studio-text-primary">运营数据</h3>
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              {weeklyPlays !== null ? <div className="rounded-card border border-studio-border-soft bg-studio-surface-soft/45 px-4 py-3"><dt className="text-xs text-studio-text-secondary">近 7 天播放变化</dt><dd className="xmt-data-number mt-1 text-xl font-semibold text-studio-text-primary">{weeklyPlays.toLocaleString('zh-CN')}</dd></div> : null}
              {currentFans !== null ? <div className="rounded-card border border-studio-border-soft bg-studio-surface-soft/45 px-4 py-3"><dt className="text-xs text-studio-text-muted">粉丝总数</dt><dd className="xmt-data-number mt-1 text-xl font-semibold text-studio-text-primary">{currentFans.toLocaleString('zh-CN')}</dd></div> : null}
            </dl>
            <p className="mt-3 text-xs text-studio-text-secondary">
              {weeklyPlays !== null ? '统计口径：近 7 天按北京时间自然日计算，包含当天。' : '近 7 天播放变化暂不可用。'}{' '}
              {weeklyPlays !== null ? creatorData.data_source === 'douyin_official_export'
                ? `播放变化来自官方逐日数据；采集时间：${weeklyPlayGrowth?.collected_at ? formatBeijingTime(weeklyPlayGrowth.collected_at, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未知'}；数据截至：${weeklyPlayGrowth?.observed_through_date ? formatBeijingDate(weeklyPlayGrowth.observed_through_date) : '未知'}。`
                : creatorData.data_source === 'douyin_creator_center_collection'
                  ? `播放变化来自抖音采集快照；数据截至：${weeklyPlayGrowth?.observed_through_date ? formatBeijingDate(weeklyPlayGrowth.observed_through_date) : '未知'}；精确采集时间未知。`
                  : `播放变化的数据来源未确认；数据截至：${weeklyPlayGrowth?.observed_through_date ? formatBeijingDate(weeklyPlayGrowth.observed_through_date) : '未知'}；精确观测时间未知。`
                : ''}{' '}
              {currentFans !== null ? `粉丝数是最近一次可用的总量，不代表本周新增；观测日期：${creatorData.metrics.fans_observed_on ? formatBeijingDate(creatorData.metrics.fans_observed_on) : '未知'}。` : ''}
            </p>
          </section> : null}
          <div className="divide-y divide-studio-border-soft">
            {activity.error ? <div className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert"><div><p className="text-sm text-studio-coral-contrast">{activity.error}</p>{activity.data ? <p className="mt-1 text-xs text-studio-text-secondary">仍显示最近一次成功读取的数据，可能不是最新。</p> : null}</div><HomeActionButton variant="ghost" disabled={activity.loading} onClick={onRefreshActivity}>{activity.loading ? '正在重试…' : '重新加载'}</HomeActionButton></div> : null}
            {activity.loading && !activity.data ? <p className="p-5 text-sm text-studio-text-muted" role="status">正在读取最近变化…</p> : null}
            {activity.loading && activity.data ? <p className="p-4 text-sm text-studio-text-muted" role="status">正在更新最近变化；上次成功读取的内容仍可查看。</p> : null}
            {activity.data && changes.length > 0 ? changes.map((change) => <button key={change.id} type="button" onClick={() => onNavigate(change.path)} className="grid w-full gap-2 px-5 py-3 text-left transition hover:bg-studio-surface-soft/55 sm:grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_150px] sm:items-center"><HomeStatusPill className="justify-self-start" tone={change.tone}>{change.type}</HomeStatusPill><span className="truncate text-sm font-medium text-studio-text-primary">{change.title}</span><span className="truncate text-sm text-studio-text-secondary">{change.detail}</span><span className="text-xs text-studio-text-muted sm:text-right">{formatBeijingTime(change.time)}</span></button>) : null}
            {activity.data && changes.length === 0 && !activity.error && !activity.loading ? <HomeEmptyState title="还没有最近变化" description="有新的稿件版本、批注或选题阶段变化后会显示在这里。" /> : null}
          </div>
        </> : null}
      </div>
    </HomeGlassPanel>
  );
}
