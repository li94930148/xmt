import { lazy, Suspense, type ComponentProps } from 'react';
import { ActionButton, GlassPanel } from '@/components/studio';
import type { Production } from '../../types';
import type { EditorCommandHandle } from '../../components/ContentEditor';
import type { ContentEditorRuntimeHandle } from '../../editor/contracts/contentEditorAdapter';
import type { EditorState } from '../../editor/state/editorStateManager';
import { normalizeVersionContent, type VersionEntry } from './productionDetailVersions';
import { ProductionRecoveryAlerts } from './ProductionRecoveryAlerts';
import ProductionDetailStatusNotices from './ProductionDetailStatusNotices';

const ProductionDetailEditor = lazy(() => import('./ProductionDetailEditor').then((module) => ({ default: module.ProductionDetailEditor })));
const ProductionDetailPreview = lazy(() => import('./ProductionDetailEditor').then((module) => ({ default: module.ProductionDetailPreview })));

type RecoveryProps = ComponentProps<typeof ProductionRecoveryAlerts>;
type NoticeProps = ComponentProps<typeof ProductionDetailStatusNotices>;

type ProductionDetailWorkspaceProps = {
  production: Production;
  selectedVersion: VersionEntry | null;
  requestedHistoryUnavailable: boolean;
  requestedVersion: string;
  canEditSelectedVersion: boolean;
  editorLocked: boolean;
  autosaveConflictDraft: { content: string; serverVersion: string } | null;
  editContent: string;
  hasProductionMutation: boolean;
  isDark: boolean;
  writingFocused: boolean;
  syncStatus: EditorState;
  recoveryProps: RecoveryProps;
  noticeProps: NoticeProps;
  onPersist: (content: string) => Promise<void>;
  onContentChange: (content: string) => void;
  onRuntimeHandleChange: (handle: ContentEditorRuntimeHandle | null) => void;
  onEditorCommandHandleChange: (handle: EditorCommandHandle | null) => void;
  onPreviewEditorCommandHandleChange: (handle: EditorCommandHandle | null) => void;
  onReturnToCurrent: () => void;
};

export default function ProductionDetailWorkspace({
  production,
  selectedVersion,
  requestedHistoryUnavailable,
  requestedVersion,
  canEditSelectedVersion,
  editorLocked,
  autosaveConflictDraft,
  editContent,
  hasProductionMutation,
  isDark,
  writingFocused,
  syncStatus,
  recoveryProps,
  noticeProps,
  onPersist,
  onContentChange,
  onRuntimeHandleChange,
  onEditorCommandHandleChange,
  onPreviewEditorCommandHandleChange,
  onReturnToCurrent,
}: ProductionDetailWorkspaceProps) {
  return (
    <GlassPanel className="min-w-0 overflow-visible">
      <ProductionRecoveryAlerts {...recoveryProps} />
      <ProductionDetailStatusNotices {...noticeProps} />

      {requestedHistoryUnavailable ? (
        <div role="alert" className="flex min-h-[300px] flex-col items-start justify-center gap-4 bg-studio-surface-soft p-6 lg:p-8">
          <div>
            <p className="text-sm font-semibold text-studio-coral-contrast">引用的历史版本 {requestedVersion} 暂不可用</p>
            <p className="mt-2 text-sm text-studio-text-secondary">为避免把当前稿误当作来源，本页不会替换显示当前正文。</p>
          </div>
          <ActionButton onClick={onReturnToCurrent} variant="primary" className="px-3 py-2">
            返回当前版本
          </ActionButton>
        </div>
      ) : selectedVersion?.isCurrent && canEditSelectedVersion && !editorLocked && !autosaveConflictDraft ? (
        <Suspense fallback={<div role="status" aria-live="polite" className="min-h-[300px] bg-[var(--editor-bg)] p-6 text-sm text-studio-text-muted">正在准备正文编辑器…</div>}>
          <div className="min-h-[300px] bg-[var(--editor-bg)]">
            <ProductionDetailEditor
              productionId={production.id}
              version={production.version}
              content={editContent}
              canEditSelectedVersion={canEditSelectedVersion}
              selectedVersionIsCurrent={Boolean(selectedVersion?.isCurrent)}
              superseded={Boolean(editorLocked)}
              hasProductionMutation={hasProductionMutation}
              persist={onPersist}
              onChange={onContentChange}
              persistenceStatus={syncStatus}
              writingFocused={writingFocused}
              onRuntimeHandleChange={onRuntimeHandleChange}
              onEditorCommandHandleChange={onEditorCommandHandleChange}
            />
          </div>
        </Suspense>
      ) : (
        <Suspense fallback={<div role="status" aria-live="polite" className="min-h-[300px] bg-[var(--editor-bg)] p-6 text-sm text-studio-text-muted">正在准备历史正文预览…</div>}>
          <div className="min-h-[300px] bg-[var(--editor-bg)] p-6 lg:p-8">
            <ProductionDetailPreview
              content={selectedVersion?.contentMarkdown || normalizeVersionContent(
                (production as Production & { contentMarkdown?: string; content_markdown?: string }).contentMarkdown
                  || (production as Production & { content_markdown?: string }).content_markdown,
                production.content,
              )}
              isDark={isDark}
              onEditorCommandHandleChange={onPreviewEditorCommandHandleChange}
            />
          </div>
        </Suspense>
      )}
    </GlassPanel>
  );
}
