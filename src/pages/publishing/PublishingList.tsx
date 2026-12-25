import {
  Calendar,
  Edit3,
  ExternalLink,
  FileText,
  Heart,
  Link2,
  MessageCircle,
  Play,
  Share2,
  Trash2,
  UserRound,
} from 'lucide-react';
import LoadingState from '../../components/common/LoadingState';
import ActionButton from '../../components/studio/ActionButton';
import GlassPanel from '../../components/studio/GlassPanel';
import PlatformBadge from '../../components/studio/PlatformBadge';
import ResponsiveTableShell from '../../components/studio/ResponsiveTableShell';
import SearchBar from '../../components/studio/SearchBar';
import StatusPill from '../../components/studio/StatusPill';
import StudioEmptyState from '../../components/studio/EmptyState';
import { getWorkflowStatusLabel } from '../../platform/workflow-status-labels';
import { Publishing as PublishingType } from '../../types';
import { formatBeijingDate } from '../../lib/utils';
import { getNextAction, metricSourceLabels, statusTone } from './presentation';

interface PublishingListProps {
  listError: string | null;
  loading: boolean;
  publishings: PublishingType[];
  searchTerm: string;
  writesLocked: boolean;
  page: number;
  pageSize: number;
  total: number;
  canManageDouyinLinks: boolean;
  savingDouyinLink: boolean;
  onSearchChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onAdd: () => void;
  onView: (publishing: PublishingType) => void;
  onOpenDouyinLink: (publishing: PublishingType) => void;
  onEdit: (publishing: PublishingType) => void;
  onRequestDelete: (publishing: PublishingType) => void;
}

export default function PublishingList({
  listError,
  loading,
  publishings,
  searchTerm,
  writesLocked,
  page,
  pageSize,
  total,
  canManageDouyinLinks,
  savingDouyinLink,
  onSearchChange,
  onPageChange,
  onAdd,
  onView,
  onOpenDouyinLink,
  onEdit,
  onRequestDelete,
}: PublishingListProps) {
  return (
    <>
      <GlassPanel className="p-4">
        <SearchBar
          id="publishing-search"
          name="publishing-search"
          aria-label="搜索发布记录"
          maxLength={200}
          value={searchTerm}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="搜索选题标题或发布平台..."
          className="max-w-xl"
        />
      </GlassPanel>

      {loading ? (
        <LoadingState type="section" text="正在加载发布记录..." />
      ) : listError && publishings.length === 0 ? null : (
        publishings.length === 0 ? (
        <StudioEmptyState
          icon={FileText}
          title="暂无发布记录"
          description={searchTerm.trim() ? '没有匹配当前搜索条件的发布记录。' : '添加发布任务后，会在这里形成多平台节奏表。'}
          actionLabel={writesLocked ? undefined : '添加发布记录'}
          onAction={writesLocked ? undefined : onAdd}
        />
        ) : (
        <ResponsiveTableShell>
          <table className="min-w-[1080px] w-full">
            <thead>
              <tr className="border-b border-studio-border-soft bg-studio-surface-soft text-left text-xs font-semibold uppercase tracking-wide text-studio-text-secondary">
                <th className="px-5 py-4">内容</th>
                <th className="px-5 py-4">平台</th>
                <th className="px-5 py-4">发布时间</th>
                <th className="px-5 py-4">数据</th>
                <th className="px-5 py-4">状态</th>
                <th className="px-5 py-4">下一步</th>
                <th className="sticky right-0 z-20 w-[152px] min-w-[152px] border-l border-studio-border-soft bg-studio-surface-soft px-1 py-4 text-right sm:w-[208px] sm:min-w-[208px] sm:px-4">操作</th>
              </tr>
            </thead>
            <tbody>
              {publishings.map((publishing) => (
                <tr key={publishing.id} className="group border-b border-studio-border-soft/70 transition hover:bg-studio-surface-soft">
                  <td className="px-2 py-4 sm:px-5">
                    <button
                      type="button"
                      onClick={() => onView(publishing)}
                      disabled={writesLocked}
                      className="flex min-w-0 items-start gap-3 text-left"
                    >
                      <span className="mt-0.5 hidden h-9 w-9 shrink-0 items-center justify-center rounded-button border border-studio-border-soft bg-studio-surface-soft text-studio-cyan sm:flex">
                        <FileText className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="line-clamp-2 font-semibold text-studio-text-primary group-hover:text-studio-cyan-contrast">
                          {publishing.topic_title || '未命名发布内容'}
                        </span>
                        {publishing.data_source === 'douyin' ? (
                          <span className="mt-1 block line-clamp-1 text-xs text-studio-cyan-contrast" title={publishing.douyin_title || undefined}>
                            抖音作品{publishing.douyin_title && publishing.douyin_title !== publishing.topic_title ? ` · ${publishing.douyin_title}` : ''}
                          </span>
                        ) : null}
                        <span className="mt-1 flex items-center gap-1 text-xs text-studio-text-secondary">
                          <UserRound className="h-3.5 w-3.5" />
                          {publishing.operator_name || '未分配'}
                        </span>
                      </span>
                    </button>
                  </td>
                  <td className="px-5 py-4">
                    <PlatformBadge platform={publishing.platform} />
                  </td>
                  <td className="px-5 py-4 text-sm text-studio-text-secondary">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-studio-text-muted" />
                      {formatBeijingDate(publishing.publish_time)}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex flex-wrap gap-3 text-xs">
                      <span className="flex items-center gap-1 text-studio-cyan-contrast" title={`播放量 · ${metricSourceLabels[publishing.views_source || 'unavailable']}`}>
                        <Play className="h-3.5 w-3.5" />
                        {publishing.views ? publishing.views.toLocaleString() : 0}
                        <span className="text-[10px] text-studio-text-secondary">{metricSourceLabels[publishing.views_source || 'unavailable']}</span>
                      </span>
                      <span className="flex items-center gap-1 text-studio-coral-contrast" title={`点赞量 · ${metricSourceLabels[publishing.likes_source || 'unavailable']}`}>
                        <Heart className="h-3.5 w-3.5" />
                        {publishing.likes ? publishing.likes.toLocaleString() : 0}
                        <span className="text-[10px] text-studio-text-secondary">{metricSourceLabels[publishing.likes_source || 'unavailable']}</span>
                      </span>
                      <span className="flex items-center gap-1 text-studio-success-contrast" title={`分享量 · ${metricSourceLabels[publishing.shares_source || 'unavailable']}`}>
                        <Share2 className="h-3.5 w-3.5" />
                        {publishing.shares ? publishing.shares.toLocaleString() : 0}
                        <span className="text-[10px] text-studio-text-secondary">{metricSourceLabels[publishing.shares_source || 'unavailable']}</span>
                      </span>
                      <span className="flex items-center gap-1 text-studio-violet-contrast" title={`评论量 · ${metricSourceLabels[publishing.comments_source || 'unavailable']}`}>
                        <MessageCircle className="h-3.5 w-3.5" />
                        {publishing.comments ? publishing.comments.toLocaleString() : 0}
                        <span className="text-[10px] text-studio-text-secondary">{metricSourceLabels[publishing.comments_source || 'unavailable']}</span>
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <StatusPill tone={statusTone[publishing.status] || 'muted'}>
                      {getWorkflowStatusLabel('publishing', publishing.status)}
                    </StatusPill>
                  </td>
                  <td className="px-5 py-4 text-sm font-medium text-studio-text-secondary">{getNextAction(publishing.status)}</td>
                  <td className="sticky right-0 z-10 w-[152px] min-w-[152px] border-l border-studio-border-soft bg-studio-surface px-1 py-4 transition-colors group-hover:bg-studio-surface-soft sm:w-[208px] sm:min-w-[208px] sm:px-4">
                    <div className="flex flex-wrap items-center justify-end gap-1 opacity-100 transition-opacity md:opacity-70 md:group-hover:opacity-100">
                      {canManageDouyinLinks ? (
                        <ActionButton
                          type="button"
                          variant="icon"
                          onClick={() => onOpenDouyinLink(publishing)}
                          disabled={savingDouyinLink || writesLocked}
                          className={`h-10 w-10 min-h-10 min-w-10 p-2 ${publishing.douyin_work_id ? 'border-studio-cyan/40 bg-studio-cyan/10 text-studio-cyan-contrast' : 'border-studio-border-soft bg-studio-surface-soft text-studio-text-secondary hover:border-studio-border-active hover:text-studio-text-primary'}`}
                          title={publishing.douyin_work_id ? '调整抖音作品关联' : '关联抖音作品'}
                          aria-label={`${publishing.douyin_work_id ? '调整抖音作品关联' : '关联抖音作品'} ${publishing.topic_title || '未命名发布内容'}`}
                        >
                          <Link2 className="h-4 w-4" />
                        </ActionButton>
                      ) : null}
                      <ActionButton
                        type="button"
                        variant="icon"
                        onClick={() => onEdit(publishing)}
                        disabled={writesLocked}
                        className="h-10 w-10 min-h-10 min-w-10 p-2 text-studio-text-secondary transition hover:border-studio-border-active hover:text-studio-text-primary"
                        title="编辑"
                        aria-label={`编辑发布记录 ${publishing.topic_title || '未命名发布内容'}`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </ActionButton>
                      {publishing.url ? (
                        <a
                          href={publishing.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="xmt-btn xmt-btn-secondary inline-flex h-10 w-10 min-h-10 min-w-10 items-center justify-center p-2 text-studio-text-secondary transition hover:border-studio-border-active hover:text-studio-text-primary"
                          title="打开链接"
                          aria-label={`打开发布链接 ${publishing.topic_title || '未命名发布内容'}`}
                        >
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      ) : null}
                      <ActionButton
                        type="button"
                        variant="danger"
                        onClick={() => onRequestDelete(publishing)}
                        disabled={writesLocked}
                        className="h-10 w-10 min-h-10 min-w-10 p-2"
                        title="删除"
                        aria-label={`删除发布记录 ${publishing.topic_title || '未命名发布内容'}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </ActionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableShell>
        )
      )}

      {total > pageSize ? (
        <div className="flex items-center justify-between gap-3 text-sm text-studio-text-secondary">
          <span>共 {total} 条，第 {page} / {Math.ceil(total / pageSize)} 页</span>
          <div className="flex gap-2">
            <ActionButton type="button" variant="ghost" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>上一页</ActionButton>
            <ActionButton type="button" variant="ghost" disabled={page >= Math.ceil(total / pageSize)} onClick={() => onPageChange(page + 1)}>下一页</ActionButton>
          </div>
        </div>
      ) : null}

    </>
  );
}
