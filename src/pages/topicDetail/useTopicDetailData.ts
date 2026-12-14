import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getTopic, getTopicOutlineVersions, TopicApiError } from '../../api/topics';
import type { WorkflowDocumentVersion } from '../../api/workflow';
import type { Topic } from '../../types';
import type { TopicEditorModePolicy } from '../../editor/topic/topicEditorModePolicy';
import {
  cloneTopicDetailDraft,
  createTopicDetailDraft,
  type TopicDetailAggregateDraft,
} from '../topicDetailAggregateDraft';
import {
  readTopicDetailSaveRecovery,
  type TopicDetailSaveRecovery,
} from '../topicDetailSaveRecovery';
import { resolveTopicDetailEditorBranch, type TopicDetailEditorBranch } from '../topicDetailEditorBranch';
import type { TopicDetailSaveRecoveryMode } from './useTopicDetailSaveRecovery';

type TopicDetailSaveReadbackOutcome = 'confirmed' | 'retryable' | 'conflict' | 'unknown';

type TopicDetailDataOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  topicEditorModePolicy: TopicEditorModePolicy;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  applyDraft: (draft: TopicDetailAggregateDraft) => void;
  baselineDraftRef: MutableRefObject<TopicDetailAggregateDraft | null>;
  aggregateRevisionRef: MutableRefObject<number>;
  setIsTopicDirty: Dispatch<SetStateAction<boolean>>;
  setTopicSaveRecovery: (recovery: TopicDetailSaveRecovery | null, mode: TopicDetailSaveRecoveryMode) => void;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
  reconcileTopicSaveReadbackRef: MutableRefObject<(
    recovery: TopicDetailSaveRecovery,
    latest: Topic,
    saveRevision?: number,
  ) => TopicDetailSaveReadbackOutcome>;
};

export default function useTopicDetailData({
  id,
  currentUserId,
  currentTopicIdRef,
  topicEditorModePolicy,
  setTopic,
  applyDraft,
  baselineDraftRef,
  aggregateRevisionRef,
  setIsTopicDirty,
  setTopicSaveRecovery,
  setTopicSaveRecoveryNotice,
  reconcileTopicSaveReadbackRef,
}: TopicDetailDataOptions) {
  const detailRequestSequenceRef = useRef(0);
  const applyDraftRef = useRef(applyDraft);
  applyDraftRef.current = applyDraft;
  const [topicLoadFailure, setTopicLoadFailure] = useState<'forbidden' | 'not-found' | 'unavailable' | null>(null);
  const [topicDetailReload, setTopicDetailReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [outlineVersions, setOutlineVersions] = useState<WorkflowDocumentVersion[]>([]);
  const [outlineVersionsLoadState, setOutlineVersionsLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [topicEditorBranch, setTopicEditorBranch] = useState<TopicDetailEditorBranch>(() => (
    resolveTopicDetailEditorBranch(0, true, topicEditorModePolicy)
  ));

  const reloadTopicDetail = useCallback(() => {
    setTopicDetailReload((current) => current + 1);
  }, []);

  useEffect(() => {
    const requestId = ++detailRequestSequenceRef.current;
    const fetchData = async () => {
      setLoading(true);
      setTopic(null);
      setTopicLoadFailure(null);
      setOutlineVersionsLoadState('loading');
      try {
        const topicData = await getTopic(parseInt(id!, 10));
        if (requestId !== detailRequestSequenceRef.current || Number(currentTopicIdRef.current) !== Number(id)) return;
        setTopic(topicData);
        try {
          const versions = await getTopicOutlineVersions(topicData.id);
          if (requestId !== detailRequestSequenceRef.current || Number(currentTopicIdRef.current) !== Number(id)) return;
          setOutlineVersions(versions);
          setOutlineVersionsLoadState('ready');
        } catch {
          if (requestId !== detailRequestSequenceRef.current || Number(currentTopicIdRef.current) !== Number(id)) return;
          setOutlineVersions([]);
          setOutlineVersionsLoadState('error');
        }
        // Resolve once per loaded Topic. The page policy stays static, so a dirty draft cannot hot-switch renderers.
        setTopicEditorBranch(resolveTopicDetailEditorBranch(topicData.id, true, topicEditorModePolicy));
        const draft = createTopicDetailDraft(topicData);
        baselineDraftRef.current = cloneTopicDetailDraft(draft);
        aggregateRevisionRef.current = 0;
        const recovery = readTopicDetailSaveRecovery(currentUserId, topicData.id);
        if (recovery === 'invalid') {
          setTopicSaveRecovery(null, 'invalid');
          setTopicSaveRecoveryNotice('上次保存核实记录无法读取。当前已载入服务端内容；请先重新读取并明确采用服务端版本，之后才能继续写入。');
          applyDraftRef.current(draft);
          setIsTopicDirty(false);
        } else if (recovery) {
          setTopicSaveRecovery(recovery, 'unknown');
          setTopicSaveRecoveryNotice('正在只读核实上次选题保存结果；核实前不会再次写入。');
          reconcileTopicSaveReadbackRef.current(recovery, topicData);
        } else {
          setTopicSaveRecovery(null, 'none');
          setTopicSaveRecoveryNotice('');
          applyDraftRef.current(draft);
          setIsTopicDirty(false);
        }
      } catch (error) {
        if (requestId === detailRequestSequenceRef.current && Number(currentTopicIdRef.current) === Number(id)) {
          setTopicLoadFailure(error instanceof TopicApiError && error.status === 403
            ? 'forbidden'
            : error instanceof TopicApiError && error.status === 404
              ? 'not-found'
              : 'unavailable');
        }
      } finally {
        if (requestId === detailRequestSequenceRef.current && Number(currentTopicIdRef.current) === Number(id)) setLoading(false);
      }
    };

    void fetchData();
    return () => { detailRequestSequenceRef.current += 1; };
  }, [
    baselineDraftRef,
    aggregateRevisionRef,
    currentTopicIdRef,
    currentUserId,
    id,
    reconcileTopicSaveReadbackRef,
    setIsTopicDirty,
    setTopic,
    setTopicSaveRecovery,
    setTopicSaveRecoveryNotice,
    topicDetailReload,
    topicEditorModePolicy,
  ]);

  const reloadOutlineVersions = useCallback(async (topic: Topic | null) => {
    if (!topic || outlineVersionsLoadState === 'loading') return;
    const requestedTopicId = topic.id;
    const requestId = detailRequestSequenceRef.current;
    setOutlineVersionsLoadState('loading');
    try {
      const versions = await getTopicOutlineVersions(requestedTopicId);
      if (requestId !== detailRequestSequenceRef.current || Number(currentTopicIdRef.current) !== requestedTopicId) return;
      setOutlineVersions(versions);
      setOutlineVersionsLoadState('ready');
    } catch {
      if (requestId !== detailRequestSequenceRef.current || Number(currentTopicIdRef.current) !== requestedTopicId) return;
      setOutlineVersionsLoadState('error');
    }
  }, [currentTopicIdRef, outlineVersionsLoadState]);

  return {
    topicLoadFailure,
    setTopicLoadFailure,
    reloadTopicDetail,
    loading,
    outlineVersions,
    setOutlineVersions,
    outlineVersionsLoadState,
    setOutlineVersionsLoadState,
    reloadOutlineVersions,
    topicEditorBranch,
  };
}
