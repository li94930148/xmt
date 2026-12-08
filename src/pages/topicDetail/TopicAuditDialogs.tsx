import { lazy, Suspense, useId, type Dispatch, type RefObject, type SetStateAction, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle, XCircle } from 'lucide-react';
import ActionButton from '../../components/studio/ActionButton';
import LoadingState from '../../components/common/LoadingState';
import type { useThemeStyles } from '../../hooks/useThemeStyles';
import type { AssignableTopicUser } from '../../api/topics';
import type { TopicAuditRecovery } from '../topicAuditRecovery';

const ConfirmModal = lazy(() => import('../../components/common/ConfirmModal'));

type AuditData = { status: 'approved' | 'rejected'; comment: string; assignee_id: number };
type AuditRecoveryOutcome = 'unknown' | 'retryable' | 'changed' | 'applied' | 'invalid' | null;

type TopicAuditDialogsProps = {
  showAuditModal: boolean;
  auditOverlayRef: RefObject<HTMLDivElement>;
  auditSubmitting: boolean;
  verifyingAudit: boolean;
  auditNeedsVerification: boolean;
  auditVerificationNotice: string;
  verifyAuditStatus: () => void;
  auditData: AuditData;
  setAuditData: Dispatch<SetStateAction<AuditData>>;
  auditFieldsDisabled: boolean;
  auditSubmitDisabled: boolean;
  userDirectoryLoadState: 'loading' | 'ready' | 'error';
  users: AssignableTopicUser[];
  userDirectoryFeedback: ReactNode;
  styles: ReturnType<typeof useThemeStyles>;
  closeAuditModal: () => void;
  handleAudit: () => void;
  pendingTopicAuditRecovery: TopicAuditRecovery | null;
  auditRecoveryOutcome: AuditRecoveryOutcome;
  showAuditRetryConfirm: boolean;
  setShowAuditRetryConfirm: Dispatch<SetStateAction<boolean>>;
  canAudit: boolean;
  confirmAuditRetry: () => void;
};

export default function TopicAuditDialogs({
  showAuditModal,
  auditOverlayRef,
  auditSubmitting,
  verifyingAudit,
  auditNeedsVerification,
  auditVerificationNotice,
  verifyAuditStatus,
  auditData,
  setAuditData,
  auditFieldsDisabled,
  auditSubmitDisabled,
  userDirectoryLoadState,
  users,
  userDirectoryFeedback,
  styles,
  closeAuditModal,
  handleAudit,
  pendingTopicAuditRecovery,
  auditRecoveryOutcome,
  showAuditRetryConfirm,
  setShowAuditRetryConfirm,
  canAudit,
  confirmAuditRetry,
}: TopicAuditDialogsProps) {
  const auditDialogTitleId = useId();

  return (
    <>
      {showAuditModal && createPortal((
        <div
          ref={auditOverlayRef}
          className="fixed inset-0 z-modal flex items-center justify-center overflow-y-auto bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={auditDialogTitleId}
          aria-busy={auditSubmitting || verifyingAudit}
          tabIndex={-1}
        >
          <div className={`${styles.bgSecondary} rounded-xl p-6 w-full max-w-lg mx-4 ${styles.border}`}>
            <h2 id={auditDialogTitleId} className={`text-xl font-bold ${styles.textPrimary} mb-6`}>审核选题</h2>
            {auditVerificationNotice ? <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 px-4 py-3 text-sm leading-6 text-studio-amber-contrast">
              <span>{verifyingAudit ? '正在只读核实审核状态…' : auditVerificationNotice}</span>
              {auditNeedsVerification ? <ActionButton type="button" variant="secondary" disabled={verifyingAudit} onClick={verifyAuditStatus}>{verifyingAudit ? '核实中…' : '只读核实状态'}</ActionButton> : null}
            </div> : null}

            <div className="space-y-4">
              <div>
                <p id="topic-audit-result-label" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>审核结果</p>
                <div role="group" aria-labelledby="topic-audit-result-label" className="flex gap-4">
                  <button
                    type="button"
                    aria-pressed={auditData.status === 'approved'}
                    disabled={auditFieldsDisabled}
                    onClick={() => setAuditData({ ...auditData, status: 'approved' })}
                    className={`flex-1 py-3 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2 disabled:cursor-wait disabled:opacity-60 ${
                      auditData.status === 'approved'
                        ? 'border border-studio-success/30 bg-studio-success-soft text-studio-success-contrast'
                        : `${styles.bgTertiary} ${styles.textPrimary} ${styles.hoverBg}`
                    }`}
                  >
                    <CheckCircle className="w-5 h-5" />
                    审核通过
                  </button>
                  <button
                    type="button"
                    aria-pressed={auditData.status === 'rejected'}
                    disabled={auditFieldsDisabled}
                    onClick={() => setAuditData({ ...auditData, status: 'rejected' })}
                    className={`flex-1 py-3 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2 disabled:cursor-wait disabled:opacity-60 ${
                      auditData.status === 'rejected'
                        ? 'border border-studio-coral/30 bg-studio-coral-soft text-studio-coral-contrast'
                        : `${styles.bgTertiary} ${styles.textPrimary} ${styles.hoverBg}`
                    }`}
                  >
                    <XCircle className="w-5 h-5" />
                    驳回修改
                  </button>
                </div>
              </div>

              {auditData.status === 'approved' && (
                <div>
                  <label htmlFor="topic-audit-assignee" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>指派负责人</label>
                  <select
                    id="topic-audit-assignee"
                    name="topic-audit-assignee"
                    value={auditData.assignee_id}
                    disabled={auditFieldsDisabled || userDirectoryLoadState === 'loading' || (userDirectoryLoadState === 'error' && users.length === 0)}
                    onChange={(e) => setAuditData({ ...auditData, assignee_id: parseInt(e.target.value) })}
                    className={`w-full px-4 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary`}
                  >
                    <option value={0}>请选择负责人</option>
                    {users.filter(u => u.enabled && u.role !== 'admin').map(user => (
                      <option key={user.id} value={user.id}>{user.name}</option>
                    ))}
                  </select>
                  {userDirectoryFeedback}
                </div>
              )}

              <div>
                <label htmlFor="topic-audit-comment" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>审核意见</label>
                <textarea
                  id="topic-audit-comment"
                  name="topic-audit-comment"
                  value={auditData.comment}
                  disabled={auditFieldsDisabled}
                  onChange={(e) => setAuditData({ ...auditData, comment: e.target.value })}
                  rows={3}
                  className={`w-full px-4 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary resize-none ${styles.textPlaceholder}`}
                  placeholder="请输入审核意见..."
                />
              </div>

              <div className="flex gap-3 mt-6">
                <button
                  type="button"
                  disabled={auditSubmitting || auditNeedsVerification || verifyingAudit}
                  onClick={closeAuditModal}
                  className={`flex-1 px-4 py-2 ${styles.bgTertiary} ${styles.hoverBg} ${styles.textPrimary} rounded-lg transition-colors disabled:cursor-wait disabled:opacity-60`}
                >
                  {verifyingAudit ? '正在核实…' : auditSubmitting ? '审核处理中…' : '取消'}
                </button>
                <button
                  type="button"
                  disabled={auditSubmitDisabled}
                  aria-busy={auditSubmitting || verifyingAudit}
                  onClick={handleAudit}
                  className={`flex-1 px-4 py-2 rounded-lg transition-colors disabled:cursor-wait disabled:opacity-60 ${
                    auditData.status === 'approved'
                      ? 'border border-studio-success/30 bg-studio-success-soft text-studio-success-contrast hover:bg-studio-success-soft'
                      : 'border border-studio-coral/30 bg-studio-coral-soft text-studio-coral-contrast hover:bg-studio-coral-soft'
                  }`}
                >
                  {auditSubmitting ? '正在提交审核…' : pendingTopicAuditRecovery?.kind === 'write' && auditRecoveryOutcome === 'retryable'
                    ? '确认再次提交审核'
                    : auditData.status === 'approved' ? '通过审核' : '驳回选题'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ), document.body)}

      {showAuditRetryConfirm ? (
        <Suspense fallback={<LoadingState type="inline" text="正在打开确认窗口…" className="sr-only" />}>
          <ConfirmModal
            open={showAuditRetryConfirm}
            title="确认再次提交审核"
            description={(
              <div className="space-y-2">
                <p>服务端仍处于待审核状态，审核历史也未变化。系统会再次提交此前保存的原审核结果、负责人和审核意见。</p>
                <p>本次操作：{pendingTopicAuditRecovery?.kind === 'write' && pendingTopicAuditRecovery.target === 'approved' ? '审核通过' : '驳回选题'}</p>
                {pendingTopicAuditRecovery?.kind === 'write' && pendingTopicAuditRecovery.comment ? <p>原审核意见：{pendingTopicAuditRecovery.comment}</p> : null}
              </div>
            )}
            confirmText="确认再次提交"
            cancelText="返回核实"
            variant="warning"
            loading={auditSubmitting}
            confirmDisabled={!canAudit || auditRecoveryOutcome !== 'retryable'}
            onCancel={() => setShowAuditRetryConfirm(false)}
            onConfirm={confirmAuditRetry}
          />
        </Suspense>
      ) : null}
    </>
  );
}
