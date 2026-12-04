import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WorkflowTemplateCreateRecovery } from '../../src/pages/workflowTemplateCreateRecovery';
import type { WorkflowTemplateUpdateRecovery } from '../../src/pages/workflowTemplateUpdateRecovery';
import WorkflowTemplateRecoveryNotices, { WorkflowTemplateRecoveryFooter } from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';

type NoticeProps = ComponentProps<typeof WorkflowTemplateRecoveryNotices>;
type FooterProps = ComponentProps<typeof WorkflowTemplateRecoveryFooter>;

const baseProps: NoticeProps = {
  templateListRefreshing: false,
  templateListLoadFailed: false,
  confirmedTemplateRefreshFailure: null,
  onReloadTemplates: () => {},
  updateRecoveryInvalid: false,
  authScopeReady: true,
  createRecoveryNotice: null,
  pendingCreateRecovery: false,
  createRecoveryInvalid: false,
  deleteRecoveryInvalid: false,
  pendingDeleteRecovery: null,
  deleteRecoveryState: null,
  deleteRecoveryNotice: null,
  deleteLoading: false,
  canManageTemplates: true,
  onVerifyDelete: () => {},
  templateDetailLoadFailure: null,
  templateActionsBlocked: false,
  templateActionDisabledReason: '',
  templateDetailLoadingId: null,
  onReloadTemplateDetail: () => {},
  onDismissTemplateDetailFailure: () => {},
};

function renderNotices(overrides: Partial<NoticeProps> = {}) {
  return renderToStaticMarkup(createElement(WorkflowTemplateRecoveryNotices, {
    ...baseProps,
    ...overrides,
  }));
}

const baseFooterProps: FooterProps = {
  updateRecovery: null,
  updateRecoveryState: null,
  updateRecoveryNotice: null,
  updateVerifyInFlight: false,
  createRecovery: null,
  createRecoveryState: null,
  createRecoveryNotice: null,
  createVerifyInFlight: false,
  updateRecoveryInvalid: false,
  createRecoveryInvalid: false,
  canManageTemplates: true,
  savingTemplate: false,
  onRetryUpdate: () => {},
  onVerifyUpdate: () => {},
  onClearUpdate: () => {},
  onRetryCreate: () => {},
  onVerifyCreate: () => {},
};

function renderFooter(overrides: Partial<FooterProps> = {}) {
  return renderToStaticMarkup(createElement(WorkflowTemplateRecoveryFooter, {
    ...baseFooterProps,
    ...overrides,
  }));
}

describe('workflow template recovery notices', () => {
  it('keeps a confirmed delete result distinct from the read-only list refresh', () => {
    const markup = renderNotices({
      templateListLoadFailed: true,
      confirmedTemplateRefreshFailure: { action: '删除', name: '标准模板' },
    });

    expect(markup).toContain('服务器已确认模板“标准模板”删除成功');
    expect(markup).toContain('请只重新加载列表，不要重复删除');
    expect(markup).toContain('aria-label="重新加载审批流模板列表"');
    expect(markup).not.toContain('确认删除');
  });

  it('does not expose create recovery state before the account scope is ready', () => {
    expect(renderNotices({ authScopeReady: false, createRecoveryInvalid: true })).not.toContain('上次审批流模板创建恢复记录无法读取');
    expect(renderNotices({ authScopeReady: true, createRecoveryInvalid: true })).toContain('上次审批流模板创建恢复记录无法读取');
  });

  it('only offers delete verification when recovery status is unavailable', () => {
    const recovery = { version: 1, actorId: 8, templateId: 12, name: '待删除模板' };
    const markup = renderNotices({
      pendingDeleteRecovery: recovery,
      deleteRecoveryState: 'unavailable',
      canManageTemplates: false,
    });

    expect(markup).toContain('正在只读核实上次审批流模板删除结果');
    expect(markup).toContain('只读核实删除状态');
    expect(markup).toContain('disabled=""');
  });

  it('makes failed template detail reads retryable without opening the editor', () => {
    const markup = renderNotices({
      templateDetailLoadFailure: { id: 12, name: '标准模板' },
      templateDetailLoadingId: 12,
    });

    expect(markup).toContain('编辑器尚未打开，当前内容未修改');
    expect(markup).toContain('正在重新读取…');
    expect(markup).toContain('关闭提示');
  });

  it('offers explicit update retry only when the stored update was not found and not rejected', () => {
    const updateRecovery: WorkflowTemplateUpdateRecovery = {
      version: 1,
      actorId: 8,
      templateId: 12,
      requestId: '8b5dc180-084b-41cb-8325-259b63765f4d',
      requestFingerprint: 'a'.repeat(64),
      baseFingerprint: 'b'.repeat(64),
      payload: { name: '更新后', description: '', nodes: [] },
      basePayload: { name: '更新前', description: '', nodes: [] },
      rejected: false,
    };
    const markup = renderFooter({ updateRecovery, updateRecoveryState: 'not_found' });
    const rejectedMarkup = renderFooter({ updateRecovery: { ...updateRecovery, rejected: true }, updateRecoveryState: 'not_found' });

    expect(markup).toContain('使用同一请求编号安全重试');
    expect(rejectedMarkup).not.toContain('使用同一请求编号安全重试');
  });

  it('keeps conflicting create recovery read-only while a status request is in flight', () => {
    const createRecovery: WorkflowTemplateCreateRecovery = {
      version: 1,
      actorId: 8,
      requestId: '8b5dc180-084b-41cb-8325-259b63765f4d',
      payload: { name: '新模板', description: '', nodes: [] },
    };
    const markup = renderFooter({
      createRecovery,
      createRecoveryState: 'conflict',
      createVerifyInFlight: true,
    });

    expect(markup).toContain('请求编号存在冲突');
    expect(markup).toContain('只读核实创建结果');
    expect(markup).toContain('disabled=""');
    expect(markup).not.toContain('使用同一请求编号安全重试');
  });

  it('keeps corrupted recovery markers fail-closed in the editor footer', () => {
    expect(renderFooter({ updateRecoveryInvalid: true })).toContain('为避免重复写入，当前窗口保持锁定');
    expect(renderFooter({ createRecoveryInvalid: true })).toContain('为避免重复创建，当前窗口保持锁定');
  });
});
