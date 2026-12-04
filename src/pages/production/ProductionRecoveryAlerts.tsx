import { lazy, Suspense } from 'react';
import { ActionButton } from '@/components/studio';
import { productionStatusLabel } from '../../components/production/productionStatusLabel';
import type { ProductionAutosaveRecovery } from './productionAutosaveRecovery';
import type { ProductionTransitionRecovery } from './productionTransitionRecovery';

const ProductionSanitizedHtml = lazy(() => import('./ProductionSanitizedHtml'));

type ReviewSubmitPhase = 'preparing' | 'submitting' | null;
type VersionSaveAction = 'minor' | 'major';

type ProductionRecoveryAlertsProps = {
  pendingStatusTransition: ProductionTransitionRecovery | null;
  statusTransitionReadError: string;
  productionMutationLocked: boolean;
  statusUpdating: boolean;
  reviewSubmitPhase: ReviewSubmitPhase;
  versionSaving: VersionSaveAction | null;
  deleting: boolean;
  onRetryReviewSubmit: () => void;
  onRetryVersionSave: (action: VersionSaveAction) => void;
  onRetryDelete: () => void;
  onRetryStatusUpdate: (status: string) => void;
  onVerifyStatus: () => void;
  autosaveRecovery: ProductionAutosaveRecovery | null;
  autosaveRecoveryReadError: string;
  autosaveRetrying: boolean;
  canEditSelectedVersion: boolean;
  onRetryAutosave: () => void;
  onVerifyAutosave: (recovery: ProductionAutosaveRecovery) => void;
  autosaveRecoveryBlocked: boolean;
  onRereadAutosaveRecovery: () => void;
  autosaveDraftBlocked: boolean;
  onRetryAutosaveDraftStorage: () => void;
  autosaveConflictDraft: { content: string; serverVersion: string } | null;
  onRestoreAutosaveConflict: () => void;
};

export function ProductionRecoveryAlerts({
  pendingStatusTransition,
  statusTransitionReadError,
  productionMutationLocked,
  statusUpdating,
  reviewSubmitPhase,
  versionSaving,
  deleting,
  onRetryReviewSubmit,
  onRetryVersionSave,
  onRetryDelete,
  onRetryStatusUpdate,
  onVerifyStatus,
  autosaveRecovery,
  autosaveRecoveryReadError,
  autosaveRetrying,
  canEditSelectedVersion,
  onRetryAutosave,
  onVerifyAutosave,
  autosaveRecoveryBlocked,
  onRereadAutosaveRecovery,
  autosaveDraftBlocked,
  onRetryAutosaveDraftStorage,
  autosaveConflictDraft,
  onRestoreAutosaveConflict,
}: ProductionRecoveryAlertsProps) {
  return (
    <>
      {pendingStatusTransition ? (
        <div data-testid="production-status-transition-recovery" role="alert" aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-studio-amber-contrast">
              {pendingStatusTransition.phase === 'ready'
                ? pendingStatusTransition.operation === 'version-save'
                  ? `服务器仍为版本 ${pendingStatusTransition.previousVersion}`
                  : pendingStatusTransition.operation === 'delete'
                    ? '服务器仍保留该创作记录'
                    : `服务器仍为“${productionStatusLabel(pendingStatusTransition.previousStatus)}”`
                : pendingStatusTransition.phase === 'checking'
                  ? pendingStatusTransition.operation === 'delete' ? '正在只读核实删除结果' : '正在只读核实状态'
                  : pendingStatusTransition.operation === 'delete' ? '上次删除仍待核实' : '上次状态操作仍待核实'}
            </p>
            <p className="mt-1 text-sm text-studio-text-secondary">
              {pendingStatusTransition.phase === 'ready'
                ? pendingStatusTransition.operation === 'version-save'
                  ? '版本和正文已核实，尚未创建新版本。系统没有自动重试；确认后才会再次保存。'
                  : pendingStatusTransition.operation === 'delete'
                    ? '版本、状态和正文已核实未变化；系统没有自动重试删除。确认后才会再次删除。'
                    : '正文已核实，系统没有自动重试。确认后才会再次发送状态操作。'
                : statusTransitionReadError || '为避免重复提交，编辑、保存和其他状态操作已锁定。'}
            </p>
          </div>
          {pendingStatusTransition.phase === 'ready' ? (
            <ActionButton
              data-testid="production-status-transition-confirm-retry"
              onClick={() => pendingStatusTransition.operation === 'review-submit'
                ? onRetryReviewSubmit()
                : pendingStatusTransition.operation === 'version-save'
                  ? pendingStatusTransition.versionAction ? onRetryVersionSave(pendingStatusTransition.versionAction) : undefined
                  : pendingStatusTransition.operation === 'delete'
                    ? onRetryDelete()
                    : onRetryStatusUpdate(pendingStatusTransition.targetStatus)}
              disabled={productionMutationLocked || statusUpdating || reviewSubmitPhase !== null}
              variant="primary"
              className="shrink-0"
            >
              {reviewSubmitPhase !== null
                ? reviewSubmitPhase === 'submitting' ? '正在提交审核…' : '正在准备提交…'
                : statusUpdating ? '正在更新状态…'
                  : pendingStatusTransition.operation === 'review-submit'
                    ? '确认后重试提交审核'
                    : pendingStatusTransition.operation === 'version-save'
                      ? `确认后重试：${pendingStatusTransition.versionAction === 'major' ? '另开新版' : '小修保存'}`
                      : pendingStatusTransition.operation === 'delete'
                        ? '确认后重试删除'
                        : `确认后重试：${productionStatusLabel(pendingStatusTransition.targetStatus)}`}
            </ActionButton>
          ) : (
            <ActionButton
              data-testid="production-status-transition-verify"
              onClick={onVerifyStatus}
              disabled={pendingStatusTransition.phase === 'checking' || statusUpdating || reviewSubmitPhase !== null || versionSaving !== null || deleting}
              aria-busy={pendingStatusTransition.phase === 'checking' || statusUpdating || reviewSubmitPhase !== null || versionSaving !== null || deleting}
              variant="primary"
              className="shrink-0"
            >
              {pendingStatusTransition.phase === 'checking' ? '正在只读核实…' : reviewSubmitPhase === 'submitting' ? '正在提交审核…' : statusUpdating ? '正在更新状态…' : versionSaving ? '正在保存版本…' : deleting ? '正在删除…' : pendingStatusTransition.operation === 'delete' ? '只读核实删除结果' : '只读核实状态'}
            </ActionButton>
          )}
        </div>
      ) : null}
      {autosaveRecovery ? (
        <div data-testid="production-autosave-recovery" role="alert" aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-amber/30 bg-studio-amber/10 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-studio-amber-contrast">
              {autosaveRecovery.phase === 'ready'
                ? '本机草稿已保留，等待你确认保存'
                : autosaveRecovery.phase === 'checking'
                  ? '正在只读核实自动保存结果'
                  : '上次自动保存结果仍待核实'}
            </p>
            <p className="mt-1 text-sm text-studio-text-secondary">
              {autosaveRecoveryReadError || (autosaveRecovery.phase === 'ready'
                ? '已确认服务器正文未被覆盖；系统没有自动重试。确认后才会再次保存本机草稿。'
                : '为避免重复覆盖，正文编辑、状态和版本操作已暂停。只读核实不会写入服务器。')}
            </p>
          </div>
          {autosaveRecovery.phase === 'ready' ? (
            <ActionButton
              data-testid="production-autosave-confirm-retry"
              onClick={onRetryAutosave}
              disabled={!canEditSelectedVersion || autosaveRetrying}
              aria-busy={autosaveRetrying}
              variant="primary"
              className="shrink-0"
            >
              {autosaveRetrying ? '正在核实并保存…' : '确认后重试保存本机草稿'}
            </ActionButton>
          ) : (
            <ActionButton
              data-testid="production-autosave-verify"
              onClick={() => onVerifyAutosave(autosaveRecovery)}
              disabled={autosaveRecovery.phase === 'checking'}
              aria-busy={autosaveRecovery.phase === 'checking'}
              variant="primary"
              className="shrink-0"
            >
              {autosaveRecovery.phase === 'checking' ? '正在只读核实…' : '只读核实服务器正文'}
            </ActionButton>
          )}
        </div>
      ) : null}
      {autosaveRecoveryBlocked && !autosaveRecovery ? (
        <div data-testid="production-autosave-recovery-blocked" role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-coral/30 bg-studio-coral/10 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-studio-coral-contrast">本机保存状态无法读取</p>
            <p className="mt-1 text-sm text-studio-text-secondary">{autosaveRecoveryReadError || '为避免覆盖正文，当前稿件保持只读。'}</p>
          </div>
          <ActionButton data-testid="production-autosave-recovery-reread" onClick={onRereadAutosaveRecovery} className="shrink-0 px-3 py-2">
            重新读取恢复状态
          </ActionButton>
        </div>
      ) : null}
      {autosaveDraftBlocked ? (
        <div data-testid="production-autosave-draft-storage-error" role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-coral/30 bg-studio-coral/10 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-studio-coral-contrast">本机草稿暂未保存</p>
            <p className="mt-1 text-sm text-studio-text-secondary">{autosaveRecoveryReadError || '请检查浏览器存储空间。保存恢复前，正文和状态操作会暂停。'}</p>
          </div>
          <ActionButton data-testid="production-autosave-draft-storage-retry" onClick={onRetryAutosaveDraftStorage} className="shrink-0 px-3 py-2">
            重试保存本机草稿
          </ActionButton>
        </div>
      ) : null}
      {autosaveConflictDraft ? (
        <div data-testid="production-autosave-conflict" role="alert" aria-live="polite" className="space-y-3 border-b border-studio-coral/30 bg-studio-coral/10 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-studio-coral-contrast">服务器稿件已由其他操作更新</p>
              <p className="mt-1 text-sm text-studio-text-secondary">当前正文显示服务器版本；你的本机草稿已单独保留。请核对草稿后再明确恢复，不会自动覆盖协作者内容。</p>
            </div>
            <ActionButton
              data-testid="production-autosave-restore-conflict"
              onClick={onRestoreAutosaveConflict}
              disabled={!canEditSelectedVersion || autosaveRetrying}
              aria-busy={autosaveRetrying}
              variant="primary"
              className="shrink-0"
            >
              {autosaveRetrying ? '正在核对服务器…' : '核对后恢复本机草稿并保存'}
            </ActionButton>
          </div>
          <details className="rounded-xl border border-studio-border-soft bg-studio-surface/70 p-3">
            <summary className="cursor-pointer text-sm font-medium text-studio-text-primary">查看本机保留的草稿（服务器版本 {autosaveConflictDraft.serverVersion}）</summary>
            <Suspense fallback={<div role="status" className="mt-3 min-h-16 text-sm text-studio-text-muted">正在准备安全预览…</div>}>
              <ProductionSanitizedHtml
                html={autosaveConflictDraft.content}
                className="editor-content-preview tiptap prose mt-3 max-w-none break-words text-sm text-studio-text-primary"
              />
            </Suspense>
          </details>
        </div>
      ) : null}
    </>
  );
}
