import { Loader2, Save } from 'lucide-react';
import type { useThemeStyles } from '../../hooks/useThemeStyles';

type ProfilePanelStyles = Pick<ReturnType<typeof useThemeStyles>, 'textPrimary' | 'textMuted' | 'textSecondary' | 'input' | 'buttonPrimary'>;

export type ProfileRecoveryPresentation = {
  kind: 'unknown' | 'unchanged' | 'conflict' | 'blocked';
  message: string;
  hasCurrentUser: boolean;
};

type ProfileSettingsPanelProps = {
  styles: ProfilePanelStyles;
  name: string;
  email: string;
  saving: boolean;
  recovery: ProfileRecoveryPresentation | null;
  recoveryNotice: string;
  recoveryStorageReady: boolean;
  actorIdPresent: boolean;
  onNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onVerifyRecovery: () => void;
  onRestoreCurrent: () => void;
  onConfirmRecovery: () => void;
  onSave: () => void;
};

export default function ProfileSettingsPanel({
  styles,
  name,
  email,
  saving,
  recovery,
  recoveryNotice,
  recoveryStorageReady,
  actorIdPresent,
  onNameChange,
  onEmailChange,
  onVerifyRecovery,
  onRestoreCurrent,
  onConfirmRecovery,
  onSave,
}: ProfileSettingsPanelProps) {
  const fieldsDisabled = saving || Boolean(recovery) || !recoveryStorageReady;
  const saveDisabled = fieldsDisabled;

  return (
    <div className="space-y-6">
      <div>
        <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>个人资料</h2>
        <p className={`mt-1 text-sm ${styles.textMuted}`}>更新你的姓名和邮箱信息。</p>
      </div>

      {recovery ? (
        <div
          role={recovery.kind === 'unknown' || recovery.kind === 'blocked' ? 'alert' : 'status'}
          className={`space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm ${styles.textPrimary}`}
        >
          <p>{recovery.message}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onVerifyRecovery} disabled={saving} className="xmt-btn xmt-btn-secondary">
              {saving ? '正在核实…' : recovery.kind === 'blocked' && !recovery.hasCurrentUser ? '重新读取恢复记录' : '只读重新核实'}
            </button>
            {recovery.kind !== 'blocked' && recovery.hasCurrentUser ? (
              <button type="button" onClick={onRestoreCurrent} disabled={saving} className="xmt-btn xmt-btn-secondary">
                载入服务器资料
              </button>
            ) : null}
            {recovery.kind === 'unchanged' || recovery.kind === 'conflict' ? (
              <button type="button" onClick={onConfirmRecovery} disabled={saving} className="xmt-btn xmt-btn-primary">
                {recovery.kind === 'conflict' ? '确认覆盖服务器资料' : '确认重新保存'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {recoveryNotice ? <p role="alert" className={`text-sm ${styles.textPrimary}`}>{recoveryNotice}</p> : null}
      {!recoveryStorageReady && actorIdPresent && !recovery ? (
        <p role="status" className={`text-sm ${styles.textMuted}`}>正在读取本机个人资料恢复记录…</p>
      ) : null}

      <div className="grid gap-5 md:max-w-xl">
        <div>
          <label htmlFor="settings-profile-name" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>姓名</label>
          <input id="settings-profile-name" name="name" autoComplete="name" type="text" value={name} onChange={(event) => onNameChange(event.target.value)} disabled={fieldsDisabled} className={`w-full px-4 py-2.5 ${styles.input}`} />
        </div>
        <div>
          <label htmlFor="settings-profile-email" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>邮箱</label>
          <input id="settings-profile-email" name="email" autoComplete="email" type="email" value={email} onChange={(event) => onEmailChange(event.target.value)} disabled={fieldsDisabled} className={`w-full px-4 py-2.5 ${styles.input}`} />
        </div>
      </div>

      <button onClick={onSave} disabled={saveDisabled} className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {saving ? '保存中...' : recovery ? '结果待核实' : '保存个人资料'}
      </button>
    </div>
  );
}
