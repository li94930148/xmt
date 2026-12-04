import { HardDrive, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import type { BackupFile } from '@shared/types';
import type { useBackupCreateRecovery } from '../../hooks/useBackupCreateRecovery';
import ErrorState from '../../components/common/ErrorState';
import LoadingState from '../../components/common/LoadingState';
import { formatBeijingTime } from '../../lib/utils';
import type { useThemeStyles } from '../../hooks/useThemeStyles';
import type { BackupDeleteRecoveryMarker } from './backupDeleteRecovery';

type BackupPanelStyles = Pick<ReturnType<typeof useThemeStyles>,
  | 'textPrimary'
  | 'textMuted'
  | 'card'
  | 'bgTertiary'
  | 'border'
  | 'buttonPrimary'
  | 'buttonSecondary'
  | 'buttonDanger'
  | 'buttonInfo'
>;

type BackupCreateRecovery = ReturnType<typeof useBackupCreateRecovery>;

type DatabaseBackupPanelProps = {
  styles: BackupPanelStyles;
  backupList: BackupFile[];
  backupLoading: boolean;
  backupError: string;
  backupCreating: boolean;
  backupDeleting: string | null;
  backupDeleteRecovery: BackupDeleteRecoveryMarker | null;
  backupDeleteVerifying: boolean;
  backupFeedback: string;
  backupRecovery: BackupCreateRecovery;
  onRefresh: () => void;
  onCreate: () => void;
  onDownload: (name: string) => void;
  onSelectDelete: (name: string) => void;
  onVerifyDelete: (marker: BackupDeleteRecoveryMarker) => void;
};

export default function DatabaseBackupPanel({
  styles,
  backupList,
  backupLoading,
  backupError,
  backupCreating,
  backupDeleting,
  backupDeleteRecovery,
  backupDeleteVerifying,
  backupFeedback,
  backupRecovery,
  onRefresh,
  onCreate,
  onDownload,
  onSelectDelete,
  onVerifyDelete,
}: DatabaseBackupPanelProps) {
  return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>数据与备份</h2>
            <p className={`mt-1 text-sm ${styles.textMuted}`}>创建、下载和清理系统备份。</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button onClick={onRefresh} disabled={backupLoading || backupCreating || backupRecovery.busy || backupDeleting !== null || backupDeleteVerifying} className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonSecondary} disabled:opacity-60`}>
              <RefreshCw className={`h-4 w-4 ${backupLoading || backupDeleteVerifying ? 'animate-spin' : ''}`} /> {backupDeleteRecovery ? '只读核实删除状态' : '刷新列表'}
            </button>
            <button onClick={onCreate} disabled={backupCreating || backupRecovery.busy || backupRecovery.phase !== 'idle' || backupLoading || backupDeleting !== null || Boolean(backupDeleteRecovery) || backupDeleteVerifying} aria-busy={backupCreating || backupRecovery.busy} className={`flex items-center gap-2 rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}>
              {backupCreating || backupRecovery.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />} {backupCreating || backupRecovery.busy ? '正在处理备份…' : backupRecovery.phase !== 'idle' ? '备份结果待核实' : '创建备份'}
            </button>
          </div>
        </div>

        {backupFeedback ? (
          <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0">{backupFeedback}</p>
            {backupDeleteRecovery ? <button type="button" onClick={() => onVerifyDelete(backupDeleteRecovery)} disabled={backupLoading || backupDeleteVerifying || backupDeleting !== null} className={`shrink-0 rounded-xl px-4 py-2 ${styles.buttonSecondary} disabled:opacity-60`}>{backupDeleteVerifying ? '正在核实…' : '只读核实删除状态'}</button> : null}
          </div>
        ) : null}
        {backupRecovery.message ? (
          <div role={backupRecovery.phase === 'storage_error' ? 'alert' : 'status'} aria-live="polite" className="flex flex-col gap-3 rounded-xl border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0">{backupRecovery.message}</p>
            {backupRecovery.phase === 'not_found' ? (
              <button type="button" onClick={() => void backupRecovery.retry()} disabled={backupRecovery.busy || backupDeleting !== null} className={`rounded-xl px-4 py-2 ${styles.buttonPrimary} disabled:opacity-60`}>使用同一编号明确重试</button>
            ) : backupRecovery.pending ? (
              <button type="button" onClick={() => void backupRecovery.verify()} disabled={backupRecovery.busy || backupDeleting !== null} className={`rounded-xl px-4 py-2 ${styles.buttonSecondary} disabled:opacity-60`}>{backupRecovery.busy ? '正在核实…' : '只读核实备份状态'}</button>
            ) : null}
          </div>
        ) : null}

        <div className={`rounded-2xl ${styles.bgTertiary} p-5`}>
          <div className="grid gap-4 text-sm md:grid-cols-4">
            <div>
              <p className={styles.textMuted}>存储方式</p>
              <p className={styles.textPrimary}>服务器存储</p>
            </div>
            <div>
              <p className={styles.textMuted}>数据范围</p>
              <p className={styles.textPrimary}>应用业务数据</p>
            </div>
            <div>
              <p className={styles.textMuted}>备份策略</p>
              <p className={styles.textPrimary}>手动创建；自动备份以管理员配置为准</p>
            </div>
            <div>
              <p className={styles.textMuted}>当前备份数</p>
              <p className={styles.textPrimary}>{backupLoading || backupError ? '待确认' : backupList.length}</p>
            </div>
          </div>
        </div>

        <div className={`rounded-2xl ${styles.card} p-4`}>
          {backupLoading ? (
            <LoadingState type="inline" text="正在读取备份列表…" className="flex h-24 w-full justify-center" />
          ) : backupError ? (
            <ErrorState title="备份列表未能加载" description={backupError} onRetry={onRefresh} />
          ) : backupList.length === 0 ? (
            <p className={`py-6 text-center text-sm ${styles.textMuted}`}>暂无备份记录。</p>
          ) : (
            <div className="space-y-3">
              {backupList.map((item) => (
                <div key={item.name} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${styles.border}`}>
                  <div className="min-w-0">
                    <p className={`break-all font-mono text-sm ${styles.textPrimary}`}>{item.name}</p>
                    <p className={`mt-1 text-xs ${styles.textMuted}`}>{(item.size / 1024).toFixed(1)} KB · {formatBeijingTime(item.created)}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => onDownload(item.name)} className={`rounded-lg px-3 py-1.5 text-sm ${styles.buttonInfo}`}>下载</button>
                    <button
                      type="button"
                      aria-label={`删除备份 ${item.name}`}
                      onClick={() => onSelectDelete(item.name)}
                      disabled={backupLoading || backupCreating || Boolean(backupRecovery.pending) || backupRecovery.busy || backupDeleting !== null || Boolean(backupDeleteRecovery) || backupDeleteVerifying}
                      className={`rounded-lg px-3 py-1.5 text-sm ${styles.buttonDanger} disabled:opacity-60`}
                    >
                      {backupDeleting === item.name ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
  );
}
