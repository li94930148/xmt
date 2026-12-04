import { lazy, Suspense, useCallback, useEffect, useMemo, useRef } from 'react';
import Editor, { type EditorCommandHandle } from './editor/Editor';
import { useAuthStore } from '../store';
import { useSocket } from '../hooks/useSocket';
import { useCollaborativeDocument } from '../collaboration/yjs/useCollaborativeDocument';
import { explainAutoSave } from '../editor/explain/editorExplain';
import { getEditingRegions, setActiveUsers } from '../editor/collaboration/editorPresence';
import { editorStateLabel, getEditorState, normalizeEditorState, useEditorEventState, type EditorState } from '../editor/state/editorStateManager';
import { emitEditorState } from '../editor/state/editorStateEventBus';
import { recordEditorTelemetry } from '../editor/telemetry/editorTelemetry';
import ContentEditorRuntime from '../editor/runtime/ContentEditorRuntime';
import {
  resolveContentEditorSaveStrategy,
  type ContentEditorAdapter,
  type ContentEditorRuntimeHandle,
  type ContentEditorSaveStatus,
} from '../editor/contracts/contentEditorAdapter';
import { RuntimeHandleBridge } from '../editor/runtime/RuntimeHandleBridge';
import { ReactBitsPageScene } from '../features/reactbits-appearance/slots/ReactBitsPageScene';

const LegacyRichTextEditor = lazy(() => import('./RichTextEditor'));

export type ContentEditorMode = 'rich' | 'legacy' | 'readonly';
export type { EditorCommandHandle };

export interface ContentEditorProps {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  onSave?: (value: string) => void | boolean | Promise<void | boolean>;
  mode?: ContentEditorMode;
  minHeight?: string | number;
  className?: string;
  collaborationKey?: string;
  writingGoalKey?: string;
  collaborationEnabled?: boolean;
  immersive?: boolean;
  focusMode?: boolean;
  pageScroll?: boolean;
  persistenceStatus?: EditorState;
  adapter?: ContentEditorAdapter;
  onRuntimeHandleChange?: (handle: ContentEditorRuntimeHandle | null) => void;
  onEditorCommandHandleChange?: (handle: EditorCommandHandle | null) => void;
  toolbarVariant?: 'full' | 'basic';
  toolbarStickyTop?: string | number;
}

const noop = () => {};
const runtimeNoopPersist: ContentEditorAdapter['persist'] = async () => undefined;
export default function ContentEditor({
  value,
  onChange = noop,
  readOnly = false,
  placeholder,
  ariaLabel,
  onSave,
  mode = 'rich',
  minHeight,
  className = '',
  collaborationKey,
  writingGoalKey,
  collaborationEnabled = Boolean(collaborationKey),
  immersive = false,
  focusMode = false,
  pageScroll = false,
  persistenceStatus = 'synced',
  adapter,
  onRuntimeHandleChange,
  onEditorCommandHandleChange,
  toolbarVariant = 'full',
  toolbarStickyTop,
}: ContentEditorProps) {
  const resolvedReadOnly = readOnly || mode === 'readonly';
  const resolvedAriaLabel = ariaLabel?.trim() || (resolvedReadOnly ? '只读正文' : '正文编辑区');
  const wrapperStyle = minHeight === undefined ? undefined : { minHeight };
  const socket = useSocket();
  const user = useAuthStore((state) => state.user);
  const goalDocumentId = writingGoalKey || collaborationKey || (adapter ? adapter.documentId : undefined);
  const writingGoalStorageKey = user?.id != null && goalDocumentId
    ? `xmt:writing-goal:v1:${user.id}:${goalDocumentId}`
    : undefined;
  const editStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousValueRef = useRef(value);
  const runtimeHandleRef = useRef<ContentEditorRuntimeHandle | null>(null);
  const runtimeHandleBridgeRef = useRef<RuntimeHandleBridge | null>(null);
  if (!runtimeHandleBridgeRef.current) runtimeHandleBridgeRef.current = new RuntimeHandleBridge();
  const runtimeRevisionRef = useRef(0);
  // A temporary save/review lock makes Tiptap non-editable, but must not tear
  // down its shared Yjs document or rebuild the editor from a stale prop value.
  const collaborationRequested = mode === 'rich' && collaborationEnabled;
  const collaborationAvailable = collaborationRequested && Boolean(socket?.connected);
  const collaboration = useCollaborativeDocument({
    enabled: collaborationAvailable,
    roomId: collaborationKey,
    socket,
    user,
  });
  const editorCollaboration = collaboration.provider
    ? {
        provider: collaboration.provider,
        users: collaboration.users,
        connected: collaboration.connected,
      }
    : undefined;
  const realtimeUnavailable = collaborationRequested && !socket?.connected;
  const collaborationSyncing = collaborationAvailable && collaboration.initializing;
  const normalizedPersistenceStatus = normalizeEditorState(persistenceStatus);
  const eventState = useEditorEventState(collaborationKey);
  const editorState = collaborationKey
    ? eventState === 'idle' && normalizedPersistenceStatus === 'synced'
      ? 'synced'
      : eventState
    : getEditorState({
        isSyncing: collaborationSyncing || persistenceStatus === 'syncing',
        isSaving: persistenceStatus === 'saving',
        hasConflict: normalizedPersistenceStatus === 'conflicted',
        isSynced: normalizedPersistenceStatus === 'synced',
      });
  const editingRegions = useMemo(() => getEditingRegions(collaboration.users), [collaboration.users]);
  const visibleEditingRegions = useMemo(() => editingRegions.slice(0, 2), [editingRegions]);
  const primaryHint = realtimeUnavailable
    ? '实时同步暂不可用，不影响普通编辑和保存。'
    : editingRegions[0]?.message || '当前没有协作者正在编辑正文。';
  const saveHint = persistenceStatus === 'saving'
    ? explainAutoSave('debounce')
    : editorStateLabel(editorState);
  const fallbackRuntimeAdapter = useMemo<ContentEditorAdapter>(() => ({
    documentId: collaborationKey || 'content-editor:unbound',
    collaborationRoom: collaborationKey || '',
    initialContent: value,
    readonly: resolvedReadOnly,
    capabilities: {
      collaboration: collaborationRequested,
      manualSave: Boolean(onSave),
      immersive,
      pageScroll,
    },
    saveStrategy: 'external',
    // Existing pages still own persistence through writeConsistency. The
    // Runtime handle is intentionally dormant until an adapter is introduced.
    persist: runtimeNoopPersist,
  }), [collaborationKey, collaborationRequested, immersive, onSave, pageScroll, resolvedReadOnly, value]);
  const runtimeAdapter = adapter || fallbackRuntimeAdapter;
  const saveStrategy = resolveContentEditorSaveStrategy(adapter);

  const handleRuntimeReady = useCallback((handle: ContentEditorRuntimeHandle) => {
    runtimeHandleRef.current = handle;
    runtimeHandleBridgeRef.current?.publish(handle);
  }, []);

  const handleRuntimeDisposed = useCallback((handle: ContentEditorRuntimeHandle) => {
    if (runtimeHandleRef.current === handle) runtimeHandleRef.current = null;
    runtimeHandleBridgeRef.current?.release(handle);
  }, []);

  useEffect(() => {
    runtimeHandleBridgeRef.current?.setListener(onRuntimeHandleChange);
  }, [onRuntimeHandleChange]);

  const handleRuntimeStatusChange = useCallback((status: ContentEditorSaveStatus) => {
    if (!adapter || !collaborationKey) return;
    if (status === 'saving') emitEditorState('writeConsistency:save', collaborationKey, { source: 'ContentEditorRuntime', userId: user?.id });
    if (status === 'synced') emitEditorState('writeConsistency:saved', collaborationKey, { source: 'ContentEditorRuntime', userId: user?.id });
    if (status === 'conflicted') emitEditorState('conflict:event', collaborationKey, { source: 'ContentEditorRuntime', userId: user?.id });
  }, [adapter, collaborationKey, user?.id]);

  const handleEditorChange = useCallback((content: string, local: boolean) => {
    onChange(content);
    if (saveStrategy !== 'autosave') return;
    // A remote update may arrive while this client has an unsaved local edit.
    // Refresh that pending save with the merged Yjs document, but do not let
    // an otherwise passive observer become a second database writer.
    if (!local && runtimeHandleRef.current?.getStatus() !== 'saving') return;
    runtimeRevisionRef.current += 1;
    runtimeHandleRef.current?.scheduleSave(content, runtimeRevisionRef.current);
  }, [onChange, saveStrategy]);

  useEffect(() => {
    runtimeRevisionRef.current = 0;
  }, [runtimeAdapter.documentId]);

  useEffect(() => {
    if (!collaborationKey) return;
    setActiveUsers(collaborationKey, collaboration.users);
  }, [collaborationKey, collaboration.users]);

  useEffect(() => {
    if (!collaborationKey) return;
    if (persistenceStatus === 'saving') {
      emitEditorState('writeConsistency:save', collaborationKey, { source: 'ContentEditor', userId: user?.id });
      recordEditorTelemetry('save trigger', { docId: collaborationKey, reason: 'debounce' });
    }
    if (normalizedPersistenceStatus === 'synced') {
      emitEditorState('writeConsistency:saved', collaborationKey, { source: 'ContentEditor', userId: user?.id });
    }
    if (persistenceStatus === 'syncing' || collaborationSyncing) {
      emitEditorState('yjs:update', collaborationKey, { source: 'ContentEditor', userId: user?.id });
    }
    if (normalizedPersistenceStatus === 'conflicted') {
      emitEditorState('conflict:event', collaborationKey, { source: 'ContentEditor', userId: user?.id });
      recordEditorTelemetry('conflict event', { docId: collaborationKey, reason: 'save failed' });
    }
  }, [collaborationKey, collaborationSyncing, normalizedPersistenceStatus, persistenceStatus, user?.id]);

  useEffect(() => {
    if (!collaborationKey || editingRegions.length === 0) return;
    emitEditorState('collaboration:remote-change', collaborationKey, {
      users: editingRegions.map((region) => region.userName),
      userId: user?.id,
    });
    recordEditorTelemetry('remote edit', {
      docId: collaborationKey,
      users: editingRegions.map((region) => region.userName),
    });
  }, [collaborationKey, editingRegions, user?.id]);

  useEffect(() => {
    if (!collaborationKey || value === previousValueRef.current) return;
    previousValueRef.current = value;
    emitEditorState('editor:local-change', collaborationKey, { userId: user?.id });
    recordEditorTelemetry('edit start', { docId: collaborationKey });
    if (editStopTimerRef.current) clearTimeout(editStopTimerRef.current);
    editStopTimerRef.current = setTimeout(() => {
      recordEditorTelemetry('edit stop', { docId: collaborationKey });
    }, 1200);
  }, [collaborationKey, user?.id, value]);

  useEffect(() => {
    return () => {
      if (editStopTimerRef.current) clearTimeout(editStopTimerRef.current);
      runtimeHandleRef.current = null;
      runtimeHandleBridgeRef.current?.dispose();
    };
  }, []);

  if (mode === 'legacy') {
    return (
      <ReactBitsPageScene page="editor" className="!isolate" fallbackClassName="bg-transparent">
      <div className={className} style={wrapperStyle}>
        <Suspense fallback={<div role="status" className="px-4 py-3 text-sm text-studio-text-secondary">正在加载编辑器…</div>}>
          <LegacyRichTextEditor
            value={value}
            onChange={onChange}
            readOnly={resolvedReadOnly}
            placeholder={placeholder}
            ariaLabel={resolvedAriaLabel}
          />
        </Suspense>
      </div>
      </ReactBitsPageScene>
    );
  }

  return (
    <ReactBitsPageScene page="editor" className="!isolate" fallbackClassName="bg-transparent">
    <div className={className} style={wrapperStyle}>
      {mode === 'rich' && collaborationEnabled && (
        <div className="flex flex-wrap items-center gap-2 border-b border-studio-border-soft px-4 py-2 text-xs">
          <span className={`rounded-full px-2 py-0.5 ${
            realtimeUnavailable
              ? 'bg-studio-amber/12 text-studio-amber-contrast'
              : collaboration.syncError
              ? 'bg-studio-coral/12 text-studio-coral-contrast'
              : editorState === 'conflicted'
              ? 'bg-studio-coral/12 text-studio-coral-contrast'
              : editorState === 'saving' || editorState === 'syncing'
                ? 'bg-studio-primary/12 text-studio-primary-contrast'
                : 'bg-studio-success/12 text-studio-success-contrast'
          }`}>
            {realtimeUnavailable ? '实时同步离线' : collaboration.syncError ? '协作有异常' : saveHint}
          </span>
          {collaboration.syncError ? (
            <span role="alert" className="basis-full text-studio-coral-contrast">
              {collaboration.syncError}
            </span>
          ) : null}
          {editingRegions.length > 0 ? (
            visibleEditingRegions.map((region) => (
              <span key={`${region.userId}-${region.region}`} className="text-studio-text-secondary">
                {region.message}
              </span>
            ))
          ) : (
            <span className="text-studio-text-secondary">{primaryHint}</span>
          )}
        </div>
      )}
      <ContentEditorRuntime
        adapter={runtimeAdapter}
        onReady={handleRuntimeReady}
        onDisposed={handleRuntimeDisposed}
        onStatusChange={handleRuntimeStatusChange}
      >
        {(runtime) => (
          <Editor
            value={value}
            onChange={handleEditorChange}
            onSave={onSave ? () => onSave(value) : undefined}
            readOnly={runtime.readonly || collaboration.recoveryBlocked}
            placeholder={placeholder}
            ariaLabel={resolvedAriaLabel}
            collaboration={editorCollaboration}
            immersive={runtime.capabilities.immersive}
            focusMode={focusMode}
            pageScroll={runtime.capabilities.pageScroll}
            stateDocId={collaborationKey}
            writingGoalStorageKey={writingGoalStorageKey}
            onCommandHandleChange={onEditorCommandHandleChange}
            toolbarVariant={toolbarVariant}
            toolbarStickyTop={toolbarStickyTop}
          />
        )}
      </ContentEditorRuntime>
    </div>
    </ReactBitsPageScene>
  );
}
