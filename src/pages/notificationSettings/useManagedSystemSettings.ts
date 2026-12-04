import { useCallback, useEffect, useRef, useState } from 'react';
import { getSystemSettings, updateSystemSettings } from '../../api';
import { verifySystemSettingsUpdate } from '../../api/systemSettings';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import {
  applyDocumentBranding,
  defaultSystemSettings,
  emitSystemSettingsChanged,
  type ManagedSystemSettings,
} from '../../lib/systemSettings';
import {
  clearSystemSettingsRecovery,
  createSystemSettingsRecoveryRequestId,
  persistSystemSettingsRecovery,
  readSystemSettingsRecovery,
  type PendingSystemSettingsRecovery,
} from '../systemSettingsRecovery';

export type SystemSettingsRecovery =
  | { kind: 'unknown'; marker: PendingSystemSettingsRecovery; patch: Partial<ManagedSystemSettings>; successMessage: string; message: string }
  | { kind: 'conflict'; marker: PendingSystemSettingsRecovery; patch: Partial<ManagedSystemSettings>; successMessage: string; currentSettings: ManagedSystemSettings }
  | { kind: 'blocked'; marker: PendingSystemSettingsRecovery | null; message: string };

type SystemSettingsNotice = { title: string; message: string; type: 'success' | 'error' | 'info' };

type UseManagedSystemSettingsOptions = {
  actorId: number;
  canManage: boolean;
  addNotification: (notification: SystemSettingsNotice) => void;
  setGlobalSettings: (settings: ManagedSystemSettings) => void;
  setRecoveryTab: (tab: 'system' | 'branding' | 'login') => void;
};

export function useManagedSystemSettings({
  actorId,
  canManage,
  addNotification,
  setGlobalSettings,
  setRecoveryTab,
}: UseManagedSystemSettingsOptions) {
  const [settings, setSettings] = useState<ManagedSystemSettings>(defaultSystemSettings);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [recovery, setRecovery] = useState<SystemSettingsRecovery | null>(null);
  const [recoveryHydratedActorId, setRecoveryHydratedActorId] = useState<number | null>(null);
  const [recoveryStorageAvailable, setRecoveryStorageAvailable] = useState(false);
  const [recoveryResume, setRecoveryResume] = useState<PendingSystemSettingsRecovery | null>(null);
  const saveLockRef = useRef(false);

  const recoveryStorageReady = canManage
    && Number.isSafeInteger(actorId)
    && actorId > 0
    && recoveryHydratedActorId === actorId
    && recoveryStorageAvailable;

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setLoaded(false);
    setError('');
    try {
      const currentSettings = await getSystemSettings();
      setSettings(currentSettings);
      setGlobalSettings(currentSettings);
      applyDocumentBranding(currentSettings);
      setLoaded(true);
    } catch (fetchError) {
      setError(getUserFacingErrorMessage(fetchError, '系统配置暂时无法加载，请检查连接后重试。'));
    } finally {
      setLoading(false);
    }
  }, [setGlobalSettings]);

  const refreshRecoveryFromStorage = useCallback(() => {
    const currentActorId = Number(useAuthStore.getState().user?.id);
    const stored = readSystemSettingsRecovery(currentActorId);
    setRecoveryHydratedActorId(currentActorId);
    setRecoveryStorageAvailable(stored.state === 'none' || stored.state === 'valid');
    if (stored.state === 'none') {
      setRecovery(null);
      setRecoveryResume(null);
      return;
    }
    if (stored.state === 'valid') {
      const { recovery: pending } = stored;
      setRecovery({
        kind: 'unknown',
        marker: pending,
        patch: pending.patch,
        successMessage: pending.successMessage,
        message: '发现一项尚未核实的系统设置保存。系统将只读核实；确认前请勿重复保存。',
      });
      setRecoveryTab(pending.patch.login ? 'login' : pending.patch.branding ? 'branding' : 'system');
      setRecoveryResume(pending);
      return;
    }
    setRecoveryResume(null);
    setRecovery({
      kind: 'blocked',
      marker: null,
      message: stored.state === 'invalid'
        ? '本机系统设置恢复记录无法安全读取；为避免重复覆盖，设置保存已暂停。请重新读取恢复记录。'
        : '浏览器暂时无法读取系统设置恢复记录；为避免重复覆盖，设置保存已暂停。请检查浏览器存储后重试读取。',
    });
    setRecoveryTab('system');
  }, [setRecoveryTab]);

  const applySettings = useCallback((nextSettings: ManagedSystemSettings, successMessage: string, recovered = false) => {
    setSettings(nextSettings);
    setGlobalSettings(nextSettings);
    applyDocumentBranding(nextSettings);
    emitSystemSettingsChanged();
    setRecovery(null);
    addNotification({
      title: recovered ? '保存结果已核实' : '保存成功',
      message: recovered ? '已核实系统设置已保存' : successMessage,
      type: 'success',
    });
  }, [addNotification, setGlobalSettings]);

  const applySaveResult = useCallback((
    result: Awaited<ReturnType<typeof updateSystemSettings>>,
    marker: PendingSystemSettingsRecovery,
  ) => {
    const { patch, successMessage } = marker;
    if (result.kind === 'saved') {
      if (!clearSystemSettingsRecovery(marker)) {
        setRecovery({
          kind: 'unknown',
          marker,
          patch,
          successMessage,
          message: '服务器已确认系统设置保存，但本机恢复记录未能清除。设置仍保持锁定，请只读重新核实。',
        });
        return;
      }
      applySettings(result.settings, successMessage, result.recovered);
      return;
    }
    if (result.kind === 'rejected') {
      if (!clearSystemSettingsRecovery(marker)) {
        setRecovery({
          kind: 'blocked',
          marker,
          message: '服务器已拒绝本次设置，但本机恢复记录未能清除。设置保持锁定，请重新读取恢复记录。',
        });
        return;
      }
      setRecovery(null);
      addNotification({ title: '保存失败', message: result.message, type: 'error' });
      return;
    }
    if (result.kind === 'conflict') {
      setRecovery({ kind: 'conflict', marker, patch, successMessage, currentSettings: result.currentSettings });
      return;
    }
    setRecovery({ kind: 'unknown', marker, patch, successMessage, message: result.message });
  }, [addNotification, applySettings]);

  const saveSection = useCallback(async (
    patch: Partial<ManagedSystemSettings>,
    successMessage: string,
    confirmOverwrite = false,
  ) => {
    if (!canManage || !loaded || loading || saving || saveLockRef.current || !recoveryStorageReady
      || (recovery && (!confirmOverwrite || recovery.kind !== 'conflict'))) return;
    const currentRecovery = recovery?.kind === 'conflict' ? recovery : null;
    const selectedPatch = confirmOverwrite && currentRecovery
      ? {
        ...(currentRecovery.patch.system ? { system: { ...currentRecovery.patch.system } } : {}),
        ...(currentRecovery.patch.branding ? { branding: { ...currentRecovery.patch.branding } } : {}),
        ...(currentRecovery.patch.login ? { login: { ...currentRecovery.patch.login } } : {}),
      }
      : patch;
    const selectedSuccessMessage = confirmOverwrite && currentRecovery
      ? currentRecovery.successMessage
      : successMessage;
    if (!Number.isSafeInteger(actorId) || actorId <= 0
      || Number(useAuthStore.getState().user?.id) !== actorId) {
      addNotification({ title: '设置未发送', message: '当前账号无法确认；系统设置未发送。请重新读取页面后再试。', type: 'error' });
      return;
    }
    let marker: PendingSystemSettingsRecovery;
    try {
      marker = currentRecovery?.marker ?? {
        version: 1,
        actorId,
        requestId: createSystemSettingsRecoveryRequestId(),
        patch: selectedPatch,
        successMessage: selectedSuccessMessage,
      };
    } catch (markerError) {
      addNotification({ title: '设置未发送', message: getUserFacingErrorMessage(markerError, '本机恢复编号无法创建；系统设置未发送。'), type: 'error' });
      return;
    }
    saveLockRef.current = true;
    setSaving(true);
    try {
      if (!persistSystemSettingsRecovery(marker)) {
        refreshRecoveryFromStorage();
        if (readSystemSettingsRecovery(actorId).state === 'none') {
          addNotification({ title: '设置未发送', message: '本机恢复信息未能可靠保存；系统设置未发送。请检查浏览器存储后重试。', type: 'error' });
        }
        return;
      }
      setRecovery({
        kind: 'unknown',
        marker,
        patch: marker.patch,
        successMessage: marker.successMessage,
        message: '系统设置正在保存；如果结果不明，页面会先只读核实，请勿重复保存。',
      });
      const result = await updateSystemSettings(marker.patch);
      if (Number(useAuthStore.getState().user?.id) !== marker.actorId) return;
      applySaveResult(result, marker);
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [addNotification, actorId, applySaveResult, canManage, loading, loaded, recovery, recoveryStorageReady, refreshRecoveryFromStorage, saving]);

  const verifyRecovery = useCallback(async (markerOverride?: PendingSystemSettingsRecovery) => {
    const currentRecovery = recovery?.kind === 'blocked' ? null : recovery;
    const marker = markerOverride ?? currentRecovery?.marker;
    if (!marker || saveLockRef.current || Number(useAuthStore.getState().user?.id) !== marker.actorId) return;
    saveLockRef.current = true;
    setSaving(true);
    try {
      const result = await verifySystemSettingsUpdate(marker.patch);
      if (Number(useAuthStore.getState().user?.id) !== marker.actorId) return;
      applySaveResult(result, marker);
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [applySaveResult, recovery]);

  const restoreCurrent = useCallback(() => {
    if (recovery?.kind !== 'conflict') return;
    if (!clearSystemSettingsRecovery(recovery.marker)) {
      setRecovery({
        kind: 'unknown',
        marker: recovery.marker,
        patch: recovery.patch,
        successMessage: recovery.successMessage,
        message: '服务器设置已读到，但本机恢复记录尚未清除。设置仍保持锁定，请只读重新核实。',
      });
      return;
    }
    const restoreSubmittedFields = <T extends object>(local: T, server: T, submitted: Partial<T> | undefined): T => {
      if (!submitted) return local;
      const restoredFields = Object.fromEntries(
        (Object.keys(submitted) as Array<keyof T>).map((key) => [key, server[key]]),
      );
      return Object.assign({}, local, restoredFields) as T;
    };
    setSettings((local) => ({
      system: restoreSubmittedFields(local.system, recovery.currentSettings.system, recovery.patch.system),
      branding: restoreSubmittedFields(local.branding, recovery.currentSettings.branding, recovery.patch.branding),
      login: restoreSubmittedFields(local.login, recovery.currentSettings.login, recovery.patch.login),
    }));
    setGlobalSettings(recovery.currentSettings);
    applyDocumentBranding(recovery.currentSettings);
    emitSystemSettingsChanged();
    setRecovery(null);
    addNotification({
      title: '已载入服务器设置',
      message: '本次提交涉及的字段已恢复为服务器当前值，其他未提交的设置保留在页面中。',
      type: 'info',
    });
  }, [addNotification, recovery, setGlobalSettings]);

  useEffect(() => {
    if (canManage) void fetchSettings();
  }, [canManage, fetchSettings]);

  useEffect(() => {
    if (!canManage) {
      setRecovery(null);
      setRecoveryStorageAvailable(false);
      setRecoveryHydratedActorId(actorId);
      setRecoveryResume(null);
      return;
    }
    const stored = readSystemSettingsRecovery(actorId);
    setRecoveryHydratedActorId(actorId);
    setRecoveryStorageAvailable(stored.state === 'none' || stored.state === 'valid');
    if (stored.state === 'valid') {
      const { recovery: pending } = stored;
      setRecovery({
        kind: 'unknown',
        marker: pending,
        patch: pending.patch,
        successMessage: pending.successMessage,
        message: '发现一项尚未核实的系统设置保存。系统将只读核实；确认前请勿重复保存。',
      });
      setRecoveryTab(pending.patch.login ? 'login' : pending.patch.branding ? 'branding' : 'system');
      setRecoveryResume(pending);
      return;
    }
    setRecoveryResume(null);
    if (stored.state === 'invalid' || stored.state === 'unavailable') {
      setRecovery({
        kind: 'blocked',
        marker: null,
        message: stored.state === 'invalid'
          ? '本机系统设置恢复记录无法安全读取；为避免重复覆盖，设置保存已暂停。请重新读取恢复记录。'
          : '浏览器暂时无法读取系统设置恢复记录；为避免重复覆盖，设置保存已暂停。请检查浏览器存储后重试读取。',
      });
      setRecoveryTab('system');
      return;
    }
    setRecovery(null);
  }, [actorId, canManage, setRecoveryTab]);

  useEffect(() => {
    if (!recoveryResume || recoveryResume.actorId !== actorId) return;
    const pending = recoveryResume;
    setRecoveryResume(null);
    void verifyRecovery(pending);
  }, [actorId, recoveryResume, verifyRecovery]);

  return {
    settings,
    setSettings,
    loading,
    loaded,
    error,
    saving,
    recovery,
    recoveryStorageReady,
    saveLockRef,
    fetchSettings,
    refreshRecoveryFromStorage,
    saveSection,
    verifyRecovery,
    restoreCurrent,
  };
}
