import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { EditorCommandHandle } from '../../components/ContentEditor';
import type { ContentEditorRuntimeHandle } from '../../editor/contracts/contentEditorAdapter';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { clearSafeDraft, readSafeDraftValue, writeSafeDraft } from '../../platform/safe-draft';
import type { Production as ProductionType } from '../../types';
import {
  clearProductionAutosaveRecovery,
  createProductionAutosaveRequestId,
  persistProductionAutosaveRecovery,
  readProductionAutosaveRecovery,
  writeAndVerifyProductionAutosaveDraft,
  type ProductionAutosaveRecovery,
} from './productionAutosaveRecovery';
import { fingerprintProductionContent } from './productionTransitionRecovery';

type Notice = { title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' };
type WorkflowApi = typeof import('../../api/workflow');
type ProductionEditorData = { content: string; status: string };
type ConflictDraft = { content: string; serverVersion: string };

type Options = {
  id: string | undefined;
  userId: number | undefined;
  production: ProductionType | null;
  canEditSelectedVersion: boolean;
  editStatus: string;
  productionDraftKey: string | null;
  runtimeHandleRef: MutableRefObject<ContentEditorRuntimeHandle | null>;
  outlineEditorHandleRef: MutableRefObject<EditorCommandHandle | null>;
  persistedContentRef: MutableRefObject<string>;
  latestEditContentRef: MutableRefObject<string>;
  pendingStatusTransitionRef: MutableRefObject<unknown>;
  confirmedRefreshLockRef: MutableRefObject<boolean>;
  loadProductionApi: () => Promise<WorkflowApi>;
  setProductionContentDocument: (production: Pick<ProductionType, 'id' | 'topic_title'>) => Promise<boolean>;
  addNotification: (notification: Notice) => void;
  setProduction: Dispatch<SetStateAction<ProductionType | null>>;
  setEditData: Dispatch<SetStateAction<ProductionEditorData>>;
};

export function useProductionAutosaveRecovery(options: Options) {
  const {
    id,
    userId,
    production,
    canEditSelectedVersion,
    editStatus,
    productionDraftKey,
    runtimeHandleRef,
    outlineEditorHandleRef,
    persistedContentRef,
    latestEditContentRef,
    pendingStatusTransitionRef,
    confirmedRefreshLockRef,
    loadProductionApi,
    setProductionContentDocument,
    addNotification,
    setProduction,
    setEditData,
  } = options;
  const [recovery, setRecovery] = useState<ProductionAutosaveRecovery | null>(null);
  const [recoveryReadError, setRecoveryReadError] = useState('');
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  const [recoveryHydratedFor, setRecoveryHydratedFor] = useState('');
  const [draftBlocked, setDraftBlocked] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [conflictDraft, setConflictDraft] = useState<ConflictDraft | null>(null);
  const recoveryRef = useRef<ProductionAutosaveRecovery | null>(recovery);
  const recoveryCheckRef = useRef('');
  const recoveryVerifyLockRef = useRef(false);
  const explicitRetryRef = useRef('');
  const recoveryIdentity = `${userId ?? 'signed-out'}:${id ?? ''}`;
  const recoveryHydrated = recoveryHydratedFor === recoveryIdentity && production?.id === Number(id);

  const applyProductionAutosaveReadback = useCallback(async (record: ProductionType, contentToKeep: string) => {
    const serverContent = String(record.content || '');
    setProduction(record);
    persistedContentRef.current = serverContent;
    latestEditContentRef.current = contentToKeep;
    setEditData({ content: contentToKeep, status: record.status });
    await setProductionContentDocument(record);
  }, [latestEditContentRef, persistedContentRef, setEditData, setProduction, setProductionContentDocument]);

  const persistDraft = useCallback((content: string) => {
    const persisted = writeAndVerifyProductionAutosaveDraft(
      productionDraftKey,
      content,
      (key, value) => writeSafeDraft(key, value),
      (key) => readSafeDraftValue<string>(key),
    );
    setDraftBlocked(!persisted);
    if (!persisted) {
      setRecoveryReadError('本机稿件草稿未能可靠保存；为保护正文，自动保存已暂停。请检查浏览器存储空间后重试。');
    } else if (!recoveryRef.current) {
      setRecoveryReadError('');
    }
    return persisted;
  }, [productionDraftKey]);

  const updateRecovery = useCallback((nextRecovery: ProductionAutosaveRecovery | null) => {
    if (nextRecovery) {
      try {
        persistProductionAutosaveRecovery(nextRecovery);
        recoveryRef.current = nextRecovery;
        setRecovery(nextRecovery);
        setRecoveryBlocked(false);
        setRecoveryReadError('');
        return true;
      } catch (error) {
        recoveryRef.current = nextRecovery;
        setRecovery(nextRecovery);
        setRecoveryBlocked(true);
        setRecoveryReadError(getUserFacingErrorMessage(error, '恢复信息无法安全保存；稿件保持锁定。'));
        throw error;
      }
    }

    const existing = recoveryRef.current;
    if (existing && !clearProductionAutosaveRecovery(existing)) {
      const locked = { ...existing, phase: 'uncertain' as const };
      recoveryRef.current = locked;
      setRecovery(locked);
      setRecoveryBlocked(true);
      setRecoveryReadError('服务端状态已核实，但本机恢复标记未能清理。为避免重复保存，稿件仍保持锁定；请重试只读核实。');
      return false;
    }
    recoveryRef.current = null;
    setRecovery(null);
    setRecoveryBlocked(false);
    setRecoveryReadError('');
    return true;
  }, []);

  const finishRecovery = useCallback((finishedRecovery: ProductionAutosaveRecovery) => {
    if (clearProductionAutosaveRecovery(finishedRecovery)) {
      if (recoveryRef.current?.requestId === finishedRecovery.requestId) {
        recoveryRef.current = null;
        setRecovery(null);
        setRecoveryBlocked(false);
        setRecoveryReadError('');
      }
      return true;
    }
    const uncertain = { ...finishedRecovery, phase: 'uncertain' as const };
    recoveryRef.current = uncertain;
    setRecovery(uncertain);
    setRecoveryBlocked(true);
    setRecoveryReadError('服务器结果已核实，但本机恢复标记未能清除；稿件保持锁定，请重试只读核实。');
    return false;
  }, []);

  const verifyRecovery = useCallback(async (
    candidate: ProductionAutosaveRecovery,
  ): Promise<'confirmed' | 'ready' | 'conflict' | 'unknown'> => {
    if (recoveryVerifyLockRef.current
      || candidate.userId !== Number(userId)
      || candidate.productionId !== Number(id)) return 'unknown';
    recoveryVerifyLockRef.current = true;
    const checking = { ...candidate, phase: 'checking' as const };
    recoveryRef.current = checking;
    setRecovery(checking);
    setRecoveryReadError('');
    try {
      const record = await (await loadProductionApi()).getProductionByIdForRecovery(candidate.productionId);
      if (record.id !== candidate.productionId) throw new Error('服务器返回的创作记录与当前页面不一致。');
      const serverContent = String(record.content || '');
      const serverFingerprint = await fingerprintProductionContent(serverContent);
      const sameBase = record.topic_id === candidate.topicId
        && (record.version || 'v1.0') === candidate.productionVersion
        && record.status === candidate.status
        && serverFingerprint === candidate.baselineFingerprint;
      const targetReached = record.topic_id === candidate.topicId
        && (record.version || 'v1.0') === candidate.productionVersion
        && record.status === candidate.status
        && serverFingerprint === candidate.targetFingerprint;
      const editorContent = outlineEditorHandleRef.current?.getContent();
      const storedDraft = productionDraftKey ? readSafeDraftValue<string>(productionDraftKey) : null;
      const localDraft = typeof editorContent === 'string' && editorContent !== persistedContentRef.current
        ? editorContent
        : storedDraft ?? editorContent ?? latestEditContentRef.current;
      const safeLocalDraft = typeof localDraft === 'string' ? localDraft : '';

      if (targetReached) {
        await applyProductionAutosaveReadback(record, safeLocalDraft);
        if (safeLocalDraft === serverContent) {
          if (productionDraftKey && !clearSafeDraft(productionDraftKey)) {
            throw new Error('服务器已保存正文，但本机草稿未能清理；请重试只读核实。');
          }
          if (!updateRecovery(null)) return 'unknown';
          runtimeHandleRef.current?.confirmPersistedContent?.(serverContent);
          addNotification({ title: '自动保存已确认', message: '服务器已保存这次稿件修改，没有重复提交。', type: 'success' });
          return 'confirmed';
        }

        if (!persistDraft(safeLocalDraft)) {
          throw new Error('较新的本机正文无法可靠保存；服务器已确认上一条修改，页面保持锁定。');
        }

        const laterDraftRecovery: ProductionAutosaveRecovery = {
          ...candidate,
          baselineFingerprint: serverFingerprint,
          targetFingerprint: await fingerprintProductionContent(safeLocalDraft),
          phase: 'ready',
        };
        updateRecovery(laterDraftRecovery);
        runtimeHandleRef.current?.discardPendingSaves?.();
        runtimeHandleRef.current?.confirmPersistedContent?.(serverContent);
        addNotification({ title: '已确认上一条自动保存', message: '较新的本机正文仍保存在草稿中；确认后可继续保存，不会自动重发。', type: 'warning' });
        return 'confirmed';
      }

      if (sameBase) {
        await applyProductionAutosaveReadback(record, safeLocalDraft);
        if (!persistDraft(safeLocalDraft)) {
          throw new Error('本机正文无法可靠保留；为避免丢稿，自动保存已暂停。');
        }
        const readyRecovery: ProductionAutosaveRecovery = {
          ...candidate,
          baselineFingerprint: serverFingerprint,
          targetFingerprint: await fingerprintProductionContent(safeLocalDraft),
          phase: 'ready',
        };
        updateRecovery(readyRecovery);
        runtimeHandleRef.current?.discardPendingSaves?.();
        addNotification({ title: '自动保存尚未写入', message: '服务器仍是原稿；正文已保留为本机草稿。系统没有自动重试，请确认后再保存。', type: 'warning' });
        return 'ready';
      }

      const draftDiffers = safeLocalDraft !== serverContent;
      if (draftDiffers && !persistDraft(safeLocalDraft)) {
        await applyProductionAutosaveReadback(record, safeLocalDraft);
        setConflictDraft({ content: safeLocalDraft, serverVersion: record.version || 'v1.0' });
        throw new Error('服务器正文已变化；本机稿未能可靠保存，正文保留在当前页面并保持锁定。请先复制或重试本机草稿保存。');
      }
      await applyProductionAutosaveReadback(record, serverContent);
      setConflictDraft(draftDiffers ? { content: safeLocalDraft, serverVersion: record.version || 'v1.0' } : null);
      if (!updateRecovery(null)) return 'unknown';
      runtimeHandleRef.current?.discardPendingSaves?.();
      addNotification({
        title: '服务器稿件已变化',
        message: draftDiffers
          ? '未覆盖其他协作者的正文；你的本机草稿已保留，可先核对再明确恢复。'
          : '服务器正文与当前恢复记录不一致；已采用服务器正文，没有重复提交。',
        type: 'warning',
      });
      return 'conflict';
    } catch (error) {
      const uncertain = { ...candidate, phase: 'uncertain' as const };
      try { updateRecovery(uncertain); } catch { /* Keep the in-memory lock if session storage is unavailable. */ }
      runtimeHandleRef.current?.discardPendingSaves?.();
      setRecoveryReadError(getUserFacingErrorMessage(error, '稿件保存结果仍无法确认；编辑和后续写入已暂停。'));
      return 'unknown';
    } finally {
      recoveryVerifyLockRef.current = false;
      const current = recoveryRef.current;
      if (current?.phase === 'checking') {
        const uncertain = { ...current, phase: 'uncertain' as const };
        recoveryRef.current = uncertain;
        setRecovery(uncertain);
      }
    }
  }, [addNotification, applyProductionAutosaveReadback, id, latestEditContentRef, loadProductionApi, outlineEditorHandleRef, persistDraft, persistedContentRef, productionDraftKey, runtimeHandleRef, updateRecovery, userId]);

  const retryRecovery = useCallback(async () => {
    const pendingRecovery = recoveryRef.current;
    const runtime = runtimeHandleRef.current;
    if (!pendingRecovery || pendingRecovery.phase !== 'ready' || !runtime || retrying) return;
    setRetrying(true);
    try {
      const verification = await verifyRecovery(pendingRecovery);
      const confirmedRecovery = recoveryRef.current;
      if (verification !== 'ready' || !confirmedRecovery || confirmedRecovery.phase !== 'ready') return;
      const editorContent = outlineEditorHandleRef.current?.getContent();
      const content = productionDraftKey
        ? readSafeDraftValue<string>(productionDraftKey) ?? editorContent ?? latestEditContentRef.current
        : editorContent ?? latestEditContentRef.current;
      if (!persistDraft(content)) return;
      const targetFingerprint = await fingerprintProductionContent(content);
      if (targetFingerprint !== confirmedRecovery.targetFingerprint) {
        const updatedRecovery = { ...confirmedRecovery, targetFingerprint, phase: 'ready' as const };
        updateRecovery(updatedRecovery);
        addNotification({ title: '本机草稿已更新', message: '检测到较新的正文；请再次确认后重试保存。', type: 'warning' });
        return;
      }
      const revisions = runtime.getRevisions?.() ?? { latestRevision: 0 };
      explicitRetryRef.current = confirmedRecovery.requestId;
      runtime.scheduleSave(content, Math.max(Date.now(), revisions.latestRevision + 1));
      const result = await runtime.flush({ timeoutMs: 30_000 });
      if (result.status !== 'synced' && recoveryRef.current?.phase === 'ready') {
        addNotification({ title: '稿件仍待保存', message: '本机草稿仍已保留；请先只读核实服务器，再决定是否重试。', type: 'warning' });
      }
    } catch (error) {
      addNotification({ title: '未能重试保存', message: getUserFacingErrorMessage(error, '本机草稿仍已保留；请检查后重试。'), type: 'error' });
    } finally {
      explicitRetryRef.current = '';
      setRetrying(false);
    }
  }, [addNotification, latestEditContentRef, outlineEditorHandleRef, persistDraft, productionDraftKey, retrying, runtimeHandleRef, updateRecovery, verifyRecovery]);

  const restoreConflictDraft = useCallback(async () => {
    const pendingConflict = conflictDraft;
    const currentUserId = Number(userId);
    if (!pendingConflict || !production || !productionDraftKey || !Number.isSafeInteger(currentUserId) || currentUserId <= 0
      || !canEditSelectedVersion || retrying) return;
    setRetrying(true);
    try {
      if (!persistDraft(pendingConflict.content)) return;
      const record = await (await loadProductionApi()).getProductionByIdForRecovery(production.id);
      const currentContent = String(record.content || '');
      if (record.id !== production.id || record.topic_id !== production.topic_id
        || (record.version || 'v1.0') !== (production.version || 'v1.0')
        || record.status !== production.status || currentContent !== String(production.content || '')) {
        await applyProductionAutosaveReadback(record, currentContent);
        setConflictDraft({ content: pendingConflict.content, serverVersion: record.version || 'v1.0' });
        addNotification({ title: '服务器稿件又有更新', message: '已重新读取服务器正文并保留本机草稿；请核对后再次明确恢复。', type: 'warning' });
        return;
      }
      const newRecovery: ProductionAutosaveRecovery = {
        version: 1,
        userId: currentUserId,
        productionId: record.id,
        topicId: record.topic_id,
        productionVersion: record.version || 'v1.0',
        status: record.status,
        baselineFingerprint: await fingerprintProductionContent(currentContent),
        targetFingerprint: await fingerprintProductionContent(pendingConflict.content),
        requestId: createProductionAutosaveRequestId(),
        phase: 'ready',
      };
      if (!updateRecovery(newRecovery)) return;
      persistedContentRef.current = currentContent;
      latestEditContentRef.current = pendingConflict.content;
      setConflictDraft(null);
      setEditData({ content: pendingConflict.content, status: record.status });
      const runtime = runtimeHandleRef.current;
      if (!runtime) throw new Error('编辑器尚未准备好；本机草稿已保留，请稍后重试。');
      const revisions = runtime.getRevisions?.() ?? { latestRevision: 0 };
      explicitRetryRef.current = newRecovery.requestId;
      runtime.scheduleSave(pendingConflict.content, Math.max(Date.now(), revisions.latestRevision + 1));
      const result = await runtime.flush({ timeoutMs: 30_000 });
      if (result.status !== 'synced' && recoveryRef.current?.phase === 'ready') {
        addNotification({ title: '本机草稿仍待保存', message: '恢复操作没有自动重试；正文仍保存在本机，请核对服务器后再决定。', type: 'warning' });
      }
    } catch (error) {
      addNotification({ title: '未能恢复本机草稿', message: getUserFacingErrorMessage(error, '本机稿仍已保留；请核对服务器后重试。'), type: 'error' });
    } finally {
      explicitRetryRef.current = '';
      setRetrying(false);
    }
  }, [addNotification, applyProductionAutosaveReadback, canEditSelectedVersion, conflictDraft, latestEditContentRef, loadProductionApi, persistDraft, persistedContentRef, production, productionDraftKey, retrying, runtimeHandleRef, setEditData, updateRecovery, userId]);

  const retryDraftStorage = useCallback(() => {
    const content = outlineEditorHandleRef.current?.getContent();
    if (content === null || content === undefined || !persistDraft(content)) return;
    setDraftBlocked(false);
    if (!recoveryRef.current) setRecoveryReadError('');
    addNotification({ title: '本机草稿已保存', message: '自动保存已恢复；后续服务器写入仍会先核实保存结果。', type: 'success' });
  }, [addNotification, outlineEditorHandleRef, persistDraft]);

  const rereadRecovery = useCallback(() => {
    recoveryCheckRef.current = '';
    setRecoveryHydratedFor('');
    setRecoveryBlocked(false);
  }, []);

  useEffect(() => {
    if (!production || !userId || production.id !== Number(id)) return;
    const checkKey = `${recoveryIdentity}:${String(production.content || '')}`;
    if (recoveryCheckRef.current === checkKey) return;
    recoveryCheckRef.current = checkKey;
    setRecoveryHydratedFor('');

    const stored = readProductionAutosaveRecovery(Number(userId), production.id);
    if (stored.state === 'valid') {
      recoveryRef.current = stored.recovery;
      setRecovery(stored.recovery);
      setRecoveryBlocked(false);
      void verifyRecovery(stored.recovery).finally(() => {
        setRecoveryHydratedFor(recoveryIdentity);
      });
      return;
    }
    if (stored.state === 'invalid' || stored.state === 'unavailable') {
      recoveryRef.current = null;
      setRecovery(null);
      setRecoveryBlocked(true);
      setRecoveryReadError(stored.state === 'invalid'
        ? '本机保存结果标记无法读取；为避免重复覆盖，稿件保持只读。请重新读取恢复状态。'
        : '浏览器无法读取本机恢复状态；为避免重复覆盖，稿件保持只读。请检查浏览器存储权限后重试。');
      setRecoveryHydratedFor(recoveryIdentity);
      return;
    }

    recoveryRef.current = null;
    setRecovery(null);
    setRecoveryBlocked(false);
    const localDraft = productionDraftKey ? readSafeDraftValue<string>(productionDraftKey) : null;
    const serverContent = String(production.content || '');
    if (typeof localDraft === 'string' && localDraft !== serverContent) {
      setConflictDraft({ content: localDraft, serverVersion: production.version || 'v1.0' });
    } else {
      setConflictDraft(null);
      if (localDraft === serverContent && productionDraftKey) clearSafeDraft(productionDraftKey);
    }
    setRecoveryReadError('');
    setRecoveryHydratedFor(recoveryIdentity);
  }, [id, production, productionDraftKey, recoveryHydratedFor, recoveryIdentity, userId, verifyRecovery]);

  const persistEditor = useCallback(async (content: string) => {
    if (!production || !id || !userId || production.id !== Number(id)) {
      throw new Error('当前账号或创作记录尚未确认；自动保存未发送。');
    }
    if (!recoveryHydrated || recoveryBlocked || draftBlocked) {
      throw new Error(recoveryReadError || '本机稿件恢复状态尚未确认；自动保存未发送。');
    }
    if (pendingStatusTransitionRef.current || confirmedRefreshLockRef.current) {
      throw new Error('创作状态仍待核实；自动保存未发送。');
    }

    const currentUserId = Number(userId);
    const existingRecovery = recoveryRef.current;
    const stored = readProductionAutosaveRecovery(currentUserId, production.id);
    if (stored.state === 'invalid' || stored.state === 'unavailable') {
      setRecoveryBlocked(true);
      setRecoveryReadError('本机保存结果标记无法安全读取；稿件已锁定。请先只读核实恢复状态。');
      throw new Error('本机保存结果标记无法安全读取；自动保存未发送。');
    }
    if (stored.state === 'valid' && stored.recovery.requestId !== existingRecovery?.requestId) {
      recoveryRef.current = stored.recovery;
      setRecovery(stored.recovery);
      throw new Error('已有一次稿件保存结果待核实；自动保存未发送。');
    }
    if (existingRecovery && (existingRecovery.userId !== currentUserId || existingRecovery.productionId !== production.id)) {
      throw new Error('本机恢复记录与当前账号或稿件不一致；自动保存未发送。');
    }
    if (existingRecovery && (existingRecovery.phase !== 'ready'
      || explicitRetryRef.current !== existingRecovery.requestId)) {
      throw new Error('上次稿件保存仍待只读核实；系统没有自动重试。');
    }
    if (!persistDraft(content)) {
      throw new Error('本机草稿未能可靠保存；自动保存未发送。');
    }

    const baselineContent = persistedContentRef.current;
    const baselineFingerprint = await fingerprintProductionContent(baselineContent);
    const targetFingerprint = await fingerprintProductionContent(content);
    if (existingRecovery && (existingRecovery.baselineFingerprint !== baselineFingerprint
      || existingRecovery.targetFingerprint !== targetFingerprint)) {
      const updatedRecovery = { ...existingRecovery, targetFingerprint, phase: 'ready' as const };
      updateRecovery(updatedRecovery);
      explicitRetryRef.current = '';
      runtimeHandleRef.current?.discardPendingSaves?.();
      throw new Error('本机正文或服务端基准已变化；请先只读核实，再明确确认重试。');
    }

    const nextRecovery: ProductionAutosaveRecovery = existingRecovery
      ? { ...existingRecovery, baselineFingerprint, targetFingerprint, phase: 'uncertain' }
      : {
        version: 1,
        userId: currentUserId,
        productionId: production.id,
        topicId: production.topic_id,
        productionVersion: production.version || 'v1.0',
        status: editStatus,
        baselineFingerprint,
        targetFingerprint,
        requestId: createProductionAutosaveRequestId(),
        phase: 'uncertain',
      };
    let writeStarted = false;
    try {
      persistProductionAutosaveRecovery(nextRecovery);
      recoveryRef.current = nextRecovery;
      explicitRetryRef.current = '';
      writeStarted = true;
      await (await loadProductionApi()).updateProduction(production.id, {
        topic_id: production.topic_id,
        version: production.version,
        content,
        expected_content: baselineContent,
        status: editStatus,
        version_action: 'none',
      });
      persistedContentRef.current = content;
      setProduction((current) => current?.id === production.id ? {
        ...current,
        content,
        content_markdown: content,
        content_json: content,
      } : current);
      if (productionDraftKey && readSafeDraftValue<string>(productionDraftKey) === content) clearSafeDraft(productionDraftKey);
      if (!finishRecovery(nextRecovery)) runtimeHandleRef.current?.discardPendingSaves?.();
    } catch (error) {
      if (writeStarted) {
        const resolution = await verifyRecovery(nextRecovery);
        if (resolution === 'confirmed') return;
        throw error;
      }

      addNotification({
        title: '本次修改尚未保存',
        message: getUserFacingErrorMessage(error, '创作内容保存失败；本机草稿已保留，请检查后重试。'),
        type: 'error',
      });
      throw error;
    }
  }, [addNotification, confirmedRefreshLockRef, editStatus, finishRecovery, id, loadProductionApi, pendingStatusTransitionRef, persistDraft, persistedContentRef, production, productionDraftKey, recoveryBlocked, recoveryHydrated, recoveryReadError, draftBlocked, setProduction, updateRecovery, userId, verifyRecovery, runtimeHandleRef]);

  return {
    recovery,
    recoveryRef,
    recoveryReadError,
    recoveryBlocked,
    recoveryHydrated,
    draftBlocked,
    retrying,
    conflictDraft,
    persistDraft,
    updateRecovery,
    finishRecovery,
    verifyRecovery,
    retryRecovery,
    restoreConflictDraft,
    retryDraftStorage,
    rereadRecovery,
    persistEditor,
  };
}
