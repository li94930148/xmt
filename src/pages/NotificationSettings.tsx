import { ChangeEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore, useAppStore } from '../store';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { usePermission } from '../hooks/usePermission';
import { getRoleDisplayName } from '../lib/roles';
import { useDesktopNotification } from '../hooks/useDesktopNotification';
import { useManagedSystemSettings } from './notificationSettings/useManagedSystemSettings';
import { useDesktopProfileSettings } from './notificationSettings/useDesktopProfileSettings';
import { useDesktopPasswordSettings } from './notificationSettings/useDesktopPasswordSettings';
import { useDatabaseBackupSettings } from './notificationSettings/useDatabaseBackupSettings';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import PageShell from '../components/studio/PageShell';
import PageHeader from '../components/studio/PageHeader';
import GlassPanel from '../components/studio/GlassPanel';
import SettingsContentPanel from './notificationSettings/SettingsContentPanel';
import { useNotificationPreferences } from './notificationSettings/useNotificationPreferences';
import {
  Bell,
  ChevronRight,
  Database,
  History,
  Info,
  Lock,
  Monitor,
  Palette,
  Sparkles,
  Tag,
  User,
} from 'lucide-react';

declare const __APP_VERSION__: string;

const ConfirmModal = lazy(() => import('../components/common/ConfirmModal'));

const tabMeta = {
  notifications: { label: '通知偏好', icon: Bell },
  profile: { label: '个人资料', icon: User },
  password: { label: '账号安全', icon: Lock },
  appearance: { label: '外观与动效', icon: Palette },
  system: { label: '系统设置', icon: Monitor },
  branding: { label: '品牌设置', icon: Tag },
  login: { label: '登录页设置', icon: Sparkles },
  database: { label: '数据与备份', icon: Database },
  changelog: { label: '版本更新', icon: History },
  about: { label: '关于系统', icon: Info },
} as const;

type TabKey = keyof typeof tabMeta;
export { BrandLogoPicker } from './notificationSettings/BrandLogoPicker';

export default function NotificationSettings() {
  const styles = useThemeStyles();
  const authStore = useAuthStore();
  const appStore = useAppStore();
  const addNotification = useAppStore((state) => state.addNotification);
  const desktopNotify = useDesktopNotification();
  const token = authStore.token;
  const { hasPermission } = usePermission();
  const canManageDatabase = hasPermission('system:backup');
  const canManageSystem = hasPermission('system:settings');
  const notificationPreferenceActorId = Number(authStore.user?.id);
  const notificationPreferences = useNotificationPreferences({
    token,
    actorId: notificationPreferenceActorId,
    accountKey: authStore.user?.id,
    addNotification,
  });
  const {
    saving: notifySaving,
    recovery: notifyRecovery,
    saveLockRef: notifySaveLockRef,
    hasUnsavedChanges: notificationsDirty,
  } = notificationPreferences;
  const passwordRecoveryActorId = Number(authStore.user?.id);
  const systemSettingsActorId = Number(authStore.user?.id);
  const profileRecoveryActorId = Number(authStore.user?.id);
  const setGlobalSystemSettings = useAppStore((state) => state.setSystemSettings);

  const [requestedTab, setActiveTab] = useState<TabKey>(() => {
    if (sessionStorage.getItem('xmt_show_changelog') === 'true') {
      sessionStorage.removeItem('xmt_show_changelog');
      return 'changelog';
    }
    return authStore.user?.force_change_password ? 'password' : 'notifications';
  });

  const managedSystemSettings = useManagedSystemSettings({
    actorId: systemSettingsActorId,
    canManage: canManageSystem,
    addNotification,
    setGlobalSettings: setGlobalSystemSettings,
    setRecoveryTab: setActiveTab,
  });
  const profileSettings = useDesktopProfileSettings({
    actorId: profileRecoveryActorId,
    authMode: authStore.authMode,
    user: authStore.user,
    addNotification,
    setRecoveryTab: setActiveTab,
  });
  const passwordSettings = useDesktopPasswordSettings({
    actorId: passwordRecoveryActorId,
    token,
    forcePasswordChange: Boolean(authStore.user?.force_change_password),
    addNotification,
    setRecoveryTab: setActiveTab,
  });
  const {
    saving: pwdSaving,
    outcomeUnknown: passwordOutcomeUnknown,
    saveLockRef: passwordSaveLockRef,
  } = passwordSettings;
  const {
    saving: profileSaving,
    hasUnsavedChanges: profileDirty,
    recovery: profileRecovery,
    saveLockRef: profileSaveLockRef,
  } = profileSettings;
  const {
    settings: systemSettings,
    setSettings: setSystemSettings,
    loaded: systemSettingsLoaded,
    saving: systemSettingsSaving,
    recovery: systemSettingsRecovery,
    saveLockRef: systemSettingsSaveLockRef,
  } = managedSystemSettings;

  const [pendingLeaveAttempt, setPendingLeaveAttempt] = useState<Pick<RouteNavigationAttempt, 'proceed' | 'stay'> | null>(null);
  const [navigationGuardNotice, setNavigationGuardNotice] = useState('');
  const logoReaderRef = useRef<FileReader | null>(null);

  const [fontSize, setFontSize] = useState(appStore.fontSize);
  const [appearanceTheme, setAppearanceTheme] = useState<'light' | 'dark'>(appStore.theme);

  const tabGroups = useMemo(() => {
    const management: TabKey[] = [];
    if (canManageSystem) {
      management.push('system', 'branding', 'login');
    }
    if (canManageDatabase) {
      management.push('database');
    }
    return [
      { label: '我的设置', tabs: ['notifications', 'profile', 'password', 'appearance'] as TabKey[] },
      ...(management.length ? [{ label: '系统管理', tabs: management }] : []),
      { label: '产品信息', tabs: ['changelog', 'about'] as TabKey[] },
    ];
  }, [canManageDatabase, canManageSystem]);
  const activeTab = tabGroups.some((group) => group.tabs.includes(requestedTab)) ? requestedTab : 'notifications';
  const savedSettings = appStore.systemSettings;
  const backupSettings = useDatabaseBackupSettings({
    actorId: Number(authStore.user?.id),
    canManage: canManageDatabase,
    active: activeTab === 'database',
    addNotification,
    setRecoveryTab: setActiveTab,
  });
  const {
    creating: backupCreating,
    deleting: backupDeleting,
    deleteRecovery: backupDeleteRecovery,
    deleteVerifying: backupDeleteVerifying,
    createRecovery: backupRecovery,
    mutationLockRef: backupMutationLockRef,
    deleteVerificationLocksRef: backupDeleteVerificationLocksRef,
  } = backupSettings;

  useEffect(() => () => logoReaderRef.current?.abort(), []);

  useEffect(() => {
    setAppearanceTheme(appStore.theme);
    setFontSize(appStore.fontSize);
  }, [appStore.fontSize, appStore.theme]);

  function handleLogoUpload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = event.target.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      appStore.addNotification({ title: '选择失败', message: '请选择图片文件', type: 'error' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      appStore.addNotification({ title: '选择失败', message: '图片大小不能超过 2MB', type: 'error' });
      return;
    }

    logoReaderRef.current?.abort();
    const reader = new FileReader();
    logoReaderRef.current = reader;
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const image = new Image();
      image.onload = () => {
        if (logoReaderRef.current !== reader) return;
        logoReaderRef.current = null;
        setSystemSettings((current) => ({
          ...current,
          branding: { ...current.branding, logo: dataUrl },
        }));
        appStore.addNotification({ title: 'Logo 已选择', message: '当前仅更新本页预览；点击“保存品牌设置”后才会应用。', type: 'success' });
      };
      image.onerror = () => {
        if (logoReaderRef.current !== reader) return;
        logoReaderRef.current = null;
        appStore.addNotification({ title: '读取图片失败', message: '文件内容无法解码为图片，请换一张图片重试。', type: 'error' });
      };
      image.src = dataUrl;
    };
    reader.onerror = () => {
      if (logoReaderRef.current !== reader) return;
      logoReaderRef.current = null;
      appStore.addNotification({ title: '读取图片失败', message: '无法读取所选文件，请重试。', type: 'error' });
    };
    reader.onabort = () => {
      if (logoReaderRef.current === reader) logoReaderRef.current = null;
    };
    reader.readAsDataURL(file);
  }

  function handleSaveAppearance() {
    const fontSizePersisted = appStore.setFontSize(fontSize);
    const themePersisted = appStore.setTheme(appearanceTheme);
    if (fontSizePersisted && themePersisted) {
      appStore.addNotification({
        title: '保存成功',
        message: `个人偏好已更新，当前字号 ${fontSize}px`,
        type: 'success',
      });
      return;
    }

    const failedPreferences = [
      !fontSizePersisted ? `字号 ${fontSize}px` : '',
      !themePersisted ? '主题' : '',
    ].filter(Boolean);
    appStore.addNotification({
      title: '偏好未完整保存',
      message: `本页已应用字号 ${fontSize}px 和${appearanceTheme === 'dark' ? '深色' : '浅色'}主题，但${failedPreferences.join('、')}未能保存到本机；刷新后可能恢复先前设置。请检查浏览器存储权限后重试。`,
      type: 'warning',
    });
  }

  const systemSettingsDirty = canManageSystem && systemSettingsLoaded
    && JSON.stringify(systemSettings) !== JSON.stringify(savedSettings);
  const hasUnsavedSettings = notificationsDirty || profileDirty || systemSettingsDirty;
  const hasRecoveryToConfirm = Boolean(
    notifyRecovery || profileRecovery || passwordOutcomeUnknown || systemSettingsRecovery
      || backupRecovery.pending || backupDeleteRecovery,
  );
  const hasSettingsWriteInFlight = notifySaving || profileSaving || pwdSaving || systemSettingsSaving
    || backupCreating || backupRecovery.busy || backupDeleting !== null || backupDeleteVerifying
    || notifySaveLockRef.current || profileSaveLockRef.current || passwordSaveLockRef.current
    || systemSettingsSaveLockRef.current || backupMutationLockRef.current
    || backupDeleteVerificationLocksRef.current.size > 0;
  const shouldGuardSettingsNavigation = hasUnsavedSettings || hasRecoveryToConfirm || hasSettingsWriteInFlight;
  const handleSettingsNavigationAttempt = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    if (notifySaveLockRef.current || profileSaveLockRef.current || passwordSaveLockRef.current
      || systemSettingsSaveLockRef.current || backupMutationLockRef.current
      || backupDeleteVerificationLocksRef.current.size > 0 || notifySaving || profileSaving
      || pwdSaving || systemSettingsSaving || backupCreating || backupRecovery.busy
      || backupDeleting !== null || backupDeleteVerifying) {
      setNavigationGuardNotice('设置仍在保存或核实，请等待完成后再离开。');
      stay();
      return;
    }
    if (hasUnsavedSettings || hasRecoveryToConfirm) {
      setNavigationGuardNotice('');
      setPendingLeaveAttempt({ proceed, stay });
      return;
    }
    proceed();
  }, [backupCreating, backupDeleteVerifying, backupDeleting, backupRecovery.busy, hasRecoveryToConfirm, hasUnsavedSettings, notifySaveLockRef, notifySaving, profileSaveLockRef, profileSaving, pwdSaving, passwordSaveLockRef, systemSettingsSaveLockRef, systemSettingsSaving, backupMutationLockRef, backupDeleteVerificationLocksRef]);
  useRouteNavigationGuard(shouldGuardSettingsNavigation, handleSettingsNavigationAttempt);

  useEffect(() => {
    if (!shouldGuardSettingsNavigation) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [shouldGuardSettingsNavigation]);

  return (
    <PageShell>
      <PageHeader
        title="设置中心"
        description={canManageSystem || canManageDatabase
          ? '个人偏好在“我的设置”中调整，团队共用配置在“系统管理”中维护。'
          : '管理你的资料、账号安全、外观与通知偏好。'}
      />
      {navigationGuardNotice ? (
        <div role="alert" className={`rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm ${styles.textPrimary}`}>
          {navigationGuardNotice}
        </div>
      ) : null}

      <div className="flex flex-col gap-6 lg:flex-row">
        <GlassPanel className="w-full flex-shrink-0 self-start p-2 lg:w-56">
          <nav aria-label="设置分类" className="space-y-3">
            {tabGroups.map((group) => (
              <section key={group.label} aria-label={group.label}>
                <h2 className="px-3 pb-1 pt-2 text-xs font-semibold text-studio-text-secondary">{group.label}</h2>
                <div className="grid grid-cols-2 gap-1 lg:grid-cols-1">
                  {group.tabs.map((key) => {
                    const meta = tabMeta[key];
                    const Icon = meta.icon;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={activeTab === key}
                        onClick={() => setActiveTab(key)}
                        className={`xmt-btn xmt-btn-ghost min-w-0 w-full justify-start gap-2 px-3 text-sm ${
                          activeTab === key ? 'bg-studio-surface-soft text-studio-text-primary' : styles.textSecondary
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 text-left">{meta.label}</span>
                        <ChevronRight className={`ml-auto h-3 w-3 shrink-0 ${activeTab === key ? 'text-studio-primary' : styles.textMuted}`} />
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </nav>
        </GlassPanel>

        <SettingsContentPanel
          activeTab={activeTab}
          canManageSystem={canManageSystem}
          canManageDatabase={canManageDatabase}
          styles={styles}
          desktopNotify={desktopNotify}
          notifications={notificationPreferences}
          profile={profileSettings}
          profileActorIdPresent={Number.isSafeInteger(profileRecoveryActorId) && profileRecoveryActorId > 0}
          password={passwordSettings}
          appearance={{
            theme: appearanceTheme,
            fontSize,
            setTheme: setAppearanceTheme,
            setFontSize,
            save: handleSaveAppearance,
          }}
          system={managedSystemSettings}
          onLogoUpload={handleLogoUpload}
          backup={backupSettings}
          savedSettings={savedSettings}
          appVersion={__APP_VERSION__}
          currentUserRole={getRoleDisplayName(authStore.user?.role)}
        />
      </div>
      {pendingLeaveAttempt ? (
        <Suspense fallback={null}>
          <ConfirmModal
            open
            title="设置尚有未完成事项"
            description="离开后，未保存的设置草稿和仅保存在本页的核实状态会丢失；已写入本机的恢复记录仍可在重新打开设置时继续核实。不会自动重复提交。"
            confirmText="离开并放弃本页更改"
            cancelText="继续留在设置"
            variant="warning"
            onCancel={() => {
              pendingLeaveAttempt.stay();
              setPendingLeaveAttempt(null);
            }}
            onConfirm={() => {
              const attempt = pendingLeaveAttempt;
              setPendingLeaveAttempt(null);
              setNavigationGuardNotice('');
              attempt.proceed();
            }}
          />
        </Suspense>
      ) : null}
    </PageShell>
  );
}
