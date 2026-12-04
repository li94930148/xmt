import { useCallback, useEffect, useRef, useState } from 'react';
import { getMe, updateMyProfile } from '../../api';
import { AuthRequestError } from '../../api/auth';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import {
  clearDesktopProfileRecovery,
  createDesktopProfileRecoveryRequestId,
  persistDesktopProfileRecovery,
  readDesktopProfileRecovery,
  type DesktopProfileAuthMode,
  type DesktopProfileFields,
  type PendingDesktopProfileRecovery,
} from '../desktopProfileRecovery';

export type ProfileRecovery = {
  kind: 'unknown' | 'unchanged' | 'conflict';
  marker: PendingDesktopProfileRecovery;
  currentUser?: Awaited<ReturnType<typeof getMe>>;
  message: string;
} | {
  kind: 'blocked';
  marker: PendingDesktopProfileRecovery | null;
  message: string;
};

type ProfileNotice = { title: string; message: string; type: 'success' | 'error' | 'info' };
type ProfileUser = { id: string | number; name: string; email?: string | null } | null | undefined;

type UseDesktopProfileSettingsOptions = {
  actorId: number;
  authMode: DesktopProfileAuthMode;
  user: ProfileUser;
  addNotification: (notification: ProfileNotice) => void;
  setRecoveryTab: (tab: 'profile') => void;
};

function normalizeProfileFields(value: DesktopProfileFields): DesktopProfileFields {
  return { name: value.name.trim(), email: value.email.trim() };
}

function sameProfileFields(left: DesktopProfileFields, right: DesktopProfileFields) {
  const normalizedLeft = normalizeProfileFields(left);
  const normalizedRight = normalizeProfileFields(right);
  return normalizedLeft.name === normalizedRight.name && normalizedLeft.email === normalizedRight.email;
}

export function useDesktopProfileSettings({ actorId, authMode, user, addNotification, setRecoveryTab }: UseDesktopProfileSettingsOptions) {
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [saving, setSaving] = useState(false);
  const [recovery, setRecovery] = useState<ProfileRecovery | null>(null);
  const [recoveryHydration, setRecoveryHydration] = useState<{ actorId: number; authMode: DesktopProfileAuthMode } | null>(null);
  const [recoveryStorageAvailable, setRecoveryStorageAvailable] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const saveLockRef = useRef(false);

  const recoveryStorageReady = Number.isSafeInteger(actorId)
    && actorId > 0
    && recoveryHydration?.actorId === actorId
    && recoveryHydration.authMode === authMode
    && recoveryStorageAvailable;

  const saveProfileFromServer = useCallback((profile: Awaited<ReturnType<typeof getMe>>, marker: PendingDesktopProfileRecovery) => {
    const currentAuth = useAuthStore.getState();
    const currentToken = currentAuth.token;
    if (Number(profile.id) !== marker.actorId || Number(currentAuth.user?.id) !== marker.actorId
      || currentAuth.authMode !== marker.authMode || !currentToken) return false;

    if (!clearDesktopProfileRecovery(marker)) {
      currentAuth.login(profile, currentToken);
      setName(profile.name);
      setEmail(profile.email ?? '');
      setRecovery({
        kind: 'blocked',
        marker,
        message: '服务器已确认个人资料已更新，但本机恢复记录未能清除。保存仍保持锁定，请只读重新核实。',
      });
      return false;
    }

    currentAuth.login(profile, currentToken);
    setName(profile.name);
    setEmail(profile.email ?? '');
    setRecovery(null);
    setRecoveryNotice('');
    return true;
  }, []);

  const verifyProfileSnapshot = useCallback(async (marker: PendingDesktopProfileRecovery) => {
    const requestAuth = useAuthStore.getState();
    if (Number(requestAuth.user?.id) !== marker.actorId || requestAuth.authMode !== marker.authMode) return;
    if (!requestAuth.token) {
      setRecovery({
        kind: 'unknown',
        marker,
        message: '当前登录状态无法核实个人资料保存结果。草稿已保留，请重新登录同一账号后只读核实。',
      });
      return;
    }
    try {
      const currentProfile = await getMe(requestAuth.token);
      const currentAuth = useAuthStore.getState();
      if (Number(currentAuth.user?.id) !== marker.actorId || currentAuth.authMode !== marker.authMode) return;
      if (Number(currentProfile.id) !== marker.actorId) {
        setRecovery({
          kind: 'unknown',
          marker,
          message: '个人资料结果尚未核实：当前会话返回了其他账号资料。草稿已保留，请保持页面并只读重核。',
        });
        return;
      }

      const currentFields = normalizeProfileFields({ name: currentProfile.name, email: currentProfile.email ?? '' });
      if (sameProfileFields(currentFields, marker.draft)) {
        if (!saveProfileFromServer(currentProfile, marker)) return;
        addNotification({ title: '保存结果已核实', message: '已核实个人资料已更新。', type: 'success' });
        return;
      }

      const unchanged = sameProfileFields(currentFields, marker.before);
      setRecovery({
        kind: unchanged ? 'unchanged' : 'conflict',
        marker,
        currentUser: currentProfile,
        message: unchanged
          ? '服务器仍是本次编辑前的资料。系统没有自动重发；确认后可明确重新保存。'
          : '服务器资料与本次编辑前及提交内容均不同。为避免覆盖其他修改，普通保存已暂停。',
      });
    } catch {
      const currentAuth = useAuthStore.getState();
      if (Number(currentAuth.user?.id) !== marker.actorId || currentAuth.authMode !== marker.authMode) return;
      setRecovery({
        kind: 'unknown',
        marker,
        message: '个人资料保存结果尚未核实。页面中的修改已保留；请只读重新核实，确认前不要重复保存。',
      });
    }
  }, [addNotification, saveProfileFromServer]);

  const refreshRecoveryFromStorage = useCallback((verify = false) => {
    const currentAuth = useAuthStore.getState();
    const currentActorId = Number(currentAuth.user?.id);
    const stored = readDesktopProfileRecovery(currentActorId);
    setRecoveryHydration({ actorId: currentActorId, authMode: currentAuth.authMode });
    setRecoveryStorageAvailable(stored.state === 'none' || stored.state === 'valid');
    setRecoveryNotice('');

    if (stored.state === 'none') {
      setRecovery(null);
      return;
    }
    if (stored.state === 'invalid' || stored.state === 'unavailable') {
      setRecovery({
        kind: 'blocked',
        marker: null,
        message: stored.state === 'invalid'
          ? '本机个人资料恢复记录无法安全读取；为避免重复保存，资料修改已暂停。请重新读取恢复记录。'
          : '浏览器暂时无法读取个人资料恢复记录；为避免重复保存，资料修改已暂停。请检查浏览器存储后重试。',
      });
      setRecoveryTab('profile');
      return;
    }

    const marker = stored.recovery;
    if (marker.authMode !== currentAuth.authMode || !currentAuth.token) {
      setRecovery({
        kind: 'blocked',
        marker,
        message: marker.authMode !== currentAuth.authMode
          ? '待核实资料记录属于另一种登录方式。请使用原登录方式重新登录后只读核实，资料修改保持锁定。'
          : '当前登录状态无法核实个人资料保存结果。请重新登录同一账号后只读核实，资料修改保持锁定。',
      });
      setName(marker.draft.name);
      setEmail(marker.draft.email);
      setRecoveryTab('profile');
      return;
    }

    setRecovery({
      kind: 'unknown',
      marker,
      message: '发现一项尚未核实的个人资料保存。系统将只读核实；确认前请勿重复保存。',
    });
    setName(marker.draft.name);
    setEmail(marker.draft.email);
    setRecoveryTab('profile');
    if (!verify) return;
    saveLockRef.current = true;
    setSaving(true);
    void verifyProfileSnapshot(marker).finally(() => {
      saveLockRef.current = false;
      setSaving(false);
    });
  }, [setRecoveryTab, verifyProfileSnapshot]);

  const verifyRecovery = useCallback(async () => {
    if (saveLockRef.current) return;
    if (!recovery || !recovery.marker) {
      refreshRecoveryFromStorage(true);
      return;
    }
    const marker = recovery.marker;
    saveLockRef.current = true;
    setSaving(true);
    try {
      await verifyProfileSnapshot(marker);
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [recovery, refreshRecoveryFromStorage, verifyProfileSnapshot]);

  const save = useCallback(async (confirmOverwrite = false) => {
    const currentRecovery = recovery;
    const confirmableRecovery = currentRecovery?.kind === 'unchanged' || currentRecovery?.kind === 'conflict'
      ? currentRecovery
      : null;
    const currentAuth = useAuthStore.getState();
    const currentUser = currentAuth.user;
    const actorToken = currentAuth.token;
    if (!currentUser || !actorToken || !recoveryStorageReady || saveLockRef.current
      || (currentRecovery && (!confirmOverwrite || !confirmableRecovery))) return;
    if (confirmOverwrite && !confirmableRecovery?.currentUser) return;

    const currentActorId = Number(currentUser.id);
    if (!Number.isSafeInteger(currentActorId) || currentActorId <= 0 || currentActorId !== actorId) return;
    const draft = normalizeProfileFields(confirmOverwrite && confirmableRecovery
      ? confirmableRecovery.marker.draft
      : { name, email });
    const before = normalizeProfileFields(confirmOverwrite && confirmableRecovery?.currentUser
      ? { name: confirmableRecovery.currentUser.name, email: confirmableRecovery.currentUser.email ?? '' }
      : { name: currentUser.name, email: currentUser.email ?? '' });
    let marker: PendingDesktopProfileRecovery;
    try {
      marker = {
        version: 1,
        actorId: currentActorId,
        authMode: currentAuth.authMode,
        requestId: createDesktopProfileRecoveryRequestId(),
        before,
        draft,
      };
    } catch (markerError) {
      setRecoveryNotice(getUserFacingErrorMessage(markerError, '本机个人资料恢复编号无法创建；个人资料未发送。'));
      return;
    }

    if (!persistDesktopProfileRecovery(marker, undefined, confirmOverwrite && confirmableRecovery
      ? confirmableRecovery.marker.requestId
      : undefined)) {
      const stored = readDesktopProfileRecovery(currentActorId);
      if (stored.state === 'valid') {
        setRecovery({ kind: 'blocked', marker: stored.recovery, message: '本机个人资料恢复记录与本次修改不一致；为避免重复保存，资料修改已暂停。请只读核实。' });
      } else if (stored.state === 'invalid' || stored.state === 'unavailable') {
        setRecoveryStorageAvailable(false);
        setRecovery({
          kind: 'blocked',
          marker: null,
          message: stored.state === 'invalid'
            ? '本机个人资料恢复记录无法安全读取；个人资料未发送，修改已暂停。请重新读取恢复记录。'
            : '浏览器无法可靠保存个人资料恢复记录；个人资料未发送，请检查浏览器存储后重试。',
        });
      } else {
        setRecoveryNotice('本机恢复记录未能逐项保存并核对；个人资料未发送。请检查浏览器存储后重试。');
      }
      return;
    }

    setRecovery({
      kind: 'unknown',
      marker,
      message: '个人资料正在保存；如果结果不明，系统会先只读核实，核实前不会再次提交。',
    });
    saveLockRef.current = true;
    setSaving(true);
    setRecoveryNotice('');
    try {
      const profile = await updateMyProfile(draft);
      const latestAuth = useAuthStore.getState();
      if (Number(latestAuth.user?.id) !== currentActorId || latestAuth.authMode !== marker.authMode) return;
      if (!saveProfileFromServer(profile, marker)) return;
      addNotification({ title: '保存成功', message: '个人资料已更新', type: 'success' });
    } catch (saveError) {
      const latestAuth = useAuthStore.getState();
      if (Number(latestAuth.user?.id) !== currentActorId || latestAuth.authMode !== marker.authMode) return;
      const status = saveError instanceof AuthRequestError ? saveError.status : null;
      const definitelyRejected = status !== null && status >= 400 && status < 500
        && ![408, 425, 429].includes(status);
      if (definitelyRejected) {
        if (clearDesktopProfileRecovery(marker)) {
          setRecovery(null);
          addNotification({
            title: '保存失败',
            message: getUserFacingErrorMessage(saveError, '个人资料保存失败，请检查后重试。'),
            type: 'error',
          });
        } else {
          setRecovery({
            kind: 'blocked',
            marker,
            message: '服务器已拒绝本次个人资料保存，但本机恢复记录未能清除。资料修改仍保持锁定，请只读重新核实。',
          });
        }
        return;
      }

      setRecovery({
        kind: 'unknown',
        marker,
        message: getUserFacingErrorMessage(saveError, '个人资料保存结果尚未核实；当前修改已保留。请只读重新核实，确认前不要重复保存。'),
      });
      await verifyProfileSnapshot(marker);
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [actorId, addNotification, email, name, recovery, recoveryStorageReady, saveProfileFromServer, verifyProfileSnapshot]);

  const restoreCurrent = useCallback(() => {
    if (!recovery || recovery.kind === 'blocked' || !recovery.currentUser) return;
    if (!saveProfileFromServer(recovery.currentUser, recovery.marker)) return;
    addNotification({ title: '已载入服务器资料', message: '页面现在显示服务器当前保存的姓名和邮箱。', type: 'info' });
  }, [addNotification, recovery, saveProfileFromServer]);

  useEffect(() => {
    if (recovery) return;
    setName(user?.name || '');
    setEmail(user?.email || '');
  }, [recovery, user?.email, user?.name]);

  useEffect(() => {
    refreshRecoveryFromStorage(true);
  }, [actorId, authMode, refreshRecoveryFromStorage]);

  return {
    name,
    email,
    setName,
    setEmail,
    saving,
    hasUnsavedChanges: Boolean(user) && !sameProfileFields(
      { name, email },
      { name: user?.name ?? '', email: user?.email ?? '' },
    ),
    recovery,
    recoveryNotice,
    recoveryStorageReady,
    saveLockRef,
    refreshRecoveryFromStorage,
    verifyRecovery,
    save,
    restoreCurrent,
  };
}
