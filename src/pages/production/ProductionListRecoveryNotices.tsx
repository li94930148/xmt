import { ActionButton } from '@/components/studio';
import type {
  PendingProductionCreateVerification,
  PendingProductionUpdateVerification,
} from './productionListRecovery';

type Props = {
  authUserId: number | undefined;
  pendingCreateVerification: PendingProductionCreateVerification | null;
  pendingUpdateVerification: PendingProductionUpdateVerification | null;
  savingRecord: boolean;
  createVerificationLoading: boolean;
  updateVerificationLocked: boolean;
  updateVerificationNotice: string | null;
  onSubmitPendingCreate: (pending: PendingProductionCreateVerification) => void | Promise<void>;
  onVerifyPendingCreate: (pending: PendingProductionCreateVerification) => void | Promise<void>;
  onVerifyPendingUpdate: (pending: PendingProductionUpdateVerification) => void | Promise<void>;
  onResolveChangedUpdate: (keepDraft: boolean) => void;
  onAcknowledgeMissingUpdate: () => void;
};

export default function ProductionListRecoveryNotices({
  authUserId,
  pendingCreateVerification,
  pendingUpdateVerification,
  savingRecord,
  createVerificationLoading,
  updateVerificationLocked,
  updateVerificationNotice,
  onSubmitPendingCreate,
  onVerifyPendingCreate,
  onVerifyPendingUpdate,
  onResolveChangedUpdate,
  onAcknowledgeMissingUpdate,
}: Props) {
  return (
    <>
      {pendingCreateVerification && pendingCreateVerification.userId === authUserId ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0">
            {pendingCreateVerification.status === 'ready'
              ? `服务器暂未找到「${pendingCreateVerification.topicTitle}」的创作记录。原表单与请求编号已保留；只能使用同一编号安全重试，不能另建新请求。`
              : pendingCreateVerification.readError || `「${pendingCreateVerification.topicTitle}」的创建结果正在核实；核实完成前，创作列表的其它写入操作已暂停。`}
          </p>
          <ActionButton
            type="button"
            variant="secondary"
            className="self-start sm:self-auto"
            disabled={savingRecord || createVerificationLoading || pendingCreateVerification.status === 'checking'}
            onClick={() => pendingCreateVerification.status === 'ready'
              ? void onSubmitPendingCreate(pendingCreateVerification)
              : void onVerifyPendingCreate(pendingCreateVerification)}
          >
            {savingRecord || createVerificationLoading
              ? '正在处理…'
              : pendingCreateVerification.status === 'ready' ? '使用原请求安全重试' : '只读核实创建状态'}
          </ActionButton>
        </div>
      ) : null}

      {pendingUpdateVerification && pendingUpdateVerification.userId === authUserId ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast">
          <p className="min-w-0">
            {pendingUpdateVerification.readError || (pendingUpdateVerification.status === 'saving'
              ? `正在保存创作记录「${pendingUpdateVerification.topicTitle}」；请等待结果。`
              : pendingUpdateVerification.status === 'checking'
                ? `正在只读核实创作记录「${pendingUpdateVerification.topicTitle}」的更新结果。`
                : `创作记录「${pendingUpdateVerification.topicTitle}」更新结果尚未确认；核实期间，创作列表的写入操作已暂停。`)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              type="button"
              variant="secondary"
              disabled={savingRecord || updateVerificationLocked || pendingUpdateVerification.status === 'saving' || pendingUpdateVerification.status === 'checking'}
              onClick={() => void onVerifyPendingUpdate(pendingUpdateVerification)}
            >
              {pendingUpdateVerification.status === 'saving' || pendingUpdateVerification.status === 'checking' ? '正在核实…' : '只读核实更新状态'}
            </ActionButton>
            {pendingUpdateVerification.status === 'changed' && pendingUpdateVerification.observedRecord ? (
              <>
                <ActionButton type="button" variant="secondary" onClick={() => onResolveChangedUpdate(false)}>
                  按服务器最新记录重新编辑
                </ActionButton>
                <ActionButton type="button" variant="primary" onClick={() => onResolveChangedUpdate(true)}>
                  保留草稿并基于最新记录继续
                </ActionButton>
              </>
            ) : null}
            {pendingUpdateVerification.status === 'missing' ? (
              <ActionButton type="button" variant="secondary" onClick={onAcknowledgeMissingUpdate}>
                确认记录已不存在并解除限制
              </ActionButton>
            ) : null}
          </div>
        </div>
      ) : null}

      {updateVerificationNotice ? (
        <div role="status" className="rounded-xl border border-studio-border-soft bg-studio-surface-soft px-4 py-3 text-sm text-studio-text-secondary">
          {updateVerificationNotice}
        </div>
      ) : null}
    </>
  );
}
