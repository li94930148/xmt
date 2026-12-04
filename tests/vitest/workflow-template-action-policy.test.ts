import { describe, expect, it } from 'vitest';
import {
  canDeleteWorkflowTemplate,
  canStartWorkflowTemplateCreate,
  canStartWorkflowTemplateUpdate,
  getWorkflowTemplateActionDisabledReason,
  isWorkflowTemplateActionBlocked,
  isWorkflowTemplateActionBlockedWithoutPreparation,
} from '../../src/pages/workflowDesigner/workflowTemplateActionPolicy';

const listGate = {
  canManageTemplates: true,
  templateListLoadFailed: false,
  templateListRefreshing: false,
  confirmedTemplateRefreshFailure: false,
  templateDetailLoading: false,
  templateListReadInFlight: false,
};

const recoveryGate = {
  pendingCreateRecovery: false,
  createRecoveryInvalid: false,
  pendingUpdateRecovery: false,
  updateRecoveryInvalid: false,
  pendingDeleteRecovery: false,
  deleteRecoveryInvalid: false,
};

const actionState = {
  ...listGate,
  ...recoveryGate,
  savingTemplate: false,
  deleteLoading: false,
  preparingTemplateUpdate: false,
};

describe('workflow template action policy', () => {
  it('keeps create and create-retry gates scoped to their existing list and recovery rules', () => {
    expect(canStartWorkflowTemplateCreate('create', {
      ...listGate,
      pendingUpdateRecovery: false,
      updateRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
    })).toBe(true);

    expect(canStartWorkflowTemplateCreate('create', {
      ...listGate,
      pendingUpdateRecovery: true,
      updateRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
    })).toBe(false);

    expect(canStartWorkflowTemplateCreate('retry', {
      ...listGate,
      templateListLoadFailed: true,
      confirmedTemplateRefreshFailure: true,
      pendingUpdateRecovery: true,
      updateRecoveryInvalid: true,
      pendingDeleteRecovery: true,
      deleteRecoveryInvalid: true,
    })).toBe(true);

    expect(canStartWorkflowTemplateCreate('retry', {
      ...listGate,
      templateListRefreshing: true,
      pendingUpdateRecovery: false,
      updateRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
    })).toBe(false);
  });

  it('keeps update and update-retry gates scoped to their existing busy and recovery rules', () => {
    expect(canStartWorkflowTemplateUpdate('update', {
      ...listGate,
      pendingCreateRecovery: false,
      createRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
      creatingTemplate: false,
      deleteLoading: false,
    })).toBe(true);

    expect(canStartWorkflowTemplateUpdate('update', {
      ...listGate,
      pendingCreateRecovery: true,
      createRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
      creatingTemplate: false,
      deleteLoading: false,
    })).toBe(false);

    expect(canStartWorkflowTemplateUpdate('retry', {
      ...listGate,
      templateListLoadFailed: true,
      confirmedTemplateRefreshFailure: true,
      pendingCreateRecovery: true,
      createRecoveryInvalid: true,
      pendingDeleteRecovery: true,
      deleteRecoveryInvalid: true,
      creatingTemplate: false,
      deleteLoading: false,
    })).toBe(true);

    expect(canStartWorkflowTemplateUpdate('retry', {
      ...listGate,
      templateListReadInFlight: true,
      pendingCreateRecovery: false,
      createRecoveryInvalid: false,
      pendingDeleteRecovery: false,
      deleteRecoveryInvalid: false,
      creatingTemplate: false,
      deleteLoading: false,
    })).toBe(false);
  });

  it('requires permission and a stable list with no unresolved recovery before deletion', () => {
    expect(canDeleteWorkflowTemplate({ ...listGate, ...recoveryGate })).toBe(true);
    expect(canDeleteWorkflowTemplate({ ...listGate, ...recoveryGate, canManageTemplates: false })).toBe(false);
    expect(canDeleteWorkflowTemplate({ ...listGate, ...recoveryGate, pendingUpdateRecovery: true })).toBe(false);
    expect(canDeleteWorkflowTemplate({ ...listGate, ...recoveryGate, templateListReadInFlight: true })).toBe(false);
  });

  it('preserves page blocking semantics and the disabled-reason priority', () => {
    expect(isWorkflowTemplateActionBlockedWithoutPreparation(actionState)).toBe(false);
    expect(isWorkflowTemplateActionBlocked({ ...actionState, preparingTemplateUpdate: true })).toBe(true);
    expect(isWorkflowTemplateActionBlocked({ ...actionState, templateListReadInFlight: true })).toBe(false);
    expect(getWorkflowTemplateActionDisabledReason({
      ...actionState,
      pendingUpdateRecovery: true,
      createRecoveryInvalid: true,
      preparingTemplateUpdate: true,
    })).toBe('上次模板更新结果尚未核实；原模板已锁定，请先完成只读核实或同请求安全重试。');
  });
});
