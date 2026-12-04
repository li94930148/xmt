import { CalendarDays, UserRound } from 'lucide-react';
import { GlassPanel } from '../studio';
import type { RetrospectiveDetail, RetrospectivePermissions } from '../../api/retrospectives';
import RetroStatusPill from './RetroStatusPill';
import {
  formatDate,
  formatDateTime,
  retroCategoryLabels,
  retroScopeLabels,
} from './retroLabels';

export function RetroDetailOverviewPanel({ detail }: { detail: RetrospectiveDetail }) {
  const { retrospective, template, snapshots, actions } = detail;
  const categoryLabel = retrospective.templateCategory
    ? retroCategoryLabels[retrospective.templateCategory]
    : '-';

  return (
    <GlassPanel className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <RetroStatusPill status={retrospective.status} />
            <span className="rounded-full border border-studio-border-soft px-3 py-1 text-xs text-studio-text-secondary">
              {categoryLabel}
            </span>
            <span className="rounded-full border border-studio-border-soft px-3 py-1 text-xs text-studio-text-secondary">
              {retroScopeLabels[retrospective.scopeType]}
            </span>
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-studio-text-secondary">
            <CalendarDays className="h-4 w-4" />
            {formatDate(retrospective.periodStart)} 至 {formatDate(retrospective.periodEnd)}
          </p>
        </div>
        <div className="grid gap-3 text-sm text-studio-text-secondary sm:grid-cols-2 lg:grid-cols-4">
          <div><span className="block text-xs">负责人</span><strong className="text-studio-text-primary">{retrospective.ownerName || '-'}</strong></div>
          <div><span className="block text-xs">创建人</span><strong className="text-studio-text-primary">{retrospective.creatorName || '-'}</strong></div>
          <div><span className="block text-xs">更新时间</span><strong className="text-studio-text-primary">{formatDateTime(retrospective.updatedAt)}</strong></div>
          <div><span className="block text-xs">版本</span><strong className="text-studio-text-primary">v{retrospective.version}</strong></div>
        </div>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <div className="rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4">
          <p className="text-xs text-studio-text-secondary">模板</p>
          <p className="mt-1 font-semibold text-studio-text-primary">{template?.name || retrospective.templateName || '-'}</p>
        </div>
        <div className="rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4">
          <p className="text-xs text-studio-text-secondary">快照指标</p>
          <p className="mt-1 font-semibold text-studio-text-primary">{snapshots.length} 项</p>
        </div>
        <div className="rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4">
          <p className="text-xs text-studio-text-secondary">行动项</p>
          <p className="mt-1 flex items-center gap-2 font-semibold text-studio-text-primary">
            <UserRound className="h-4 w-4" />
            {actions.length} 项
          </p>
        </div>
      </div>
    </GlassPanel>
  );
}

export function RetroPermissionStatePanel({ permissions }: { permissions: RetrospectivePermissions }) {
  return (
    <GlassPanel className="p-5">
      <h2 className="text-lg font-bold text-studio-text-primary">权限状态</h2>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between"><dt className="text-studio-text-secondary">可编辑</dt><dd className="text-studio-text-primary">{permissions.canEdit ? '是' : '否'}</dd></div>
        <div className="flex justify-between"><dt className="text-studio-text-secondary">可发布</dt><dd className="text-studio-text-primary">{permissions.canPublish ? '是' : '否'}</dd></div>
        <div className="flex justify-between"><dt className="text-studio-text-secondary">可归档</dt><dd className="text-studio-text-primary">{permissions.canArchive ? '是' : '否'}</dd></div>
        <div className="flex justify-between"><dt className="text-studio-text-secondary">行动项管理</dt><dd className="text-studio-text-primary">{permissions.canManageActions ? '是' : '否'}</dd></div>
      </dl>
    </GlassPanel>
  );
}
