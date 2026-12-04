import { ActionButton } from '../studio';
import { retroStatusLabels } from './retroLabels';
import type { PendingRetroTransitionRecovery, RetroTransitionOperation } from './retroTransitionRecovery';
import type { RetrospectiveStatus } from '../../api/retrospectives';

export type RetroTransitionRecoveryNoticeState = {
  marker: PendingRetroTransitionRecovery | null;
  operation: RetroTransitionOperation | null;
  retroId: number;
  originalStatus?: RetrospectiveStatus;
  targetStatus?: RetrospectiveStatus;
  state: 'needs_check' | 'posting' | 'checking' | 'unchanged' | 'unknown' | 'changed' | 'storage_error';
  observedStatus?: RetrospectiveStatus;
  error?: string;
};

export type RetroActionCreateRecoveryState =
  | 'needs_check'
  | 'posting'
  | 'checking'
  | 'not_found'
  | 'unknown'
  | 'forbidden'
  | 'created'
  | 'deleted'
  | 'storage_error'
  | null;

type RetroTransitionRecoveryNoticeProps = {
  recovery: RetroTransitionRecoveryNoticeState | null;
  currentRetroId: number;
  busy: boolean;
  onRereadStorage: () => void;
  onRetry: (operation: RetroTransitionOperation) => void;
  onVerify: () => void;
};

export function RetroTransitionRecoveryNotice({
  recovery,
  currentRetroId,
  busy,
  onRereadStorage,
  onRetry,
  onVerify,
}: RetroTransitionRecoveryNoticeProps) {
  if (!recovery || recovery.retroId !== currentRetroId) return null;

  const { operation, state } = recovery;
  const operationLabel = operation === 'publish' ? '发布' : '归档';
  const title = state === 'checking'
    ? '正在只读核实复盘状态'
    : state === 'posting'
      ? '正在提交复盘操作'
      : state === 'needs_check'
        ? '正在恢复上次复盘操作'
        : state === 'storage_error'
          ? '本机复盘核验记录无法读取'
          : state === 'unchanged'
            ? `${operationLabel}结果已确认未完成`
            : state === 'changed'
              ? '复盘状态已被其他操作改变'
              : '复盘操作结果暂未确认';
  const description = state === 'checking'
    ? '不会再次提交发布或归档请求。'
    : state === 'posting'
      ? '若提交结果不明，将先只读核实，不会自动重复提交。'
      : state === 'needs_check'
        ? '正在只读读取服务器状态，不会自动重复提交。'
        : state === 'storage_error'
          ? recovery.error || '本机核验记录不可用，发布和归档暂时锁定。'
          : state === 'unchanged'
            ? `只读回读确认仍为${retroStatusLabels[recovery.originalStatus || 'draft']}。如需重试，请重新确认。`
            : state === 'changed'
              ? `只读回读确认当前为${recovery.observedStatus ? retroStatusLabels[recovery.observedStatus] : '其他状态'}。请核对当前状态后再操作。`
              : `尚未读取到可信的当前状态${recovery.error ? `：${recovery.error}` : ''}。为避免重复操作，发布和归档暂时锁定。`;

  return (
    <div
      role={state === 'checking' ? 'status' : 'alert'}
      className="flex flex-col gap-3 rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-primary sm:flex-row sm:items-center sm:justify-between"
      data-testid="retro-transition-recovery"
    >
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-1 text-studio-text-secondary">{description}</p>
      </div>
      {state === 'storage_error' ? (
        <ActionButton onClick={onRereadStorage} disabled={busy}>重新读取本机记录</ActionButton>
      ) : null}
      {state === 'unchanged' && operation ? (
        <ActionButton variant="primary" onClick={() => onRetry(operation)}>
          重新确认{operationLabel}
        </ActionButton>
      ) : null}
      {(state === 'unknown' || state === 'changed') && operation ? (
        <ActionButton onClick={onVerify} disabled={busy}>只读重新核实状态</ActionButton>
      ) : null}
    </div>
  );
}

type RetroActionCreateRecoveryNoticeProps = {
  state: RetroActionCreateRecoveryState;
  pending: boolean;
  busy: boolean;
  onRetry: () => void;
  onVerify: () => void;
  onRefresh: () => void;
};

export function RetroActionCreateRecoveryNotice({
  state,
  pending,
  busy,
  onRetry,
  onVerify,
  onRefresh,
}: RetroActionCreateRecoveryNoticeProps) {
  if (!state) return null;

  const title = state === 'not_found'
    ? '尚未查到这次行动项创建记录'
    : state === 'created'
      ? '已确认创建，详情尚未刷新'
      : state === 'deleted'
        ? '这次请求对应的行动项已不存在'
        : state === 'forbidden'
          ? '当前登录状态或权限无法核实创建结果'
          : state === 'storage_error'
            ? '本地恢复标记无法读取或清除'
            : state === 'checking' || state === 'needs_check'
              ? '正在只读核实行动项创建结果'
              : state === 'posting'
                ? '正在提交行动项'
                : '行动项创建结果暂时无法核实';
  const description = state === 'not_found'
    ? '表单保持锁定。确认原内容无误后，才可使用同一请求编号显式重试。'
    : state === 'created'
      ? '不会重复提交；可重试只读刷新行动项列表。'
      : state === 'deleted'
        ? '不会自动重建已删除的行动项，请先核对复盘记录。'
        : state === 'forbidden'
          ? '恢复标记与原内容仍保留；权限恢复后再重新核实。'
          : state === 'storage_error'
            ? '为避免重复创建，当前不允许新增行动项。请勿清除浏览器会话数据后重试。'
            : '在确认结果前，行动项新增入口保持锁定，不会自动重发写入请求。';

  return (
    <div role="alert" className="rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-primary">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-studio-text-secondary">{description}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {pending && state === 'not_found' ? (
          <ActionButton variant="primary" onClick={onRetry} disabled={busy}>使用原请求编号重试</ActionButton>
        ) : null}
        {pending && ['unknown', 'forbidden'].includes(state) ? (
          <ActionButton onClick={onVerify} disabled={busy}>重新核实结果</ActionButton>
        ) : null}
        {pending && state === 'created' ? (
          <ActionButton onClick={onRefresh} disabled={busy}>只读刷新行动项</ActionButton>
        ) : null}
      </div>
    </div>
  );
}

type RetroSnapshotRecoveryNoticeProps = {
  state: 'posting' | 'needs_check' | 'checking' | 'unknown' | 'storage_error' | null;
  message?: string;
  canVerify: boolean;
  onVerify: () => void;
};

export function RetroSnapshotRecoveryNotice({ state, message, canVerify, onVerify }: RetroSnapshotRecoveryNoticeProps) {
  if (!state) return null;

  return (
    <div
      role={state === 'unknown' || state === 'storage_error' ? 'alert' : 'status'}
      aria-live="polite"
      aria-atomic="true"
      className="flex flex-col gap-3 rounded-panel border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between"
    >
      <p>{message || (state === 'posting'
        ? '正在生成指标快照；若结果不明，将先只读核实，不会自动重复生成。'
        : '正在只读核实上次指标快照生成结果；不会自动重复生成。')}</p>
      {canVerify ? <ActionButton onClick={onVerify}>只读核实快照状态</ActionButton> : null}
    </div>
  );
}
