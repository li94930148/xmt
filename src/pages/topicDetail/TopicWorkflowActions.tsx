import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle,
  FileText,
  FileText as FileIcon,
  Send,
} from 'lucide-react';
import { ActionButton } from '../../components/studio';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import type { Topic } from '../../types';
import type { TopicProductionCreateRecoveryRead } from '../../utils/topicProductionHandoff';
import type { TopicStatusRecovery } from '../topicStatusRecoveryStorage';

const workflowSteps = [
  { status: 'pending', label: '选题审核', icon: FileText },
  { status: 'approved', label: '审核通过', icon: CheckCircle },
  { status: 'production', label: '创作阶段', icon: FileIcon },
  { status: 'shooting', label: '成片制作', icon: Camera },
  { status: 'publishing', label: '发布阶段', icon: Send },
  { status: 'completed', label: '完成归档', icon: CheckCircle },
] satisfies Array<{ status: Topic['status']; label: string; icon: typeof FileText }>;

const nextStatuses: Record<Topic['status'], Topic['status']> = {
  pending: 'approved',
  approved: 'production',
  rejected: 'rejected',
  production: 'shooting',
  shooting: 'publishing',
  publishing: 'completed',
  completed: 'completed',
};

type Props = {
  topic: Topic;
  canStartProduction: boolean;
  canAudit: boolean;
  canEditTopic: boolean;
  isEditing: boolean;
  permissionsLoading: boolean;
  saveRecoveryActive: boolean;
  handoffRecoveryLoaded: boolean;
  handoffRecovery: TopicProductionCreateRecoveryRead | null;
  startingProduction: boolean;
  repairingStageRecord: boolean;
  repairVerificationPending: boolean;
  statusUpdating: boolean;
  statusWriteLocked: boolean;
  verifyingTopicStatus: boolean;
  pendingTopicStatusWrite: TopicStatusRecovery | null;
  statusVerificationNotice: string;
  onVerifyStageRecord: () => void;
  onRepairStageRecord: () => void;
  onVerifyProduction: () => void;
  onRetryProduction: () => void;
  onStartProduction: () => void;
  onAudit: () => void;
  onBeginEditing: () => void;
  onAdvanceStatus: (status: Topic['status']) => void;
  onVerifyStatus: () => void;
};

export default function TopicWorkflowActions({
  topic,
  canStartProduction,
  canAudit,
  canEditTopic,
  isEditing,
  permissionsLoading,
  saveRecoveryActive,
  handoffRecoveryLoaded,
  handoffRecovery,
  startingProduction,
  repairingStageRecord,
  repairVerificationPending,
  statusUpdating,
  statusWriteLocked,
  verifyingTopicStatus,
  pendingTopicStatusWrite,
  statusVerificationNotice,
  onVerifyStageRecord,
  onRepairStageRecord,
  onVerifyProduction,
  onRetryProduction,
  onStartProduction,
  onAudit,
  onBeginEditing,
  onAdvanceStatus,
  onVerifyStatus,
}: Props) {
  const styles = useThemeStyles();
  const currentStageRecord = topic.status === 'approved' || topic.status === 'production'
    ? 'production'
    : topic.status === 'shooting'
      ? 'shooting'
      : topic.status === 'publishing' || topic.status === 'completed'
        ? 'publishing'
        : null;
  const currentStageRecordLabel = currentStageRecord === 'production'
    ? '创作稿'
    : currentStageRecord === 'shooting'
      ? '成片制作'
      : currentStageRecord === 'publishing'
        ? '发布'
        : '';
  const missingCurrentStageRecord = Boolean(
    currentStageRecord && topic.stage_record_presence && !topic.stage_record_presence[currentStageRecord],
  );
  const statusWritePendingForCurrentTopic = pendingTopicStatusWrite?.topicId === topic.id;

  return (
    <>
      <div className="mb-6">
        <h2 className={`${styles.textSecondary} text-sm mb-4`}>流程进度</h2>
        {missingCurrentStageRecord && currentStageRecord ? (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-studio-border-soft bg-studio-amber-soft p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-studio-amber-contrast" />
              <div>
                <p className="font-medium text-studio-amber-contrast">当前阶段缺少{currentStageRecordLabel}记录</p>
                <p className="mt-1 text-sm text-studio-text-secondary">
                  {topic.status === 'completed'
                    ? '选题已完成，请先核对发布历史；系统不会自动补建历史发布数据。'
                    : '请先补齐当前阶段记录，再推进到下一阶段。补齐不会改变选题状态，操作会记入历史。'}
                </p>
              </div>
            </div>
            {topic.status !== 'completed' && canEditTopic ? (repairVerificationPending ? (
              <ActionButton type="button" variant="secondary" disabled={repairingStageRecord} onClick={onVerifyStageRecord}>只读核实阶段记录</ActionButton>
            ) : (
              <ActionButton type="button" variant="primary" disabled={repairingStageRecord || saveRecoveryActive} onClick={onRepairStageRecord}>
                {repairingStageRecord ? '正在补齐…' : `补齐${currentStageRecordLabel}记录`}
              </ActionButton>
            )) : null}
          </div>
        ) : null}
        <div role="group" aria-label="选题流程进度" className="flex max-w-full items-center gap-2 overflow-x-auto pb-2">
          {workflowSteps.map((step, index) => {
            const isCompleted = workflowSteps.findIndex((item) => item.status === topic.status) >= index;
            const isCurrent = step.status === topic.status;
            const Icon = step.icon;

            return (
              <div key={step.status} className="flex items-center">
                <div className={`flex flex-col items-center ${isCurrent ? 'scale-110' : ''}`}>
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                    isCurrent ? 'bg-studio-primary-button text-white' : isCompleted ? 'bg-studio-success/15 text-studio-success-contrast' : `${styles.bgTertiary} text-studio-text-muted`
                  }`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className={`text-xs mt-2 ${
                    isCurrent ? 'text-studio-primary-contrast font-medium' : isCompleted ? 'text-studio-success-contrast' : 'text-studio-text-muted'
                  }`}>
                    {step.label}
                  </span>
                </div>
                {index < workflowSteps.length - 1 ? (
                  <div className={`w-16 h-1 mx-2 rounded-full ${isCompleted ? 'bg-studio-success' : styles.progressBg}`} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {canStartProduction && !handoffRecoveryLoaded ? (
        <p role="status" className="mb-4 text-sm text-studio-text-secondary">正在检查本选题的创作恢复状态…</p>
      ) : null}
      {handoffRecoveryLoaded && handoffRecovery !== null ? (
        <section data-testid="topic-production-handoff-recovery" role={handoffRecovery === 'invalid' ? 'alert' : 'status'} className="mb-4 space-y-3 rounded-xl border border-studio-border-soft bg-studio-surface p-4 text-sm text-studio-text-secondary">
          <p>{handoffRecovery === 'invalid'
            ? '上次创作恢复记录无法读取。为避免重复创建，开始创作已锁定。'
            : handoffRecovery.phase === 'retryable'
              ? '服务器暂未找到这条创作稿。原请求编号已保留；只有明确确认后才会用同一编号重试。'
              : '创作结果仍无法确认。再次创建已锁定；请先只读核实。'}</p>
          {handoffRecovery !== 'invalid' ? (
            <div className="flex flex-wrap gap-2">
              <ActionButton type="button" variant="secondary" disabled={startingProduction} onClick={onVerifyProduction} className="min-h-10">
                {startingProduction ? '正在核实…' : '只读核实创作结果'}
              </ActionButton>
              {handoffRecovery.phase === 'retryable' ? (
                <ActionButton type="button" variant="primary" disabled={startingProduction} onClick={onRetryProduction} className="min-h-10">
                  使用同一请求编号明确重试
                </ActionButton>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
      <div className="mb-6">
        <h2 className={`${styles.textSecondary} text-sm mb-4`}>操作</h2>
        <div className="flex flex-wrap gap-3">
          {topic.status === 'pending' && canAudit ? (
            <button
              onClick={onAudit}
              className="flex items-center gap-2 rounded-lg px-4 py-2 text-white transition-colors xmt-btn-primary"
            >
              <CheckCircle className="w-4 h-4" />
              审核选题
            </button>
          ) : null}
          {canStartProduction && (topic.status === 'approved' || topic.status === 'production') ? (
            <button
              onClick={onStartProduction}
              disabled={startingProduction || saveRecoveryActive || !handoffRecoveryLoaded || handoffRecovery !== null}
              className="flex items-center gap-2 rounded-lg bg-studio-primary-button px-4 py-2 font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FileIcon className="h-4 w-4" />
              {startingProduction ? '正在准备…' : topic.status === 'approved' ? '开始创作' : '进入创作'}
            </button>
          ) : null}
          {!isEditing ? (
            permissionsLoading || canEditTopic ? (
              <button
                onClick={onBeginEditing}
                disabled={saveRecoveryActive}
                className={`px-4 py-2 ${styles.bgTertiary} ${styles.hoverBg} ${styles.textPrimary} rounded-lg transition-colors flex items-center gap-2`}
              >
                <FileText className="w-4 h-4" />
                编辑选题
              </button>
            ) : (
              <p role="status" className="text-sm text-studio-text-muted">当前账号仅可查看此选题</p>
            )
          ) : null}
          {canEditTopic && !missingCurrentStageRecord && (topic.status === 'shooting' || topic.status === 'publishing') ? (
            <button
              onClick={() => onAdvanceStatus(nextStatuses[topic.status])}
              disabled={statusUpdating || statusWriteLocked || verifyingTopicStatus || saveRecoveryActive}
              aria-busy={statusUpdating}
              className="xmt-btn xmt-btn-primary"
            >
              <ArrowRight className="w-4 h-4" />
              {statusUpdating ? '阶段处理中…' : statusWriteLocked ? '先核实状态' : '推进到下一阶段'}
            </button>
          ) : null}
        </div>
        {pendingTopicStatusWrite ? (
          <div
            role="alert"
            data-testid="topic-status-recovery"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast"
          >
            <span>
              {verifyingTopicStatus
                ? `正在只读核实选题 #${pendingTopicStatusWrite.topicId} 的状态…`
                : statusWritePendingForCurrentTopic
                  ? statusVerificationNotice
                  : `选题 #${pendingTopicStatusWrite.topicId} 的阶段更新结果尚未确认；状态写入已暂停。`}
            </span>
            <ActionButton type="button" variant="secondary" disabled={verifyingTopicStatus} onClick={onVerifyStatus}>
              {verifyingTopicStatus ? '核实中…' : '只读核实状态'}
            </ActionButton>
          </div>
        ) : null}
      </div>
    </>
  );
}
