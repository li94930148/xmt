import { Save } from 'lucide-react';
import { ActionButton } from '@/components/studio';
import type { TopicDetailSaveRecovery } from '@/pages/topicDetailSaveRecovery';

type TopicDetailSaveRecoveryMode = 'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid';

type TopicDetailSaveSectionProps = {
  isEditing: boolean;
  isAggregateSaving: boolean;
  saveDisabled: boolean;
  cancelDisabled: boolean;
  permissionWriteBlockedNotice: string | null;
  cancelClassName: string;
  onSave: () => void;
  onCancel: () => void;
  feedback: string | null;
  recoveryMode: TopicDetailSaveRecoveryMode;
  recovery: TopicDetailSaveRecovery | null;
  verifying: boolean;
  recoveryNotice: string;
  onVerify: () => void;
  onRetry: () => void;
  onAdoptServer: () => void;
  onKeepLocal: () => void;
  onReadAgain: () => void;
};

export default function TopicDetailSaveSection({
  isEditing,
  isAggregateSaving,
  saveDisabled,
  cancelDisabled,
  permissionWriteBlockedNotice,
  cancelClassName,
  onSave,
  onCancel,
  feedback,
  recoveryMode,
  recovery,
  verifying,
  recoveryNotice,
  onVerify,
  onRetry,
  onAdoptServer,
  onKeepLocal,
  onReadAgain,
}: TopicDetailSaveSectionProps) {
  return (
    <>
      {isEditing && (
        <div className="flex gap-3 mb-6">
          <button
            onClick={onSave}
            disabled={saveDisabled}
            className="flex items-center gap-2 rounded-lg px-4 py-2 text-white transition-colors xmt-btn-primary"
          >
            <Save className="w-4 h-4" />
            保存
          </button>
          <button
            onClick={onCancel}
            disabled={cancelDisabled}
            className={cancelClassName}
          >
            取消
          </button>
        </div>
      )}
      {permissionWriteBlockedNotice ? (
        <p role="alert" data-testid="topic-permission-write-blocked" className="mb-6 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast">
          {permissionWriteBlockedNotice}
        </p>
      ) : null}
      {feedback ? (
        <p role="alert" className="mb-6 rounded-xl border border-studio-coral/30 bg-studio-coral/10 px-4 py-3 text-sm text-studio-coral-contrast">
          {feedback}
        </p>
      ) : null}
      {recoveryMode !== 'none' ? (
        <section
          role={recoveryMode === 'unknown' || recoveryMode === 'invalid' ? 'alert' : 'status'}
          data-testid="topic-save-recovery"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast"
        >
          <span>{verifying ? '正在只读核实上次选题保存结果…' : recoveryNotice}</span>
          <div className="flex flex-wrap gap-2">
            {recoveryMode === 'unknown' && recovery ? (
              <ActionButton type="button" variant="secondary" disabled={verifying || isAggregateSaving} onClick={onVerify}>
                {verifying ? '核实中…' : '只读核实上次保存'}
              </ActionButton>
            ) : null}
            {recoveryMode === 'retryable' ? (
              <ActionButton type="button" variant="primary" disabled={isAggregateSaving} onClick={onRetry}>
                {isAggregateSaving ? '正在提交…' : recovery?.versionAction
                  ? `按原${recovery.versionAction === 'major' ? '大版本' : '小版本'}操作重试`
                  : '按当前本地内容保存'}
              </ActionButton>
            ) : null}
            {recoveryMode === 'conflict' ? (
              <>
                <ActionButton type="button" variant="secondary" onClick={onAdoptServer}>采用服务端内容</ActionButton>
                <ActionButton type="button" variant="primary" onClick={onKeepLocal}>保留本地修改</ActionButton>
              </>
            ) : null}
            {recoveryMode === 'invalid' ? (
              <ActionButton type="button" variant="secondary" disabled={verifying} onClick={onReadAgain}>
                {verifying ? '正在重新读取…' : '重新读取并采用服务端内容'}
              </ActionButton>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
