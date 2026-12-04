import { lazy, Suspense } from 'react';
import { ArrowRight, CheckCircle2, ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { HomeTaskCategory } from '../../lib/homeTaskOrdering';
import HomeActionButton from './HomeActionButton';
import { HomeEmptyState, HomeGlassPanel, HomeStatusPill } from './HomePrimitives';
import { homeStageToneClasses, type HomeTone } from './homeTokens';

export type HomeTaskItem = {
  id: string;
  category: HomeTaskCategory;
  title: string;
  context: string;
  meta: string;
  path: string;
  action: string;
  tone: HomeTone;
  icon: LucideIcon;
  saveDocId?: string;
};

const ProductionDraftSaveStatus = lazy(() => new Promise<{ default: typeof import('../editor/ProductionDraftSaveStatus').ProductionDraftSaveStatus }>((resolve, reject) => {
  window.setTimeout(() => {
    void import('../editor/ProductionDraftSaveStatus')
      .then(({ ProductionDraftSaveStatus: Component }) => resolve({ default: Component }))
      .catch(reject);
  }, 300);
}));

type HomePriorityTaskPanelProps = {
  tasks: HomeTaskItem[];
  taskHeading: string;
  taskDescription: string;
  currentUserId?: number;
  canCreateTopic: boolean;
  taskSourcesUnavailable: boolean;
  taskSourcesLoading: boolean;
  actionableMessageError: string;
  actionableMessagesLoading: boolean;
  onNavigate: (path: string) => void;
  onReloadMessages: () => void;
};

export function HomePriorityTaskPanel({
  tasks,
  taskHeading,
  taskDescription,
  currentUserId,
  canCreateTopic,
  taskSourcesUnavailable,
  taskSourcesLoading,
  actionableMessageError,
  actionableMessagesLoading,
  onNavigate,
  onReloadMessages,
}: HomePriorityTaskPanelProps) {
  return (
    <HomeGlassPanel className="overflow-visible">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-border-soft px-5 py-4">
        <div><h2 className="text-base font-semibold text-studio-text-primary">{taskHeading}</h2><p className="mt-1 text-xs text-studio-text-muted">{taskDescription}</p></div>
        <HomeActionButton variant="ghost" onClick={() => onNavigate('/topics')}>进入选题管理 <ArrowRight className="h-4 w-4" /></HomeActionButton>
      </div>
      {actionableMessageError ? <div className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-border-soft p-4" role="alert"><p className="text-sm text-studio-text-secondary">{actionableMessageError}</p><HomeActionButton variant="ghost" disabled={actionableMessagesLoading} onClick={onReloadMessages}>{actionableMessagesLoading ? '正在重试…' : '重新加载'}</HomeActionButton></div> : null}
      {tasks.length > 0 ? <div className="divide-y divide-studio-border-soft">
        {tasks.map((task) => <div key={task.id} className="group flex flex-col gap-3 px-5 py-4 transition hover:bg-studio-surface-soft/55 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3"><div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-button ${homeStageToneClasses[task.tone as keyof typeof homeStageToneClasses] || homeStageToneClasses.primary}`}><task.icon className="h-5 w-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-studio-text-primary">{task.title}</p><HomeStatusPill tone={task.tone}>{task.action}</HomeStatusPill></div><p className="mt-1 truncate text-sm text-studio-text-secondary">{task.context}</p><p data-testid="home-priority-task-meta" className="mt-1 text-xs text-studio-text-secondary">{task.meta}</p>{task.saveDocId ? <Suspense fallback={<span role="status" className="mt-1 block text-xs text-studio-text-muted">正在读取保存状态…</span>}><ProductionDraftSaveStatus docId={task.saveDocId} userId={currentUserId} testId="home-draft-save-status" className="mt-1 block" /></Suspense> : null}</div></div>
          <HomeActionButton data-testid="home-priority-task" aria-label={`${task.action}：${task.title} · ${task.context}`} className="shrink-0" variant={task.tone === 'coral' ? 'danger' : 'primary'} onClick={() => onNavigate(task.path)}>{task.action}<ChevronRight className="h-4 w-4" /></HomeActionButton>
        </div>)}
      </div> : taskSourcesUnavailable ? <p className="p-5 text-sm text-studio-text-muted" role="status">部分任务来源暂时无法读取，当前无法确认是否还有待处理任务；请修复读取问题后重试。</p> : taskSourcesLoading ? <p className="p-5 text-sm text-studio-text-muted" role="status">正在确认是否有待处理消息…</p> : <HomeEmptyState icon={CheckCircle2} title="今天没有必须处理的任务" description={canCreateTopic ? '可以从记录灵感或创建选题开始下一轮内容生产。' : '可以从记录灵感开始下一轮内容生产。'} actionLabel={canCreateTopic ? '新建选题' : '记灵感'} onAction={() => onNavigate(canCreateTopic ? '/topics/add' : '/inspirations')} />}
    </HomeGlassPanel>
  );
}
