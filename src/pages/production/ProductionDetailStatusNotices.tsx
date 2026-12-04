import { ActionButton, StatusPill } from '@/components/studio';
import type { Production } from '@/types';
import type { VersionSupersededPayload } from '@/collaboration/core/events';
import { syncTone, versionChangeLabel, type VersionEntry } from './productionDetailVersions';

type ProductionDetailStatusNoticesProps = {
  production: Pick<Production, 'topic_title' | 'version'>;
  superseded: VersionSupersededPayload | null;
  confirmedVersionRefreshPending: boolean;
  confirmedReviewRefreshPending: boolean;
  confirmedStatusRefreshPending: boolean;
  confirmedDeleteRefreshPending: boolean;
  statusLabel: string;
  readOnlyReason: string | null;
  writingFocused: boolean;
  syncStatus: string;
  syncLabel: string;
  selectedVersion: VersionEntry | null;
  loading: boolean;
  onViewLatest: () => void;
  onRetryConfirmedRead: () => void;
  onExitFocus: () => void;
  onReturnToCurrent: () => void;
};

export default function ProductionDetailStatusNotices({
  production,
  superseded,
  confirmedVersionRefreshPending,
  confirmedReviewRefreshPending,
  confirmedStatusRefreshPending,
  confirmedDeleteRefreshPending,
  statusLabel,
  readOnlyReason,
  writingFocused,
  syncStatus,
  syncLabel,
  selectedVersion,
  loading,
  onViewLatest,
  onRetryConfirmedRead,
  onExitFocus,
  onReturnToCurrent,
}: ProductionDetailStatusNoticesProps) {
  return (
    <>
      {superseded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-coral/30 bg-studio-coral/10 px-4 py-3" role="status" aria-live="polite">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-studio-coral-contrast">这份稿件已有更新版本</p>
            <p className="mt-1 text-sm text-studio-text-secondary">
              {superseded.createdBy.name} 已创建 {superseded.toVersion}。当前 {superseded.fromVersion} 已转为只读；可进入最新版本查看，并按该版本权限继续操作。
            </p>
          </div>
          <ActionButton onClick={onViewLatest} variant="primary" className="shrink-0">查看最新版本</ActionButton>
        </div>
      ) : null}
      {confirmedVersionRefreshPending ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <p className="min-w-0 text-sm text-studio-amber-contrast">
            服务端已确认版本 {production.version}，正文已保留；版本历史暂未刷新。请只重新读取详情，不要重复保存或创建版本。
          </p>
          <ActionButton onClick={onRetryConfirmedRead} disabled={loading} aria-busy={loading} variant="primary" className="shrink-0">
            {loading ? '正在重新读取…' : '只重试读取详情'}
          </ActionButton>
        </div>
      ) : null}
      {confirmedReviewRefreshPending ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <p className="min-w-0 text-sm text-studio-amber-contrast">
            服务端已确认提交审核，当前状态为审核中，正文已保留；详情或历史暂未刷新。请只重新读取确认，不要重复提交审核。
          </p>
          <ActionButton onClick={onRetryConfirmedRead} disabled={loading} aria-busy={loading} variant="primary" className="shrink-0">
            {loading ? '正在重新读取…' : '只重试读取详情'}
          </ActionButton>
        </div>
      ) : null}
      {confirmedStatusRefreshPending ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <p className="min-w-0 text-sm text-studio-amber-contrast">
            服务端已确认状态更新为“{statusLabel}”，正文已保留；详情暂未刷新。请只重新读取详情，不要重复更新状态。
          </p>
          <ActionButton onClick={onRetryConfirmedRead} disabled={loading} aria-busy={loading} variant="primary" className="shrink-0">
            {loading ? '正在重新读取…' : '只重试读取详情'}
          </ActionButton>
        </div>
      ) : null}
      {confirmedDeleteRefreshPending ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <p className="min-w-0 text-sm text-studio-amber-contrast">
            服务器确认创作记录仍存在，但版本、状态或正文已变化；本次删除没有重试。请只重新读取详情，检查后再决定是否删除。
          </p>
          <ActionButton onClick={onRetryConfirmedRead} disabled={loading} aria-busy={loading} variant="primary" className="shrink-0">
            {loading ? '正在重新读取…' : '只重试读取详情'}
          </ActionButton>
        </div>
      ) : null}
      {readOnlyReason ? (
        <div data-testid="production-readonly-reason" role="status" aria-live="polite" className="border-b border-studio-border-soft bg-studio-surface-soft px-4 py-3">
          <p className="text-sm font-semibold text-studio-text-primary">仅查看</p>
          <p className="mt-1 text-sm text-studio-text-secondary">{readOnlyReason}</p>
        </div>
      ) : null}
      {writingFocused && (
        <div className="sticky top-0 z-sticky flex flex-wrap items-center justify-between gap-2 border-b border-studio-border-soft bg-[var(--editor-panel)] px-4 py-2">
          <div className="flex min-w-0 items-center gap-2 text-xs text-studio-text-secondary">
            <span className="truncate font-semibold text-studio-text-primary">{production.topic_title || '当前稿件'}</span>
            <StatusPill tone={syncTone(syncStatus)}>{syncLabel}</StatusPill>
          </div>
          <ActionButton onClick={onExitFocus} className="px-3 py-1.5 text-xs">退出专注</ActionButton>
        </div>
      )}
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-studio-border-soft bg-[var(--xmt-overlay-tint)] px-5 py-3 ${writingFocused ? 'hidden' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-studio-text-primary">{selectedVersion?.version || production.version}</span>
          <StatusPill tone={selectedVersion?.changeType === 'major' ? 'violet' : selectedVersion?.changeType === 'minor' ? 'primary' : 'success'}>
            {versionChangeLabel(selectedVersion?.changeType)}
          </StatusPill>
          {!selectedVersion?.isCurrent ? <span className="text-xs text-studio-text-muted">历史版本只读预览</span> : null}
        </div>
        {!selectedVersion?.isCurrent ? (
          <ActionButton onClick={onReturnToCurrent} className="px-3 py-2">回到当前版本</ActionButton>
        ) : null}
      </div>
    </>
  );
}
