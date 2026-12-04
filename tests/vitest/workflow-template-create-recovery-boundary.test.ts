import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('workflow template create recovery boundary', () => {
  it('keeps actor-scoped recovery synchronization outside the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const scope = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateRecoveryActorScope.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateRecoveryActorScope');
    expect(page).not.toContain('activeUpdateRecoveryActorRef');
    expect(page).not.toContain('activeDeleteRecoveryActorRef');
    expect(scope).toContain('readUpdateRecoveryForActor(current.currentUserId)');
    expect(scope).toContain('readDeleteRecoveryForActor(current.currentUserId)');
    expect(scope).toContain('current.clearDeleteTarget()');
    expect(scope).toContain('current.clearEditingTemplate()');
    expect(scope).toContain('sameWorkflowTemplateUpdateRecovery');
    expect(scope).toContain('sameWorkflowTemplateDeleteRecovery');
  });

  it('keeps browser storage access in a dedicated recovery adapter', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const storage = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/workflowTemplateRecoveryBrowserStorage.ts'), 'utf8');

    expect(page).toContain('workflowTemplateRecoveryBrowserStorage');
    expect(page).not.toContain('window.sessionStorage');
    expect(page).not.toContain('window.localStorage');
    expect(storage).toContain('readWorkflowTemplateDeleteRecovery');
    expect(storage).toContain('readWorkflowTemplateUpdateRecovery');
    expect(storage).toContain('getSessionStorage');
    expect(storage).toContain('getLocalStorage');
  });

  it('keeps create recovery storage outside the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const storage = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowTemplateCreateRecovery.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1_900);
    expect(storage.split('\n').length).toBeLessThanOrEqual(220);
    expect(page).toContain("from '../components/workflow/WorkflowTemplateRecoveryNotices'");
    expect(page).toContain("from './workflowTemplateCreateRecovery'");
    expect(page).not.toMatch(/function\s+(workflowTemplateCreateRecoveryStorageKey|isWorkflowTemplateCreatePayload)\s*\(/);
    expect(storage).toContain('readWorkflowTemplateCreateRecovery');
    expect(storage).toContain('persistWorkflowTemplateCreateRecovery');
  });

  it('keeps delete submission and result verification outside the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const flow = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateDeleteFlow.ts'), 'utf8');
    const recovery = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateDeleteRecovery.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateDeleteRecovery');
    expect(page).toContain('useWorkflowTemplateDeleteFlow');
    expect(page).toContain('await deleteFlow.confirmDelete(recovery)');
    expect(page).not.toContain("method: 'DELETE'");
    expect(page).not.toContain('const verifyTemplateDeleteStatus = async');
    expect(flow).toContain("method: 'DELETE'");
    expect(flow).toContain('actorGenerationRef');
    expect(flow).toContain('activeSubmissionRef.current === ticket');
    expect(recovery).toContain('Cache-Control');
    expect(recovery).toContain('response.status === 404');
    expect(recovery).not.toContain("method: 'DELETE'");
  });

  it('binds delete confirmation to the account that opened it', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');

    expect(page).toContain('deleteTargetActorId !== currentUserId');
    expect(page).toContain('deleteTargetActorId === currentUserId');
    expect(page).toContain('setDeleteTargetActorId(null)');
  });

  it('invalidates template detail reads when the account scope changes', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const selection = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateSelection.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateSelection');
    expect(page).toContain('templateSelection.loadForEdit(id, name)');
    expect(page).not.toContain('templateDetailReadGenerationRef');
    expect(selection).toContain('generationRef.current += 1');
    expect(selection).toContain('activeRequestRef.current = null');
    expect(selection).toContain('generationRef.current === ticket.generation');
    expect(selection).toContain('activeRequestRef.current === ticket');
  });

  it('keeps update submission in a dedicated flow while verification stays GET-only', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const preparation = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateUpdatePreparation.ts'), 'utf8');
    const flow = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateUpdateFlow.ts'), 'utf8');
    const recovery = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateUpdateRecovery.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateUpdateRecovery');
    expect(page).toContain('useWorkflowTemplateUpdateFlow');
    expect(page).toContain('useWorkflowTemplateUpdatePreparation');
    expect(page).toContain('const handleUpdate = updatePreparation.prepare');
    expect(page).toContain('const invalidNode = findFirstInvalidWorkflowNode(formData.nodes, shadowLogs)');
    expect(preparation).toContain('await optionsRef.current.update(recovery)');
    expect(preparation).toContain('createWorkflowTemplateUpdateRequestFingerprint');
    expect(preparation).toContain('isCurrentTicket(ticket)');
    expect(page).not.toContain("method: 'PUT'");
    expect(flow).toContain("method: 'PUT'");
    expect(flow).toContain('actorGenerationRef');
    expect(flow).toContain('activeSubmissionRef.current === ticket');
    expect(page).not.toContain('const verifyTemplateUpdateStatus = async');
    expect(recovery).toContain('update-requests/');
    expect(recovery).not.toContain("method: 'PUT'");
    expect(recovery).toContain('requestGeneration');
  });

  it('keeps create submit and recovery orchestration in a dedicated flow hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/WorkflowDesigner.tsx'), 'utf8');
    const flow = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateCreateFlow.ts'), 'utf8');
    const recovery = fs.readFileSync(path.join(projectRoot, 'src/pages/workflowDesigner/useWorkflowTemplateCreateRecovery.ts'), 'utf8');

    expect(page).toContain('useWorkflowTemplateCreateFlow');
    expect(page).toContain('const invalidNode = findFirstInvalidWorkflowNode(formData.nodes, shadowLogs)');
    expect(page).toContain('await createTemplate(payload)');
    expect(page).not.toContain("method: 'POST'");
    expect(flow).toContain("method: 'POST'");
    expect(flow).toContain('persistWorkflowTemplateCreateRecovery');
    expect(flow).toContain('actorGenerationRef');
    expect(page).not.toContain('const verifyTemplateCreateStatus = async');
    expect(recovery).toContain('create-requests/');
    expect(recovery).toContain('actorScopeGenerationRef');
    expect(recovery).not.toContain('fetchTemplates()');
    expect(recovery).not.toContain("method: 'POST'");
  });
});
