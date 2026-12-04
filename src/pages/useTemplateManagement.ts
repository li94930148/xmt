import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createTemplate, deleteTemplate, getTemplateMutationStatus, getTemplates, TemplateMutationHttpError, updateTemplate, type ManagedTemplate } from '../api/templates';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { useAuthStore } from '../store';
import {
  markTopicTemplateMutationRecoveryRejected,
  normalizeTopicTemplateCreatePayload,
  normalizeTopicTemplateUpdatePayload,
  persistTopicTemplateMutationRecovery,
  removeTopicTemplateMutationRecovery,
  sameTopicTemplateMutationRecovery,
  topicTemplateMutationFingerprint,
  type TopicTemplateCreatePayload,
  type TopicTemplateDraft,
  type TopicTemplateMutationPayload,
  type TopicTemplateMutationRecovery,
  type TopicTemplateUpdatePayload,
} from './topicTemplateMutationRecovery';
import { getTopicTemplateRecoveryStorage, readTopicTemplateBrowserRecovery } from './topicTemplateBrowserRecoveryAdapter';
import {
  mutationLabel,
  type RecoveryState,
  updateRecoveryDescription as describeRecoveryState,
} from './topicTemplateManagementPresentation';

const emptyForm: TopicTemplateDraft = { name: '', platform: '', description: '', template_data: '' };

function payloadMatchesTemplate(template: ManagedTemplate, payload: TopicTemplateMutationPayload) {
  if (!payload || typeof payload !== 'object') return false;
  return Object.entries(payload).every(([key, value]) => template[key as keyof ManagedTemplate] === value);
}

export function useTemplateManagement() {
  const actorId = useAuthStore((state) => Number(state.user?.id) || 0);
  const [templates, setTemplates] = useState<ManagedTemplate[]>([]);
  const [pendingDelete, setPendingDelete] = useState<ManagedTemplate | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingBaseline, setEditingBaseline] = useState<TopicTemplateMutationRecovery['baseline']>(null);
  const [form, setForm] = useState<TopicTemplateDraft>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [initialLoadFailed, setInitialLoadFailed] = useState(false);
  const [baselineConflicted, setBaselineConflicted] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState<TopicTemplateMutationRecovery | null>(() => {
    const initialActor = Number(useAuthStore.getState().user?.id) || 0;
    const stored = initialActor > 0 ? readTopicTemplateBrowserRecovery(initialActor) : null;
    return stored?.kind === 'ready' ? stored.recovery : null;
  });
  const [recoveryState, setRecoveryState] = useState<RecoveryState>(() => {
    const initialActor = Number(useAuthStore.getState().user?.id) || 0;
    const stored = initialActor > 0 ? readTopicTemplateBrowserRecovery(initialActor) : null;
    return stored?.kind === 'ready' ? stored.recovery.rejected ? 'rejected_cleanup' : 'checking' : stored?.kind === 'blocked' ? 'storage_blocked' : null;
  });
  const [recoveryError, setRecoveryError] = useState('');
  const operationLockRef = useRef(false);
  const mutationGenerationRef = useRef(0);
  const mutationActorRef = useRef(actorId);
  const recoveryRef = useRef<TopicTemplateMutationRecovery | null>(pendingRecovery);
  const listRequestSequenceRef = useRef(0);
  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;
  const activeRecovery = pendingRecovery?.actorId === actorId ? pendingRecovery : null;
  const storageBlocked = recoveryState === 'storage_blocked';
  const writesLocked = busy || Boolean(activeRecovery) || storageBlocked || baselineConflicted;

  const load = useCallback(async () => {
    const requestSequence = ++listRequestSequenceRef.current;
    const requestActorId = Number(useAuthStore.getState().user?.id) || 0;
    try {
      const rows = await getTemplates();
      if (requestSequence !== listRequestSequenceRef.current || Number(useAuthStore.getState().user?.id) !== requestActorId) return null;
      setTemplates(rows);
      setInitialLoadFailed(false);
      return true;
    } catch {
      if (requestSequence !== listRequestSequenceRef.current || Number(useAuthStore.getState().user?.id) !== requestActorId) return null;
      setInitialLoadFailed(true);
      setRefreshFailed(true);
      return false;
    } finally {
      if (requestSequence === listRequestSequenceRef.current && Number(useAuthStore.getState().user?.id) === requestActorId) setLoading(false);
    }
  }, []);

  const readCurrentTemplates = useCallback(async () => {
    const requestSequence = ++listRequestSequenceRef.current;
    const requestActorId = Number(useAuthStore.getState().user?.id) || 0;
    try {
      const rows = await getTemplates();
      if (requestSequence !== listRequestSequenceRef.current || Number(useAuthStore.getState().user?.id) !== requestActorId) return null;
      setTemplates(rows);
      setInitialLoadFailed(false);
      setRefreshFailed(false);
      setLoading(false);
      return rows;
    } catch {
      if (requestSequence !== listRequestSequenceRef.current || Number(useAuthStore.getState().user?.id) !== requestActorId) return null;
      setRefreshFailed(true);
      setLoading(false);
      return null;
    }
  }, []);

  useEffect(() => {
    if (mutationActorRef.current === actorId) return;
    mutationActorRef.current = actorId;
    mutationGenerationRef.current += 1;
    listRequestSequenceRef.current += 1;
    operationLockRef.current = false;
    setBusy(false);
  }, [actorId]);

  const setRecovery = (recovery: TopicTemplateMutationRecovery, state: RecoveryState) => {
    recoveryRef.current = recovery;
    setPendingRecovery(recovery);
    setRecoveryState(state);
    setRecoveryError('');
  };

  const isCurrentRecovery = (recovery: TopicTemplateMutationRecovery, isActive: () => boolean = () => true) => (
    isActive()
    && Number(useAuthStore.getState().user?.id) === recovery.actorId
    && sameTopicTemplateMutationRecovery(recoveryRef.current, recovery)
  );

  const clearRecovery = useCallback((
    recovery: TopicTemplateMutationRecovery,
    isActive: () => boolean = () => true,
    failureState: RecoveryState = recovery.rejected ? 'rejected_cleanup' : 'processed_cleanup',
  ) => {
    if (!isCurrentRecovery(recovery, isActive)) return false;
    let removed = false;
    try {
      const storage = getTopicTemplateRecoveryStorage();
      removed = removeTopicTemplateMutationRecovery(recovery, storage.session, storage.local);
    } catch { removed = false; }
    if (!removed) {
      setRecoveryState(failureState);
      setRecoveryError('恢复标记尚未安全清除，模板写操作继续锁定。');
      return false;
    }
    recoveryRef.current = null;
    setPendingRecovery(null);
    setRecoveryState(null);
    setRecoveryError('');
    return true;
  }, []);

  const releaseRejectedRecovery = useCallback((recovery: TopicTemplateMutationRecovery, message: string, baselineChanged = false) => {
    if (!isCurrentRecovery(recovery)) return false;
    let persisted = false;
    try {
      const storage = getTopicTemplateRecoveryStorage();
      persisted = markTopicTemplateMutationRecoveryRejected(recovery, storage.session, storage.local);
    } catch { persisted = false; }
    if (!persisted) {
      setRecoveryState('rejected_mark_failed');
      setRecoveryError('服务器已拒绝本次操作，但拒绝标记未能安全保存。模板写操作保持锁定，请重试保存拒绝标记。');
      return false;
    }
    const rejected = { ...recovery, rejected: true };
    recoveryRef.current = rejected;
    setPendingRecovery(rejected);
    if (!clearRecovery(rejected)) return false;
    if (baselineChanged && recovery.operation === 'update') setBaselineConflicted(true);
    setNotice(message);
    setRefreshFailed(false);
    return true;
  }, [clearRecovery]);

  const finishMissingTarget = useCallback(async (
    recovery: TopicTemplateMutationRecovery,
    isActive: () => boolean = () => true,
  ) => {
    if (!isCurrentRecovery(recovery, isActive)) return false;
    const rows = await readCurrentTemplates();
    if (!isCurrentRecovery(recovery, isActive)) return false;
    if (rows) setTemplates(rows.filter((template) => template.id !== recovery.targetId));
    else setTemplates((current) => current.filter((template) => template.id !== recovery.targetId));
    if (editingIdRef.current === recovery.targetId) {
      setEditingId(null);
      setEditingBaseline(null);
    }
    if (!clearRecovery(recovery, isActive, 'target_missing_cleanup')) return false;
    setNotice('模板已不存在；本次操作未确认成功，可以继续处理其他模板。');
    setRefreshFailed(!rows);
    return true;
  }, [clearRecovery, readCurrentTemplates]);

  const completeProcessedRecovery = useCallback(async (
    recovery: TopicTemplateMutationRecovery,
    createdTargetId?: number,
    isActive: () => boolean = () => true,
  ) => {
    if (!isCurrentRecovery(recovery, isActive)) return false;
    const rows = await readCurrentTemplates();
    if (!isCurrentRecovery(recovery, isActive)) return false;
    const resolvedId = recovery.operation === 'create' ? createdTargetId : recovery.targetId;
    if (recovery.operation === 'create' && (!Number.isSafeInteger(resolvedId) || Number(resolvedId) <= 0)) {
      setRecoveryState('unavailable');
      setRecoveryError('服务端确认创建，但没有返回可核实的模板编号。写操作继续锁定。');
      return false;
    }
    const currentTemplate = rows?.find((template) => template.id === resolvedId);
    const changedAgain = recovery.operation === 'update' && currentTemplate && !payloadMatchesTemplate(currentTemplate, recovery.payload);
    const message = changedAgain
      ? '本次更新已保存；模板随后又有变化，请重新读取当前内容后再编辑。'
      : recovery.operation === 'create'
        ? '模板已创建。'
        : recovery.operation === 'update'
          ? '模板已保存。'
          : '模板已删除。';
    if (recovery.operation !== 'delete') {
      setEditingId(null);
      setEditingBaseline(null);
      setForm(emptyForm);
    } else if (editingIdRef.current === recovery.targetId) {
      setEditingId(null);
      setEditingBaseline(null);
      setForm(emptyForm);
    }
    if (!clearRecovery(recovery, isActive)) return false;
    setNotice(rows ? message : `${message.replace(/[。]$/, '')}；列表刷新失败，请重新加载列表确认。`);
    setRefreshFailed(!rows);
    setBaselineConflicted(false);
    return true;
  }, [clearRecovery, readCurrentTemplates]);

  const verifyRecovery = useCallback(async (
    recovery: TopicTemplateMutationRecovery,
    isActive: () => boolean = () => true,
  ): Promise<'processed' | 'not_found' | 'target_missing' | 'conflict' | 'unavailable' | null> => {
    if (recovery.rejected) {
      if (!isCurrentRecovery(recovery, isActive)) return null;
      if (!clearRecovery(recovery, isActive)) return 'unavailable';
      setNotice('上次模板操作已被服务器拒绝，原表单内容仍保留；请核对后再提交。');
      return 'unavailable';
    }
    setRecoveryState('checking');
    setRecoveryError('');
    try {
      const result = await getTemplateMutationStatus(recovery.requestId, recovery.operation, recovery.requestFingerprint, recovery.targetId);
      if (!isCurrentRecovery(recovery, isActive)) return null;
      if (result.state === 'processed') {
        if (recovery.operation === 'create' && !result.targetId) {
          setRecoveryState('unavailable');
          setRecoveryError('服务端未返回已创建模板的编号，当前继续锁定。');
          return 'unavailable';
        }
        await completeProcessedRecovery(recovery, result.targetId, isActive);
        return 'processed';
      }
      if (result.state === 'target_missing') {
        await finishMissingTarget(recovery, isActive);
        return 'target_missing';
      }
      if (result.state === 'conflict') {
        setRecoveryState('conflict');
        setRecoveryError('请求编号与操作者、操作、模板或载荷不匹配。为避免覆盖，模板写操作保持锁定，只能只读核实。');
        return 'conflict';
      }
      if (recovery.operation === 'create') {
        setRecoveryState('not_found');
        setRecoveryError('服务端尚未找到这次创建记录。只有明确点击“使用原请求重试”才会用相同请求编号提交。');
        return 'not_found';
      }
      const rows = await readCurrentTemplates();
      if (!isCurrentRecovery(recovery, isActive)) return null;
      if (!rows) {
        setRecoveryState('unavailable');
        setRecoveryError('无法读取当前模板版本，不能安全判断是否可以重试。');
        return 'unavailable';
      }
      const current = rows.find((template) => template.id === recovery.targetId);
      if (!current) {
        await finishMissingTarget(recovery, isActive);
        return 'target_missing';
      }
      if (current.base_fingerprint !== recovery.baseFingerprint) {
        releaseRejectedRecovery(recovery, '模板已被其他操作更新，本次请求未写入。当前表单内容已保留；请重新读取后核对。', recovery.operation === 'update');
        if (recovery.operation === 'update') setTemplates(rows);
        return 'not_found';
      }
      setRecoveryState('not_found');
      setRecoveryError('服务端尚未找到这次操作记录，且模板版本未变化。只有明确点击下方按钮才会重用原请求编号与载荷。');
      return 'not_found';
    } catch (error) {
      if (!isCurrentRecovery(recovery, isActive)) return null;
      setRecoveryState('unavailable');
      setRecoveryError(getUserFacingErrorMessage(error, '暂时无法核实模板操作结果，请检查连接后重试。'));
      return 'unavailable';
    }
  }, [clearRecovery, completeProcessedRecovery, finishMissingTarget, readCurrentTemplates, releaseRejectedRecovery]);

  const finishRejectedMarkerCleanup = useCallback((recovery: TopicTemplateMutationRecovery) => {
    if (!isCurrentRecovery(recovery)) return false;
    return clearRecovery(recovery);
  }, [clearRecovery]);

  useEffect(() => {
    void load();
    return () => { listRequestSequenceRef.current += 1; };
  }, [actorId, load]);

  useEffect(() => {
    if (actorId <= 0) {
      recoveryRef.current = null;
      setPendingRecovery(null);
      setRecoveryState(null);
      setRecoveryError('');
      return undefined;
    }
    let active = true;
    const stored = readTopicTemplateBrowserRecovery(actorId);
    if (stored.kind === 'blocked') {
      recoveryRef.current = stored.recovery;
      setPendingRecovery(stored.recovery);
      setRecoveryState('storage_blocked');
      setRecoveryError(stored.reason === 'conflict'
        ? '浏览器中的模板恢复标记不一致，写操作保持锁定。'
        : stored.reason === 'invalid'
          ? '浏览器中的模板恢复标记无法识别，写操作保持锁定。'
          : '浏览器存储暂不可用，无法安全检查待核实的模板操作。');
      return () => { active = false; };
    }
    if (stored.kind === 'none') {
      recoveryRef.current = null;
      setPendingRecovery(null);
      setRecoveryState(null);
      setRecoveryError('');
      return () => { active = false; };
    }
    recoveryRef.current = stored.recovery;
    setPendingRecovery(stored.recovery);
    if (stored.recovery.operation === 'create' && stored.recovery.formSnapshot) {
      setEditingId(null);
      setEditingBaseline(null);
      setForm(stored.recovery.formSnapshot);
    } else if (stored.recovery.operation === 'update' && stored.recovery.formSnapshot) {
      setEditingId(stored.recovery.targetId);
      setEditingBaseline(stored.recovery.baseline);
      setForm(stored.recovery.formSnapshot);
    }
    setRecoveryError('');
    if (stored.recovery.rejected) {
      setRecoveryState('rejected_cleanup');
      finishRejectedMarkerCleanup(stored.recovery);
    } else {
      setRecoveryState('checking');
      void verifyRecovery(stored.recovery, () => active);
    }
    return () => { active = false; };
  }, [actorId, finishRejectedMarkerCleanup, verifyRecovery]);

  function edit(template: ManagedTemplate) {
    setEditingId(template.id);
    setEditingBaseline(template.base_fingerprint ? { id: template.id, base_fingerprint: template.base_fingerprint } : null);
    setBaselineConflicted(false);
    setForm({ name: template.name, platform: template.platform || '', description: template.description || '', template_data: template.template_data || '' });
    setNotice('');
    setRefreshFailed(false);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditingBaseline(null);
    setForm(emptyForm);
    setBaselineConflicted(false);
  }

  const executeMutation = async (recovery: TopicTemplateMutationRecovery, explicitRetry = false, lockAlreadyHeld = false) => {
    const generation = mutationGenerationRef.current;
    if (!lockAlreadyHeld) {
      if (operationLockRef.current || (activeRecovery && !sameTopicTemplateMutationRecovery(activeRecovery, recovery)) || storageBlocked) return;
      operationLockRef.current = true;
      setBusy(true);
    }
    const stillCurrent = () => isCurrentRecovery(recovery);
    try {
      if (!stillCurrent() || recovery.rejected) return;
      if (explicitRetry && recovery.operation !== 'create') {
        const rows = await readCurrentTemplates();
        if (!stillCurrent()) return;
        if (!rows) {
          setRecoveryState('unavailable');
          setRecoveryError('无法读取当前模板版本，不能安全重试。');
          return;
        }
        const current = rows.find((template) => template.id === recovery.targetId);
        if (!current) {
          await finishMissingTarget(recovery);
          return;
        }
        if (current.base_fingerprint !== recovery.baseFingerprint) {
          releaseRejectedRecovery(recovery, '模板已被其他操作更新，本次请求未重发。当前表单内容已保留，请重新读取核对。', recovery.operation === 'update');
          return;
        }
      }
      setRecoveryState('submitting');
      setRecoveryError('');
      setNotice(`正在${mutationLabel(recovery.operation)}…`);
      const identity = {
        client_request_id: recovery.requestId,
        request_fingerprint: recovery.requestFingerprint,
        ...(recovery.baseFingerprint ? { base_fingerprint: recovery.baseFingerprint } : {}),
      };
      let createdTargetId: number | undefined;
      if (recovery.operation === 'create') {
        const response = await createTemplate(recovery.payload as TopicTemplateCreatePayload, identity);
        createdTargetId = Number(response.id);
      } else if (recovery.operation === 'update') {
        await updateTemplate(recovery.targetId as number, recovery.payload as TopicTemplateUpdatePayload, identity);
      } else {
        await deleteTemplate(recovery.targetId as number, identity);
      }
      if (!stillCurrent()) return;
      await completeProcessedRecovery(recovery, createdTargetId);
    } catch (error) {
      if (!stillCurrent()) return;
      const apiError = error instanceof TemplateMutationHttpError ? error : null;
      const code = apiError?.code;
      const baselineConflict = code === 'TOPIC_TEMPLATE_UPDATE_BASE_CONFLICT' || code === 'TOPIC_TEMPLATE_DELETE_BASE_CONFLICT';
      if (baselineConflict) {
        releaseRejectedRecovery(recovery, '模板已被其他操作更新，本次修改未写入。当前表单内容已保留，请重新读取后核对。', recovery.operation === 'update');
        void readCurrentTemplates();
      } else if (apiError?.status === 409) {
        setRecoveryState('conflict');
        setRecoveryError(getUserFacingErrorMessage(apiError, '模板请求编号发生冲突。所有模板写操作保持锁定，只能只读核实。'));
      } else if (code === 'TOPIC_TEMPLATE_MUTATION_TARGET_MISSING') {
        await finishMissingTarget(recovery);
      } else if (apiError && [400, 401, 403, 404, 422].includes(apiError.status)) {
        releaseRejectedRecovery(recovery, getUserFacingErrorMessage(apiError, `${mutationLabel(recovery.operation)}被服务器拒绝，原表单内容已保留。`));
      } else {
        await verifyRecovery(recovery);
      }
    } finally {
      if (generation === mutationGenerationRef.current) {
        operationLockRef.current = false;
        setBusy(false);
      }
    }
  };

  async function startMutation(
    operation: 'create' | 'update',
    draft: TopicTemplateDraft,
    baseline: TopicTemplateMutationRecovery['baseline'] = null,
  ) {
    if (loading || operationLockRef.current || activeRecovery || storageBlocked || baselineConflicted) return;
    if (!draft.name.trim()) { setNotice('请填写模板名称'); return; }
    if (!draft.template_data.trim()) { setNotice('请填写模板正文'); return; }
    if (operation === 'update' && (!baseline || !/^[0-9a-f]{64}$/.test(baseline.base_fingerprint))) {
      setNotice('当前模板缺少有效版本标记，请重新加载后再编辑。');
      return;
    }
    const generation = mutationGenerationRef.current;
    operationLockRef.current = true;
    setBusy(true);
    setRefreshFailed(false);
    setNotice(`正在${mutationLabel(operation)}…`);
    try {
      const normalizedPayload = operation === 'create'
        ? normalizeTopicTemplateCreatePayload(draft)
        : normalizeTopicTemplateUpdatePayload(draft);
      const targetId = operation === 'create' ? null : baseline?.id ?? null;
      const baseFingerprint = operation === 'create' ? null : baseline?.base_fingerprint ?? null;
      const requestId = window.crypto.randomUUID().toLowerCase();
      const requestFingerprint = await topicTemplateMutationFingerprint(operation, targetId, baseFingerprint, normalizedPayload);
      if (Number(useAuthStore.getState().user?.id) !== actorId) return;
      const stored = readTopicTemplateBrowserRecovery(actorId);
      if (stored.kind === 'blocked') {
        setRecoveryState('storage_blocked');
        setRecoveryError('浏览器中已有无法核实的模板操作恢复信息，因此没有发送本次请求。');
        return;
      }
      if (stored.kind === 'ready') {
        setRecovery(stored.recovery, stored.recovery.rejected ? 'rejected_cleanup' : 'checking');
        if (stored.recovery.rejected) finishRejectedMarkerCleanup(stored.recovery);
        else void verifyRecovery(stored.recovery);
        return;
      }
      const recovery: TopicTemplateMutationRecovery = {
        schemaVersion: 1,
        actorId,
        operation,
        requestId,
        requestFingerprint,
        targetId,
        baseFingerprint,
        payload: normalizedPayload,
        baseline,
        formSnapshot: { ...draft },
        rejected: false,
      };
      let persisted = false;
      try {
        const storage = getTopicTemplateRecoveryStorage();
        persisted = persistTopicTemplateMutationRecovery(recovery, storage.session, storage.local);
      } catch { persisted = false; }
      if (!persisted) {
        const current = readTopicTemplateBrowserRecovery(actorId);
        if (current.kind === 'ready') setRecovery(current.recovery, 'storage_blocked');
        else {
          setRecoveryState('storage_blocked');
          setRecoveryError('浏览器无法保存模板恢复信息，因此没有发送请求。请检查浏览器存储后重试。');
        }
        return;
      }
      setRecovery(recovery, 'submitting');
      await executeMutation(recovery, false, true);
    } catch (error) {
      setRecoveryError(getUserFacingErrorMessage(error, '无法准备安全请求，因此没有发送操作。请检查浏览器后重试。'));
      setNotice('无法安全提交模板操作；原表单内容已保留。');
    } finally {
      if (generation === mutationGenerationRef.current) {
        operationLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (editingId === null) await startMutation('create', form);
    else await startMutation('update', form, editingBaseline);
  }

  async function remove(template: ManagedTemplate) {
    if (operationLockRef.current || activeRecovery || storageBlocked || !template.base_fingerprint) {
      if (!template.base_fingerprint) setNotice('当前模板缺少有效版本标记，请重新加载后再删除。');
      return;
    }
    const generation = mutationGenerationRef.current;
    operationLockRef.current = true;
    setBusy(true);
    setRefreshFailed(false);
    setNotice('正在删除模板…');
    try {
      const targetId = template.id;
      const baseline = { id: targetId, base_fingerprint: template.base_fingerprint };
      const requestId = window.crypto.randomUUID().toLowerCase();
      const requestFingerprint = await topicTemplateMutationFingerprint('delete', targetId, template.base_fingerprint, null);
      if (Number(useAuthStore.getState().user?.id) !== actorId) return;
      const stored = readTopicTemplateBrowserRecovery(actorId);
      if (stored.kind === 'blocked') {
        setRecoveryState('storage_blocked');
        setRecoveryError('浏览器中已有无法核实的模板操作恢复信息，因此没有发送删除请求。');
        return;
      }
      if (stored.kind === 'ready') {
        setRecovery(stored.recovery, stored.recovery.rejected ? 'rejected_cleanup' : 'checking');
        if (stored.recovery.rejected) finishRejectedMarkerCleanup(stored.recovery);
        else void verifyRecovery(stored.recovery);
        return;
      }
      const recovery: TopicTemplateMutationRecovery = {
        schemaVersion: 1, actorId, operation: 'delete', requestId, requestFingerprint,
        targetId, baseFingerprint: template.base_fingerprint, payload: null, baseline, formSnapshot: null, rejected: false,
      };
      let persisted = false;
      try {
        const storage = getTopicTemplateRecoveryStorage();
        persisted = persistTopicTemplateMutationRecovery(recovery, storage.session, storage.local);
      } catch { persisted = false; }
      if (!persisted) {
        const current = readTopicTemplateBrowserRecovery(actorId);
        if (current.kind === 'ready') setRecovery(current.recovery, 'storage_blocked');
        else {
          setRecoveryState('storage_blocked');
          setRecoveryError('浏览器无法保存删除恢复信息，因此没有发送删除请求。');
        }
        return;
      }
      setRecovery(recovery, 'submitting');
      await executeMutation(recovery, false, true);
    } catch (error) {
      setNotice(getUserFacingErrorMessage(error, '无法准备安全删除请求；模板未删除。请检查浏览器后重试。'));
    } finally {
      if (generation === mutationGenerationRef.current) {
        operationLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function retryRefresh() {
    if (operationLockRef.current) return;
    operationLockRef.current = true;
    setBusy(true);
    setNotice('正在重新加载模板列表…');
    try {
      const rows = await load();
      if (rows) {
        setRefreshFailed(false);
        setNotice('模板列表已重新加载');
      } else {
        setRefreshFailed(true);
        setNotice('模板列表仍无法刷新，请稍后重试；不要重复提交已确认的操作。');
      }
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  }

  const retryStatusCheck = () => {
    if (!activeRecovery || busy || recoveryState === 'checking' || recoveryState === 'submitting') return;
    void verifyRecovery(activeRecovery);
  };

  const retryOriginalRequest = () => {
    if (!activeRecovery || activeRecovery.rejected || recoveryState !== 'not_found' || busy) return;
    void executeMutation(activeRecovery, true);
  };

  function retryRecoveryCleanup() {
    if (!activeRecovery || busy) return;
    if (activeRecovery.rejected || recoveryState === 'rejected_mark_failed') {
      try {
        const storage = getTopicTemplateRecoveryStorage();
        if (!markTopicTemplateMutationRecoveryRejected(activeRecovery, storage.session, storage.local)) {
          setRecoveryError('拒绝标记仍未能安全保存，模板写操作继续锁定。');
          return;
        }
        const rejected = { ...activeRecovery, rejected: true };
        recoveryRef.current = rejected;
        setPendingRecovery(rejected);
        clearRecovery(rejected);
      } catch {
        setRecoveryError('浏览器存储暂不可用，无法清理拒绝标记。');
      }
    } else {
      clearRecovery(activeRecovery, () => true, recoveryState === 'target_missing_cleanup' ? 'target_missing_cleanup' : 'processed_cleanup');
    }
  }

  const retryConflictedDraft = () => {
    if (editingId === null || busy || activeRecovery) return;
    const current = templates.find((template) => template.id === editingId);
    if (current) edit(current);
  };

  const updateRecoveryDescription = describeRecoveryState(recoveryState);


  return {
    templates,
    pendingDelete,
    setPendingDelete,
    editingId,
    form,
    setForm,
    loading,
    busy,
    notice,
    refreshFailed,
    initialLoadFailed,
    baselineConflicted,
    activeRecovery,
    recoveryState,
    recoveryError,
    storageBlocked,
    writesLocked,
    updateRecoveryDescription,
    mutationLabel,
    save,
    remove,
    edit,
    cancelEdit,
    retryRefresh,
    retryStatusCheck,
    retryOriginalRequest,
    retryRecoveryCleanup,
    retryConflictedDraft,
  };
}
