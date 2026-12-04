import { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../api/transport';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';
import { useAuthStore } from '../../store';
import {
  clearDesktopPasswordChangeRecovery,
  createDesktopPasswordChangeRecoveryRequestId,
  persistDesktopPasswordChangeRecovery,
  readDesktopPasswordChangeRecovery,
  type PendingDesktopPasswordChangeRecovery,
} from '../../lib/desktopPasswordChangeRecovery';

type PasswordNotice = { title: string; message: string; type: 'success' | 'error' | 'info' };

type UseDesktopPasswordSettingsOptions = {
  actorId: number;
  token: string | null | undefined;
  forcePasswordChange: boolean;
  addNotification: (notification: PasswordNotice) => void;
  setRecoveryTab: (tab: 'password') => void;
};

const initialOutcomeMessage = '密码修改结果尚未确认。为避免重复提交，当前密码表单已锁定。请退出后尝试使用新密码重新登录；如果新密码无法登录，请使用密码找回或联系管理员。';

export function useDesktopPasswordSettings({ actorId, token, forcePasswordChange, addNotification, setRecoveryTab }: UseDesktopPasswordSettingsOptions) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const outcomeUnknownRef = useRef(false);
  const [outcomeMessage, setOutcomeMessage] = useState(initialOutcomeMessage);
  const [recoveryHydratedActorId, setRecoveryHydratedActorId] = useState<number | null>(null);
  const [recoveryStorageAvailable, setRecoveryStorageAvailable] = useState(false);
  const [recoveryMarker, setRecoveryMarker] = useState<PendingDesktopPasswordChangeRecovery | null>(null);
  const saveLockRef = useRef(false);

  const recoveryReady = Number.isSafeInteger(actorId)
    && actorId > 0
    && recoveryHydratedActorId === actorId
    && recoveryStorageAvailable;

  const refreshRecoveryFromStorage = useCallback(() => {
    const currentActorId = Number(useAuthStore.getState().user?.id);
    const stored = readDesktopPasswordChangeRecovery(currentActorId);
    setRecoveryHydratedActorId(currentActorId);
    setRecoveryStorageAvailable(stored.state === 'none' || stored.state === 'valid');
    if (stored.state === 'valid') {
      setRecoveryMarker(stored.recovery);
      outcomeUnknownRef.current = true;
      setOutcomeUnknown(true);
      setOutcomeMessage('发现一项尚未核实的密码修改。为避免重复提交，密码表单已锁定。请退出后尝试使用新密码重新登录；如果新密码无法登录，请使用密码找回或联系管理员。');
      setRecoveryTab('password');
      return;
    }
    setRecoveryMarker(null);
    if (stored.state === 'none') {
      outcomeUnknownRef.current = false;
      setOutcomeUnknown(false);
      setOutcomeMessage(initialOutcomeMessage);
      return;
    }
    outcomeUnknownRef.current = true;
    setOutcomeUnknown(true);
    setOutcomeMessage(stored.state === 'invalid'
      ? '本机密码修改恢复记录无法安全读取。为避免重复修改，密码表单已锁定；请重新读取恢复记录或退出后尝试使用新密码登录。'
      : '浏览器暂时无法读取密码修改恢复记录。为避免重复修改，密码表单已锁定；请检查浏览器存储后重试读取。');
    setRecoveryTab('password');
  }, [setRecoveryTab]);

  const changePassword = useCallback(async () => {
    if (saveLockRef.current || outcomeUnknownRef.current || !recoveryReady) return;
    if (!oldPassword) {
      addNotification({ title: '修改失败', message: '请输入当前密码', type: 'error' });
      return;
    }
    if (newPassword.length < 6) {
      addNotification({ title: '修改失败', message: '新密码至少需要 6 位', type: 'error' });
      return;
    }
    if (newPassword !== confirmPassword) {
      addNotification({ title: '修改失败', message: '两次输入的新密码不一致', type: 'error' });
      return;
    }

    const currentActorId = Number(useAuthStore.getState().user?.id);
    if (!Number.isSafeInteger(currentActorId) || currentActorId <= 0 || currentActorId !== actorId) {
      addNotification({ title: '修改未发送', message: '当前账号无法确认；密码修改请求未发送，请重新登录后再试。', type: 'error' });
      return;
    }
    let marker: PendingDesktopPasswordChangeRecovery;
    try {
      marker = {
        version: 1,
        actorId: currentActorId,
        requestId: createDesktopPasswordChangeRecoveryRequestId(),
      };
    } catch (error) {
      addNotification({ title: '修改未发送', message: getUserFacingErrorMessage(error, '密码恢复编号无法创建；修改请求未发送。'), type: 'error' });
      return;
    }
    if (!persistDesktopPasswordChangeRecovery(marker)) {
      addNotification({ title: '修改未发送', message: '本机恢复信息未能可靠保存；密码修改请求未发送。请检查浏览器存储后重试。', type: 'error' });
      return;
    }
    setRecoveryMarker(marker);

    saveLockRef.current = true;
    setSaving(true);
    try {
      let response: { status: number; body: unknown; bodyIsJson: boolean };
      try {
        response = await new Promise((resolve, reject) => {
          const request = new XMLHttpRequest();
          request.open('POST', apiUrl('/auth/change-password'));
          request.timeout = 15_000;
          if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
          request.setRequestHeader('Content-Type', 'application/json');
          request.onload = () => {
            let body: unknown = null;
            let bodyIsJson = false;
            try {
              body = JSON.parse(request.responseText);
              bodyIsJson = typeof body === 'object' && body !== null && !Array.isArray(body);
            } catch {
              // A non-JSON response cannot confirm a successful password update.
            }
            resolve({ status: request.status, body, bodyIsJson });
          };
          request.onerror = () => reject(new TypeError('Password change response was not received'));
          request.ontimeout = () => reject(new TypeError('Password change response was not received'));
          request.onabort = () => reject(new TypeError('Password change response was not received'));
          request.send(JSON.stringify({ oldPassword, newPassword }));
        });
      } catch {
        outcomeUnknownRef.current = true;
        setOutcomeUnknown(true);
        setOutcomeMessage(initialOutcomeMessage);
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        addNotification({
          title: '结果尚未确认',
          message: '密码修改请求未收到确认。请不要重复提交；退出后尝试使用新密码重新登录。',
          type: 'error',
        });
        return;
      }

      const body = response.body as { message?: unknown } | null;
      const message = typeof body?.message === 'string' && body.message ? body.message : '密码修改请求未收到确认';
      if (response.status < 200 || response.status >= 300 || !response.bodyIsJson) {
        const definitelyRejected = response.status === 400
          || response.status === 404
          || response.status === 429
          || (response.status === 401 && message === '旧密码错误');
        if (definitelyRejected) {
          if (!clearDesktopPasswordChangeRecovery(marker)) {
            outcomeUnknownRef.current = true;
            setOutcomeUnknown(true);
            setOutcomeMessage('服务器已拒绝本次密码修改，但本机恢复记录未能清除。为避免重复处理，密码表单已锁定；请退出并重新登录后继续。');
            setOldPassword('');
            setNewPassword('');
            setConfirmPassword('');
            addNotification({ title: '状态待处理', message: '密码修改已被服务器拒绝，但本机恢复记录仍在；请退出并重新登录后继续。', type: 'error' });
            return;
          }
          setRecoveryMarker(null);
          addNotification({ title: '修改失败', message, type: 'error' });
          return;
        }

        outcomeUnknownRef.current = true;
        setOutcomeUnknown(true);
        setOutcomeMessage(initialOutcomeMessage);
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        addNotification({
          title: '结果尚未确认',
          message: '密码修改请求未收到确认。请不要重复提交；退出后尝试使用新密码重新登录。',
          type: 'error',
        });
        return;
      }

      if (!clearDesktopPasswordChangeRecovery(marker)) {
        outcomeUnknownRef.current = true;
        setOutcomeUnknown(true);
        setOutcomeMessage('服务器已确认密码修改，但本机恢复记录未能清除。为避免重复处理，密码表单已锁定；请退出并重新登录后继续。');
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        addNotification({ title: '状态待处理', message: '服务器已确认密码修改，但本机恢复记录仍在；请退出并重新登录后继续。', type: 'error' });
        return;
      }

      setRecoveryMarker(null);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const currentAuth = useAuthStore.getState();
      if (forcePasswordChange && currentAuth.user && currentAuth.token) {
        currentAuth.login({ ...currentAuth.user, force_change_password: false }, currentAuth.token);
      }
      addNotification({ title: '修改成功', message: '密码已更新', type: 'success' });
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }, [actorId, addNotification, confirmPassword, forcePasswordChange, newPassword, oldPassword, recoveryReady, token]);

  useEffect(() => {
    refreshRecoveryFromStorage();
  }, [actorId, refreshRecoveryFromStorage]);

  return {
    oldPassword,
    setOldPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    showOldPassword,
    setShowOldPassword,
    showNewPassword,
    setShowNewPassword,
    showConfirmPassword,
    setShowConfirmPassword,
    saving,
    outcomeUnknown,
    outcomeMessage,
    recoveryReady,
    recoveryMarker,
    saveLockRef,
    refreshRecoveryFromStorage,
    changePassword,
  };
}
