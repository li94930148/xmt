import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../../hooks/useRouteNavigationGuard';
import type {
  EditorLeaveGuardResult,
  EditorLeaveRequest,
  LeaveActionResult,
} from '../../hooks/useEditorLeaveGuard';
import type { ProductionAutosaveRecovery } from './productionAutosaveRecovery';

type MaterialDraftLeaveState = { pending: boolean; canDiscard: boolean };
type MaterialDraftLeaveActions = { discard: () => boolean; copy: () => Promise<boolean> };

type UseProductionMaterialDraftLeaveGuardOptions = {
  active: boolean;
  selectedVersionId: string;
  setSelectedVersionId: Dispatch<SetStateAction<string>>;
  addNotification: (notification: { title: string; message: string; type: 'warning' }) => void;
  requestLeave: (request: EditorLeaveRequest) => Promise<EditorLeaveGuardResult>;
  retryLeave: () => LeaveActionResult | Promise<LeaveActionResult>;
  discardAndLeave: () => LeaveActionResult | Promise<LeaveActionResult>;
  productionAutosaveRecovery: ProductionAutosaveRecovery | null;
  productionAutosaveRecoveryBlocked: boolean;
  productionAutosaveDraftBlocked: boolean;
  productionAutosaveConflictDraft: { content: string; serverVersion: string } | null;
};

export function useProductionMaterialDraftLeaveGuard({
  active,
  selectedVersionId,
  setSelectedVersionId,
  addNotification,
  requestLeave,
  retryLeave,
  discardAndLeave,
  productionAutosaveRecovery,
  productionAutosaveRecoveryBlocked,
  productionAutosaveDraftBlocked,
  productionAutosaveConflictDraft,
}: UseProductionMaterialDraftLeaveGuardOptions) {
  const pendingRouteStayRef = useRef<(() => void) | null>(null);
  const materialDraftLeaveStateRef = useRef<MaterialDraftLeaveState>({ pending: false, canDiscard: false });
  const materialDraftLeaveActionsRef = useRef<MaterialDraftLeaveActions | null>(null);
  const pendingMaterialDraftNavigationRef = useRef<RouteNavigationAttempt | null>(null);
  const [materialDraftLeaveState, setMaterialDraftLeaveState] = useState<MaterialDraftLeaveState>({ pending: false, canDiscard: false });
  const [materialDraftLeaveDialogOpen, setMaterialDraftLeaveDialogOpen] = useState(false);
  const [materialDraftCopyStatus, setMaterialDraftCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [materialDraftLeaveError, setMaterialDraftLeaveError] = useState<string | null>(null);
  const [leaveFailureDialogDismissed, setLeaveFailureDialogDismissed] = useState(false);

  const handleMaterialDraftLeaveStateChange = useCallback((state: MaterialDraftLeaveState) => {
    const previous = materialDraftLeaveStateRef.current;
    materialDraftLeaveStateRef.current = state;
    if (previous.pending === state.pending && previous.canDiscard === state.canDiscard) return;
    setMaterialDraftLeaveState(state);
  }, []);

  const handleRegisterMaterialDraftLeaveActions = useCallback((actions: MaterialDraftLeaveActions | null) => {
    materialDraftLeaveActionsRef.current = actions;
  }, []);

  const handleSelectVersion = useCallback((versionId: string) => {
    if (versionId !== selectedVersionId && materialDraftLeaveStateRef.current.pending) {
      addNotification({
        title: '创作资料尚未保存',
        message: '请先处理本地资料草稿，再切换历史版本。',
        type: 'warning',
      });
      return;
    }
    setSelectedVersionId(versionId);
  }, [addNotification, selectedVersionId, setSelectedVersionId]);

  const handleContinueEditing = useCallback(() => {
    pendingRouteStayRef.current?.();
    pendingRouteStayRef.current = null;
    setLeaveFailureDialogDismissed(true);
  }, []);

  const handleRetryLeave = useCallback(() => retryLeave(), [retryLeave]);
  const handleDiscardAndLeave = useCallback(() => discardAndLeave(), [discardAndLeave]);

  const continueRouteNavigationAfterMaterialDraft = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    let continued = false;
    const continueOnce = () => {
      if (continued) return;
      continued = true;
      pendingRouteStayRef.current = null;
      proceed();
    };
    pendingRouteStayRef.current = stay;
    setLeaveFailureDialogDismissed(false);
    void requestLeave({ reason: 'route_transition', continuation: continueOnce })
      .then((leaveResult) => {
        if (leaveResult.decision === 'waiting_confirmation') {
          addNotification({
            title: '最后修改尚未保存',
            message: '已阻止离开当前页面，请留在此页后重试保存。',
            type: 'warning',
          });
          return;
        }
        continueOnce();
        if (leaveResult.warning === 'collaboration_unconfirmed') {
          addNotification({
            title: '内容已保存',
            message: '协作交接尚未确认，已按安全保存结果继续导航。',
            type: 'warning',
          });
        }
      })
      .catch(stay);
  }, [addNotification, requestLeave]);

  const handleRouteNavigationAttempt = useCallback((attempt: RouteNavigationAttempt) => {
    if (productionAutosaveRecovery || productionAutosaveRecoveryBlocked || productionAutosaveDraftBlocked || productionAutosaveConflictDraft) {
      attempt.stay();
      addNotification({
        title: '稿件恢复尚未完成',
        message: '本机正文仍有待核实或待处理的草稿，请完成只读核实和恢复后再离开。',
        type: 'warning',
      });
      return;
    }
    if (!materialDraftLeaveStateRef.current.pending) {
      continueRouteNavigationAfterMaterialDraft(attempt);
      return;
    }
    if (!materialDraftLeaveStateRef.current.canDiscard) {
      attempt.stay();
      addNotification({
        title: '创作资料正在保存',
        message: '已留在当前页面。请等资料状态更新后再离开。',
        type: 'warning',
      });
      return;
    }
    pendingMaterialDraftNavigationRef.current = attempt;
    setMaterialDraftCopyStatus('idle');
    setMaterialDraftLeaveError(null);
    setMaterialDraftLeaveDialogOpen(true);
  }, [
    addNotification,
    continueRouteNavigationAfterMaterialDraft,
    productionAutosaveConflictDraft,
    productionAutosaveDraftBlocked,
    productionAutosaveRecovery,
    productionAutosaveRecoveryBlocked,
  ]);

  const handleKeepMaterialDraftEditing = useCallback(() => {
    pendingMaterialDraftNavigationRef.current?.stay();
    pendingMaterialDraftNavigationRef.current = null;
    setMaterialDraftLeaveDialogOpen(false);
    setMaterialDraftLeaveError(null);
  }, []);

  const handleCopyMaterialDraft = useCallback(async () => {
    try {
      const copied = await materialDraftLeaveActionsRef.current?.copy();
      if (!copied) throw new Error('当前没有可复制的本地资料文字。');
      setMaterialDraftCopyStatus('copied');
      setMaterialDraftLeaveError(null);
    } catch {
      setMaterialDraftCopyStatus('failed');
      setMaterialDraftLeaveError('复制未完成。请留在此页并手动选中资料文字后复制。');
    }
  }, []);

  const handleDiscardMaterialDraftAndLeave = useCallback(() => {
    const attempt = pendingMaterialDraftNavigationRef.current;
    if (!attempt) {
      setMaterialDraftLeaveDialogOpen(false);
      return;
    }
    const discarded = materialDraftLeaveActionsRef.current?.discard() ?? false;
    if (!discarded) {
      attempt.stay();
      pendingMaterialDraftNavigationRef.current = null;
      setMaterialDraftLeaveDialogOpen(false);
      addNotification({
        title: '创作资料仍在保存',
        message: '本次离开已取消。请等保存状态确认后再操作。',
        type: 'warning',
      });
      return;
    }
    pendingMaterialDraftNavigationRef.current = null;
    setMaterialDraftLeaveDialogOpen(false);
    continueRouteNavigationAfterMaterialDraft(attempt);
  }, [addNotification, continueRouteNavigationAfterMaterialDraft]);

  useRouteNavigationGuard(active, handleRouteNavigationAttempt);

  return {
    materialDraftLeaveState,
    materialDraftLeaveDialogOpen,
    materialDraftCopyStatus,
    materialDraftLeaveError,
    leaveFailureDialogDismissed,
    handleMaterialDraftLeaveStateChange,
    handleRegisterMaterialDraftLeaveActions,
    handleSelectVersion,
    handleContinueEditing,
    handleRetryLeave,
    handleDiscardAndLeave,
    handleKeepMaterialDraftEditing,
    handleCopyMaterialDraft,
    handleDiscardMaterialDraftAndLeave,
  };
}
