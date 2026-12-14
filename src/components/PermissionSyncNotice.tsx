import { useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';

export default function PermissionSyncNotice() {
  const { error, refreshPermissions } = usePermission();
  const [retrying, setRetrying] = useState(false);

  if (!error) return null;

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await refreshPermissions();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-surface-glass p-4 text-studio-text-primary shadow-card sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-studio-amber" aria-hidden="true" />
        <p className="text-sm leading-6">
          当前账号权限信息暂时无法读取，相关入口和操作已暂停。网络恢复后会自动重试；你也可以立即重试。
        </p>
      </div>
      <button type="button" className="xmt-btn xmt-btn-secondary shrink-0" onClick={() => void retry()} disabled={retrying}>
        <RefreshCw className={`h-4 w-4 ${retrying ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
        {retrying ? '正在重试' : '重试权限读取'}
      </button>
    </div>
  );
}
