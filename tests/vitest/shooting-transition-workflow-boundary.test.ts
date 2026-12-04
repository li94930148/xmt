import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('shooting transition workflow boundary', () => {
  it('keeps confirmed delete and completion mutations out of the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Shooting.tsx'), 'utf8');
    const workflow = fs.readFileSync(path.join(projectRoot, 'src/pages/useShootingTransitionWorkflow.ts'), 'utf8');
    const storage = fs.readFileSync(path.join(projectRoot, 'src/pages/shootingMutationRecoveryStorage.ts'), 'utf8');

    expect(page).toContain('useShootingTransitionWorkflow');
    expect(page).toContain('const handleConfirm = async');
    expect(page).not.toContain('const handleDelete = async');
    expect(page).not.toContain('const handleComplete = async');
    expect(page).not.toContain('getShootingDeleteStatus(');
    expect(page).not.toContain('getShootingCompletionStatus(');
    expect(workflow).toContain('persistPendingShootingDeleteVerification');
    expect(workflow).toContain('persistPendingShootingCompletionVerification');
    expect(workflow).toContain('getShootingDeleteStatus(pending.id)');
    expect(workflow).toContain('getShootingCompletionStatus(pending.id)');
    expect(workflow).toContain('onUncertainOperation()');
    expect(storage).toContain('loadPendingShootingDeleteVerification');
    expect(storage).toContain('loadPendingShootingCompletionVerification');
  });
});
