import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('publishing page module boundaries', () => {
  it('keeps the route focused on composition and within the page budgets', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Publishing.tsx'), 'utf8');
    const douyinModel = fs.readFileSync(path.join(projectRoot, 'src/pages/publishing/usePublishingDouyinLink.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(500);
    expect((page.match(/\buseEffect\s*\(/g) ?? []).length).toBeLessThanOrEqual(3);
    expect(douyinModel.split('\n').length).toBeLessThanOrEqual(800);
    expect(page).toContain('usePublishingDouyinLink(');
    expect(page).toContain('<PublishingRecoveryAlerts');
    expect(page).toContain('<PublishingFormDialog');
    expect(page).toContain('<PublishingDouyinLinkDialog');
  });
});
