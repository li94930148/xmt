import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findFirstInvalidWorkflowNode } from '../../src/pages/workflowDesigner/nodePresentation';
import type { WorkflowNode } from '../../src/pages/workflowDesigner/useWorkflowTemplateData';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const makeNode = (statusTo: string): WorkflowNode => ({
  name: `流转至${statusTo}`,
  node_order: 1,
  status_from: 'pending',
  status_to: statusTo,
  approver_type: 'role',
  approver_value: 'director',
  is_required: true,
});

describe('workflow template node editor boundary', () => {
  const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
  const modal = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/WorkflowTemplateEditorModal.tsx'), 'utf8');
  const editor = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/WorkflowTemplateNodeEditor.tsx'), 'utf8');
  const presentation = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/nodePresentation.ts'), 'utf8');
  const actionPolicy = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/workflowTemplateActionPolicy.ts'), 'utf8');

  it('keeps node fields and preview in a focused editor component', () => {
    expect(page.split('\n').length).toBeLessThanOrEqual(1_030);
    expect(page).toContain("from './workflowDesigner/WorkflowTemplateEditorModal'");
    expect(page).toContain('<WorkflowTemplateEditorModal');
    expect(page).toContain('onUpdateNode={updateNode}');
    expect(page).not.toContain('<XMTCard');
    expect(modal).toContain('<FormModal');
    expect(modal).toContain('locked={locked}');
    expect(modal).toContain('onSubmit={onSubmit}');
    expect(modal).toContain('<WorkflowTemplateNodeEditor');
    expect(modal).toContain('workflow-template-name');
    expect(modal).not.toContain('hasPermission');
    expect(editor.split('\n').length).toBeLessThanOrEqual(260);
    expect(editor).toContain('必须审批');
    expect(editor).toContain('流程预览');
    expect(editor).toContain('onRemoveNode(index)');
  });

  it('keeps workflow validation and risk explanations shared with the page save gate', () => {
    expect(page).toContain('findFirstInvalidWorkflowNode(formData.nodes, shadowLogs)');
    expect(page).toContain('流程配置不可保存');
    expect(presentation).toContain('runTransitionCheck');
    expect(presentation).toContain('buildWorkflowRuntimeContext');
    expect(presentation).toContain('getExplainability');
    expect(presentation).toContain('localizeWorkflowMessage');
  });

  it('locks the editor while an update fingerprint is being prepared', () => {
    const preparation = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateUpdatePreparation.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateUpdatePreparation');
    expect(page).toContain('const preparingTemplateUpdate = updatePreparation.preparing');
    expect(page).toContain('preparingTemplateUpdate || savingTemplate');
    expect(actionPolicy).toContain('正在安全核实模板更新内容，请稍候。');
    expect(preparation).toContain('activeTicketRef.current = ticket');
    expect(preparation).toContain('setPreparing(true)');
    expect(preparation).toContain('activeTicketRef.current === ticket');
    expect(preparation).toContain('generationRef.current === ticket.generation');
  });

  it('allows valid transitions and blocks the first invalid node before saving', () => {
    expect(findFirstInvalidWorkflowNode([makeNode('approved')], [])).toBeNull();

    const invalid = findFirstInvalidWorkflowNode([
      makeNode('approved'),
      makeNode('shooting'),
      makeNode('rejected'),
    ], []);

    expect(invalid?.index).toBe(1);
    expect(invalid?.reason).toContain('节点 2');
    expect(invalid?.reason).toContain('不允许从');
  });

  it('keeps the editor modal controlled by page-owned recovery and action state', () => {
    expect(page).not.toContain('<FormModal');
    expect(page).toContain('locked={Boolean(pendingCreateRecovery)');
    expect(page).toContain('footer={pendingUpdateRecovery || pendingCreateRecovery');
    expect(modal).toContain('onCancel={onCancel}');
    expect(modal).toContain('onNameChange');
    expect(modal).toContain('onDescriptionChange');
  });
});
