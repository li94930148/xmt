import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../store';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { emitClientLog, safeClientErrorClass } from '../../observability/client-logger';
import {
  clearNotificationPreferenceRecovery,
  createNotificationPreferenceRecoveryRequestId,
  persistNotificationPreferenceRecovery,
  readNotificationPreferenceRecovery,
  type NotificationPreferenceDraft,
  type PendingNotificationPreferenceRecovery,
} from '../notificationPreferenceRecovery';
import {
  getNotificationSettings,
  saveNotificationPreferences,
  verifyNotificationPreferences,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationPreference,
} from '../../api/notificationSettings';

export type NotificationPreferenceRecovery =
  | { kind: 'unknown'; marker: PendingNotificationPreferenceRecovery; draft: NotificationPreferenceDraft[]; message: string }
  | { kind: 'conflict'; marker: PendingNotificationPreferenceRecovery; draft: NotificationPreferenceDraft[]; currentPreferences: NotificationPreference[] }
  | { kind: 'blocked'; marker: PendingNotificationPreferenceRecovery | null; message: string };

type NotificationNotice = { title: string; message: string; type: 'success' | 'error' | 'info' };

type UseNotificationPreferencesOptions = {
  token: string | null | undefined;
  actorId: number;
  accountKey: string | number | null | undefined;
  addNotification: (notification: NotificationNotice) => void;
};

function notificationPreferenceFingerprint(preferences: NotificationPreference[]) {
  return JSON.stringify(preferences
    .map(({ channel, event_type, enabled }) => ({ channel, event_type, enabled }))
    .sort((left, right) => `${left.channel}:${left.event_type}`.localeCompare(`${right.channel}:${right.event_type}`)));
}

export function useNotificationPreferences({ token, actorId, accountKey, addNotification }: UseNotificationPreferencesOptions) {
  const [preferences, setPreferences] = useState<NotificationPreference[]>([]);
  const [savedPreferences, setSavedPreferences] = useState<NotificationPreference[]>([]);
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [events, setEvents] = useState<NotificationEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [recovery, setRecovery] = useState<NotificationPreferenceRecovery | null>(null);
  const [recoveryHydratedActorId, setRecoveryHydratedActorId] = useState<number | null>(null);
  const [recoveryStorageAvailable, setRecoveryStorageAvailable] = useState(false);
  const saveLockRef = useRef(false);

  const recoveryStorageReady = Number.isSafeInteger(actorId)
    && actorId > 0
    && recoveryHydratedActorId === actorId
    && recoveryStorageAvailable;

  const applySaveResult = useCallback((
    result: Awaited<ReturnType<typeof saveNotificationPreferences>>,
    marker: PendingNotificationPreferenceRecovery,
  ) => {
    if (result.kind === 'saved') {
      if (!clearNotificationPreferenceRecovery(marker)) {
        setRecovery({
          kind: 'blocked',
          marker,
          message: '服务器已确认通知偏好保存，但本机恢复记录未能清除。设置保持锁定，请只读重新核实。',
        });
        return;
      }
      setPreferences(result.preferences);
      setSavedPreferences(result.preferences);
      setRecovery(null);
      addNotification({
        title: '保存成功',
        message: result.recovered ? '已核实通知偏好已保存' : '通知偏好已更新',
        type: 'success',
      });
      return;
    }
    if (result.kind === 'rejected') {
      if (!clearNotificationPreferenceRecovery(marker)) {
        setRecovery({
          kind: 'blocked',
          marker,
          message: '服务器已拒绝本次通知偏好保存，但本机恢复记录未能清除。设置保持锁定，请重新读取恢复记录。',
        });
        return;
      }
      setRecovery(null);
      addNotification({ title: '保存失败', message: result.message, type: 'error' });
      return;
    }
    if (result.kind === 'conflict') {
      setRecovery({ kind: 'conflict', marker, draft: marker.draft, currentPreferences: result.currentPreferences });
      return;
    }
    setRecovery({ kind: 'unknown', marker, draft: marker.draft, message: result.message });
  }, [addNotification]);

  const fetchNotificationData = useCallback(async () => {
    const currentAuth = useAuthStore.getState();
    const requestActorId = Number(currentAuth.user?.id);
    const requestToken = currentAuth.token;
    const storedRecovery = readNotificationPreferenceRecovery(requestActorId);
    setRecoveryHydratedActorId(requestActorId);
    setRecoveryStorageAvailable(storedRecovery.state === 'none' || storedRecovery.state === 'valid');
    const recoveryMarker = storedRecovery.state === 'valid' ? storedRecovery.recovery : null;
    if (recoveryMarker) {
      setRecovery({
        kind: 'unknown',
        marker: recoveryMarker,
        draft: recoveryMarker.draft,
        message: '发现一项尚未核实的通知偏好保存。系统将只读核实；确认前请勿重复保存。',
      });
    } else if (storedRecovery.state === 'invalid' || storedRecovery.state === 'unavailable') {
      setRecovery({
        kind: 'blocked',
        marker: null,
        message: storedRecovery.state === 'invalid'
          ? '本机通知偏好恢复记录无法安全读取；为避免重复保存，普通保存已暂停。请重新读取恢复记录。'
          : '浏览器暂时无法读取通知偏好恢复记录；为避免重复保存，普通保存已暂停。请检查浏览器存储后重试读取。',
      });
    } else {
      setRecovery(null);
    }
    setLoading(true);
    setLoaded(false);
    setLoadError('');
    if (!requestToken) {
      setLoadError('登录状态已失效，请重新登录后再加载通知偏好。');
      setLoading(false);
      return;
    }

    try {
      const data = await getNotificationSettings(requestToken);
      if (Number(useAuthStore.getState().user?.id) !== requestActorId) return;
      setPreferences(data.preferences);
      setSavedPreferences(data.preferences);
      setChannels(data.channels);
      setEvents(data.events);
      setLoaded(true);
      if (recoveryMarker) {
        const result = await verifyNotificationPreferences(requestToken, recoveryMarker.draft);
        if (Number(useAuthStore.getState().user?.id) !== requestActorId) return;
        applySaveResult(result, recoveryMarker);
      }
    } catch (error) {
      if (Number(useAuthStore.getState().user?.id) !== requestActorId) return;
      emitClientLog({ event: 'settings.notification_preferences_load_failed', level: 'error', fields: { errorClass: safeClientErrorClass(error) } });
      setLoadError(getUserFacingErrorMessage(error, '通知偏好暂时无法加载，请检查连接后重试。'));
    } finally {
      if (Number(useAuthStore.getState().user?.id) === requestActorId) setLoading(false);
    }
  }, [applySaveResult]);

  useEffect(() => {
    void fetchNotificationData();
  }, [accountKey, fetchNotificationData, token]);

  const togglePreference = useCallback((channelId: string, eventId: string) => {
    if (saving || recovery || !recoveryStorageReady) return;
    setPreferences((current) => {
      const existing = current.find((item) => item.channel === channelId && item.event_type === eventId);
      if (!existing) {
        return [...current, { channel: channelId, event_type: eventId, enabled: true }];
      }

      return current.map((item) =>
        item.channel === channelId && item.event_type === eventId
          ? { ...item, enabled: !item.enabled }
          : item,
      );
    });
  }, [recovery, recoveryStorageReady, saving]);

  const save = useCallback(async (confirmOverwrite = false) => {
    const currentConflict = recovery?.kind === 'conflict' ? recovery : null;
    if (!token || !loaded || loading || loadError || saveLockRef.current
      || !recoveryStorageReady
      || (recovery && (!confirmOverwrite || recovery.kind !== 'conflict'))) {
      return;
    }

    const draft: NotificationPreferenceDraft[] = (currentConflict?.draft ?? preferences).map((preference) => ({
      channel: preference.channel,
      event_type: preference.event_type,
      enabled: preference.enabled,
      config: preference.config ?? null,
    }));
    const currentActorId = Number(useAuthStore.getState().user?.id);
    if (!Number.isSafeInteger(currentActorId) || currentActorId <= 0 || currentActorId !== actorId) {
      setRecovery({ kind: 'blocked', marker: currentConflict?.marker ?? null, message: '当前账号无法确认；通知偏好未发送。请重新读取页面后再试。' });
      return;
    }
    let marker: PendingNotificationPreferenceRecovery;
    try {
      marker = currentConflict?.marker ?? {
        version: 1,
        actorId: currentActorId,
        requestId: createNotificationPreferenceRecoveryRequestId(),
        draft,
      };
    } catch (error) {
      addNotification({ title: '设置未发送', message: getUserFacingErrorMessage(error, '通知偏好恢复编号无法创建；设置未发送。'), type: 'error' });
      return;
    }
    if (!persistNotificationPreferenceRecovery(marker)) {
      setRecovery({
        kind: 'blocked',
        marker: currentConflict?.marker ?? null,
        message: '本机恢复信息未能可靠保存；通知偏好未发送。请检查浏览器存储后重新读取恢复记录。',
      });
      return;
    }
    saveLockRef.current = true;
    setSaving(true);
    try {
      const result = await saveNotificationPreferences(token, marker.draft);
      if (Number(useAuthStore.getState().user?.id) !== currentActorId) return;
      applySaveResult(result, marker);
    } catch (error) {
      if (Number(useAuthStore.getState().user?.id) !== currentActorId) return;
      setRecovery({
        kind: 'unknown',
        marker,
        draft: marker.draft,
        message: getUserFacingErrorMessage(error, '通知偏好保存结果尚未核实；当前修改已保留。请只读重新核实，确认前不要重复保存。'),
      });
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [actorId, addNotification, applySaveResult, loadError, loaded, loading, preferences, recovery, recoveryStorageReady, token]);

  const verifyRecovery = useCallback(async () => {
    if (!token || !recovery || recovery.kind === 'blocked' || saveLockRef.current) return;
    const pending = recovery;
    saveLockRef.current = true;
    setSaving(true);
    try {
      const result = await verifyNotificationPreferences(token, pending.draft);
      if (Number(useAuthStore.getState().user?.id) !== pending.marker.actorId) return;
      applySaveResult(result, pending.marker);
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [applySaveResult, recovery, token]);

  const restoreCurrent = useCallback(() => {
    if (recovery?.kind !== 'conflict') return;
    if (!clearNotificationPreferenceRecovery(recovery.marker)) {
      setRecovery({
        kind: 'blocked',
        marker: recovery.marker,
        message: '本机恢复记录未能清除；通知偏好仍保持锁定。请只读重新核实。',
      });
      return;
    }
    setPreferences(recovery.currentPreferences);
    setSavedPreferences(recovery.currentPreferences);
    setRecovery(null);
    addNotification({ title: '已载入服务器设置', message: '页面现在显示服务器当前保存的通知偏好。', type: 'info' });
  }, [addNotification, recovery]);

  const hasUnsavedChanges = loaded
    && notificationPreferenceFingerprint(preferences) !== notificationPreferenceFingerprint(savedPreferences);

  return {
    preferences,
    channels,
    events,
    loading,
    loaded,
    loadError,
    saving,
    recovery,
    recoveryStorageReady,
    saveLockRef,
    hasUnsavedChanges,
    fetchNotificationData,
    togglePreference,
    save,
    verifyRecovery,
    restoreCurrent,
  };
}
