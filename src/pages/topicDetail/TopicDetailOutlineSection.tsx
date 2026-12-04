import { lazy, Suspense } from 'react';
import type { WorkflowDocumentVersion } from '@/api/workflow';
import DeferredContent from '@/components/common/DeferredContent';
import LoadingState from '@/components/common/LoadingState';
import TopicOutlineVersionHistory from '@/pages/topicDetail/TopicOutlineVersionHistory';
import type { TopicDetailEditorBranch } from '@/pages/topicDetailEditorBranch';
import type { ContentEditorAdapter, ContentEditorRuntimeHandle } from '@/editor/contracts/contentEditorAdapter';
import type { useThemeStyles } from '@/hooks/useThemeStyles';

const ContentEditor = lazy(() => import('@/components/ContentEditor'));
const SanitizedTopicHtml = lazy(() => import('@/components/topic/SanitizedTopicHtml'));

type TopicDetailOutlineSectionProps = {
  topicId: number;
  styles: ReturnType<typeof useThemeStyles>;
  scriptContent: string;
  editOutline: boolean;
  isEditing: boolean;
  canEditTopic: boolean;
  saveRecoveryActive: boolean;
  editorBranch: TopicDetailEditorBranch;
  usesRuntimeManualSave: boolean;
  hasManualRuntimeHandle: boolean;
  manualAdapter: ContentEditorAdapter;
  onOutlineChange: (value: string) => void;
  onRuntimeHandleChange: (handle: ContentEditorRuntimeHandle | null) => void;
  onStartEditing: () => void;
  versions: WorkflowDocumentVersion[];
  versionsLoadState: 'loading' | 'ready' | 'error';
  requestedVersion: string;
  createVersionDisabled: boolean;
  onCreateVersion: (kind: 'minor' | 'major') => void;
  onReloadVersions: () => void;
  requestedVersionCardRef: (node: HTMLLIElement | null) => void;
};

export default function TopicDetailOutlineSection({
  topicId,
  styles,
  scriptContent,
  editOutline,
  isEditing,
  canEditTopic,
  saveRecoveryActive,
  editorBranch,
  usesRuntimeManualSave,
  hasManualRuntimeHandle,
  manualAdapter,
  onOutlineChange,
  onRuntimeHandleChange,
  onStartEditing,
  versions,
  versionsLoadState,
  requestedVersion,
  createVersionDisabled,
  onCreateVersion,
  onReloadVersions,
  requestedVersionCardRef,
}: TopicDetailOutlineSectionProps) {
  const canCreateVersion = canEditTopic && editOutline;

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-2">
        <h2 className={`${styles.textSecondary} text-sm font-medium`}>剧本大纲</h2>
        <div className="flex items-center gap-2">
          {canEditTopic && !saveRecoveryActive && !editOutline && isEditing && (
            <button onClick={onStartEditing} className="text-xs text-studio-primary hover:text-studio-primary">编辑大纲</button>
          )}
        </div>
      </div>
      {editOutline ? (
        <Suspense fallback={<LoadingState type="section" text="正在打开大纲编辑器…" className="min-h-[200px]" />}>
          {usesRuntimeManualSave ? (
            <ContentEditor
              writingGoalKey={`topic:${topicId}`}
              ariaLabel="选题剧本大纲"
              value={scriptContent}
              onChange={onOutlineChange}
              mode={editorBranch.contentEditorMode}
              readOnly={editorBranch.readonly}
              collaborationEnabled={false}
              adapter={manualAdapter}
              onRuntimeHandleChange={onRuntimeHandleChange}
            />
          ) : (
            <ContentEditor
              writingGoalKey={`topic:${topicId}`}
              ariaLabel="选题剧本大纲"
              value={scriptContent}
              onChange={onOutlineChange}
              mode={editorBranch.contentEditorMode}
              readOnly={editorBranch.readonly}
              collaborationEnabled={false}
            />
          )}
        </Suspense>
      ) : (
        <DeferredContent
          fallback={(
            <div role="status" aria-live="polite" className={`editor-content-preview tiptap ${styles.bgTertiary} rounded-lg p-6 ${styles.textMuted} min-h-[200px] leading-relaxed`}>
              正在准备大纲预览…
            </div>
          )}
        >
          <Suspense fallback={<LoadingState type="inline" text="正在加载大纲预览…" />}>
            <SanitizedTopicHtml
              html={scriptContent || '暂无大纲内容'}
              className={`editor-content-preview tiptap ${styles.bgTertiary} rounded-lg p-6 ${styles.textPrimary} min-h-[200px] leading-relaxed`}
            />
          </Suspense>
        </DeferredContent>
      )}
      <TopicOutlineVersionHistory
        versions={versions}
        loadState={versionsLoadState}
        requestedVersion={requestedVersion}
        canCreateVersion={canCreateVersion}
        createVersionDisabled={createVersionDisabled}
        editorPreparing={canCreateVersion && usesRuntimeManualSave && !hasManualRuntimeHandle}
        onCreateVersion={onCreateVersion}
        onReload={onReloadVersions}
        requestedVersionCardRef={requestedVersionCardRef}
      />
    </div>
  );
}
