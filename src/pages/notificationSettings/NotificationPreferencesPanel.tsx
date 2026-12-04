import { BellOff, BellRing, Loader2, Save, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type { NotificationChannel, NotificationEvent, NotificationPreference } from '../../api/notificationSettings';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import type { useDesktopNotification } from '../../hooks/useDesktopNotification';
import { isSecureContext } from '../../utils/notification';
import ErrorState from '../../components/common/ErrorState';
import LoadingState from '../../components/common/LoadingState';

type NotificationPanelStyles = Pick<
  ReturnType<typeof useThemeStyles>,
  'textPrimary' | 'textSecondary' | 'textMuted' | 'bgTertiary' | 'border' | 'hoverBg' | 'card' | 'buttonPrimary' | 'buttonSecondary'
>;

type NotificationRecoveryPresentation = {
  kind: 'unknown' | 'conflict' | 'blocked';
  message: string;
} | null;

type NotificationPreferencesPanelProps = {
  styles: NotificationPanelStyles;
  desktopNotify: ReturnType<typeof useDesktopNotification>;
  channels: NotificationChannel[];
  events: NotificationEvent[];
  preferences: NotificationPreference[];
  saving: boolean;
  loading: boolean;
  loaded: boolean;
  loadError: string;
  recovery: NotificationRecoveryPresentation;
  recoveryStorageReady: boolean;
  onSave: () => void;
  onTogglePreference: (channelId: string, eventId: string) => void;
  onRefresh: () => void;
  onVerifyRecovery: () => void;
  onRestoreCurrent: () => void;
  onConfirmRecovery: () => void;
};

export default function NotificationPreferencesPanel({
  styles,
  desktopNotify,
  channels,
  events,
  preferences,
  saving,
  loading,
  loaded,
  loadError,
  recovery,
  recoveryStorageReady,
  onSave,
  onTogglePreference,
  onRefresh,
  onVerifyRecovery,
  onRestoreCurrent,
  onConfirmRecovery,
}: NotificationPreferencesPanelProps) {
  const saveDisabled = saving || loading || !loaded || Boolean(loadError) || !recoveryStorageReady || Boolean(recovery);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>通知偏好</h2>
          <p className={`mt-1 text-sm ${styles.textSecondary}`}>管理消息提醒方式、桌面通知与测试提醒。</p>
        </div>
        <button onClick={onSave} disabled={saveDisabled} className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? '保存中...' : '保存设置'}
        </button>
      </div>

      {recovery ? (
        <div
          role={recovery.kind === 'unknown' || recovery.kind === 'blocked' ? 'alert' : 'status'}
          className={`space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm ${styles.textPrimary}`}
        >
          <p>{recovery.kind === 'conflict'
            ? '服务器当前通知偏好与本页设置不同。为避免覆盖其他设备的更新，系统没有自动重复保存。'
            : recovery.message}</p>
          <div className="flex flex-wrap gap-2">
            {recovery.kind === 'blocked' ? (
              <button type="button" onClick={onRefresh} disabled={saving} className="xmt-btn xmt-btn-secondary">
                {saving ? '正在读取…' : '重新读取恢复记录'}
              </button>
            ) : recovery.kind === 'unknown' ? (
              <button type="button" onClick={onVerifyRecovery} disabled={saving} className="xmt-btn xmt-btn-secondary">
                {saving ? '正在核实…' : '只读重新核实'}
              </button>
            ) : (
              <>
                <button type="button" onClick={onRestoreCurrent} disabled={saving} className="xmt-btn xmt-btn-secondary">
                  载入服务器设置
                </button>
                <button type="button" onClick={onConfirmRecovery} disabled={saving} className="xmt-btn xmt-btn-primary">
                  {saving ? '正在保存…' : '确认覆盖服务器设置'}
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      <div className={`rounded-2xl ${styles.bgTertiary} p-5`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div>
            <h3 className={`font-medium ${styles.textPrimary}`}>桌面通知与提示音</h3>
            <p className={`mt-1 text-sm ${styles.textSecondary}`}>
              当前浏览器环境：
              {typeof window !== 'undefined' && isSecureContext() ? '安全上下文，可申请系统通知权限' : '非安全上下文，桌面通知不可用'}
            </p>
          </div>
          {desktopNotify.supported && desktopNotify.permission !== 'granted' && (
            <button onClick={() => void desktopNotify.requestPermission()} className={`shrink-0 self-start whitespace-nowrap rounded-lg px-3 py-2 text-sm ${styles.buttonSecondary}`}>
              申请权限
            </button>
          )}
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <button onClick={desktopNotify.toggleEnabled} className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left ${styles.border} ${styles.hoverBg}`}>
            {desktopNotify.enabled ? <BellRing className="h-5 w-5 text-studio-success" /> : <BellOff className="h-5 w-5 text-studio-text-muted" />}
            <div>
              <p className={`text-sm font-medium ${styles.textPrimary}`}>桌面通知</p>
              <p className={`text-xs ${styles.textSecondary}`}>{desktopNotify.enabled ? '已开启' : '已关闭'}</p>
            </div>
          </button>
          <button onClick={desktopNotify.toggleSound} className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left ${styles.border} ${styles.hoverBg}`}>
            {desktopNotify.soundEnabled ? <Volume2 className="h-5 w-5 text-studio-primary" /> : <VolumeX className="h-5 w-5 text-studio-text-muted" />}
            <div>
              <p className={`text-sm font-medium ${styles.textPrimary}`}>提示音</p>
              <p className={`text-xs ${styles.textSecondary}`}>{desktopNotify.soundEnabled ? '已开启' : '已关闭'}</p>
            </div>
          </button>
          <button onClick={() => {
            desktopNotify.testSound();
            desktopNotify.notify({ title: '测试通知', body: '这是一条测试通知。' });
          }} className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left ${styles.border} ${styles.hoverBg}`}>
            <Sparkles className="h-5 w-5 text-studio-amber" />
            <div>
              <p className={`text-sm font-medium ${styles.textPrimary}`}>发送测试</p>
              <p className={`text-xs ${styles.textSecondary}`}>检查声音与桌面通知</p>
            </div>
          </button>
        </div>
      </div>

      <div className={`overflow-hidden rounded-2xl ${styles.card}`}>
        {loading ? (
          <LoadingState type="inline" text="正在加载通知偏好…" className="flex h-40 w-full justify-center" />
        ) : loadError ? (
          <ErrorState className="py-2" title="通知偏好未能加载" description={loadError} onRetry={onRefresh} />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-studio-border-soft">
              <thead className={styles.bgTertiary}>
                <tr>
                  <th className={`px-6 py-4 text-left text-xs font-semibold uppercase tracking-wider ${styles.textSecondary}`}>事件</th>
                  {channels.map((channel) => (
                    <th key={channel.id} className={`px-6 py-4 text-left text-xs font-semibold uppercase tracking-wider ${styles.textSecondary}`}>
                      {channel.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-studio-border-soft">
                {events.map((event) => (
                  <tr key={event.id}>
                    <td className="px-6 py-4">
                      <p className={`font-medium ${styles.textPrimary}`}>{event.name}</p>
                      <p className={`mt-1 text-xs ${styles.textSecondary}`}>{event.description}</p>
                    </td>
                    {channels.map((channel) => {
                      const preference = preferences.find((item) => item.channel === channel.id && item.event_type === event.id);
                      const enabled = preference ? preference.enabled : false;
                      return (
                        <td key={`${event.id}-${channel.id}`} className="px-6 py-4">
                          <button
                            type="button"
                            aria-label={`${event.name}，${channel.name}`}
                            aria-pressed={enabled}
                            onClick={() => onTogglePreference(channel.id, event.id)}
                            disabled={saving || Boolean(recovery) || !recoveryStorageReady}
                            className={`xmt-btn whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${enabled ? 'bg-studio-success/10 text-studio-success-contrast' : `${styles.bgTertiary} ${styles.textSecondary}`}`}
                          >
                            {enabled ? '已启用' : '已关闭'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
