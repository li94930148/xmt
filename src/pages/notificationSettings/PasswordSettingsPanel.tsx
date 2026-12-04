import { Eye, EyeOff, Loader2, Shield } from 'lucide-react';
import type { useThemeStyles } from '../../hooks/useThemeStyles';

type PasswordPanelStyles = Pick<ReturnType<typeof useThemeStyles>, 'textPrimary' | 'textMuted' | 'textSecondary' | 'input' | 'buttonPrimary'>;

type PasswordSettingsPanelProps = {
  styles: PasswordPanelStyles;
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
  showOldPassword: boolean;
  showNewPassword: boolean;
  showConfirmPassword: boolean;
  saving: boolean;
  outcomeUnknown: boolean;
  recoveryReady: boolean;
  hasRecoveryMarker: boolean;
  outcomeMessage: string;
  onOldPasswordChange: (value: string) => void;
  onNewPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onToggleOldPassword: () => void;
  onToggleNewPassword: () => void;
  onToggleConfirmPassword: () => void;
  onRefreshRecovery: () => void;
  onChangePassword: () => void;
};

export default function PasswordSettingsPanel({
  styles,
  oldPassword,
  newPassword,
  confirmPassword,
  showOldPassword,
  showNewPassword,
  showConfirmPassword,
  saving,
  outcomeUnknown,
  recoveryReady,
  hasRecoveryMarker,
  outcomeMessage,
  onOldPasswordChange,
  onNewPasswordChange,
  onConfirmPasswordChange,
  onToggleOldPassword,
  onToggleNewPassword,
  onToggleConfirmPassword,
  onRefreshRecovery,
  onChangePassword,
}: PasswordSettingsPanelProps) {
  const passwordDisabled = saving || outcomeUnknown || !recoveryReady;

  return (
    <div className="space-y-6">
      <div>
        <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>账号安全</h2>
        <p className={`mt-1 text-sm ${styles.textMuted}`}>建议定期更新密码，并保证至少 6 位。</p>
      </div>

      <div className="grid gap-5 md:max-w-xl">
        <div>
          <label htmlFor="settings-current-password" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>当前密码</label>
          <div className="relative">
            <input id="settings-current-password" type={showOldPassword ? 'text' : 'password'} value={oldPassword} disabled={passwordDisabled} onChange={(event) => onOldPasswordChange(event.target.value)} className={`w-full px-4 py-2.5 pr-12 ${styles.input} disabled:cursor-not-allowed disabled:opacity-60`} />
            <button type="button" aria-controls="settings-current-password" aria-label={showOldPassword ? '隐藏当前密码' : '显示当前密码'} aria-pressed={showOldPassword} onClick={onToggleOldPassword} className={`absolute right-4 top-1/2 -translate-y-1/2 ${styles.textMuted}`}>
              {showOldPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <div>
          <label htmlFor="settings-new-password" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>新密码</label>
          <div className="relative">
            <input id="settings-new-password" type={showNewPassword ? 'text' : 'password'} value={newPassword} disabled={passwordDisabled} onChange={(event) => onNewPasswordChange(event.target.value)} className={`w-full px-4 py-2.5 pr-12 ${styles.input} disabled:cursor-not-allowed disabled:opacity-60`} />
            <button type="button" aria-controls="settings-new-password" aria-label={showNewPassword ? '隐藏新密码' : '显示新密码'} aria-pressed={showNewPassword} onClick={onToggleNewPassword} className={`absolute right-4 top-1/2 -translate-y-1/2 ${styles.textMuted}`}>
              {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <div>
          <label htmlFor="settings-confirm-password" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>确认新密码</label>
          <div className="relative">
            <input id="settings-confirm-password" type={showConfirmPassword ? 'text' : 'password'} value={confirmPassword} disabled={passwordDisabled} onChange={(event) => onConfirmPasswordChange(event.target.value)} className={`w-full px-4 py-2.5 pr-12 ${styles.input} disabled:cursor-not-allowed disabled:opacity-60`} />
            <button type="button" aria-controls="settings-confirm-password" aria-label={showConfirmPassword ? '隐藏确认新密码' : '显示确认新密码'} aria-pressed={showConfirmPassword} onClick={onToggleConfirmPassword} className={`absolute right-4 top-1/2 -translate-y-1/2 ${styles.textMuted}`}>
              {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {outcomeUnknown ? (
        <div data-testid="password-outcome-unknown" role="alert" className="space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast">
          <p>{outcomeMessage}</p>
          {!hasRecoveryMarker ? (
            <button type="button" onClick={onRefreshRecovery} disabled={saving} className="xmt-btn xmt-btn-secondary">
              重新读取恢复记录
            </button>
          ) : null}
        </div>
      ) : null}

      <button
        onClick={onChangePassword}
        disabled={passwordDisabled}
        className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Shield className="h-4 w-4" />}
        {saving ? '提交中...' : outcomeUnknown ? '结果待核实' : '更新密码'}
      </button>
    </div>
  );
}
