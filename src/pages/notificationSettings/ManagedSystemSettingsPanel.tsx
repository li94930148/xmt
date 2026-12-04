import type { ChangeEvent } from 'react';
import { Loader2, Save } from 'lucide-react';
import { BrandLogoPicker } from './BrandLogoPicker';
import type { useThemeStyles } from '../../hooks/useThemeStyles';
import type { ManagedSystemSettings } from '../../lib/systemSettings';

export type ManagedSettingsSection = 'system' | 'branding' | 'login';

type ManagedSettingsPanelStyles = Pick<
  ReturnType<typeof useThemeStyles>,
  'textPrimary' | 'textMuted' | 'textSecondary' | 'input' | 'border' | 'bgTertiary' | 'buttonPrimary'
>;

type ManagedSystemSettingsPanelProps = {
  section: ManagedSettingsSection;
  settings: ManagedSystemSettings;
  styles: ManagedSettingsPanelStyles;
  locked: boolean;
  saving: boolean;
  onSystemChange: (patch: Partial<ManagedSystemSettings['system']>) => void;
  onBrandingChange: (patch: Partial<ManagedSystemSettings['branding']>) => void;
  onLoginChange: (patch: Partial<ManagedSystemSettings['login']>) => void;
  onLogoUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onLogoRemove: () => void;
  onSave: (section: ManagedSettingsSection) => void;
};

function SettingsTextField({
  id,
  name,
  label,
  value,
  disabled,
  className,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  disabled: boolean;
  className: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-theme-text-secondary">{label}</label>
      <input id={id} name={name} type="text" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={`w-full px-4 py-2.5 ${className}`} />
    </div>
  );
}

export default function ManagedSystemSettingsPanel({
  section,
  settings,
  styles,
  locked,
  saving,
  onSystemChange,
  onBrandingChange,
  onLoginChange,
  onLogoUpload,
  onLogoRemove,
  onSave,
}: ManagedSystemSettingsPanelProps) {
  const saveButton = (label: string) => (
    <button onClick={() => onSave(section)} disabled={locked} className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}>
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      {label}
    </button>
  );

  if (section === 'system') {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>系统设置</h2>
            <p className={`mt-1 text-sm ${styles.textMuted}`}>后端统一管理系统名称、标题和系统简介。</p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <SettingsTextField id="settings-system-name" name="system.name" label="系统名称" value={settings.system.name} disabled={locked} className={styles.input} onChange={(value) => onSystemChange({ name: value })} />
          <SettingsTextField id="settings-system-browserTitle" name="system.browserTitle" label="页签标题" value={settings.system.browserTitle} disabled={locked} className={styles.input} onChange={(value) => onSystemChange({ browserTitle: value })} />
        </div>

        <div className="max-w-xl">
          <label htmlFor="system-default-theme" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>默认主题</label>
          <select id="system-default-theme" aria-label="默认主题" value={settings.system.defaultTheme} disabled={locked} onChange={(event) => onSystemChange({ defaultTheme: event.target.value as 'light' | 'dark' })} className={`w-full px-4 py-2.5 ${styles.input}`}>
            <option value="dark">暗色</option>
            <option value="light">亮色</option>
          </select>
          <p className={`mt-2 text-sm ${styles.textMuted}`}>仅在此浏览器尚未保存个人主题时生效；已手动选择的主题不会被覆盖。</p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <SettingsTextField id="settings-system-icon" name="system.icon" label="系统图标（单字或 Emoji）" value={settings.system.icon} disabled={locked} className={styles.input} onChange={(value) => onSystemChange({ icon: value })} />
          <SettingsTextField id="settings-system-description" name="system.description" label="系统简介" value={settings.system.description} disabled={locked} className={styles.input} onChange={(value) => onSystemChange({ description: value })} />
        </div>
        {saveButton('保存系统设置')}
      </div>
    );
  }

  if (section === 'branding') {
    return (
      <div className="space-y-6">
        <div>
          <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>品牌设置</h2>
          <p className={`mt-1 text-sm ${styles.textMuted}`}>统一管理品牌名称、Logo 和展示文案。</p>
          <p className={`mt-1 text-sm ${styles.textMuted}`}>选择或移除只更新本页预览；点击“保存品牌设置”后才会同步应用。</p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <SettingsTextField id="settings-branding-brandName" name="branding.brandName" label="品牌名称" value={settings.branding.brandName} disabled={locked} className={styles.input} onChange={(value) => onBrandingChange({ brandName: value })} />
          <SettingsTextField id="settings-branding-brandDescription" name="branding.brandDescription" label="品牌展示文案" value={settings.branding.brandDescription} disabled={locked} className={styles.input} onChange={(value) => onBrandingChange({ brandDescription: value })} />
        </div>

        <div>
          <label className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>品牌 Logo</label>
          <div className="flex items-center gap-4">
            <div className={`flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed ${settings.branding.logo ? 'border-studio-primary' : `${styles.border} ${styles.bgTertiary}`}`}>
              {settings.branding.logo ? <img src={settings.branding.logo} alt="系统 Logo" className="h-full w-full object-contain" /> : <span className="text-2xl">{settings.system.icon}</span>}
            </div>
            <div className="flex gap-2">
              <BrandLogoPicker disabled={locked} onChange={onLogoUpload} buttonClassName={styles.buttonPrimary} />
              {settings.branding.logo ? (
                <button onClick={onLogoRemove} disabled={locked} className="rounded-lg border border-studio-coral/30 px-4 py-2 text-studio-coral-contrast hover:bg-studio-coral/10">
                  移除 Logo
                </button>
              ) : null}
            </div>
          </div>
        </div>
        {saveButton('保存品牌设置')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>登录页设置</h2>
        <p className={`mt-1 text-sm ${styles.textMuted}`}>统一管理登录页布局、欢迎语和登录说明。</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <label htmlFor="settings-login-layout" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>登录页布局</label>
          <select id="settings-login-layout" name="login.layout" value={settings.login.layout} disabled={locked} onChange={(event) => onLoginChange({ layout: event.target.value as ManagedSystemSettings['login']['layout'] })} className={`w-full px-4 py-2.5 ${styles.input}`}>
            <option value="style1">样式一（暗色经典）</option>
            <option value="style2">样式二（金色聚焦）</option>
            <option value="style3">样式三（双栏对比）</option>
          </select>
        </div>
        <SettingsTextField id="settings-login-welcomeTitle" name="login.welcomeTitle" label="欢迎标题" value={settings.login.welcomeTitle} disabled={locked} className={styles.input} onChange={(value) => onLoginChange({ welcomeTitle: value })} />
      </div>

      <div className="grid gap-6">
        <SettingsTextField id="settings-login-welcomeMessage" name="login.welcomeMessage" label="欢迎说明" value={settings.login.welcomeMessage} disabled={locked} className={styles.input} onChange={(value) => onLoginChange({ welcomeMessage: value })} />
      </div>
      {saveButton('保存登录页设置')}
    </div>
  );
}
