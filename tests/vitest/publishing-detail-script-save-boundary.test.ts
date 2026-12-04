import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('publishing detail script-save boundary', () => {
  it('keeps save recovery orchestration outside the route component', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/PublishingDetail.tsx'), 'utf8');
    const workflow = fs.readFileSync(
      path.join(projectRoot, 'src/pages/publishing/usePublishingDetailScriptSaveWorkflow.ts'),
      'utf8',
    );
    const recovery = fs.readFileSync(
      path.join(projectRoot, 'src/pages/publishing/publishingScriptSaveRecovery.ts'),
      'utf8',
    );

    expect(page).toContain('usePublishingDetailScriptSaveWorkflow(');
    expect(page).not.toMatch(/\bupdatePublishing\s*\(/);
    expect(page).not.toContain('const verifyPendingScriptSave');
    expect(page).not.toContain('const handleSaveScript');
    expect(page).not.toContain('xmt:publishing-script-save-pending');

    expect(workflow).toContain('updatePublishing(');
    expect(workflow).toContain('getPublishingById(');
    expect(workflow).toContain('getPublishingScriptVersions(');
    expect(workflow).toContain('useAuthStore.subscribe');
    expect(workflow).toContain('actorGeneration');
    expect(recovery).toContain('createPublishingScriptSaveRequestId');
    expect(recovery).toContain('sameSaveAttempt');
  });
});
