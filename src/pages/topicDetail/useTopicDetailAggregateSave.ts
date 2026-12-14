import { useCallback, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getTopic, getTopicOutlineVersions, TopicApiError, updateTopic } from '../../api/topics';
import type { Topic } from '../../types';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import {
  TopicDetailAggregateSaveGate,
  buildTopicDetailUpdatePayload,
  cloneTopicDetailDraft,
  createTopicDetailDraft,
  topicDetailDraftEquals,
  type TopicDetailAggregateDraft,
} from '../topicDetailAggregateDraft';
import {
  markTopicDetailSaveRecoveryUncertain,
  persistTopicDetailSaveRecovery,
  readTopicDetailSaveRecovery,
  removeTopicDetailSaveRecovery,
  type TopicDetailSaveRecovery,
} from '../topicDetailSaveRecovery';
import type { TopicDetailSaveRecoveryMode } from './useTopicDetailSaveRecovery';

type SaveRecoveryOutcome = 'confirmed' | 'retryable' | 'conflict' | 'unknown';
type AggregatePersistCommand = (
  snapshot: TopicDetailAggregateDraft,
  revision: number,
  versionAction?: 'minor' | 'major',
) => Promise<void>;
type Notification = {
  title: string;
  message: string;
  type: 'error' | 'warning' | 'success';
};

type TopicDetailAggregateSaveOptions = {
  id: string | undefined;
  currentUserId: number | undefined;
  canEditTopic: boolean;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  topic: Topic | null;
  draftRef: MutableRefObject<TopicDetailAggregateDraft>;
  baselineDraftRef: MutableRefObject<TopicDetailAggregateDraft | null>;
  aggregateRevisionRef: MutableRefObject<number>;
  aggregatePersistCommandRef: MutableRefObject<AggregatePersistCommand>;
  topicSaveRecoveryModeRef: MutableRefObject<TopicDetailSaveRecoveryMode>;
  retryingTopicSaveRef: MutableRefObject<Set<string>>;
  applyDraft: (draft: TopicDetailAggregateDraft) => void;
  setTopic: Dispatch<SetStateAction<Topic | null>>;
  setIsAggregateSaving: Dispatch<SetStateAction<boolean>>;
  setIsTopicDirty: Dispatch<SetStateAction<boolean>>;
  setTopicSaveRecovery: (recovery: TopicDetailSaveRecovery | null, mode: TopicDetailSaveRecoveryMode) => void;
  setTopicSaveRecoveryNotice: Dispatch<SetStateAction<string>>;
  verifyTopicDetailSave: (recovery?: TopicDetailSaveRecovery, saveRevision?: number) => Promise<SaveRecoveryOutcome>;
  setEditTitle: Dispatch<SetStateAction<boolean>>;
  setEditDetails: Dispatch<SetStateAction<boolean>>;
  setEditDescription: Dispatch<SetStateAction<boolean>>;
  setEditOutline: Dispatch<SetStateAction<boolean>>;
  setOutlineVersions: Dispatch<SetStateAction<import('../../api/workflow').WorkflowDocumentVersion[]>>;
  setOutlineVersionsLoadState: Dispatch<SetStateAction<'loading' | 'ready' | 'error'>>;
  notify: (notification: Notification) => void;
};

export default function useTopicDetailAggregateSave({
  id,
  currentUserId,
  canEditTopic,
  currentTopicIdRef,
  topic,
  draftRef,
  baselineDraftRef,
  aggregateRevisionRef,
  aggregatePersistCommandRef,
  topicSaveRecoveryModeRef,
  retryingTopicSaveRef,
  applyDraft,
  setTopic,
  setIsAggregateSaving,
  setIsTopicDirty,
  setTopicSaveRecovery,
  setTopicSaveRecoveryNotice,
  verifyTopicDetailSave,
  setEditTitle,
  setEditDetails,
  setEditDescription,
  setEditOutline,
  setOutlineVersions,
  setOutlineVersionsLoadState,
  notify,
}: TopicDetailAggregateSaveOptions) {
  const aggregateSaveGateRef = useRef(new TopicDetailAggregateSaveGate());

  const persistTopicAggregate = useCallback((
    saveSnapshot: TopicDetailAggregateDraft,
    saveRevision: number,
    versionAction?: 'minor' | 'major',
  ) => {
    const requestedTopicId = Number(id);
    const retryScopeKey = `${Number(currentUserId) || 0}:${requestedTopicId}`;
    return aggregateSaveGateRef.current.run(async () => {
      if (!canEditTopic) {
        const message = '当前编辑权限未确认或已变更。本次没有提交，当前修改仍保留。';
        setTopicSaveRecoveryNotice(message);
        throw new Error(message);
      }
      if (topicSaveRecoveryModeRef.current !== 'none' && !retryingTopicSaveRef.current.has(retryScopeKey)) {
        const message = '请先核实上一次保存结果；核实前不会再次提交。';
        setTopicSaveRecoveryNotice(message);
        throw new Error(message);
      }
      setIsAggregateSaving(true);
      const payload = {
        ...buildTopicDetailUpdatePayload(saveSnapshot),
        ...(versionAction ? { version_action: versionAction, expected_content: topic?.outline ?? '' } : {}),
      };
      const saveBaseline = baselineDraftRef.current;
      if (!saveBaseline || !Number.isSafeInteger(currentUserId) || Number(currentUserId) <= 0) {
        setIsAggregateSaving(false);
        throw new Error('账号或选题基线尚未确认，本次没有提交。');
      }
      const recovery: TopicDetailSaveRecovery = {
        version: 2,
        userId: Number(currentUserId),
        topicId: requestedTopicId,
        baseline: cloneTopicDetailDraft(saveBaseline),
        target: cloneTopicDetailDraft(saveSnapshot),
        versionAction: versionAction ?? null,
        phase: 'sending',
      };
      try {
        persistTopicDetailSaveRecovery(recovery);
        setTopicSaveRecovery(recovery, 'unknown');
        setTopicSaveRecoveryNotice('正在保存选题内容…');
        await updateTopic(requestedTopicId, payload);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('本次选题修改未发送：')) {
          const storedRecovery = readTopicDetailSaveRecovery(currentUserId, requestedTopicId);
          if (storedRecovery === null) {
            setTopicSaveRecovery(null, 'none');
            setTopicSaveRecoveryNotice('');
          } else {
            setTopicSaveRecovery(null, 'invalid');
            setTopicSaveRecoveryNotice('恢复记录未能完整保存或读取；本次修改没有发送，当前输入已保留。请重新读取并采用服务端内容前不要再次写入。');
          }
          setIsAggregateSaving(false);
          const detail = getUserFacingErrorMessage(
            { message: error.message.slice('本次选题修改未发送：'.length) },
            '恢复记录无法安全保存；本次修改未提交。',
          );
          notify({ title: '保存未发送', message: `本次选题修改未发送：${detail}`, type: 'error' });
          throw error;
        }
        const status = error instanceof TopicApiError ? error.status : 0;
        const definitelyRejected = status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
        if (definitelyRejected) {
          if (!removeTopicDetailSaveRecovery(recovery)) {
            setTopicSaveRecovery(recovery, 'unknown');
            setTopicSaveRecoveryNotice('服务器已拒绝本次保存，但本地恢复记录无法清除；写入保持锁定，请先只读核实。');
            setIsAggregateSaving(false);
            notify({ title: '恢复记录待核实', message: '服务器已拒绝本次保存，但本地恢复记录无法清除；请先只读核实，期间不会再次写入。', type: 'warning' });
            throw error;
          }
          setTopicSaveRecovery(null, 'none');
          setTopicSaveRecoveryNotice('');
          setIsAggregateSaving(false);
          notify({ title: '保存失败', message: getUserFacingErrorMessage(error, '保存失败，请检查权限或当前选题状态后重试。'), type: 'error' });
          throw error;
        }
        markTopicDetailSaveRecoveryUncertain(recovery);
        setTopicSaveRecovery(recovery, 'unknown');
        setTopicSaveRecoveryNotice('保存响应未能确认，正在只读核实；核实前不会再次提交。');
        const result = await verifyTopicDetailSave(recovery, saveRevision);
        setIsAggregateSaving(false);
        if (result === 'confirmed') return;
        notify({ title: '保存结果待核实', message: '本地修改已保留；请查看页面提示并通过只读核实或明确重试。', type: 'warning' });
        throw error;
      }

      if (!removeTopicDetailSaveRecovery(recovery)) {
        setTopicSaveRecovery(recovery, 'unknown');
        setTopicSaveRecoveryNotice('服务器已返回保存成功，但本地恢复记录未能清除；写入保持锁定，请只读核实保存结果。');
        setIsAggregateSaving(false);
        notify({ title: '保存结果待核实', message: '服务器已返回保存成功，但本地恢复记录未能清除；请先只读核实，期间不会再次写入。', type: 'warning' });
        return;
      }
      setTopicSaveRecovery(null, 'none');
      setTopicSaveRecoveryNotice('');

      if (Number(currentTopicIdRef.current) !== requestedTopicId) {
        setIsAggregateSaving(false);
        notify({ title: '选题信息已保存', message: '服务端已确认保存；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
        return;
      }

      const confirmedDraft = cloneTopicDetailDraft(saveSnapshot);
      baselineDraftRef.current = cloneTopicDetailDraft(confirmedDraft);
      setTopic((current) => current ? { ...current, ...payload } : current);
      if (aggregateRevisionRef.current === saveRevision) {
        applyDraft(confirmedDraft);
        setIsTopicDirty(false);
        setEditTitle(false);
        setEditDetails(false);
        setEditDescription(false);
        setEditOutline(false);
      } else {
        setIsTopicDirty(!topicDetailDraftEquals(draftRef.current, confirmedDraft));
      }

      if (versionAction) {
        setOutlineVersions([]);
        setOutlineVersionsLoadState('loading');
      }
      try {
        const topicData = await getTopic(requestedTopicId);
        if (Number(currentTopicIdRef.current) !== requestedTopicId) {
          notify({ title: '选题信息已保存', message: '服务端已确认保存；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
          return;
        }
        setTopic(topicData);
        if (versionAction) {
          try {
            const versions = await getTopicOutlineVersions(topicData.id);
            if (Number(currentTopicIdRef.current) !== requestedTopicId) {
              notify({ title: '选题信息已保存', message: '服务端已确认保存；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
              return;
            }
            setOutlineVersions(versions);
            setOutlineVersionsLoadState('ready');
          } catch {
            if (Number(currentTopicIdRef.current) !== requestedTopicId) {
              notify({ title: '选题信息已保存', message: '服务端已确认保存；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
              return;
            }
            setOutlineVersions([]);
            setOutlineVersionsLoadState('error');
            notify({
              title: '版本已保存，历史读取失败',
              message: '服务端已确认大纲版本保存，但版本历史暂时无法读取。请点击“重新加载大纲历史”只读重试，不要再次保存。',
              type: 'warning',
            });
            return;
          }
        }
        if (aggregateRevisionRef.current === saveRevision) {
          const refreshedDraft = createTopicDetailDraft(topicData);
          baselineDraftRef.current = cloneTopicDetailDraft(refreshedDraft);
          applyDraft(refreshedDraft);
          setIsTopicDirty(false);
          setEditTitle(false);
          setEditDetails(false);
          setEditDescription(false);
          setEditOutline(false);
        } else {
          // Preserve the confirmed save as the baseline; edits made while the
          // request was in flight remain dirty and cannot be discarded.
          setIsTopicDirty(!topicDetailDraftEquals(draftRef.current, confirmedDraft));
        }
        notify({
          title: versionAction ? '版本已保存' : '保存成功',
          message: versionAction ? `选题大纲已保存为${versionAction === 'major' ? '大版本' : '小版本'}` : '选题信息已更新',
          type: 'success',
        });
      } catch {
        const isCurrentTopic = Number(currentTopicIdRef.current) === requestedTopicId;
        if (versionAction && isCurrentTopic) {
          setOutlineVersions([]);
          setOutlineVersionsLoadState('error');
          notify({
            title: '版本已保存，页面刷新失败',
            message: '服务端已确认大纲版本保存，但选题详情刷新失败。可重新加载大纲历史或整页重载确认，不要再次保存。',
            type: 'warning',
          });
        } else {
          notify({ title: '选题信息已保存', message: isCurrentTopic
            ? '服务端已确认保存，但页面刷新失败；当前内容已保留，请稍后重新加载确认，不要重复保存。'
            : '服务端已确认保存；页面已切换，未用旧详情覆盖当前内容。', type: 'warning' });
        }
      } finally {
        setIsAggregateSaving(false);
      }
    });
  }, [
    aggregateRevisionRef,
    applyDraft,
    baselineDraftRef,
    canEditTopic,
    currentTopicIdRef,
    currentUserId,
    draftRef,
    id,
    notify,
    retryingTopicSaveRef,
    setEditDescription,
    setEditDetails,
    setEditOutline,
    setEditTitle,
    setIsAggregateSaving,
    setIsTopicDirty,
    setOutlineVersions,
    setOutlineVersionsLoadState,
    setTopic,
    setTopicSaveRecovery,
    setTopicSaveRecoveryNotice,
    topic?.outline,
    topicSaveRecoveryModeRef,
    verifyTopicDetailSave,
  ]);

  aggregatePersistCommandRef.current = persistTopicAggregate;

  return { persistTopicAggregate };
}
