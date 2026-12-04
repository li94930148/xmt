import { lazy, Suspense } from 'react';
import { Moon, Save, Sun } from 'lucide-react';
import type { useThemeStyles } from '../../hooks/useThemeStyles';

const ReactBitsAppearancePanel = lazy(() => import('@/features/reactbits-appearance/ReactBitsAppearancePanel').then(({ ReactBitsAppearancePanel: panel }) => ({ default: panel })));

type AppearancePanelStyles = Pick<ReturnType<typeof useThemeStyles>, 'textPrimary' | 'textMuted' | 'textSecondary' | 'input' | 'border' | 'buttonPrimary'>;

type AppearanceSettingsPanelProps = {
  styles: AppearancePanelStyles;
  theme: 'light' | 'dark';
  fontSize: number;
  onThemeChange: (theme: 'light' | 'dark') => void;
  onFontSizeChange: (fontSize: number) => void;
  onSave: () => void;
};

export default function AppearanceSettingsPanel({
  styles,
  theme,
  fontSize,
  onThemeChange,
  onFontSizeChange,
  onSave,
}: AppearanceSettingsPanelProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>外观与动效</h2>
        <p className={`mt-1 text-sm ${styles.textMuted}`}>这些设置仅保存在当前浏览器，不会影响其他管理员设备。</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <label htmlFor="appearance-theme" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>主题</label>
          <select id="appearance-theme" aria-label="主题" value={theme} onChange={(event) => onThemeChange(event.target.value as 'light' | 'dark')} className={`w-full px-4 py-2.5 ${styles.input}`}>
            <option value="dark">深色模式</option>
            <option value="light">浅色模式</option>
          </select>
        </div>
        <div>
          <label htmlFor="interface-font-size" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>界面字号</label>
          <select id="interface-font-size" value={fontSize} onChange={(event) => onFontSizeChange(parseInt(event.target.value, 10))} className={`w-full px-4 py-2.5 ${styles.input}`}>
            {[14, 16, 18, 20, 22, 24].map((size) => (
              <option key={size} value={size}>{size}px</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <button
          type="button"
          aria-pressed={theme === 'light'}
          onClick={() => onThemeChange('light')}
          className={`xmt-btn xmt-btn-secondary w-full justify-start gap-3 rounded-xl px-4 py-3 text-left ${theme === 'light' ? 'border-studio-primary bg-studio-primary/10 ring-2 ring-studio-primary/20' : styles.border}`}
        >
          <Sun className="h-5 w-5 text-studio-amber" />
          <div className="text-left">
            <p className={`text-sm font-medium ${styles.textPrimary}`}>浅色模式</p>
            <p className={`text-xs ${styles.textMuted}`}>适合明亮办公环境</p>
          </div>
        </button>
        <button
          type="button"
          aria-pressed={theme === 'dark'}
          onClick={() => onThemeChange('dark')}
          className={`xmt-btn xmt-btn-secondary w-full justify-start gap-3 rounded-xl px-4 py-3 text-left ${theme === 'dark' ? 'border-studio-primary bg-studio-primary/10 ring-2 ring-studio-primary/20' : styles.border}`}
        >
          <Moon className="h-5 w-5 text-studio-primary" />
          <div className="text-left">
            <p className={`text-sm font-medium ${styles.textPrimary}`}>深色模式</p>
            <p className={`text-xs ${styles.textMuted}`}>适合长时间创作</p>
          </div>
        </button>
      </div>

      <Suspense fallback={<p role="status" className={`text-sm ${styles.textMuted}`}>正在加载外观与动效设置…</p>}>
        <ReactBitsAppearancePanel />
      </Suspense>

      <button onClick={onSave} className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonPrimary}`}>
        <Save className="h-4 w-4" /> 保存个人偏好
      </button>
    </div>
  );
}
