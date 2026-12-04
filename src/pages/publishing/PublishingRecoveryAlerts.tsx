import { RefreshCw } from 'lucide-react';
import ActionButton from '../../components/studio/ActionButton';
import type {
  PendingPublishingCreateVerification,
  PendingPublishingDeleteVerification,
  PendingPublishingDouyinLinkVerification,
  PendingPublishingUpdateVerification,
} from './recovery';

type PublishingRecoveryAlertsProps = {
  authUserId: number | undefined;
  listError: string | null;
  loading: boolean;
  page: number;
  fetchData: (requestedPage?: number) => Promise<boolean>;
  pendingCreateVerification: PendingPublishingCreateVerification | null;
  savingPublishing: boolean;
  createVerificationLoading: boolean;
  submitPendingPublishingCreate: (pending: PendingPublishingCreateVerification) => Promise<void>;
  verifyPendingPublishingCreate: (pending: PendingPublishingCreateVerification) => Promise<void>;
  pendingUpdateVerification: PendingPublishingUpdateVerification | null;
  verifyPendingPublishingUpdate: (pending: PendingPublishingUpdateVerification) => Promise<void>;
  deleteRecoveryReadError: string | null;
  rereadDeleteRecovery: () => void;
  pendingDeleteVerification: PendingPublishingDeleteVerification | null;
  deleteVerificationLoading: boolean;
  verifyDeleteStatus: (pending: PendingPublishingDeleteVerification) => Promise<void>;
  pendingDouyinLinkVerification: PendingPublishingDouyinLinkVerification | null;
  douyinLinkVerificationLoading: boolean;
  verifyPendingDouyinLink: (pending: PendingPublishingDouyinLinkVerification) => Promise<void>;
  deleteVerificationNotice: string | null;
  updateVerificationNotice: string | null;
};

export default function PublishingRecoveryAlerts({
  authUserId,
  listError,
  loading,
  page,
  fetchData,
  pendingCreateVerification,
  savingPublishing,
  createVerificationLoading,
  submitPendingPublishingCreate,
  verifyPendingPublishingCreate,
  pendingUpdateVerification,
  verifyPendingPublishingUpdate,
  deleteRecoveryReadError,
  rereadDeleteRecovery,
  pendingDeleteVerification,
  deleteVerificationLoading,
  verifyDeleteStatus,
  pendingDouyinLinkVerification,
  douyinLinkVerificationLoading,
  verifyPendingDouyinLink,
  deleteVerificationNotice,
  updateVerificationNotice,
}: PublishingRecoveryAlertsProps) {
  return (
    <>
      {listError ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-coral/30 bg-studio-coral/10 px-4 py-3 text-sm text-studio-coral-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">发布列表未能刷新：{listError}</p>
          <ActionButton type="button" className="self-start sm:self-auto" onClick={() => void fetchData(page)} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? '正在重新加载' : '重新加载列表'}
          </ActionButton>
        </div>
      ) : null}

      {pendingCreateVerification && pendingCreateVerification.userId === authUserId ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">
            {pendingCreateVerification.status === 'ready'
              ? '服务器暂未找到这条发布记录。原表单与请求编号已保留；只能使用同一编号安全重试，不能另建新请求。'
              : pendingCreateVerification.readError || '发布记录创建结果正在核实；核实完成前，当前发布页面的写入操作已暂停。'}
          </p>
          <ActionButton
            type="button"
            className="self-start sm:self-auto"
            disabled={savingPublishing || createVerificationLoading || pendingCreateVerification.status === 'checking'}
            onClick={() => pendingCreateVerification.status === 'ready'
              ? void submitPendingPublishingCreate(pendingCreateVerification)
              : void verifyPendingPublishingCreate(pendingCreateVerification)}
          >
            <RefreshCw className={`h-4 w-4 ${savingPublishing || createVerificationLoading ? 'animate-spin' : ''}`} />
            {savingPublishing || createVerificationLoading
              ? '正在处理…'
              : pendingCreateVerification.status === 'ready' ? '安全重试同一请求' : '只读核实创建状态'}
          </ActionButton>
        </div>
      ) : null}

      {pendingUpdateVerification && pendingUpdateVerification.userId === authUserId ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">
            {pendingUpdateVerification.readError || `发布记录「${pendingUpdateVerification.title}」更新结果尚未确认；核实期间，当前发布页面的写入操作已暂停。`}
          </p>
          <ActionButton type="button" className="self-start sm:self-auto" disabled={pendingUpdateVerification.status === 'checking'} onClick={() => void verifyPendingPublishingUpdate(pendingUpdateVerification)}>
            <RefreshCw className={`h-4 w-4 ${pendingUpdateVerification.status === 'checking' ? 'animate-spin' : ''}`} />
            {pendingUpdateVerification.status === 'checking' ? '正在核实…' : '只读核实更新状态'}
          </ActionButton>
        </div>
      ) : null}

      {deleteRecoveryReadError ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">{deleteRecoveryReadError}</p>
          <ActionButton type="button" className="self-start sm:self-auto" onClick={rereadDeleteRecovery}>
            <RefreshCw className="h-4 w-4" />
            重试读取恢复信息
          </ActionButton>
        </div>
      ) : null}

      {pendingDeleteVerification ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">
            {pendingDeleteVerification.readError || `发布记录「${pendingDeleteVerification.title}」删除结果尚未确认；核实完成前，当前发布页面的写入操作已暂停。`}
          </p>
          <ActionButton type="button" className="self-start sm:self-auto" disabled={deleteVerificationLoading} onClick={() => void verifyDeleteStatus(pendingDeleteVerification)}>
            <RefreshCw className={`h-4 w-4 ${deleteVerificationLoading ? 'animate-spin' : ''}`} />
            {deleteVerificationLoading ? '正在核实…' : '只读核实删除状态'}
          </ActionButton>
        </div>
      ) : null}

      {pendingDouyinLinkVerification && pendingDouyinLinkVerification.userId === authUserId ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">
            {pendingDouyinLinkVerification.readError
              || `发布记录「${pendingDouyinLinkVerification.title}」的抖音关联结果尚未确认；核实前，当前发布页面的写入操作已暂停。`}
          </p>
          <ActionButton
            type="button"
            className="self-start sm:self-auto"
            disabled={douyinLinkVerificationLoading || pendingDouyinLinkVerification.status === 'checking'}
            onClick={() => void verifyPendingDouyinLink(pendingDouyinLinkVerification)}
          >
            <RefreshCw className={`h-4 w-4 ${douyinLinkVerificationLoading || pendingDouyinLinkVerification.status === 'checking' ? 'animate-spin' : ''}`} />
            {douyinLinkVerificationLoading || pendingDouyinLinkVerification.status === 'checking' ? '正在核实…' : '只读核实关联状态'}
          </ActionButton>
        </div>
      ) : null}

      {deleteVerificationNotice ? (
        <div role="status" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-3 text-sm text-studio-text-secondary sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">{deleteVerificationNotice}</p>
        </div>
      ) : null}

      {updateVerificationNotice ? (
        <div role="status" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-3 text-sm text-studio-text-secondary sm:flex-row sm:items-center sm:justify-between">
          <p className="w-full min-w-0 sm:flex-1">{updateVerificationNotice}</p>
          <ActionButton type="button" className="self-start sm:self-auto" onClick={() => void fetchData(page)} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? '正在重新加载' : '重新加载列表'}
          </ActionButton>
        </div>
      ) : null}
    </>
  );
}
