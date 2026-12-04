import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  getPublishingDouyinCandidates,
  getPublishingDouyinLinkState,
  reconcilePublishingDouyin,
  updatePublishingDouyinLink,
} from '../../api';
import type { PublishingDouyinCandidate } from '../../api';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAppStore } from '../../store';
import type { Publishing as PublishingType } from '../../types';
import {
  isDefinitivePublishingDouyinLinkRejection,
  loadPendingPublishingDouyinLinkVerification,
  persistPendingPublishingDouyinLinkVerification,
  publishingDouyinLinkVerificationKey,
  readPublishingDouyinWorkId,
  removeStoredPublishingDouyinLinkVerification,
} from './recovery';
import type { PendingPublishingDouyinLinkVerification } from './recovery';

type UsePublishingDouyinLinkOptions = {
  authUserId: number | undefined;
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  publishingWritesLockedRef: MutableRefObject<boolean>;
  fetchData: (requestedPage?: number) => Promise<boolean>;
  refreshAfterConfirmedMutation: (requestedPage: number, confirmedAction: string) => Promise<boolean>;
};

export function usePublishingDouyinLink({
  authUserId,
  page,
  setPage,
  publishingWritesLockedRef,
  fetchData,
  refreshAfterConfirmedMutation,
}: UsePublishingDouyinLinkOptions) {
  const addNotification = useAppStore((state) => state.addNotification);
  const [linkTarget, setLinkTarget] = useState<PublishingType | null>(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkCandidates, setLinkCandidates] = useState<PublishingDouyinCandidate[]>([]);
  const [linkLoading, setLinkLoading] = useState(false);
  const [savingDouyinLink, setSavingDouyinLink] = useState(false);
  const [pendingDouyinLinkVerification, setPendingDouyinLinkVerification] = useState<PendingPublishingDouyinLinkVerification | null>(
    () => loadPendingPublishingDouyinLinkVerification(authUserId),
  );
  const initialPendingDouyinLinkVerificationRef = useRef(pendingDouyinLinkVerification);
  const [douyinLinkVerificationLoading, setDouyinLinkVerificationLoading] = useState(false);
  const [syncingDouyin, setSyncingDouyin] = useState(false);
  const douyinLinkVerificationLockRef = useRef(false);
  const restoredDouyinLinkVerificationStartedRef = useRef(false);
  const reconcileLockRef = useRef(false);
  const douyinLinkLockRef = useRef(false);
  const linkCandidateRequestSequenceRef = useRef(0);
  const linkTargetIdRef = useRef<number | null>(null);
  const linkQueryRef = useRef('');

  useEffect(() => () => {
    linkCandidateRequestSequenceRef.current += 1;
    linkTargetIdRef.current = null;
  }, []);

  useEffect(() => {
    const key = publishingDouyinLinkVerificationKey(authUserId);
    if (!key) return;
    try {
      if (pendingDouyinLinkVerification && pendingDouyinLinkVerification.userId === authUserId) {
        sessionStorage.setItem(key, JSON.stringify({
          id: pendingDouyinLinkVerification.id,
          userId: pendingDouyinLinkVerification.userId,
          title: pendingDouyinLinkVerification.title,
          page: pendingDouyinLinkVerification.page,
          requestedWorkId: pendingDouyinLinkVerification.requestedWorkId,
          originalWorkId: pendingDouyinLinkVerification.originalWorkId,
          status: 'uncertain',
        }));
      } else if (!pendingDouyinLinkVerification) {
        sessionStorage.removeItem(key);
      }
    } catch {
      // The pre-write session marker is saved synchronously before sending a link request.
    }
  }, [authUserId, pendingDouyinLinkVerification]);

  const isCurrentLinkCandidateRequest = useCallback((requestId: number, targetId: number, query: string) => (
    requestId === linkCandidateRequestSequenceRef.current
    && linkTargetIdRef.current === targetId
    && linkQueryRef.current === query
  ), []);

  const loadLinkCandidates = useCallback(async (target: PublishingType, query = '') => {
    if (linkTargetIdRef.current !== target.id || linkQueryRef.current !== query) return;
    const requestId = ++linkCandidateRequestSequenceRef.current;
    setLinkLoading(true);
    try {
      const result = await getPublishingDouyinCandidates(target.id, query);
      if (!isCurrentLinkCandidateRequest(requestId, target.id, query)) return;
      if (result.publishing.id !== target.id) {
        throw new Error('候选结果与当前发布记录不一致，请重新加载');
      }
      setLinkCandidates(result.candidates);
    } catch (error) {
      if (!isCurrentLinkCandidateRequest(requestId, target.id, query)) return;
      addNotification({ title: '获取候选失败', message: getUserFacingErrorMessage(error, '暂时无法读取抖音作品候选，请稍后重试。'), type: 'error' });
    } finally {
      if (isCurrentLinkCandidateRequest(requestId, target.id, query)) setLinkLoading(false);
    }
  }, [addNotification, isCurrentLinkCandidateRequest]);

  const resetDouyinLinkDialog = useCallback(() => {
    linkCandidateRequestSequenceRef.current += 1;
    linkTargetIdRef.current = null;
    linkQueryRef.current = '';
    setLinkTarget(null);
    setLinkQuery('');
    setLinkCandidates([]);
    setLinkLoading(false);
  }, []);

  const closeDouyinLink = useCallback(() => {
    if (douyinLinkLockRef.current || savingDouyinLink) return;
    resetDouyinLinkDialog();
  }, [resetDouyinLinkDialog, savingDouyinLink]);

  const handleLinkQueryChange = useCallback((query: string) => {
    linkCandidateRequestSequenceRef.current += 1;
    linkQueryRef.current = query;
    setLinkQuery(query);
    setLinkCandidates([]);
    setLinkLoading(false);
  }, []);

  const openDouyinLink = useCallback((publishing: PublishingType) => {
    if (publishingWritesLockedRef.current || douyinLinkLockRef.current) return;
    linkCandidateRequestSequenceRef.current += 1;
    linkTargetIdRef.current = publishing.id;
    linkQueryRef.current = '';
    setLinkTarget(publishing);
    setLinkQuery('');
    setLinkCandidates([]);
    setLinkLoading(false);
    void loadLinkCandidates(publishing);
  }, [loadLinkCandidates, publishingWritesLockedRef]);

  const resolvePendingDouyinLink = useCallback(async (pending: PendingPublishingDouyinLinkVerification) => {
    let state: Awaited<ReturnType<typeof getPublishingDouyinLinkState>>;
    try {
      state = await getPublishingDouyinLinkState(pending.id);
    } catch (error) {
      const readError = getUserFacingErrorMessage(error, '');
      setPendingDouyinLinkVerification({
        ...pending,
        status: 'uncertain',
        readError: `抖音关联结果尚未确认，当前状态也无法读取${readError ? `（${readError}）` : ''}。请先只读核实，不要重复操作。`,
      });
      resetDouyinLinkDialog();
      addNotification({ title: '关联结果待确认', message: '服务器状态暂时无法读取；发布页面的写入操作已暂停，请先只读核实。', type: 'warning' });
      return;
    }

    removeStoredPublishingDouyinLinkVerification(pending.userId, pending.id);
    setPendingDouyinLinkVerification(null);
    setPage(pending.page);
    if (state.status === 'missing') {
      resetDouyinLinkDialog();
      addNotification({ title: '发布记录已不存在', message: '服务器未找到这条发布记录；关联请求未重发。', type: 'warning' });
      await fetchData(pending.page);
      return;
    }

    if (state.douyinWorkId === pending.requestedWorkId) {
      resetDouyinLinkDialog();
      addNotification({
        title: '关联结果已核实',
        message: pending.requestedWorkId === null
          ? '服务器确认抖音作品关联已解除，没有重复操作。'
          : '服务器确认抖音作品关联已更新，没有重复操作。',
        type: 'success',
      });
      await refreshAfterConfirmedMutation(pending.page, '服务端已确认抖音作品关联更新');
      return;
    }

    if (state.douyinWorkId === pending.originalWorkId) {
      addNotification({
        title: '关联尚未应用',
        message: '服务器仍保留操作前的关联。你可以重新打开候选并核对后，手动决定是否重试。',
        type: 'warning',
      });
      await fetchData(pending.page);
      return;
    }

    resetDouyinLinkDialog();
    addNotification({ title: '关联状态已变化', message: '服务器当前关联与本次操作前后都不同，已按服务器状态刷新；请重新检查后再操作。', type: 'warning' });
    await refreshAfterConfirmedMutation(pending.page, '已读取服务器当前抖音关联状态');
  }, [addNotification, fetchData, refreshAfterConfirmedMutation, resetDouyinLinkDialog, setPage]);

  const verifyPendingDouyinLink = useCallback(async (pending: PendingPublishingDouyinLinkVerification) => {
    if (pending.userId !== authUserId || douyinLinkVerificationLockRef.current) return;
    douyinLinkVerificationLockRef.current = true;
    setDouyinLinkVerificationLoading(true);
    setPendingDouyinLinkVerification({ ...pending, status: 'checking', readError: null });
    try {
      await resolvePendingDouyinLink(pending);
    } finally {
      douyinLinkVerificationLockRef.current = false;
      setDouyinLinkVerificationLoading(false);
    }
  }, [authUserId, resolvePendingDouyinLink]);

  useEffect(() => {
    const pending = initialPendingDouyinLinkVerificationRef.current;
    if (restoredDouyinLinkVerificationStartedRef.current || !pending || pending.userId !== authUserId) return;
    restoredDouyinLinkVerificationStartedRef.current = true;
    initialPendingDouyinLinkVerificationRef.current = null;
    void verifyPendingDouyinLink(pending);
  }, [authUserId, verifyPendingDouyinLink]);

  const handleReconcileDouyin = useCallback(async () => {
    if (publishingWritesLockedRef.current || reconcileLockRef.current) return;
    reconcileLockRef.current = true;
    setSyncingDouyin(true);
    try {
      const result = await reconcilePublishingDouyin();
      if (result.archiveSyncPending > 0) {
        addNotification({
          title: '抖音关联已刷新，归档待同步',
          message: `新增 ${result.linked} 条高置信关联；${result.archiveSyncPending} 个选题的发布归档暂未同步，可在对应发布详情页重试。`,
          type: 'warning',
        });
      } else {
        addNotification({
          title: '抖音数据关联已刷新',
          message: result.linked > 0
            ? `新增 ${result.linked} 条高置信关联；歧义或未匹配稿件可人工选择。`
            : '没有发现新的唯一高置信关联，现有绑定保持不变。',
          type: 'success',
        });
      }
      await refreshAfterConfirmedMutation(page, '服务端已确认抖音数据关联刷新');
    } catch (error) {
      addNotification({ title: '刷新关联失败', message: getUserFacingErrorMessage(error, '抖音作品关联刷新失败，请稍后重试。'), type: 'error' });
    } finally {
      reconcileLockRef.current = false;
      setSyncingDouyin(false);
    }
  }, [addNotification, page, publishingWritesLockedRef, refreshAfterConfirmedMutation]);

  const handleDouyinLink = useCallback(async (workId: number | null) => {
    if (publishingWritesLockedRef.current || !linkTarget || linkTargetIdRef.current !== linkTarget.id || douyinLinkLockRef.current) return;
    if (workId !== null && !linkCandidates.some((candidate) => candidate.id === workId)) return;
    if (!authUserId) {
      addNotification({ title: '更新关联失败', message: '登录状态尚未确认，本次未发送关联操作。', type: 'error' });
      return;
    }
    const originalWorkId = readPublishingDouyinWorkId(linkTarget.douyin_work_id);
    if (originalWorkId === undefined) {
      addNotification({ title: '更新关联失败', message: '当前关联状态缺失或无效，请重新加载发布列表后再试。', type: 'error' });
      return;
    }
    const pending: PendingPublishingDouyinLinkVerification = {
      id: linkTarget.id,
      userId: authUserId,
      title: linkTarget.topic_title || `#${linkTarget.id}`,
      page,
      requestedWorkId: workId,
      originalWorkId,
      status: 'checking',
      readError: null,
    };
    try {
      persistPendingPublishingDouyinLinkVerification(pending);
    } catch (error) {
      addNotification({
        title: '关联操作未发送',
        message: getUserFacingErrorMessage(error, '无法保存关联恢复状态；本次未发送写入。'),
        type: 'error',
      });
      return;
    }
    douyinLinkLockRef.current = true;
    setSavingDouyinLink(true);
    setLinkLoading(true);
    setPendingDouyinLinkVerification(pending);
    try {
      const result = await updatePublishingDouyinLink(linkTarget.id, workId);
      removeStoredPublishingDouyinLinkVerification(pending.userId, pending.id);
      setPendingDouyinLinkVerification(null);
      addNotification({ title: workId === null ? '关联已解除' : '关联成功', message: result.message, type: 'success' });
      resetDouyinLinkDialog();
      await refreshAfterConfirmedMutation(page, workId === null ? '服务端已确认抖音作品关联解除' : '服务端已确认抖音作品关联');
    } catch (error) {
      if (isDefinitivePublishingDouyinLinkRejection(error)) {
        removeStoredPublishingDouyinLinkVerification(pending.userId, pending.id);
        setPendingDouyinLinkVerification(null);
        addNotification({ title: '更新关联失败', message: getUserFacingErrorMessage(error, '抖音作品关联更新失败，请检查后重试。'), type: 'error' });
      } else {
        await resolvePendingDouyinLink(pending);
      }
    } finally {
      douyinLinkLockRef.current = false;
      setSavingDouyinLink(false);
      setLinkLoading(false);
    }
  }, [addNotification, authUserId, linkCandidates, linkTarget, page, publishingWritesLockedRef, refreshAfterConfirmedMutation, resetDouyinLinkDialog, resolvePendingDouyinLink]);

  const otherWritesLocked = Boolean(
    pendingDouyinLinkVerification?.userId === authUserId || syncingDouyin || savingDouyinLink,
  );

  return {
    closeDouyinLink,
    douyinLinkVerificationLoading,
    handleDouyinLink,
    handleLinkQueryChange,
    handleReconcileDouyin,
    linkCandidates,
    linkLoading,
    linkQuery,
    linkTarget,
    loadLinkCandidates,
    openDouyinLink,
    otherWritesLocked,
    pendingDouyinLinkVerification,
    savingDouyinLink,
    syncingDouyin,
    verifyPendingDouyinLink,
  };
}
