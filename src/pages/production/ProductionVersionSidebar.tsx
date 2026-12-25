import { lazy, Suspense } from 'react';
import { ArrowRight, PanelRight, PanelRightClose, Save } from 'lucide-react';
import { ActionButton, EmptyState, GlassPanel, StatusPill } from '@/components/studio';
import type { Production } from '@/types';
import { formatBeijingTime, formatUtcToBeijingTime } from '@/lib/utils';
import { versionSyncLabel, type VersionEntry } from './productionDetailVersions';

const ProductionOriginPanel = lazy(() => import('@/components/production/ProductionOriginPanel'));

type ProductionVersionSidebarProps = {
  production: Pick<Production, 'id' | 'topic_id' | 'topic_title' | 'origin_source_type' | 'origin_source_content_snapshot' | 'origin_source_outline_version' | 'origin_source_topic_id'>;
  topicTitle?: string | null;
  entries: VersionEntry[];
  historyCount: number;
  historyTotal: number;
  historyLoading: boolean;
  historyLoadError: boolean;
  selectedVersionId: string;
  showSidebar: boolean;
  writingFocused: boolean;
  requestedHistoryUnavailable: boolean;
  hasProductionMutation: boolean;
  canEditSelectedVersion: boolean;
  editorLocked: boolean;
  isDraft: boolean;
  versionSaving: 'minor' | 'major' | null;
  reviewSubmitPhase: 'preparing' | 'submitting' | null;
  onToggleSidebar: () => void;
  onSelectVersion: (versionId: string) => void;
  onLoadMoreHistory: () => void;
  onRetryHistory: () => void;
  onStartEditing: () => void;
  onVersionedSave: (action: 'minor' | 'major') => void;
  onSubmitReview: () => void;
  onNavigateToTopic: () => void;
};

export default function ProductionVersionSidebar({
  production,
  topicTitle,
  entries,
  historyCount,
  historyTotal,
  historyLoading,
  historyLoadError,
  selectedVersionId,
  showSidebar,
  writingFocused,
  requestedHistoryUnavailable,
  hasProductionMutation,
  canEditSelectedVersion,
  editorLocked,
  isDraft,
  versionSaving,
  reviewSubmitPhase,
  onToggleSidebar,
  onSelectVersion,
  onLoadMoreHistory,
  onRetryHistory,
  onStartEditing,
  onVersionedSave,
  onSubmitReview,
  onNavigateToTopic,
}: ProductionVersionSidebarProps) {
  const canOperateOnSelectedVersion = canEditSelectedVersion && !editorLocked && !requestedHistoryUnavailable;

  return (
    <GlassPanel className={`flex flex-col self-start overflow-visible ${writingFocused ? 'hidden' : ''}`}>
      <div className="flex items-center justify-between border-b border-studio-border-soft px-5 py-4">
        <div>
          <p className="text-xs font-semibold text-studio-text-muted">版本历史</p>
          <h2 id="production-version-history-heading" className="mt-1 text-sm font-semibold text-studio-text-primary">版本记录</h2>
        </div>
        <ActionButton
          type="button"
          variant="icon"
          onClick={onToggleSidebar}
          className="!h-10 !w-10 !min-h-10 !min-w-10 !p-2"
          aria-expanded={showSidebar}
          aria-label={showSidebar ? '收起版本历史' : '展开版本历史'}
          title={showSidebar ? '收起版本历史' : '展开版本历史'}
        >
          {showSidebar ? <PanelRightClose className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
        </ActionButton>
      </div>

      <div className="space-y-5 p-5">
        <div className={`space-y-2 ${showSidebar ? '' : 'hidden'}`}>
          {historyLoadError ? (
            <div role="status" className="space-y-2 rounded-card border border-studio-border-soft p-3">
              <p className="text-sm text-studio-text-secondary">版本历史暂不可用，请重试读取。</p>
              <ActionButton type="button" variant="secondary" disabled={historyLoading || hasProductionMutation} onClick={onRetryHistory} className="w-full">
                {historyLoading ? '正在读取历史…' : '重新读取版本历史'}
              </ActionButton>
            </div>
          ) : entries.length > 0 ? (
            <div role="group" aria-labelledby="production-version-history-heading" className="space-y-2">
              {entries.map((entry) => {
                const isSelected = selectedVersionId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectVersion(entry.id)}
                    disabled={requestedHistoryUnavailable || hasProductionMutation}
                    className={`w-full rounded-card border px-4 py-3 text-left transition ${
                      isSelected
                        ? 'border-studio-border-active bg-studio-primary/12 shadow-glow-primary'
                        : 'border-studio-border-soft bg-studio-surface-soft/70 hover:border-studio-border-active hover:bg-studio-surface-elevated/70'
                    } disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-studio-text-primary">{entry.version}</span>
                      <StatusPill tone={isSelected && editorLocked ? 'coral' : entry.isCurrent ? 'success' : entry.versionState === 'superseded' ? 'coral' : 'muted'} className="px-2 py-0.5 text-[10px]">
                        {versionSyncLabel(entry, isSelected && editorLocked)}
                      </StatusPill>
                    </div>
                    <p className="mt-2 text-xs text-studio-text-muted">{entry.isCurrent ? formatBeijingTime(entry.createdAt) : formatUtcToBeijingTime(entry.createdAt)}</p>
                    <p className="mt-1 text-xs text-studio-text-secondary">{entry.operatorName || '系统记录'}</p>
                  </button>
                );
              })}
            </div>
          ) : <EmptyState title="暂无版本历史" description="保存版本后会在这里形成时间线。" />}
          {historyCount < historyTotal && (
            <ActionButton type="button" variant="secondary" aria-busy={historyLoading} disabled={historyLoading || hasProductionMutation} onClick={onLoadMoreHistory} className="min-h-10 w-full px-3 py-2 text-sm">
              {historyLoading ? '正在加载历史版本…' : '查看更多历史版本'}
            </ActionButton>
          )}
        </div>

        <Suspense fallback={<div role="status" className="min-h-20 text-sm text-studio-text-muted">正在准备来源信息…</div>}>
          <ProductionOriginPanel
            sourceType={production.origin_source_type}
            sourceSnapshot={production.origin_source_content_snapshot}
            sourceOutlineVersion={production.origin_source_outline_version}
            sourceTopicId={production.origin_source_topic_id}
          />
        </Suspense>

        <div className="space-y-3 border-t border-studio-border-soft pt-5">
          <p className="text-xs font-semibold uppercase text-studio-text-muted">版本操作</p>
          {canOperateOnSelectedVersion && (
            <ActionButton onClick={onStartEditing} disabled={hasProductionMutation} className="w-full">
              当前版本查看 / 编辑
            </ActionButton>
          )}
          {canOperateOnSelectedVersion && (
            <div className="flex flex-wrap gap-2">
              <ActionButton onClick={() => onVersionedSave('minor')} disabled={hasProductionMutation} aria-busy={versionSaving === 'minor'} className="min-w-0 flex-1 px-3 py-2">
                <Save className="h-4 w-4" />
                {versionSaving === 'minor' ? '正在保存…' : '小修保存'}
              </ActionButton>
              <ActionButton onClick={() => onVersionedSave('major')} disabled={hasProductionMutation} aria-busy={versionSaving === 'major'} className="min-w-0 flex-1 px-3 py-2" variant="primary">
                <Save className="h-4 w-4" />
                {versionSaving === 'major' ? '正在保存…' : '另开新版'}
              </ActionButton>
            </div>
          )}
          {canOperateOnSelectedVersion && isDraft ? (
            <ActionButton onClick={onSubmitReview} variant="primary" className="w-full" disabled={hasProductionMutation} aria-busy={hasProductionMutation}>
              <ArrowRight className="h-4 w-4" />
              {reviewSubmitPhase === 'preparing' ? '正在确认正文保存…' : reviewSubmitPhase === 'submitting' ? '正在提交审核…' : '提交审核'}
            </ActionButton>
          ) : null}
        </div>

        <div className="border-t border-studio-border-soft pt-5">
          <p className="text-xs font-semibold uppercase text-studio-text-muted">关联选题</p>
          <ActionButton type="button" variant="ghost" onClick={onNavigateToTopic} className="mt-2 min-h-10 !justify-start !px-0 text-left text-sm font-semibold text-studio-cyan-contrast hover:text-studio-primary-contrast">
            {topicTitle || production.topic_title || '-'}
          </ActionButton>
        </div>
      </div>
    </GlassPanel>
  );
}
