import {
  ArrowRight,
  ChevronLeft,
  Clock,
  FileText,
  GitBranch,
  PanelRight,
  PanelRightClose,
  Trash2,
  Users,
  Wifi,
} from 'lucide-react';
import PageHeading from '@/components/common/PageHeading';
import { ActionButton, GlassPanel, StatusPill } from '@/components/studio';
import type { Production } from '@/types';
import { formatBeijingTime } from '@/lib/utils';
import { syncTone, versionChangeLabel, type VersionEntry } from './productionDetailVersions';

type ProductionHeaderWorkflowAction = {
  label: string;
  testId?: string;
};

type ProductionDetailHeaderCardProps = {
  production: Pick<Production, 'topic_id' | 'topic_title' | 'version' | 'updated_at' | 'operator_name' | 'status'>;
  topicTitle?: string | null;
  statusLabel: string;
  statusTone: 'amber' | 'cyan' | 'success' | 'coral' | 'muted';
  syncStatus: string;
  syncLabel: string;
  editorLocked: boolean;
  supersededVersion?: string;
  canEditSelectedVersion: boolean;
  hasProductionMutation: boolean;
  writingFocused: boolean;
  canFocusWrite: boolean;
  timelineNodeCount: number;
  outlineHeadingCount: number;
  outlineEditorReady: boolean;
  showSidebar: boolean;
  selectedVersion: VersionEntry | null;
  showReturnToCurrent: boolean;
  workflowAction: ProductionHeaderWorkflowAction | null;
  showShootingAction: boolean;
  canDelete: boolean;
  deleting: boolean;
  saveMethodLabel: string;
  onBack: () => void;
  onNavigateToTopic: () => void;
  onContinueFromOutline: () => void;
  onEnterFocus: () => void;
  onToggleSidebar: () => void;
  onReturnToCurrent: () => void;
  onWorkflowAction: () => void;
  onCreateShooting: () => void;
  onDelete: () => void;
};

export default function ProductionDetailHeaderCard({
  production,
  topicTitle,
  statusLabel,
  statusTone,
  syncStatus,
  syncLabel,
  editorLocked,
  supersededVersion,
  canEditSelectedVersion,
  hasProductionMutation,
  writingFocused,
  canFocusWrite,
  timelineNodeCount,
  outlineHeadingCount,
  outlineEditorReady,
  showSidebar,
  selectedVersion,
  showReturnToCurrent,
  workflowAction,
  showShootingAction,
  canDelete,
  deleting,
  saveMethodLabel,
  onBack,
  onNavigateToTopic,
  onContinueFromOutline,
  onEnterFocus,
  onToggleSidebar,
  onReturnToCurrent,
  onWorkflowAction,
  onCreateShooting,
  onDelete,
}: ProductionDetailHeaderCardProps) {
  const currentVersion = production.version || 'v1.0';

  return (
    <GlassPanel className={writingFocused ? 'hidden' : 'overflow-hidden'}>
      <div className="flex flex-col gap-4 border-b border-studio-border-soft bg-[var(--xmt-overlay-tint)] px-4 py-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <ActionButton
            type="button"
            variant="icon"
            onClick={onBack}
            aria-label="返回创作管理"
            className="mt-1 !h-10 !w-10 !min-h-10 !min-w-10 !p-2"
            title="返回创作管理"
          >
            <ChevronLeft className="h-5 w-5" />
          </ActionButton>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <PageHeading className="max-w-[48rem] text-xl font-bold leading-snug text-studio-text-primary">
                {production.topic_title || '稿件创作工作台'}
              </PageHeading>
              <StatusPill tone={statusTone}>{statusLabel}</StatusPill>
              <StatusPill tone={syncTone(syncStatus)}>
                <Wifi className="h-3.5 w-3.5" />
                {syncLabel}
              </StatusPill>
              <StatusPill tone={editorLocked ? 'coral' : 'success'}>
                {editorLocked
                  ? `检测到新大版本 ${supersededVersion}`
                  : `${canEditSelectedVersion && !hasProductionMutation ? '正在编辑' : '正在查看'}当前最新版本 ${currentVersion}`}
              </StatusPill>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-studio-text-muted">
              <span>{currentVersion}</span>
              <ActionButton type="button" variant="ghost" onClick={onNavigateToTopic} className="min-h-10 !justify-start !px-0 text-xs font-normal text-studio-cyan-contrast hover:text-studio-primary-contrast">
                {topicTitle || production.topic_title || '关联选题'}
              </ActionButton>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {formatBeijingTime(production.updated_at)}
              </span>
              <span className="inline-flex items-center gap-1">
                <GitBranch className="h-3.5 w-3.5" />
                {timelineNodeCount} 个时间轴节点
              </span>
              <span className="inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5" />
                {production.operator_name || '当前协作者'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canFocusWrite && (
            <ActionButton onClick={onContinueFromOutline} disabled={outlineHeadingCount === 0 || !outlineEditorReady || hasProductionMutation} className="px-3 py-2" title={outlineHeadingCount === 0 ? '请先在选题大纲中设置标题' : `补入 ${outlineHeadingCount} 个大纲标题中尚未写入正文的小节`}>
              按大纲续写
            </ActionButton>
          )}
          {canFocusWrite && (
            <ActionButton onClick={onEnterFocus} disabled={hasProductionMutation} className="px-3 py-2">
              专注写作
            </ActionButton>
          )}
          <ActionButton onClick={onToggleSidebar} aria-expanded={showSidebar} className="px-3 py-2" title={showSidebar ? '收起版本历史' : '展开版本历史'}>
            {showSidebar ? <PanelRightClose className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
            版本历史
          </ActionButton>
          {showReturnToCurrent ? (
            <ActionButton onClick={onReturnToCurrent} disabled={hasProductionMutation} className="px-3 py-2">
              <FileText className="h-4 w-4" />
              返回当前版本
            </ActionButton>
          ) : null}
          {workflowAction ? (
            <ActionButton
              onClick={onWorkflowAction}
              variant="primary"
              className="px-3 py-2"
              data-testid={workflowAction.testId}
              disabled={hasProductionMutation}
              aria-busy={hasProductionMutation}
            >
              <ArrowRight className="h-4 w-4" />
              {workflowAction.label}
            </ActionButton>
          ) : showShootingAction ? (
            <ActionButton onClick={onCreateShooting} variant="primary" disabled={hasProductionMutation} className="px-3 py-2">
              <ArrowRight className="h-4 w-4" />
              成片制作
            </ActionButton>
          ) : null}
          {canDelete ? (
            <ActionButton
              onClick={onDelete}
              disabled={hasProductionMutation}
              aria-busy={deleting}
              className="border-studio-coral/35 px-3 py-2 text-studio-coral-contrast hover:bg-studio-coral/10"
              title="删除创作记录"
            >
              <Trash2 className="h-4 w-4" />
            </ActionButton>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 px-4 py-3 text-xs text-studio-text-secondary md:grid-cols-4">
        <div>
          <p className="text-studio-text-muted">当前版本</p>
          <p className="mt-1 font-semibold text-studio-text-primary">{selectedVersion?.version || production.version}</p>
        </div>
        <div>
          <p className="text-studio-text-muted">版本状态</p>
          <p className="mt-1 font-semibold text-studio-text-primary">{versionChangeLabel(selectedVersion?.changeType)}</p>
        </div>
        <div>
          <p className="text-studio-text-muted">保存方式</p>
          <p className="mt-1 font-semibold text-studio-text-primary" data-testid="production-save-method">{saveMethodLabel}</p>
        </div>
        <div>
          <p className="text-studio-text-muted">审核状态</p>
          <p className="mt-1 font-semibold text-studio-text-primary">{statusLabel}</p>
        </div>
      </div>
    </GlassPanel>
  );
}
