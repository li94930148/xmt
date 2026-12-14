import { useCallback, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import type { ContentEditorRuntimeHandle, ContentEditorSaveContext } from '../../editor/contracts/contentEditorAdapter';
import type { TopicDetailAggregateDraft } from '../topicDetailAggregateDraft';
import type { TopicDetailEditorBranch } from '../topicDetailEditorBranch';
import type { TopicDetailSaveRecoveryMode } from './useTopicDetailSaveRecovery';

type AggregatePersistCommand = (
  snapshot: TopicDetailAggregateDraft,
  revision: number,
  versionAction?: 'minor' | 'major',
) => Promise<void>;
type Notification = { title: string; message: string; type: 'error' | 'warning' | 'success' };

type TopicDetailManualSaveOptions = {
  topicEditorBranch: TopicDetailEditorBranch;
  editOutline: boolean;
  canEditTopic: boolean;
  isAggregateSaving: boolean;
  topicSaveRecoveryModeRef: MutableRefObject<TopicDetailSaveRecoveryMode>;
  pendingTopicVersionActionRef: MutableRefObject<'minor' | 'major' | null>;
  aggregateRevisionRef: MutableRefObject<number>;
  draftRef: MutableRefObject<TopicDetailAggregateDraft>;
  aggregatePersistCommandRef: MutableRefObject<AggregatePersistCommand>;
  persistTopicAggregate: (snapshot: TopicDetailAggregateDraft, revision: number, versionAction?: 'minor' | 'major') => Promise<void>;
  setTopicSaveRecoveryNotice: (notice: string) => void;
  setTopicSaveFeedback: (feedback: string | null) => void;
  notify: (notification: Notification) => void;
};

export default function useTopicDetailManualSave({
  topicEditorBranch,
  editOutline,
  canEditTopic,
  isAggregateSaving,
  topicSaveRecoveryModeRef,
  pendingTopicVersionActionRef,
  aggregateRevisionRef,
  draftRef,
  aggregatePersistCommandRef,
  persistTopicAggregate,
  setTopicSaveRecoveryNotice,
  setTopicSaveFeedback,
  notify,
}: TopicDetailManualSaveOptions) {
  const topicRuntimeHandleRef = useRef<ContentEditorRuntimeHandle | null>(null);
  const manualSaveSnapshotsRef = useRef(new Map<number, TopicDetailAggregateDraft>());
  const [hasTopicManualRuntimeHandle, setHasTopicManualRuntimeHandle] = useState(false);

  const persistTopicManualBridge = useCallback(async (_content: string, context: ContentEditorSaveContext) => {
    const snapshot = manualSaveSnapshotsRef.current.get(context.contentRevision);
    if (!snapshot) throw new Error('Topic manual save snapshot is unavailable');
    await aggregatePersistCommandRef.current(snapshot, context.contentRevision, pendingTopicVersionActionRef.current ?? undefined);
  }, [aggregatePersistCommandRef, pendingTopicVersionActionRef]);

  const handleTopicRuntimeHandleChange = useCallback((handle: ContentEditorRuntimeHandle | null) => {
    topicRuntimeHandleRef.current = handle;
    setHasTopicManualRuntimeHandle(Boolean(handle?.manualSave));
  }, []);

  const performTopicManualSave = useCallback((): Promise<void> => {
    if (!canEditTopic) {
      const message = '当前编辑权限未确认或已变更。本次没有提交，当前修改仍保留。';
      setTopicSaveRecoveryNotice(message);
      setTopicSaveFeedback(`保存未完成，当前修改仍保留：${message}`);
      return Promise.reject(new Error(message));
    }
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会再次提交。');
      return Promise.reject(new Error('请先核实上一次选题内容保存结果。'));
    }
    setTopicSaveFeedback(null);
    const saveRevision = aggregateRevisionRef.current;
    const saveSnapshot = {
      ...draftRef.current,
      details: { ...draftRef.current.details },
      parsedFields: { ...draftRef.current.parsedFields },
    };

    if (!topicEditorBranch.usesRuntimeManualSave || !editOutline) {
      return persistTopicAggregate(saveSnapshot, saveRevision, pendingTopicVersionActionRef.current ?? undefined);
    }
    const runtimeHandle = topicRuntimeHandleRef.current;

    if (!runtimeHandle?.manualSave) {
      const message = '当前无法保存这次修改，请稍后重试。';
      notify({ title: '暂时无法保存', message, type: 'error' });
      return Promise.reject(new Error(message));
    }

    manualSaveSnapshotsRef.current.set(saveRevision, saveSnapshot);
    return runtimeHandle.manualSave(saveSnapshot.outline, saveRevision).then((result) => {
      manualSaveSnapshotsRef.current.delete(saveRevision);
      if (result.status === 'saved') return;
      if (result.status === 'failed') throw result.error;
      if (result.status === 'already_destroyed') {
        const message = '编辑器已关闭，当前修改未保存。';
        notify({ title: '保存未完成', message, type: 'error' });
        throw new Error(message);
      }
      throw new Error('保存已取消，当前修改仍保留。');
    });
  }, [
    aggregateRevisionRef,
    canEditTopic,
    draftRef,
    editOutline,
    notify,
    pendingTopicVersionActionRef,
    persistTopicAggregate,
    setTopicSaveFeedback,
    setTopicSaveRecoveryNotice,
    topicEditorBranch,
    topicSaveRecoveryModeRef,
  ]);

  const handleSave = useCallback(() => {
    void performTopicManualSave().catch((error: unknown) => {
      const detail = getUserFacingErrorMessage(error, '请检查连接后重试。');
      setTopicSaveFeedback(`保存未完成，当前修改仍保留：${detail}`);
    });
  }, [performTopicManualSave, setTopicSaveFeedback]);

  const handleCreateOutlineVersion = useCallback(async (versionAction: 'minor' | 'major') => {
    if (topicSaveRecoveryModeRef.current !== 'none') {
      setTopicSaveRecoveryNotice('请先核实上一次选题内容保存结果；核实前不会创建版本。');
      return;
    }
    if (!canEditTopic || isAggregateSaving || !editOutline) return;
    pendingTopicVersionActionRef.current = versionAction;
    try {
      await performTopicManualSave();
    } catch (error) {
      const detail = getUserFacingErrorMessage(error, '请检查连接后重试。');
      setTopicSaveFeedback(`版本未保存，当前修改仍保留：${detail}`);
    } finally {
      pendingTopicVersionActionRef.current = null;
    }
  }, [canEditTopic, editOutline, isAggregateSaving, pendingTopicVersionActionRef, performTopicManualSave, setTopicSaveFeedback, setTopicSaveRecoveryNotice, topicSaveRecoveryModeRef]);

  return {
    hasTopicManualRuntimeHandle,
    persistTopicManualBridge,
    handleTopicRuntimeHandleChange,
    performTopicManualSave,
    handleSave,
    handleCreateOutlineVersion,
  };
}
