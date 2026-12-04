export type WorkflowTemplateCreateMode = 'create' | 'retry';
export type WorkflowTemplateUpdateMode = 'update' | 'retry';

interface TemplateListGate {
  canManageTemplates: boolean;
  templateListLoadFailed: boolean;
  templateListRefreshing: boolean;
  confirmedTemplateRefreshFailure: boolean;
  templateDetailLoading: boolean;
  templateListReadInFlight: boolean;
}

interface TemplateRecoveryGate {
  pendingCreateRecovery: boolean;
  createRecoveryInvalid: boolean;
  pendingUpdateRecovery: boolean;
  updateRecoveryInvalid: boolean;
  pendingDeleteRecovery: boolean;
  deleteRecoveryInvalid: boolean;
}

export interface WorkflowTemplateCreateGate extends TemplateListGate, Pick<
  TemplateRecoveryGate,
  'pendingUpdateRecovery' | 'updateRecoveryInvalid' | 'pendingDeleteRecovery' | 'deleteRecoveryInvalid'
> {}

export interface WorkflowTemplateUpdateGate extends TemplateListGate, Pick<
  TemplateRecoveryGate,
  'pendingCreateRecovery' | 'createRecoveryInvalid' | 'pendingDeleteRecovery' | 'deleteRecoveryInvalid'
> {
  creatingTemplate: boolean;
  deleteLoading: boolean;
}

export interface WorkflowTemplateDeleteGate extends TemplateListGate, TemplateRecoveryGate {}

export interface WorkflowTemplateActionState extends TemplateListGate, TemplateRecoveryGate {
  savingTemplate: boolean;
  deleteLoading: boolean;
  preparingTemplateUpdate: boolean;
}

export function canStartWorkflowTemplateCreate(mode: WorkflowTemplateCreateMode, gate: WorkflowTemplateCreateGate): boolean {
  if (!gate.canManageTemplates) return false;
  if (mode === 'retry') {
    return !(gate.templateDetailLoading || gate.templateListRefreshing || gate.templateListReadInFlight);
  }
  return !(gate.templateListLoadFailed || gate.templateListRefreshing || gate.confirmedTemplateRefreshFailure
    || gate.templateDetailLoading || gate.pendingUpdateRecovery || gate.updateRecoveryInvalid
    || gate.pendingDeleteRecovery || gate.deleteRecoveryInvalid || gate.templateListReadInFlight);
}

export function canStartWorkflowTemplateUpdate(mode: WorkflowTemplateUpdateMode, gate: WorkflowTemplateUpdateGate): boolean {
  if (!gate.canManageTemplates) return false;
  if (mode === 'retry') {
    return !(gate.creatingTemplate || gate.deleteLoading || gate.templateDetailLoading
      || gate.templateListRefreshing || gate.templateListReadInFlight);
  }
  return !(gate.templateListLoadFailed || gate.templateListRefreshing || gate.confirmedTemplateRefreshFailure
    || gate.creatingTemplate || gate.deleteLoading || gate.templateDetailLoading
    || gate.pendingCreateRecovery || gate.createRecoveryInvalid
    || gate.pendingDeleteRecovery || gate.deleteRecoveryInvalid || gate.templateListReadInFlight);
}

export function canDeleteWorkflowTemplate(gate: WorkflowTemplateDeleteGate): boolean {
  return gate.canManageTemplates
    && !gate.templateListLoadFailed
    && !gate.templateListRefreshing
    && !gate.confirmedTemplateRefreshFailure
    && !gate.templateDetailLoading
    && !gate.pendingCreateRecovery
    && !gate.createRecoveryInvalid
    && !gate.pendingUpdateRecovery
    && !gate.updateRecoveryInvalid
    && !gate.pendingDeleteRecovery
    && !gate.deleteRecoveryInvalid
    && !gate.templateListReadInFlight;
}

export function isWorkflowTemplateActionBlockedWithoutPreparation(state: WorkflowTemplateActionState): boolean {
  return state.templateListLoadFailed
    || state.templateListRefreshing
    || state.confirmedTemplateRefreshFailure
    || state.savingTemplate
    || state.deleteLoading
    || state.templateDetailLoading
    || state.pendingCreateRecovery
    || state.createRecoveryInvalid
    || state.pendingUpdateRecovery
    || state.updateRecoveryInvalid
    || state.pendingDeleteRecovery
    || state.deleteRecoveryInvalid;
}

export function isWorkflowTemplateActionBlocked(state: WorkflowTemplateActionState): boolean {
  return isWorkflowTemplateActionBlockedWithoutPreparation(state) || state.preparingTemplateUpdate;
}

export function getWorkflowTemplateActionDisabledReason(state: WorkflowTemplateActionState): string {
  if (state.updateRecoveryInvalid) return '更新恢复记录无法读取；为避免重复写入，操作已暂停。';
  if (state.pendingUpdateRecovery) return '上次模板更新结果尚未核实；原模板已锁定，请先完成只读核实或同请求安全重试。';
  if (state.createRecoveryInvalid) return '创建恢复记录无法读取；为避免重复创建，操作已暂停。';
  if (state.pendingCreateRecovery) return '上次模板创建结果尚未核实；请先完成只读核实或同请求安全重试。';
  if (state.preparingTemplateUpdate) return '正在安全核实模板更新内容，请稍候。';
  if (state.savingTemplate) return '审批流模板正在保存，请稍候。';
  if (state.deleteLoading) return '审批流模板正在删除，请稍候。';
  if (state.templateDetailLoading) return '审批流模板详情正在读取，请稍候。';
  if (state.templateListRefreshing) return '审批流模板列表正在重新加载，请稍候。';
  return '审批流模板列表尚未恢复，请先重新加载列表。';
}
