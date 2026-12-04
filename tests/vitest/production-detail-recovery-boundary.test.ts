import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('production detail recovery notice boundary', () => {
  it('keeps route-scoped detail and linked history reads in a read-only data hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ProductionDetail.tsx'), 'utf8');
    const reads = fs.readFileSync(path.join(projectRoot, 'src/pages/production/useProductionDetailReadData.ts'), 'utf8');
    const mutations = fs.readFileSync(path.join(projectRoot, 'src/pages/production/productionDetailMutationHandlers.ts'), 'utf8');

    expect(page).toContain('useProductionDetailReadData');
    expect(page).not.toContain('const fetchData = useCallback');
    expect(reads).toContain('useAuthStore.subscribe');
    expect(reads).toContain('actorGenerationRef.current += 1');
    expect(reads).toContain('getProductionByIdForRecovery');
    expect(reads).toContain('getProductionHistory');
    expect(reads).not.toMatch(/\.(?:createProduction|updateProduction|deleteProduction)\s*\(/);
    expect(page).toContain('createProductionDetailMutationHandlers');
    expect(mutations).toContain('.updateProduction(');
    expect(mutations).toContain('.deleteProduction(');
  });

  it('keeps recovery messaging and actions in a focused presentation component', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ProductionDetail.tsx'), 'utf8');
    const notices = fs.readFileSync(path.join(projectRoot, 'src/pages/production/ProductionRecoveryAlerts.tsx'), 'utf8');
    const workspace = fs.readFileSync(path.join(projectRoot, 'src/pages/production/ProductionDetailWorkspace.tsx'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(2350);
    expect(notices.split('\n').length).toBeLessThanOrEqual(250);
    expect(page).toContain('<ProductionDetailWorkspace');
    expect(workspace).toContain('<ProductionRecoveryAlerts');
    expect(notices).not.toMatch(/\buseEffect\s*\(/);
    expect(notices).not.toMatch(/\bfetch\s*\(/);

    for (const testId of [
      'production-status-transition-recovery',
      'production-status-transition-confirm-retry',
      'production-status-transition-verify',
      'production-autosave-recovery',
      'production-autosave-recovery-blocked',
      'production-autosave-draft-storage-error',
      'production-autosave-conflict',
    ]) {
      expect(notices).toContain(testId);
    }
  });

  it('keeps material-draft navigation recovery in its own hook without moving page data access', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ProductionDetail.tsx'), 'utf8');
    const navigation = fs.readFileSync(path.join(projectRoot, 'src/pages/production/useProductionMaterialDraftLeaveGuard.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1800);
    expect(page).toContain('useProductionMaterialDraftLeaveGuard');
    expect(page).not.toContain('pendingMaterialDraftNavigationRef');
    expect(navigation).toContain('useRouteNavigationGuard(active, handleRouteNavigationAttempt)');
    expect(navigation).toContain('collaboration_unconfirmed');
    expect(navigation).toContain('稿件恢复尚未完成');
    expect(navigation).toContain('创作资料仍在保存');
    expect(navigation).not.toMatch(/\bfetch\s*\(/);
  });

  it('keeps transition verification read-only in its hook and mutations on the page', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/ProductionDetail.tsx'), 'utf8');
    const recovery = fs.readFileSync(path.join(projectRoot, 'src/pages/production/useProductionTransitionRecovery.ts'), 'utf8');
    const reads = fs.readFileSync(path.join(projectRoot, 'src/pages/production/useProductionDetailReadData.ts'), 'utf8');
    const mutations = fs.readFileSync(path.join(projectRoot, 'src/pages/production/productionDetailMutationHandlers.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1700);
    expect(page).toContain('useProductionTransitionRecovery');
    expect(page).not.toContain('const verifyPendingStatusTransition = useCallback');
    expect(page).toContain('createProductionDetailMutationHandlers');
    expect(mutations).toContain('.updateProduction(');
    expect(mutations).toContain('.deleteProduction(');
    expect(reads).toContain('if (!isCurrentRequest()) return \'stale\' as const;');
    expect(recovery).toContain('getProductionByIdForRecovery');
    expect(recovery).toContain('currentProductionIdRef');
    expect(recovery).not.toMatch(/\.(?:updateProduction|deleteProduction)\s*\(/);
  });
});
