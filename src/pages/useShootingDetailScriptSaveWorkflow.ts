import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { WorkflowDocumentVersion } from '../api';
import type { ContentEditorRuntimeHandle } from '../editor/contracts/contentEditorAdapter';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { useAuthStore } from '../store';
import { workflowScriptSourceReference } from '../utils/workflow-script-source';
import type { ShootingDetailData } from './useShootingDetailStatusWorkflow';
import {
  loadPendingShootingScriptSaveVerification,
  persistPendingShootingScriptSaveVerification,
  removeStoredShootingScriptSaveVerification,
  ShootingRecoveryMarkerError,
} from './shootingDetailRecoveryStorage';
import type { PendingShootingScriptSaveVerification, ShootingScriptVersionAction } from './shootingDetailRecoveryStorage';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type WorkflowApi = typeof import('../api/workflow');
type ScopedPending = { viewKey: string; value: PendingShootingScriptSaveVerification };
type OperationState = { viewKey: string; attemptId: number; kind: 'save' | 'verify' };

export type ShootingScriptEditBaseline = {
  shootingId: number;
  content: string;
  sourceProductionId: number | null;
  sourceVersion: string | null;
};

type Scope = {
  userId: number;
  shootingId: number;
  viewKey: string;
  actorGeneration: number;
  routeGeneration: number;
  attemptId: number;
};

type Props = {
  actorId: number | undefined;
  recordId: string | undefined;
  shooting: ShootingDetailData | null;
  setShooting: Dispatch<SetStateAction<ShootingDetailData | null>>;
  currentShootingIdRef: MutableRefObject<string | undefined>;
  scriptContent: string;
  scriptEditBaselineRef: MutableRefObject<ShootingScriptEditBaseline | null>;
  setScriptContent: Dispatch<SetStateAction<string>>;
  setScriptVersions: Dispatch<SetStateAction<WorkflowDocumentVersion[]>>;
  setScriptVersionsLoading: Dispatch<SetStateAction<boolean>>;
  setScriptVersionsLoadError: Dispatch<SetStateAction<boolean>>;
  setArchiveSyncPending: Dispatch<SetStateAction<boolean>>;
  runtimeHandleRef: MutableRefObject<ContentEditorRuntimeHandle | null>;
  statusWorkflowGuardRef: MutableRefObject<{
    pendingStatusVerification: unknown;
    statusRecoveryStorageReadBlocked: boolean;
  }>;
  addNotification: (notification: Notification) => void;
  loadWorkflowApi?: () => Promise<WorkflowApi>;
};

const loadShootingWorkflowApi = () => import('../api/workflow');

async function shootingScriptContentValue(value: unknown) {
  const { sanitizeHtml } = await import('../utils/sanitizeHtml');
  return sanitizeHtml(typeof value === 'string' ? value : '');
}

async function nullableShootingScriptContentValue(value: unknown) {
  return value === null || value === undefined ? null : shootingScriptContentValue(value);
}

function shootingScriptSourceId(value: unknown) {
  const id = value == null || value === '' ? null : Number(value);
  return Number.isInteger(id) && Number(id) > 0 ? Number(id) : null;
}

function isDefinitiveShootingScriptSaveRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

function createShootingScriptSaveRequestId() {
  try {
    const requestId = globalThis.crypto?.randomUUID?.();
    if (requestId) return requestId;
  } catch {
    // Fall back in restricted browser contexts.
  }
  return `shooting-script-save-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function operationKey(scope: Scope) {
  return scope.viewKey;
}

export function useShootingDetailScriptSaveWorkflow({
  actorId,
  recordId,
  shooting,
  setShooting,
  currentShootingIdRef,
  scriptContent,
  scriptEditBaselineRef,
  setScriptContent,
  setScriptVersions,
  setScriptVersionsLoading,
  setScriptVersionsLoadError,
  setArchiveSyncPending,
  runtimeHandleRef,
  statusWorkflowGuardRef,
  addNotification,
  loadWorkflowApi = loadShootingWorkflowApi,
}: Props) {
  const numericRecordId = Number(recordId);
  const currentViewKey = `${actorId ?? 'anonymous'}:${numericRecordId}`;
  const routeScopeRef = useRef({ key: currentViewKey, generation: 0 });
  if (routeScopeRef.current.key !== currentViewKey) {
    routeScopeRef.current = { key: currentViewKey, generation: routeScopeRef.current.generation + 1 };
  }
  const latestActorIdRef = useRef(actorId);
  latestActorIdRef.current = actorId;
  const actorGenerationRef = useRef(0);
  const operationSequenceRef = useRef(0);
  const activeOperationRef = useRef(new Map<string, number>());
  const mountedRef = useRef(true);
  const [actorRevision, setActorRevision] = useState(0);
  const [pendingState, setPendingState] = useState<ScopedPending | null>(null);
  const [blockedViewKey, setBlockedViewKey] = useState<string | null>(null);
  const [operationState, setOperationState] = useState<OperationState | null>(null);
  const viewKeyRef = useRef(currentViewKey);
  const autoVerificationKeyRef = useRef<string | null>(null);
  viewKeyRef.current = currentViewKey;

  const currentScopeViewKey = `${currentViewKey}@r${routeScopeRef.current.generation}:a${actorGenerationRef.current}`;
  const pendingScriptSaveVerification = pendingState?.viewKey === currentScopeViewKey ? pendingState.value : null;
  const scriptSaveRecoveryReadBlocked = blockedViewKey === currentScopeViewKey;
  const operation = operationState?.viewKey === currentScopeViewKey ? operationState : null;
  const savingScriptVersion = operation?.kind === 'save';
  const scriptSaveVerificationLoading = operation?.kind === 'verify';
  const hasPendingScriptSaveForCurrentRecord = Boolean(pendingScriptSaveVerification);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.user?.id === previous.user?.id) return;
      actorGenerationRef.current += 1;
      setActorRevision((revision) => revision + 1);
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const captureScope = useCallback((userId: number, shootingId: number): Scope => ({
    userId,
    shootingId,
    viewKey: `${userId}:${shootingId}@r${routeScopeRef.current.generation}:a${actorGenerationRef.current}`,
    actorGeneration: actorGenerationRef.current,
    routeGeneration: routeScopeRef.current.generation,
    attemptId: ++operationSequenceRef.current,
  }), []);

  const isViewCurrent = useCallback((scope: Scope) => {
    return mountedRef.current
      && scope.viewKey === `${viewKeyRef.current}@r${routeScopeRef.current.generation}:a${actorGenerationRef.current}`
      && scope.actorGeneration === actorGenerationRef.current
      && scope.routeGeneration === routeScopeRef.current.generation
      && latestActorIdRef.current === scope.userId
      && useAuthStore.getState().user?.id === scope.userId
      && Number(currentShootingIdRef.current) === scope.shootingId
      && (!activeOperationRef.current.has(operationKey(scope))
        || activeOperationRef.current.get(operationKey(scope)) === scope.attemptId);
  }, [currentShootingIdRef]);

  const isCurrentScope = useCallback((scope: Scope, requireActive = true) => {
    return isViewCurrent(scope)
      && (!requireActive || activeOperationRef.current.get(operationKey(scope)) === scope.attemptId);
  }, [isViewCurrent]);

  const beginOperation = useCallback((scope: Scope, kind: OperationState['kind']) => {
    if (!isCurrentScope(scope, false)) return false;
    if (activeOperationRef.current.has(operationKey(scope))) return false;
    activeOperationRef.current.set(operationKey(scope), scope.attemptId);
    setOperationState({ viewKey: scope.viewKey, attemptId: scope.attemptId, kind });
    return true;
  }, [isCurrentScope]);

  const setPendingForScope = useCallback((scope: Scope, value: PendingShootingScriptSaveVerification | null) => {
    if (!isCurrentScope(scope)) return;
    setPendingState((current) => {
      if (!isViewCurrent(scope)) return current;
      return value ? { viewKey: scope.viewKey, value } : current?.viewKey === scope.viewKey ? null : current;
    });
  }, [isCurrentScope, isViewCurrent]);

  const isCurrentPendingAttempt = useCallback((scope: Scope, pending: PendingShootingScriptSaveVerification) => {
    if (!isCurrentScope(scope)) return false;
    const stored = loadPendingShootingScriptSaveVerification(scope.userId, scope.shootingId);
    if (stored.kind === 'ready') {
      if (stored.value.requestId === pending.requestId) return true;
      setPendingState((current) => isViewCurrent(scope)
        ? { viewKey: scope.viewKey, value: stored.value }
        : current);
      setScriptContent((current) => isViewCurrent(scope) ? stored.value.scriptContent : current);
      return false;
    }
    if (stored.kind === 'blocked' && isCurrentScope(scope)) setBlockedViewKey(scope.viewKey);
    return false;
  }, [isCurrentScope, isViewCurrent, setScriptContent]);

  const setScoped = useCallback(<T,>(scope: Scope, setter: Dispatch<SetStateAction<T>>, value: SetStateAction<T>) => {
    if (!isCurrentScope(scope)) return;
    setter((current) => {
      if (!isViewCurrent(scope)) return current;
      return typeof value === 'function' ? (value as (current: T) => T)(current) : value;
    });
  }, [isCurrentScope, isViewCurrent]);

  const restoreForLoadedDetail = useCallback((loadedRecordId: number) => {
    if (!Number.isSafeInteger(actorId) || loadedRecordId !== numericRecordId) return { kind: 'missing' } as const;
    const scope = captureScope(actorId!, loadedRecordId);
    const viewKey = scope.viewKey;
    const result = loadPendingShootingScriptSaveVerification(actorId, loadedRecordId);
    if (!isCurrentScope(scope, false)) return { kind: 'missing' } as const;
    setPendingState((current) => isCurrentScope(scope, false)
      ? result.kind === 'ready' ? { viewKey, value: result.value } : null
      : current);
    setBlockedViewKey(result.kind === 'blocked' ? viewKey : null);
    if (result.kind === 'ready') {
      setScriptContent((current) => isCurrentScope(scope, false) ? result.value.scriptContent : current);
    }
    return result;
  }, [actorId, captureScope, isCurrentScope, numericRecordId, setScriptContent]);

  const hasPendingFor = useCallback((userId: number | undefined, shootingId: number) => {
    if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(shootingId) || shootingId <= 0) return false;
    return loadPendingShootingScriptSaveVerification(userId, shootingId).kind !== 'missing';
  }, []);

  const notify = useCallback((scope: Scope, notification: Notification) => {
    if (isCurrentScope(scope)) addNotification(notification);
  }, [addNotification, isCurrentScope]);

  useEffect(() => {
    const viewKey = currentScopeViewKey;
    const result = loadPendingShootingScriptSaveVerification(actorId, numericRecordId);
    if (viewKey !== `${viewKeyRef.current}@r${routeScopeRef.current.generation}:a${actorGenerationRef.current}`) return;
    setPendingState((current) => viewKey === `${viewKeyRef.current}@r${routeScopeRef.current.generation}:a${actorGenerationRef.current}`
      ? result.kind === 'ready' ? { viewKey, value: result.value } : null
      : current);
    setBlockedViewKey(result.kind === 'blocked' ? viewKey : null);
  }, [actorId, actorRevision, currentScopeViewKey, numericRecordId]);

  const verifyWithScope = useCallback(async (
    scope: Scope,
    pending: PendingShootingScriptSaveVerification,
  ): Promise<boolean> => {
    if (!isCurrentPendingAttempt(scope, pending)) return false;
    setOperationState({ viewKey: scope.viewKey, attemptId: scope.attemptId, kind: 'verify' });
    setPendingForScope(scope, { ...pending, status: 'checking', readError: null });
    try {
      const api = await loadWorkflowApi();
      if (!isCurrentPendingAttempt(scope, pending)) return false;
      const [current, versions] = await Promise.all([
        api.getShootingById(pending.shootingId) as Promise<ShootingDetailData>,
        api.getShootingScriptVersions(pending.shootingId),
      ]);
      if (!isCurrentPendingAttempt(scope, pending)) return false;
      if (!current || Number(current.id) !== pending.shootingId) throw new Error('服务器返回的成片记录与本次保存不一致');

      const [currentContent, expectedContent, originalContent] = await Promise.all([
        nullableShootingScriptContentValue(current.script_content),
        shootingScriptContentValue(pending.scriptContent),
        nullableShootingScriptContentValue(pending.originalScriptContent),
      ]);
      if (!isCurrentPendingAttempt(scope, pending)) return false;
      const currentSourceId = shootingScriptSourceId(current.script_source_production_id);
      const currentSourceVersion = current.script_source_version ?? null;
      const matchesTarget = currentContent !== null && currentContent === expectedContent
        && currentSourceId === pending.sourceProductionId
        && currentSourceVersion === pending.sourceVersion;
      const matchesOriginal = currentContent === originalContent
        && currentSourceId === pending.originalSourceProductionId
        && currentSourceVersion === pending.originalSourceVersion;
      let matchingVersion = false;
      for (const version of versions) {
        if (Number(version.id) <= pending.baselineMaxVersionId
          || Number(version.is_baseline) === 1
          || version.change_type !== pending.versionAction
          || shootingScriptSourceId(version.source_production_id) !== pending.sourceProductionId
          || (version.source_production_version ?? null) !== pending.sourceVersion) continue;
        const content = await shootingScriptContentValue(version.content);
        if (!isCurrentPendingAttempt(scope, pending)) return false;
        if (content === expectedContent) {
          matchingVersion = true;
          break;
        }
      }
      const hasNewVersion = versions.some((version) => Number(version.id) > pending.baselineMaxVersionId && Number(version.is_baseline) !== 1);
      const applied = matchesTarget && matchingVersion;
      const unchanged = matchesOriginal && !hasNewVersion;

      if (!isCurrentPendingAttempt(scope, pending)) return false;
      removeStoredShootingScriptSaveVerification(pending);
      setPendingForScope(scope, null);
      setScoped<ShootingDetailData | null>(scope, setShooting, current);
      setScoped<boolean>(scope, setArchiveSyncPending, current.published_archive_script_sync_pending === true);
      setScoped(scope, setScriptVersions, versions);
      setScoped<boolean>(scope, setScriptVersionsLoadError, false);
      if (applied) {
        const confirmedContent = current.script_content ?? current.production?.content ?? current.production?.content_markdown ?? '';
        const source = workflowScriptSourceReference(current.script_content, {
          id: current.script_source_production_id, version: current.script_source_version,
        }, current.production);
        scriptEditBaselineRef.current = {
          shootingId: current.id, content: confirmedContent,
          sourceProductionId: source.script_source_production_id ?? null,
          sourceVersion: source.script_source_version ?? null,
        };
        setScoped(scope, setScriptContent, confirmedContent);
        notify(scope, { title: '版本保存结果已核实', message: '服务器已确认本次剧本版本保存，没有重复提交。', type: 'success' });
      } else if (unchanged) {
        setScoped(scope, setScriptContent, pending.scriptContent);
        notify(scope, { title: '剧本版本尚未保存', message: '服务器仍是请求前内容，编辑草稿已恢复；核对后请由你明确点击小版本或大版本保存重试。', type: 'warning' });
      } else {
        setScoped(scope, setScriptContent, pending.scriptContent);
        notify(scope, { title: '剧本版本状态已变化', message: '已读取最新剧本和版本历史，并保留当前编辑草稿；请核对后再明确保存，不会自动重试。', type: 'warning' });
      }
      return applied;
    } catch (error) {
      if (!isCurrentPendingAttempt(scope, pending)) return false;
      const readError = getUserFacingErrorMessage(error, '');
      const uncertain = {
        ...pending,
        status: 'uncertain' as const,
        readError: `剧本版本保存结果尚未确认，详情或版本历史暂时无法读取${readError ? `（${readError}）` : ''}。请只读核实，不要重复保存。`,
      };
      try {
        if (isCurrentScope(scope)) persistPendingShootingScriptSaveVerification(uncertain);
      } catch {
        // Keep the in-memory lock; the server state remains unresolved.
      }
      setPendingForScope(scope, uncertain);
      setScoped(scope, setScriptContent, pending.scriptContent);
      notify(scope, {
        title: '剧本版本结果待核实',
        message: '服务器详情或版本历史暂时无法读取；当前成片详情已锁定写入，请先只读核实。',
        type: 'warning',
      });
      return false;
    }
  }, [
    isCurrentScope,
    isCurrentPendingAttempt,
    loadWorkflowApi,
    notify,
    setArchiveSyncPending,
    scriptEditBaselineRef,
    setPendingForScope,
    setScriptContent,
    setScriptVersions,
    setScriptVersionsLoadError,
    setScoped,
    setShooting,
  ]);

  const verifyPendingShootingScriptSave = useCallback(async (pending: PendingShootingScriptSaveVerification): Promise<boolean> => {
    if (!Number.isSafeInteger(actorId) || !Number.isSafeInteger(pending.shootingId)
      || pending.userId !== actorId || pending.shootingId !== numericRecordId) return false;
    const scope = captureScope(actorId!, pending.shootingId);
    if (!beginOperation(scope, 'verify')) return false;
    try {
      return await verifyWithScope(scope, pending);
    } finally {
      const currentScope = isCurrentScope(scope);
      if (activeOperationRef.current.get(operationKey(scope)) === scope.attemptId) activeOperationRef.current.delete(operationKey(scope));
      if (currentScope) setOperationState((current) => current?.attemptId === scope.attemptId ? null : current);
    }
  }, [actorId, beginOperation, captureScope, isCurrentScope, numericRecordId, verifyWithScope]);

  const handleSaveScriptVersion = useCallback(async (versionAction: ShootingScriptVersionAction): Promise<boolean> => {
    if (!shooting || !Number.isSafeInteger(shooting.id) || statusWorkflowGuardRef.current.statusRecoveryStorageReadBlocked || scriptSaveRecoveryReadBlocked
      || statusWorkflowGuardRef.current.pendingStatusVerification || hasPendingScriptSaveForCurrentRecord
      || savingScriptVersion || scriptSaveVerificationLoading) return false;
    const requestedShootingId = shooting.id;
    if (!Number.isSafeInteger(actorId) || !actorId) {
      addNotification({ title: '版本未提交', message: '登录状态尚未确认；为保证异常恢复安全，本次没有发送版本请求。', type: 'warning' });
      return false;
    }
    const scope = captureScope(actorId, requestedShootingId);
    if (!beginOperation(scope, 'save')) return false;
    const requestedScriptContent = scriptContent;
    let requestStarted = false;
    let serverConfirmed = false;
    let pending: PendingShootingScriptSaveVerification | null = null;
    try {
      const flushResult = await runtimeHandleRef.current?.flush({ timeoutMs: 8000 });
      if (!isCurrentScope(scope)) return false;
      if (flushResult && flushResult.status !== 'synced') throw new Error('当前修改尚未完成保存，请处理保存状态后重试。');
      const editBaseline = scriptEditBaselineRef.current;
      if (!editBaseline || editBaseline.shootingId !== requestedShootingId) {
        throw new Error('成片编辑基线尚未确认，本次没有提交版本。');
      }
      const api = await loadWorkflowApi();
      if (!isCurrentScope(scope)) return false;
      const [currentBeforeSave, baselineVersions] = await Promise.all([
        api.getShootingById(requestedShootingId) as Promise<ShootingDetailData>,
        api.getShootingScriptVersions(requestedShootingId),
      ]);
      if (!isCurrentScope(scope)) return false;
      if (!currentBeforeSave || Number(currentBeforeSave.id) !== requestedShootingId) throw new Error('成片记录与本次版本保存不一致；本次没有提交版本。');
      const source = workflowScriptSourceReference(
        currentBeforeSave.script_content,
        { id: currentBeforeSave.script_source_production_id, version: currentBeforeSave.script_source_version },
        currentBeforeSave.production,
      );
      const currentContent = currentBeforeSave.script_content ?? currentBeforeSave.production?.content ?? currentBeforeSave.production?.content_markdown ?? '';
      if (currentContent !== editBaseline.content
        || (source.script_source_production_id ?? null) !== editBaseline.sourceProductionId
        || (source.script_source_version ?? null) !== editBaseline.sourceVersion) {
        throw new Error('服务器中的成片剧本或来源已变化，本次没有提交版本。请保留本机草稿并核对最新记录。');
      }
      const expectedContent = editBaseline.content;
      pending = {
        shootingId: requestedShootingId,
        userId: actorId,
        requestId: createShootingScriptSaveRequestId(),
        topicTitle: currentBeforeSave.topic_title || `成片 ${requestedShootingId}`,
        scriptContent: requestedScriptContent,
        sourceProductionId: source.script_source_production_id ?? currentBeforeSave.script_source_production_id ?? null,
        sourceVersion: source.script_source_version ?? currentBeforeSave.script_source_version ?? null,
        originalScriptContent: currentBeforeSave.script_content ?? null,
        originalSourceProductionId: currentBeforeSave.script_source_production_id ?? null,
        originalSourceVersion: currentBeforeSave.script_source_version ?? null,
        expectedContent,
        versionAction,
        baselineMaxVersionId: baselineVersions.reduce((max, version) => Math.max(max, Number(version.id) || 0), 0),
        status: 'checking',
        readError: null,
      };
      if (!isCurrentScope(scope)) return false;
      try {
        persistPendingShootingScriptSaveVerification(pending);
      } catch (error) {
        if (error instanceof ShootingRecoveryMarkerError && error.recoveryStateUnknown && isCurrentScope(scope)) {
          setBlockedViewKey(scope.viewKey);
        }
        throw error;
      }
      if (!isCurrentScope(scope)) return false;
      setPendingForScope(scope, pending);
      requestStarted = true;
      try {
        requestStarted = true;
        const result = await api.updateShooting(requestedShootingId, {
          script_content: requestedScriptContent,
          expected_content: expectedContent,
          expected_source_production_id: source.script_source_production_id ?? null,
          expected_source_version: source.script_source_version ?? null,
          version_action: versionAction,
          ...source,
        });
        serverConfirmed = true;
        if (!isCurrentPendingAttempt(scope, pending)) return true;
        removeStoredShootingScriptSaveVerification(pending);
        setPendingForScope(scope, null);
        scriptEditBaselineRef.current = {
          shootingId: requestedShootingId,
          content: requestedScriptContent,
          sourceProductionId: source.script_source_production_id ?? null,
          sourceVersion: source.script_source_version ?? null,
        };
        setScoped<boolean>(scope, setArchiveSyncPending, result.archiveSync === 'pending');
        setScoped(scope, setShooting, (current) => current?.id === requestedShootingId ? {
          ...current,
          script_content: requestedScriptContent,
          script_source_production_id: source.script_source_production_id ?? current.script_source_production_id,
          script_source_version: source.script_source_version ?? current.script_source_version,
        } : current);
        setScoped<boolean>(scope, setScriptVersionsLoading, true);
        let refreshedVersions: WorkflowDocumentVersion[] | null = null;
        try {
          refreshedVersions = await api.getShootingScriptVersions(requestedShootingId);
          if (!isCurrentScope(scope)) return true;
          setScoped(scope, setScriptVersions, refreshedVersions);
          setScoped<boolean>(scope, setScriptVersionsLoadError, false);
        } catch {
          if (!isCurrentScope(scope)) return true;
          setScoped<boolean>(scope, setScriptVersionsLoadError, true);
        } finally {
          if (isCurrentScope(scope)) setScoped<boolean>(scope, setScriptVersionsLoading, false);
        }
        if (!isCurrentScope(scope)) return true;
        notify(scope, {
          title: refreshedVersions ? '版本已保存' : '版本已保存，历史列表未刷新',
          message: refreshedVersions
            ? `成片剧本已保存为${versionAction === 'major' ? '大版本' : '小版本'}`
            : '服务端已确认版本；请重新加载查看历史，不要重复创建。',
          type: refreshedVersions ? 'success' : 'warning',
        });
        return true;
      } catch (error) {
        if (!isCurrentScope(scope) || (pending && !isCurrentPendingAttempt(scope, pending))) return serverConfirmed;
        if (isDefinitiveShootingScriptSaveRejection(error)) {
          removeStoredShootingScriptSaveVerification(pending);
          setPendingForScope(scope, null);
          notify(scope, { title: '版本保存未生效', message: getUserFacingErrorMessage(error, '剧本版本保存失败，请检查后重试。'), type: 'error' });
          return false;
        }
        notify(scope, { title: '正在核实剧本版本', message: '版本请求结果不确定，先只读核实成片详情和版本历史；不会自动重复提交。', type: 'warning' });
        return await verifyWithScope(scope, pending);
      }
    } catch (error) {
      if (!isCurrentScope(scope)) return serverConfirmed;
      if (serverConfirmed) {
        notify(scope, { title: '版本已保存', message: '服务端已确认版本，但页面状态更新未完成；请重新加载确认，不要重复创建。', type: 'warning' });
        return true;
      }
      notify(scope, {
        title: requestStarted ? '版本结果待核实' : '版本未提交',
        message: getUserFacingErrorMessage(error, requestStarted ? '剧本版本结果暂时无法确认，请先只读核实。' : '剧本版本未保存，请检查后重试。'),
        type: requestStarted ? 'warning' : 'error',
      });
      return false;
    } finally {
      const currentScope = isCurrentScope(scope);
      if (activeOperationRef.current.get(operationKey(scope)) === scope.attemptId) activeOperationRef.current.delete(operationKey(scope));
      if (currentScope) setOperationState((current) => current?.attemptId === scope.attemptId ? null : current);
    }
  }, [
    actorId,
    addNotification,
    beginOperation,
    captureScope,
    hasPendingScriptSaveForCurrentRecord,
    isCurrentScope,
    isCurrentPendingAttempt,
    loadWorkflowApi,
    notify,
    statusWorkflowGuardRef,
    runtimeHandleRef,
    scriptEditBaselineRef,
    scriptContent,
    scriptSaveVerificationLoading,
    scriptSaveRecoveryReadBlocked,
    savingScriptVersion,
    setArchiveSyncPending,
    setPendingForScope,
    setScriptVersions,
    setScriptVersionsLoading,
    setScriptVersionsLoadError,
    setScoped,
    setShooting,
    shooting,
    verifyWithScope,
  ]);

  useEffect(() => {
    const pending = pendingScriptSaveVerification;
    if (!pending || pending.userId !== actorId || pending.shootingId !== numericRecordId
      || pending.status === 'checking' || operation) return;
    const key = `${currentScopeViewKey}:${pending.requestId}`;
    if (autoVerificationKeyRef.current === key) return;
    autoVerificationKeyRef.current = key;
    void verifyPendingShootingScriptSave(pending);
  }, [actorId, currentScopeViewKey, numericRecordId, operation, pendingScriptSaveVerification, verifyPendingShootingScriptSave]);

  return {
    pendingScriptSaveVerification,
    scriptSaveRecoveryReadBlocked,
    scriptSaveVerificationLoading,
    savingScriptVersion,
    hasPendingScriptSaveForCurrentRecord,
    hasPendingFor,
    restoreForLoadedDetail,
    verifyPendingShootingScriptSave,
    handleSaveScriptVersion,
  };
}
