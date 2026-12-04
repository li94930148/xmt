import { useMemo } from 'react';
import ContentEditor, { type EditorCommandHandle } from '../../components/ContentEditor';
import { createProductionEditorAdapter } from '../../editor/adapters/productionEditorAdapter';
import type { ContentEditorRuntimeHandle } from '../../editor/contracts/contentEditorAdapter';
import type { EditorState } from '../../editor/state/editorStateManager';
import { normalizeLegacyEditorHtmlTheme } from '../../utils/editorTheme';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { getProductionVersionRoomId } from '../../collaboration/core/events';

type ProductionDetailEditorProps = {
  productionId: number;
  version: string;
  content: string;
  canEditSelectedVersion: boolean;
  selectedVersionIsCurrent: boolean;
  superseded: boolean;
  hasProductionMutation: boolean;
  persist: (content: string) => Promise<void>;
  onChange: (content: string) => void;
  persistenceStatus: EditorState;
  writingFocused: boolean;
  onRuntimeHandleChange: (handle: ContentEditorRuntimeHandle | null) => void;
  onEditorCommandHandleChange: (handle: EditorCommandHandle | null) => void;
};

export function ProductionDetailEditor({
  productionId,
  version,
  content,
  canEditSelectedVersion,
  selectedVersionIsCurrent,
  superseded,
  hasProductionMutation,
  persist,
  onChange,
  persistenceStatus,
  writingFocused,
  onRuntimeHandleChange,
  onEditorCommandHandleChange,
}: ProductionDetailEditorProps) {
  const adapter = useMemo(() => {
    const room = getProductionVersionRoomId(productionId, version);
    return createProductionEditorAdapter({
      documentId: room,
      collaborationRoom: room,
      initialContent: content,
      readonly: !canEditSelectedVersion || !selectedVersionIsCurrent || superseded || hasProductionMutation,
      capabilities: {
        collaboration: true,
        manualSave: false,
        immersive: true,
        pageScroll: true,
      },
      persist: async (nextContent) => persist(nextContent),
    });
  }, [canEditSelectedVersion, content, hasProductionMutation, persist, productionId, selectedVersionIsCurrent, superseded, version]);

  return (
    <ContentEditor
      ariaLabel="成片正文编辑区"
      value={content}
      onChange={onChange}
      mode="rich"
      collaborationKey={getProductionVersionRoomId(productionId, version)}
      persistenceStatus={persistenceStatus}
      immersive
      focusMode={writingFocused}
      pageScroll
      adapter={adapter}
      readOnly={hasProductionMutation}
      onRuntimeHandleChange={onRuntimeHandleChange}
      onEditorCommandHandleChange={onEditorCommandHandleChange}
    />
  );
}

export function ProductionDetailPreview({
  content,
  isDark,
  onEditorCommandHandleChange,
}: {
  content: string;
  isDark: boolean;
  onEditorCommandHandleChange: (handle: EditorCommandHandle | null) => void;
}) {
  return (
    <ContentEditor
      ariaLabel="成片正文历史预览"
      value={sanitizeHtml(normalizeLegacyEditorHtmlTheme(content))}
      mode="readonly"
      minHeight={300}
      className={`editor-content-preview production-preview tiptap prose max-w-none leading-relaxed text-studio-text-primary ${isDark ? 'prose-invert' : ''}`}
      onEditorCommandHandleChange={onEditorCommandHandleChange}
    />
  );
}
