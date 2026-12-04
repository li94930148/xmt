import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('shooting detail script version workflow boundary', () => {
  it('keeps manual version writes and recovery outside the detail page', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ShootingDetail.tsx'), 'utf8');
    const workflow = fs.readFileSync(path.join(projectRoot, 'src/pages/useShootingDetailScriptSaveWorkflow.ts'), 'utf8');

    expect(page).toContain('useShootingDetailScriptSaveWorkflow');
    expect(page).toContain('restoreForLoadedDetail(result.id)');
    expect(page).toContain("handleSaveScriptVersion('minor')");
    expect(page).toContain("handleSaveScriptVersion('major')");
    expect(page).not.toContain('const handleSaveScriptVersion =');
    expect(page).not.toContain('persistPendingShootingScriptSaveVerification(');
    expect(page).not.toContain('removeStoredShootingScriptSaveVerification(');
    expect(workflow).toContain('persistPendingShootingScriptSaveVerification');
    expect(workflow).toContain('removeStoredShootingScriptSaveVerification');
    expect(workflow).toContain('verifyPendingShootingScriptSave');
    expect(workflow).toContain('expected_content: expectedContent');
    expect(workflow).toContain('isCurrentScope');
  });
});
