import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getPublishingById, getPublishingScriptVersions, updatePublishing } from '../../api';
import type { WorkflowDocumentVersion } from '../../api';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { workflowScriptSourceReference } from '../../utils/workflow-script-source';
import type { PublishingDetailData } from './publishingDetailTypes';
import {
  createPublishingScriptSaveRequestId,
  loadPublishingScriptSaveVerification,
  persistPublishingScriptSaveVerification,
  removePublishingScriptSaveVerification,
} from './publishingScriptSaveRecovery';
import type { PublishingScriptSaveVerification, PublishingScriptVersionAction } from './publishingScriptSaveRecovery';

type Notice = { title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' };

type Scope = {
  userId: number;
  publishingId: number;
  key: string;
  generation: number;
  actorGeneration: number;
};

type PublishingScriptEditBaseline = {
  publishingId: number;
  scopeKey: string;
  content: string;
  sourceProductionId: number | null;
  sourceVersion: string | null;
};

type UsePublishingDetailScriptSaveWorkflowOptions = {
  authUserId: number | undefined;
  publishingId: string | undefined;
  currentPublishingIdRef: MutableRefObject<string | undefined>;
  data: PublishingDetailData | null;
  setData: Dispatch<SetStateAction<PublishingDetailData | null>>;
  scriptContent: string;
  setScriptContent: Dispatch<SetStateAction<string>>;
  setEditMode: Dispatch<SetStateAction<boolean>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  scriptVersionRequestSequenceRef: MutableRefObject<number>;
  setScriptVersions: Dispatch<SetStateAction<WorkflowDocumentVersion[]>>;
  setScriptVersionsLoadError: Dispatch<SetStateAction<boolean>>;
  setArchiveSyncPending: Dispatch<SetStateAction<boolean>>;
  addNotification: (notice: Notice) => void;
};

function scopeKey(userId: number | undefined, publishingId: number) {
  return `${userId ?? 'anonymous'}:${publishingId}`;
}

function normalizedScriptContent(value: unknown) {
  return sanitizeHtml(typeof value === 'string' ? value : '');
}

function nullableScriptContent(value: unknown) {
  return value === null || value === undefined ? null : normalizedScriptContent(value);
}

function sourceProductionId(value: unknown) {
  const id = value == null || value === '' ? null : Number(value);
  return Number.isSafeInteger(id) && Number(id) > 0 ? Number(id) : null;
}

function isDefinitivePublishingScriptSaveRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

export function usePublishingDetailScriptSaveWorkflow({
  authUserId,
  publishingId,
  currentPublishingIdRef,
  data,
  setData,
  scriptContent,
  setScriptContent,
  setEditMode,
  setLoading,
  scriptVersionRequestSequenceRef,
  setScriptVersions,
  setScriptVersionsLoadError,
  setArchiveSyncPending,
  addNotification,
}: UsePublishingDetailScriptSaveWorkflowOptions) {
  const numericPublishingId = Number(publishingId);
  const currentKey = scopeKey(authUserId, numericPublishingId);
  const scopeGenerationRef = useRef({ key: currentKey, generation: 0 });
  if (scopeGenerationRef.current.key !== currentKey) {
    scopeGenerationRef.current = {
      key: currentKey,
      generation: scopeGenerationRef.current.generation + 1,
    };
  }
  const latestActorIdRef = useRef(authUserId);
  latestActorIdRef.current = authUserId;
  const actorGenerationRef = useRef(0);
  const [authScopeRevision, setAuthScopeRevision] = useState(0);

  const [pendingScriptSaveVerification, setPendingScriptSaveVerification] = useState<PublishingScriptSaveVerification | null>(
    () => loadPublishingScriptSaveVerification(authUserId, numericPublishingId),
  );
  const [pendingScriptSaveAccessRevoked, setPendingScriptSaveAccessRevoked] = useState(false);
  const [savingRecordIds, setSavingRecordIds] = useState<number[]>([]);
  const scriptEditBaselineRef = useRef<PublishingScriptEditBaseline | null>(null);
  const saveInFlightRecordIdsRef = useRef(new Set<number>());
  const verificationInFlightScopesRef = useRef(new Set<string>());
  const autoVerificationScopeRef = useRef<string | null>(null);

  useEffect(() => useAuthStore.subscribe((state, previous) => {
    if (state.user?.id === previous.user?.id) return;
    actorGenerationRef.current += 1;
    setAuthScopeRevision((revision) => revision + 1);
  }), []);

  const hasPendingScriptSaveForCurrentRecord = Boolean(
    pendingScriptSaveVerification
    && pendingScriptSaveVerification.userId === authUserId
    && pendingScriptSaveVerification.publishingId === numericPublishingId,
  );
  const saving = savingRecordIds.includes(numericPublishingId);

  useEffect(() => {
    if (!data || data.id !== numericPublishingId) {
      scriptEditBaselineRef.current = null;
      return;
    }
    const current = scriptEditBaselineRef.current;
    if (current?.publishingId === data.id && current.scopeKey === currentKey) return;
    const source = workflowScriptSourceReference(
      data.script_content,
      { id: data.script_source_production_id, version: data.script_source_version },
      data.production,
    );
    scriptEditBaselineRef.current = {
      publishingId: data.id,
      scopeKey: currentKey,
      content: data.script_content ?? data.production?.content ?? data.production?.content_markdown ?? '',
      sourceProductionId: source.script_source_production_id ?? null,
      sourceVersion: source.script_source_version ?? null,
    };
  }, [currentKey, data, numericPublishingId]);

  const captureScope = useCallback((userId: number, recordId: number): Scope => ({
    userId,
    publishingId: recordId,
    key: scopeKey(userId, recordId),
    generation: scopeGenerationRef.current.generation,
    actorGeneration: actorGenerationRef.current,
  }), []);

  const isCurrentScope = useCallback((scope: Scope) => (
    scope.key === scopeGenerationRef.current.key
    && scope.generation === scopeGenerationRef.current.generation
    && scope.actorGeneration === actorGenerationRef.current
    && Number(currentPublishingIdRef.current) === scope.publishingId
    && latestActorIdRef.current === scope.userId
    && useAuthStore.getState().user?.id === scope.userId
  ), [currentPublishingIdRef]);

  const setPendingForScope = useCallback((scope: Scope, next: PublishingScriptSaveVerification | null) => {
    setPendingScriptSaveVerification((current) => isCurrentScope(scope) ? next : current);
  }, [isCurrentScope]);

  useEffect(() => {
    const pending = loadPublishingScriptSaveVerification(authUserId, numericPublishingId);
    setPendingScriptSaveVerification(pending);
    setPendingScriptSaveAccessRevoked(false);
    autoVerificationScopeRef.current = null;
  }, [authScopeRevision, authUserId, numericPublishingId]);

  useEffect(() => {
    if (!data || data.id !== numericPublishingId || !pendingScriptSaveVerification
      || pendingScriptSaveVerification.userId !== authUserId
      || pendingScriptSaveVerification.publishingId !== numericPublishingId) return;
    setScriptContent(pendingScriptSaveVerification.scriptContent);
    setEditMode(true);
  }, [authUserId, data, numericPublishingId, pendingScriptSaveVerification, setEditMode, setScriptContent]);

  const verifyPendingScriptSave = useCallback(async (
    pending: PublishingScriptSaveVerification,
  ): Promise<boolean> => {
    const scope = captureScope(pending.userId, pending.publishingId);
    const verificationKey = `${scope.key}@${scope.generation}`;
    if (!isCurrentScope(scope) || verificationInFlightScopesRef.current.has(verificationKey)) return false;
    verificationInFlightScopesRef.current.add(verificationKey);
    setPendingForScope(scope, { ...pending, status: 'checking', readError: null });
    try {
      const current = await getPublishingById(pending.publishingId) as PublishingDetailData;
      if (!isCurrentScope(scope)) return false;
      if (Number(current.id) !== pending.publishingId) throw new Error('服务器返回的发布记录与待核实项不一致');
      const versions = await getPublishingScriptVersions(pending.publishingId);
      if (!isCurrentScope(scope)) return false;

      const currentContent = nullableScriptContent(current.script_content);
      const expectedContent = normalizedScriptContent(pending.scriptContent);
      const originalContent = nullableScriptContent(pending.originalScriptContent);
      const currentSourceId = sourceProductionId(current.script_source_production_id);
      const currentSourceVersion = current.script_source_version ?? null;
      const matchesTarget = currentContent !== null && currentContent === expectedContent
        && currentSourceId === pending.sourceProductionId
        && currentSourceVersion === pending.sourceVersion;
      const matchesOriginal = currentContent === originalContent
        && currentSourceId === pending.originalSourceProductionId
        && currentSourceVersion === pending.originalSourceVersion;
      const matchingVersion = pending.versionAction
        ? versions.some((version) => Number(version.id) > pending.baselineMaxVersionId
          && Number(version.is_baseline) !== 1
          && version.change_type === pending.versionAction
          && normalizedScriptContent(version.content) === expectedContent
          && sourceProductionId(version.source_production_id) === pending.sourceProductionId
          && (version.source_production_version ?? null) === pending.sourceVersion)
        : false;
      const hasNewVersion = versions.some((version) => Number(version.id) > pending.baselineMaxVersionId && Number(version.is_baseline) !== 1);
      const applied = pending.versionAction ? matchesTarget && matchingVersion : matchesTarget && !matchesOriginal;
      const unchanged = matchesOriginal && !hasNewVersion;

      if (!isCurrentScope(scope)) return false;
      removePublishingScriptSaveVerification(pending.userId, pending.publishingId, pending);
      setPendingForScope(scope, null);
      setPendingScriptSaveAccessRevoked(false);
      setData(current);
      setArchiveSyncPending(current.published_archive_script_sync_pending === true);
      setScriptVersions(versions);
      setScriptVersionsLoadError(false);
      if (applied) {
        const confirmedContent = current.script_content ?? current.production?.content ?? current.production?.content_markdown ?? '';
        const source = workflowScriptSourceReference(current.script_content, {
          id: current.script_source_production_id, version: current.script_source_version,
        }, current.production);
        scriptEditBaselineRef.current = {
          publishingId: current.id, scopeKey: scope.key, content: confirmedContent,
          sourceProductionId: source.script_source_production_id ?? null,
          sourceVersion: source.script_source_version ?? null,
        };
        setScriptContent(confirmedContent);
        setEditMode(false);
        addNotification({
          title: pending.versionAction ? '版本保存结果已核实' : '剧本保存结果已核实',
          message: '服务器已确认本次保存，没有重复提交。',
          type: 'success',
        });
        return true;
      }

      setScriptContent(pending.scriptContent);
      setEditMode(true);
      if (unchanged) {
        addNotification({
          title: '剧本尚未保存',
          message: '服务器仍保留原内容，编辑草稿已恢复；核对后如需保存，请由你手动再次提交。',
          type: 'warning',
        });
      } else {
        addNotification({
          title: '剧本服务器状态已变化',
          message: '已读取最新剧本和版本历史，并保留你的编辑草稿；请核对后再明确保存，不会自动重试。',
          type: 'warning',
        });
      }
      return false;
    } catch (error) {
      if (!isCurrentScope(scope)) return false;
      if ((error as { status?: unknown } | null)?.status === 404) {
        removePublishingScriptSaveVerification(pending.userId, pending.publishingId, pending);
        setPendingForScope(scope, null);
        setPendingScriptSaveAccessRevoked(false);
        setData(null);
        setLoading(false);
        addNotification({ title: '发布记录已不存在', message: '服务器没有找到这条发布记录；未重复提交剧本保存。', type: 'warning' });
        return false;
      }
      if ((error as { status?: unknown } | null)?.status === 403) {
        setPendingScriptSaveAccessRevoked(true);
        scriptVersionRequestSequenceRef.current += 1;
        setData(null);
        setLoading(false);
        setScriptVersions([]);
        setScriptVersionsLoadError(false);
        setScriptContent('');
        setEditMode(false);
        setArchiveSyncPending(false);
        setPendingForScope(scope, {
          ...pending,
          status: 'uncertain',
          readError: '当前账号已无权读取这条发布记录或剧本历史。待核实编号和草稿仅保存在当前标签页会话；权限恢复后重新打开此详情并只读核实。离开详情不会重新提交，但请勿关闭标签页，以免丢失恢复信息。',
        });
        addNotification({ title: '无权核实剧本保存结果', message: '已隐藏当前详情并保留本标签页中的待核实草稿；权限恢复后可重新打开并只读核实。请勿关闭标签页。', type: 'warning' });
        return false;
      }
      setPendingScriptSaveAccessRevoked(false);
      const readError = getUserFacingErrorMessage(error, '');
      setScriptContent(pending.scriptContent);
      setEditMode(true);
      setPendingForScope(scope, {
        ...pending,
        status: 'uncertain',
        readError: `剧本保存结果尚未确认，当前内容和版本历史暂时无法读取${readError ? `（${readError}）` : ''}。请只读核实，不要重复保存。`,
      });
      addNotification({ title: '剧本保存结果待确认', message: '服务器状态暂时无法读取；当前发布详情已锁定写入，请先只读核实。', type: 'warning' });
      return false;
    } finally {
      verificationInFlightScopesRef.current.delete(verificationKey);
    }
  }, [
    addNotification,
    captureScope,
    isCurrentScope,
    scriptVersionRequestSequenceRef,
    setArchiveSyncPending,
    setData,
    setEditMode,
    setLoading,
    setPendingForScope,
    setScriptContent,
    setScriptVersions,
    setScriptVersionsLoadError,
  ]);

  useEffect(() => {
    const pending = pendingScriptSaveVerification;
    if (!pending || pending.status === 'checking' || !data || data.id !== numericPublishingId
      || pending.userId !== authUserId || pending.publishingId !== numericPublishingId) return;
    const scope = captureScope(pending.userId, pending.publishingId);
    const verificationKey = `${scope.key}@${scope.generation}`;
    if (autoVerificationScopeRef.current === verificationKey) return;
    autoVerificationScopeRef.current = verificationKey;
    void verifyPendingScriptSave(pending);
  }, [authScopeRevision, authUserId, captureScope, data, numericPublishingId, pendingScriptSaveVerification, verifyPendingScriptSave]);

  const handleSaveScript = useCallback(async (
    versionAction?: PublishingScriptVersionAction,
  ): Promise<boolean> => {
    if (!data || !Number.isSafeInteger(data.id) || saveInFlightRecordIdsRef.current.has(data.id)
      || hasPendingScriptSaveForCurrentRecord) return false;
    const requestedPublishingId = data.id;
    if (!authUserId || !Number.isSafeInteger(authUserId)) {
      addNotification({ title: '剧本未提交', message: '登录状态尚未确认；为保证异常恢复安全，本次没有发送保存请求。', type: 'warning' });
      return false;
    }
    const scope = captureScope(authUserId, requestedPublishingId);
    if (!isCurrentScope(scope)) return false;
    saveInFlightRecordIdsRef.current.add(requestedPublishingId);
    setSavingRecordIds((current) => current.includes(requestedPublishingId) ? current : [...current, requestedPublishingId]);

    let requestStarted = false;
    let serverConfirmed = false;
    let pending: PublishingScriptSaveVerification | null = null;
    try {
      let baseline = scriptEditBaselineRef.current;
      if (!baseline || baseline.publishingId !== data.id || baseline.scopeKey !== currentKey) {
        const sourceAtRead = workflowScriptSourceReference(
          data.script_content,
          { id: data.script_source_production_id, version: data.script_source_version },
          data.production,
        );
        baseline = {
          publishingId: data.id,
          scopeKey: currentKey,
          content: data.script_content ?? data.production?.content ?? data.production?.content_markdown ?? '',
          sourceProductionId: sourceAtRead.script_source_production_id ?? null,
          sourceVersion: sourceAtRead.script_source_version ?? null,
        };
        scriptEditBaselineRef.current = baseline;
      }
      const source = baseline.sourceProductionId && baseline.sourceVersion
        ? { script_source_production_id: baseline.sourceProductionId, script_source_version: baseline.sourceVersion }
        : {};
      const expectedSource = {
        script_source_production_id: baseline.sourceProductionId,
        script_source_version: baseline.sourceVersion,
      };
      const baselineVersions = versionAction ? await getPublishingScriptVersions(requestedPublishingId) : [];
      if (!isCurrentScope(scope)) return false;
      const expectedContent = baseline.content;
      pending = {
        requestId: createPublishingScriptSaveRequestId(),
        publishingId: requestedPublishingId,
        userId: authUserId,
        title: data.topic_title || `#${requestedPublishingId}`,
        scriptContent,
        sourceProductionId: source.script_source_production_id ?? data.script_source_production_id ?? null,
        sourceVersion: source.script_source_version ?? data.script_source_version ?? null,
        originalScriptContent: data.script_content ?? null,
        originalSourceProductionId: data.script_source_production_id ?? null,
        originalSourceVersion: data.script_source_version ?? null,
        expectedContent,
        versionAction,
        baselineMaxVersionId: baselineVersions.reduce((max, version) => Math.max(max, Number(version.id) || 0), 0),
        status: 'checking',
        readError: null,
      };
      try {
        persistPublishingScriptSaveVerification(pending);
      } catch {
        throw new Error('浏览器无法保存异常恢复信息；本次没有发送保存请求');
      }
      if (!isCurrentScope(scope)) {
        removePublishingScriptSaveVerification(authUserId, requestedPublishingId, pending);
        return false;
      }
      setPendingForScope(scope, pending);
      requestStarted = true;
      try {
        const result = await updatePublishing(requestedPublishingId, {
          script_content: scriptContent,
          ...source,
          expected_source_production_id: expectedSource.script_source_production_id ?? null,
          expected_source_version: expectedSource.script_source_version ?? null,
          ...(versionAction ? { version_action: versionAction } : {}),
          expected_content: expectedContent,
        });
        serverConfirmed = true;
        if (!isCurrentScope(scope)) {
          removePublishingScriptSaveVerification(authUserId, requestedPublishingId, pending);
          return true;
        }
        removePublishingScriptSaveVerification(authUserId, requestedPublishingId, pending);
        setPendingForScope(scope, null);
        setPendingScriptSaveAccessRevoked(false);
        setArchiveSyncPending(result.archiveSync === 'pending');
        scriptEditBaselineRef.current = {
          publishingId: requestedPublishingId,
          scopeKey: currentKey,
          content: scriptContent,
          sourceProductionId: source.script_source_production_id ?? baseline.sourceProductionId,
          sourceVersion: source.script_source_version ?? baseline.sourceVersion,
        };
        setData((current) => current && current.id === requestedPublishingId ? {
          ...current,
          script_content: scriptContent,
          script_source_production_id: source.script_source_production_id ?? current.script_source_production_id,
          script_source_version: source.script_source_version ?? current.script_source_version,
        } : current);
        setEditMode(false);

        let refreshedVersions: WorkflowDocumentVersion[] | null | undefined;
        if (versionAction) {
          try {
            refreshedVersions = await getPublishingScriptVersions(requestedPublishingId);
            if (!isCurrentScope(scope)) return true;
            setScriptVersions(refreshedVersions);
            setScriptVersionsLoadError(false);
          } catch {
            if (!isCurrentScope(scope)) return true;
            refreshedVersions = null;
            setScriptVersionsLoadError(true);
          }
        }
        if (!isCurrentScope(scope)) return true;
        if (result.archiveSync === 'pending') {
          addNotification({
            title: '剧本已保存，归档待同步',
            message: '发布剧本已保存，但发布归档暂未更新；可在页面提示中安全重试归档同步。',
            type: 'warning',
          });
        } else {
          addNotification({
            title: versionAction ? refreshedVersions ? '版本已保存' : '版本已保存，历史列表未刷新' : '保存成功',
            message: versionAction
              ? refreshedVersions
                ? `发布剧本已保存为${versionAction === 'major' ? '大版本' : '小版本'}`
                : '服务端已确认版本；请重新加载查看历史，不要重复创建。'
              : '剧本内容已保存（仅在发布管理及资源库存档中生效）',
            type: versionAction && !refreshedVersions ? 'warning' : 'success',
          });
        }
        return true;
      } catch (error) {
        if (isDefinitivePublishingScriptSaveRejection(error)) {
          removePublishingScriptSaveVerification(authUserId, requestedPublishingId, pending);
          if (!isCurrentScope(scope)) return false;
          setPendingForScope(scope, null);
          const status = (error as { status?: unknown } | null)?.status;
          addNotification(status === 409
            ? { title: '剧本基线冲突', message: '服务器中的剧本或来源已变化。本机草稿仍保留，未自动重发；请核对最新记录后再手动提交。', type: 'warning' }
            : { title: '保存失败', message: getUserFacingErrorMessage(error, '发布剧本保存失败，请检查后重试。'), type: 'error' });
          return false;
        }
        if (!isCurrentScope(scope)) return false;
        return await verifyPendingScriptSave(pending);
      }
    } catch (error) {
      if (!isCurrentScope(scope)) {
        if (!requestStarted && pending) removePublishingScriptSaveVerification(authUserId, requestedPublishingId, pending);
        return false;
      }
      if (serverConfirmed) {
        addNotification({ title: '剧本已保存', message: '服务端已确认保存，但页面状态更新未完成；请重新加载确认，不要重复保存。', type: 'warning' });
        return true;
      }
      addNotification({
        title: requestStarted ? '保存结果待核实' : '剧本未提交',
        message: getUserFacingErrorMessage(error, requestStarted ? '剧本保存结果暂时无法确认，请先只读核实。' : '发布剧本未保存，请检查后重试。'),
        type: requestStarted ? 'warning' : 'error',
      });
      return false;
    } finally {
      saveInFlightRecordIdsRef.current.delete(requestedPublishingId);
      setSavingRecordIds((current) => current.filter((recordId) => recordId !== requestedPublishingId));
    }
  }, [
    addNotification,
    authUserId,
    captureScope,
    currentKey,
    data,
    hasPendingScriptSaveForCurrentRecord,
    isCurrentScope,
    scriptContent,
    setArchiveSyncPending,
    setData,
    setEditMode,
    setPendingForScope,
    setScriptVersions,
    setScriptVersionsLoadError,
    verifyPendingScriptSave,
  ]);

  return {
    pendingScriptSaveVerification,
    pendingScriptSaveAccessRevoked,
    hasPendingScriptSaveForCurrentRecord,
    saving,
    verifyPendingScriptSave,
    handleSaveScript,
  };
}
