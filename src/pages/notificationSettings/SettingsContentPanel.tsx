import { lazy, Suspense, type ChangeEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { useDesktopNotification } from '../../hooks/useDesktopNotification';
import type { useThemeStyles } from '../../hooks/useThemeStyles';
import type { ManagedSystemSettings } from '../../lib/systemSettings';
import ErrorState from '../../components/common/ErrorState';
import GlassPanel from '../../components/studio/GlassPanel';
import type { useDatabaseBackupSettings } from './useDatabaseBackupSettings';
import type { useDesktopPasswordSettings } from './useDesktopPasswordSettings';
import type { useDesktopProfileSettings } from './useDesktopProfileSettings';
import type { useManagedSystemSettings } from './useManagedSystemSettings';
import type { useNotificationPreferences } from './useNotificationPreferences';

const ChangelogPanel = lazy(() => import('./ChangelogPanel'));
const DatabaseBackupPanel = lazy(() => import('./DatabaseBackupPanel'));
const PasswordSettingsPanel = lazy(() => import('./PasswordSettingsPanel'));
const AppearanceSettingsPanel = lazy(() => import('./AppearanceSettingsPanel'));
const ProfileSettingsPanel = lazy(() => import('./ProfileSettingsPanel'));
const NotificationPreferencesPanel = lazy(() => import('./NotificationPreferencesPanel'));
const ManagedSystemSettingsPanel = lazy(() => import('./ManagedSystemSettingsPanel'));
const ConfirmModal = lazy(() => import('../../components/common/ConfirmModal'));

type SettingsContentPanelProps = {
  activeTab: string;
  canManageSystem: boolean;
  canManageDatabase: boolean;
  styles: ReturnType<typeof useThemeStyles>;
  desktopNotify: ReturnType<typeof useDesktopNotification>;
  notifications: ReturnType<typeof useNotificationPreferences>;
  profile: ReturnType<typeof useDesktopProfileSettings>;
  profileActorIdPresent: boolean;
  password: ReturnType<typeof useDesktopPasswordSettings>;
  appearance: {
    theme: 'light' | 'dark';
    fontSize: number;
    setTheme: (theme: 'light' | 'dark') => void;
    setFontSize: (fontSize: number) => void;
    save: () => void;
  };
  system: ReturnType<typeof useManagedSystemSettings>;
  onLogoUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  backup: ReturnType<typeof useDatabaseBackupSettings>;
  savedSettings: ManagedSystemSettings;
  appVersion: string;
  currentUserRole: string;
};

export default function SettingsContentPanel({
  activeTab,
  canManageSystem,
  canManageDatabase,
  styles,
  desktopNotify,
  notifications,
  profile,
  profileActorIdPresent,
  password,
  appearance,
  system,
  onLogoUpload,
  backup,
  savedSettings,
  appVersion,
  currentUserRole,
}: SettingsContentPanelProps) {
  const systemSettingsLocked = system.saving || Boolean(system.recovery) || !system.recoveryStorageReady;
  const managedSettingsSection = activeTab === 'system' || activeTab === 'branding' || activeTab === 'login' ? activeTab : null;

  return (
    <GlassPanel className="min-w-0 flex-1 overflow-visible p-4 sm:p-6">
      {system.recovery && ['system', 'branding', 'login'].includes(activeTab) ? (
        <div
          role={system.recovery.kind === 'unknown' || system.recovery.kind === 'blocked' ? 'alert' : 'status'}
          className={`mb-5 space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm ${styles.textPrimary}`}
        >
          <p>
            {system.recovery.kind === 'unknown'
              ? system.recovery.message
              : system.recovery.kind === 'blocked'
                ? system.recovery.message
                : '服务器当前系统设置与本次提交内容不同。为避免自动覆盖，普通保存已暂停。'}
          </p>
          <div className="flex flex-wrap gap-2">
            {system.recovery.kind === 'blocked' ? (
              <button type="button" onClick={system.refreshRecoveryFromStorage} disabled={system.saving} className="xmt-btn xmt-btn-secondary">
                重新读取恢复记录
              </button>
            ) : (
              <button type="button" onClick={() => void system.verifyRecovery()} disabled={system.saving} className="xmt-btn xmt-btn-secondary">
                {system.saving ? '正在核实…' : '只读重新核实'}
              </button>
            )}
            {system.recovery.kind === 'conflict' ? (
              <>
                <button type="button" onClick={system.restoreCurrent} disabled={system.saving} className="xmt-btn xmt-btn-secondary">
                  载入服务器设置
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const recovery = system.recovery;
                    if (recovery?.kind === 'conflict') {
                      void system.saveSection(recovery.patch, recovery.successMessage, true);
                    }
                  }}
                  disabled={system.saving}
                  className="xmt-btn xmt-btn-primary"
                >
                  {system.saving ? '正在保存…' : '确认覆盖服务器设置'}
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {canManageSystem && ['system', 'branding', 'login'].includes(activeTab) && !system.loaded && (
        system.error ? (
          <ErrorState title="系统配置未能加载" description={system.error} onRetry={() => void system.fetchSettings()} />
        ) : (
          <div className="flex min-h-40 items-center justify-center gap-2 text-studio-text-secondary" role="status">
            <Loader2 className="h-5 w-5 animate-spin" />正在读取系统配置
          </div>
        )
      )}
      {activeTab === 'notifications' ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载通知偏好设置…</div>}>
          <NotificationPreferencesPanel
            styles={styles}
            desktopNotify={desktopNotify}
            channels={notifications.channels}
            events={notifications.events}
            preferences={notifications.preferences}
            saving={notifications.saving}
            loading={notifications.loading}
            loaded={notifications.loaded}
            loadError={notifications.loadError}
            recovery={notifications.recovery ? {
              kind: notifications.recovery.kind,
              message: 'message' in notifications.recovery ? notifications.recovery.message : '',
            } : null}
            recoveryStorageReady={notifications.recoveryStorageReady}
            onSave={() => void notifications.save()}
            onTogglePreference={notifications.togglePreference}
            onRefresh={() => void notifications.fetchNotificationData()}
            onVerifyRecovery={() => void notifications.verifyRecovery()}
            onRestoreCurrent={notifications.restoreCurrent}
            onConfirmRecovery={() => void notifications.save(true)}
          />
        </Suspense>
      ) : null}

      {activeTab === 'profile' ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载个人资料设置…</div>}>
          <ProfileSettingsPanel
            styles={styles}
            name={profile.name}
            email={profile.email}
            saving={profile.saving}
            recovery={profile.recovery ? {
              kind: profile.recovery.kind,
              message: profile.recovery.message,
              hasCurrentUser: 'currentUser' in profile.recovery && Boolean(profile.recovery.currentUser),
            } : null}
            recoveryNotice={profile.recoveryNotice}
            recoveryStorageReady={profile.recoveryStorageReady}
            actorIdPresent={profileActorIdPresent}
            onNameChange={profile.setName}
            onEmailChange={profile.setEmail}
            onVerifyRecovery={() => void profile.verifyRecovery()}
            onRestoreCurrent={profile.restoreCurrent}
            onConfirmRecovery={() => void profile.save(true)}
            onSave={() => void profile.save()}
          />
        </Suspense>
      ) : null}

      {activeTab === 'password' ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载账号安全设置…</div>}>
          <PasswordSettingsPanel
            styles={styles}
            oldPassword={password.oldPassword}
            newPassword={password.newPassword}
            confirmPassword={password.confirmPassword}
            showOldPassword={password.showOldPassword}
            showNewPassword={password.showNewPassword}
            showConfirmPassword={password.showConfirmPassword}
            saving={password.saving}
            outcomeUnknown={password.outcomeUnknown}
            recoveryReady={password.recoveryReady}
            hasRecoveryMarker={Boolean(password.recoveryMarker)}
            outcomeMessage={password.outcomeMessage}
            onOldPasswordChange={password.setOldPassword}
            onNewPasswordChange={password.setNewPassword}
            onConfirmPasswordChange={password.setConfirmPassword}
            onToggleOldPassword={() => password.setShowOldPassword((value) => !value)}
            onToggleNewPassword={() => password.setShowNewPassword((value) => !value)}
            onToggleConfirmPassword={() => password.setShowConfirmPassword((value) => !value)}
            onRefreshRecovery={password.refreshRecoveryFromStorage}
            onChangePassword={() => void password.changePassword()}
          />
        </Suspense>
      ) : null}

      {activeTab === 'appearance' ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载外观设置…</div>}>
          <AppearanceSettingsPanel
            styles={styles}
            theme={appearance.theme}
            fontSize={appearance.fontSize}
            onThemeChange={appearance.setTheme}
            onFontSizeChange={appearance.setFontSize}
            onSave={appearance.save}
          />
        </Suspense>
      ) : null}

      {managedSettingsSection && canManageSystem && system.loaded ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载系统管理设置…</div>}>
          <ManagedSystemSettingsPanel
            section={managedSettingsSection}
            settings={system.settings}
            styles={styles}
            locked={systemSettingsLocked}
            saving={system.saving}
            onSystemChange={(patch) => system.setSettings((current) => ({ ...current, system: { ...current.system, ...patch } }))}
            onBrandingChange={(patch) => system.setSettings((current) => ({ ...current, branding: { ...current.branding, ...patch } }))}
            onLoginChange={(patch) => system.setSettings((current) => ({ ...current, login: { ...current.login, ...patch } }))}
            onLogoUpload={onLogoUpload}
            onLogoRemove={() => system.setSettings((current) => ({ ...current, branding: { ...current.branding, logo: '' } }))}
            onSave={(section) => {
              if (section === 'system') void system.saveSection({ system: system.settings.system }, '系统设置已更新');
              if (section === 'branding') void system.saveSection({ branding: system.settings.branding }, '品牌设置已更新');
              if (section === 'login') void system.saveSection({ login: system.settings.login }, '登录页设置已更新');
            }}
          />
        </Suspense>
      ) : null}

      {activeTab === 'database' && canManageDatabase ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载备份管理…</div>}>
          <DatabaseBackupPanel
            styles={styles}
            backupList={backup.items}
            backupLoading={backup.loading}
            backupError={backup.error}
            backupCreating={backup.creating}
            backupDeleting={backup.deleting}
            backupDeleteRecovery={backup.deleteRecovery}
            backupDeleteVerifying={backup.deleteVerifying}
            backupFeedback={backup.feedback}
            backupRecovery={backup.createRecovery}
            onRefresh={() => void backup.refresh()}
            onCreate={() => void backup.create()}
            onDownload={(name) => void backup.download(name)}
            onSelectDelete={backup.setDeleteCandidate}
            onVerifyDelete={(marker) => void backup.verifyDelete(marker)}
          />
        </Suspense>
      ) : null}

      {backup.deleteCandidate !== null ? (
        <Suspense fallback={null}>
          <ConfirmModal
            open
            title="确认删除备份？"
            description={<>此操作会永久删除备份文件 <span className="font-medium text-studio-text-primary">{backup.deleteCandidate}</span>，且无法恢复。</>}
            confirmText="删除备份"
            variant="danger"
            loading={backup.deleting !== null}
            onConfirm={() => {
              if (backup.deleteCandidate) void backup.remove(backup.deleteCandidate);
            }}
            onCancel={() => {
              if (!backup.deleting) backup.setDeleteCandidate(null);
            }}
          />
        </Suspense>
      ) : null}

      {activeTab === 'changelog' ? (
        <Suspense fallback={<div role="status" className={`py-6 text-sm ${styles.textMuted}`}>正在加载版本更新…</div>}>
          <ChangelogPanel styles={styles} appVersion={appVersion} />
        </Suspense>
      ) : null}

      {activeTab === 'about' && (
        <div className="space-y-6">
          <div>
            <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>关于系统</h2>
            <p data-testid="about-description" className={`mt-1 text-sm ${styles.textSecondary}`}>{savedSettings.system.description}</p>
          </div>

          <div className="flex items-center gap-4">
            <div data-testid="about-brand-mark" className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-studio-primary-button text-3xl text-white">
              {savedSettings.branding.logo ? <img src={savedSettings.branding.logo} alt="Logo" className="h-full w-full object-contain" /> : savedSettings.system.icon}
            </div>
            <div>
              <h3 className={`text-xl font-bold ${styles.textPrimary}`}>{savedSettings.system.name}</h3>
              <p className={`text-sm ${styles.textSecondary}`}>版本 v{appVersion}</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {[
              { label: '品牌名称', value: savedSettings.branding.brandName },
              { label: '当前用户角色', value: currentUserRole },
            ].map((item) => (
              <div key={item.label} className={`flex items-center justify-between rounded-xl p-4 ${styles.bgTertiary}`}>
                <span className={`text-sm ${styles.textSecondary}`}>{item.label}</span>
                <span className={`text-sm font-medium ${styles.textPrimary}`}>{item.value}</span>
              </div>
            ))}
          </div>

          <div className={`rounded-2xl ${styles.bgTertiary} p-5`}>
            <h3 className={`mb-3 font-medium ${styles.textPrimary}`}>内容协作流程</h3>
            <p className={`mb-3 text-sm ${styles.textSecondary}`}>{savedSettings.branding.brandDescription}</p>
            <div className="grid gap-2 md:grid-cols-3">
              {['选题策划', '内容创作', '拍摄制作', '审核发布', '数据复盘', '资料积累'].map((item) => (
                <div key={item} className={`flex items-center gap-2 text-sm ${styles.textSecondary}`}>
                  <div className="h-1.5 w-1.5 rounded-full bg-studio-success" />
                  {item}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </GlassPanel>
  );
}
