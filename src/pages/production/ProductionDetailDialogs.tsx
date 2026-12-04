import { lazy, Suspense } from 'react';
import type {
  EditorLeaveGuardResult,
  EditorLeaveGuardState,
  LeaveActionResult,
} from '../../hooks/useEditorLeaveGuard';

const BaseModal = lazy(() => import('../../components/common/BaseModal'));
const ConfirmModal = lazy(() => import('../../components/common/ConfirmModal'));
const EditorLeaveFailureDialog = lazy(() => import('../../components/editor/EditorLeaveFailureDialog'));

type ProductionDetailDialogsProps = {
  showDeleteModal: boolean;
  deleting: boolean;
  onConfirmDelete: () => Promise<void>;
  onCancelDelete: () => void;
  materialDraftLeaveDialogOpen: boolean;
  onKeepMaterialDraftEditing: () => void;
  onCopyMaterialDraft: () => Promise<void>;
  onDiscardMaterialDraftAndLeave: () => void;
  materialDraftCanDiscard: boolean;
  materialDraftCopyStatus: 'idle' | 'copied' | 'failed';
  materialDraftLeaveError: string | null;
  leaveGuardState: EditorLeaveGuardState;
  leaveFailureDialogDismissed: boolean;
  leaveGuardResult: EditorLeaveGuardResult | null;
  onContinueEditing: () => void;
  onRetryLeave: () => LeaveActionResult | Promise<LeaveActionResult>;
  onDiscardAndLeave: () => LeaveActionResult | Promise<LeaveActionResult>;
};

export default function ProductionDetailDialogs({
  showDeleteModal,
  deleting,
  onConfirmDelete,
  onCancelDelete,
  materialDraftLeaveDialogOpen,
  onKeepMaterialDraftEditing,
  onCopyMaterialDraft,
  onDiscardMaterialDraftAndLeave,
  materialDraftCanDiscard,
  materialDraftCopyStatus,
  materialDraftLeaveError,
  leaveGuardState,
  leaveFailureDialogDismissed,
  leaveGuardResult,
  onContinueEditing,
  onRetryLeave,
  onDiscardAndLeave,
}: ProductionDetailDialogsProps) {
  return (
    <>
      {showDeleteModal ? (
        <Suspense fallback={null}>
          <ConfirmModal
            open
            title="确认删除"
            description="确定要删除这条创作记录吗？该操作不会改变选题数据，但创作记录将被移除。"
            confirmText="确认删除"
            cancelText="取消"
            variant="danger"
            onConfirm={onConfirmDelete}
            onCancel={onCancelDelete}
            loading={deleting}
          />
        </Suspense>
      ) : null}

      {materialDraftLeaveDialogOpen ? (
        <Suspense fallback={null}>
          <BaseModal
            open
            onClose={onKeepMaterialDraftEditing}
            title="创作资料尚有本地修改"
            description="离开会放弃尚未确认的本地资料文字，不会自动覆盖服务器版本。需要保留时，请先复制文字。"
            size="sm"
            closeOnOverlayClick={false}
            closeOnEscape
            footer={(
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={onKeepMaterialDraftEditing} className="xmt-btn xmt-btn-ghost min-h-10">继续留在此页</button>
                <button type="button" onClick={() => void onCopyMaterialDraft()} className="xmt-btn xmt-btn-secondary min-h-10">复制本地文字</button>
                <button type="button" onClick={onDiscardMaterialDraftAndLeave} disabled={!materialDraftCanDiscard} className="xmt-btn xmt-btn-danger min-h-10">放弃资料并离开</button>
              </div>
            )}
          >
            <p className="text-sm leading-6 text-studio-text-secondary">
              {materialDraftCopyStatus === 'copied'
                ? '文字已复制到剪贴板。你可以继续留在此页，或确认放弃本地修改后离开。'
                : '如果服务器保存结果未确认或出现并发修改，离开后本地内容无法自动恢复。先复制可保留一份文字。'}
            </p>
            {materialDraftLeaveError ? <p role="alert" className="mt-3 text-sm text-studio-coral-contrast">{materialDraftLeaveError}</p> : null}
          </BaseModal>
        </Suspense>
      ) : null}

      {leaveGuardState === 'waiting_confirmation' && !leaveFailureDialogDismissed ? (
        <Suspense fallback={null}>
          <EditorLeaveFailureDialog
            open
            state={leaveGuardState}
            result={leaveGuardResult}
            onContinueEditing={onContinueEditing}
            onRetry={onRetryLeave}
            onDiscardAndLeave={onDiscardAndLeave}
          />
        </Suspense>
      ) : null}
    </>
  );
}
