import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('retrospective detail recovery storage boundary', () => {
  it('keeps recovery parsing and storage helpers outside the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const storage = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetailRecoveryStorage.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1_850);
    expect(storage.split('\n').length).toBeLessThanOrEqual(320);
    expect(page).not.toContain("from './retrospectiveDetailRecoveryStorage'");
    expect(page).not.toMatch(/function\s+(parsePendingRetroActionCreate|parsePendingRetroActionUpdate|parsePendingRetroSummaryUpdate|serializeRecoveryMarker)\s*\(/);
    expect(storage).toContain('writeRecoveryMarkerAndReadBack');
    expect(storage).toContain('parsePendingRetroSnapshot');
  });

  it('keeps initial detail and daily-risk reads in a scoped page hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const dataHook = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetrospectiveDetailData.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1_800);
    expect(page).toContain('useRetrospectiveDetailData');
    expect(page).not.toContain('detailRequestSequenceRef');
    expect(dataHook).toContain('detailRequestSequenceRef');
    expect(dataHook).toContain('risksRequestSequenceRef');
    expect(dataHook).toContain('currentRetroIdRef.current !== retroId');
    expect(dataHook).toContain('onDetailLoaded(result)');
  });

  it('keeps summary mutation and recovery in a scoped page hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const summaryWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetrospectiveSummaryWorkflow.ts'), 'utf8');

    expect(page).toContain('useRetrospectiveSummaryWorkflow');
    expect(page).not.toMatch(/updateRetrospective\(|getRetrospectiveUpdateRequestStatus\(/);
    expect(summaryWorkflow).toContain('handleSaveSummary');
    expect(summaryWorkflow).toContain('updateRetrospective');
    expect(summaryWorkflow).toContain('verifyPendingSummaryUpdate');
  });

  it('keeps action update writes and recovery out of the retrospective page', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const actionWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetroActionUpdateWorkflow.ts'), 'utf8');

    expect(page).toContain('useRetroActionUpdateWorkflow');
    expect(page).not.toMatch(/\b(updateRetroAction|getRetroActionUpdateRequestStatus)\s*\(/);
    expect(page).not.toContain('const handleUpdateAction = async');
    expect(actionWorkflow).toContain('handleUpdateAction');
    expect(actionWorkflow).toContain('verifyPendingActionUpdate');
    expect(actionWorkflow).toContain('retryPendingActionUpdate');
    expect(actionWorkflow).toContain('actionDraftRestoreSignal');
    expect(actionWorkflow).toContain('actionUpdateAutoRecoveryTokensRef');
  });

  it('keeps action creation and its result recovery in a scoped hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const actionWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetroActionCreateWorkflow.ts'), 'utf8');

    expect(page).toContain('useRetroActionCreateWorkflow');
    expect(page).not.toMatch(/\b(createRetroAction|getRetroActionCreateRequestStatus)\s*\(/);
    expect(page).not.toContain('const handleCreateAction = async');
    expect(actionWorkflow).toContain('writeRecoveryMarkerAndReadBack');
    expect(actionWorkflow).toContain('verifyPendingActionCreate');
    expect(actionWorkflow).toContain('handleRetryPendingActionCreate');
  });

  it('keeps snapshot creation and read-only result verification in a scoped hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const snapshotWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetroSnapshotWorkflow.ts'), 'utf8');

    expect(page).toContain('useRetroSnapshotWorkflow');
    expect(page).not.toMatch(/\bgenerateRetroSnapshot\s*\(/);
    expect(page).not.toContain('const verifySnapshotRecovery = useCallback');
    expect(snapshotWorkflow).toContain('generateRetroSnapshot');
    expect(snapshotWorkflow).toContain('getRetrospectiveDetailForRecovery');
    expect(snapshotWorkflow).toContain('activeCheckRef.current === check');
    expect(snapshotWorkflow).toContain('isCurrentSnapshotScope');
  });

  it('keeps publish and archive writes, recovery and readback in a scoped hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/RetrospectiveDetailPage.tsx'), 'utf8');
    const transitionWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/retrospectiveDetail/useRetroTransitionWorkflow.ts'), 'utf8');

    expect(page).toContain('useRetroTransitionWorkflow');
    expect(page).not.toMatch(/\b(publishRetrospective|archiveRetrospective|readRetroTransitionRecovery|persistRetroTransitionRecovery|clearRetroTransitionRecovery)\s*\(/);
    expect(page).not.toContain('const executeTransition = async');
    expect(transitionWorkflow).toContain('publishRetrospective');
    expect(transitionWorkflow).toContain('archiveRetrospective');
    expect(transitionWorkflow).toContain('reconcileTransition');
    expect(transitionWorkflow).toContain('activeCheckRef.current === check');
  });
});
