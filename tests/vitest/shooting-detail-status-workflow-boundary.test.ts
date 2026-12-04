import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('shooting detail status workflow boundary', () => {
  it('keeps stage transition writes and recovery outside the detail page', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ShootingDetail.tsx'), 'utf8');
    const workflow = fs.readFileSync(path.join(projectRoot, 'src/pages/useShootingDetailStatusWorkflow.ts'), 'utf8');

    expect(page).toContain('useShootingDetailStatusWorkflow');
    expect(page).toContain('restoreStatusForLoadedDetail(result)');
    expect(page).not.toContain('const handleStatusChange =');
    expect(page).not.toContain('persistPendingShootingStatusVerification(');
    expect(page).not.toContain('removeStoredShootingStatusVerification(');
    expect(workflow).toContain('persistPendingShootingStatusVerification');
    expect(workflow).toContain('removeStoredShootingStatusVerification');
    expect(workflow).toContain('verifyPendingShootingStatus');
    expect(workflow).toContain('isCurrentScope');
    expect(workflow).toContain('explicitRetry');
  });
});
