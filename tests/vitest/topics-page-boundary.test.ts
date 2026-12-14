import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TopicDetailSaveRecovery } from '../../src/pages/topicDetailSaveRecovery';
import TopicDetailSaveSection from '../../src/pages/topicDetail/TopicDetailSaveSection';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
type SaveSectionProps = ComponentProps<typeof TopicDetailSaveSection>;

const emptyDraft = {
  title: '',
  description: '',
  outline: '',
  details: { assignee_id: 0, deadline: '', platform: '' },
  parsedFields: { projectBackground: '', targetAudience: '' },
};

const baseSaveProps: SaveSectionProps = {
  isEditing: true,
  isAggregateSaving: false,
  saveDisabled: false,
  cancelDisabled: false,
  permissionWriteBlockedNotice: null,
  cancelClassName: 'cancel-action',
  onSave: () => {},
  onCancel: () => {},
  feedback: null,
  recoveryMode: 'none',
  recovery: null,
  verifying: false,
  recoveryNotice: '',
  onVerify: () => {},
  onRetry: () => {},
  onAdoptServer: () => {},
  onKeepLocal: () => {},
  onReadAgain: () => {},
};

function renderSaveSection(overrides: Partial<SaveSectionProps> = {}) {
  return renderToStaticMarkup(createElement(TopicDetailSaveSection, { ...baseSaveProps, ...overrides }));
}

describe('topics page module boundaries', () => {
  it('keeps the route page under 500 lines and its data hook under 800', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Topics.tsx'), 'utf8');
    const model = fs.readFileSync(path.join(projectRoot, 'src/pages/topics/useTopicsPage.tsx'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(500);
    expect(model.split('\n').length).toBeLessThanOrEqual(800);
    expect((model.match(/\buseEffect\s*\(/g) ?? []).length).toBeLessThanOrEqual(3);
    expect(page).toContain('useTopicsPage()');
    expect(model).toContain('getTopics({');
  });

  it('keeps TopicDetail outline editing and save recovery presentation in focused components', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const outlineSection = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/TopicDetailOutlineSection.tsx'), 'utf8');
    const saveSection = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/TopicDetailSaveSection.tsx'), 'utf8');
    const handoffHook = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicProductionHandoff.ts'), 'utf8');

    expect(detailPage.split('\n').length).toBeLessThanOrEqual(2070);
    expect(detailPage).toContain('useTopicProductionHandoff');
    expect(detailPage).not.toContain('const handleStartProduction');
    expect(handoffHook).toContain('startOrResumeTopicProduction');
    expect(detailPage).toContain('<TopicDetailOutlineSection');
    expect(detailPage).toContain('<TopicDetailSaveSection');
    expect(detailPage).not.toContain('data-testid="topic-save-recovery"');
    expect(outlineSection).toContain('ariaLabel="选题剧本大纲"');
    expect(outlineSection).toContain('<TopicOutlineVersionHistory');
    expect(saveSection).toContain('data-testid="topic-save-recovery"');
    expect(saveSection).toContain('按原${recovery.versionAction');
  });

  it('keeps workflow progress, recovery prompts, and stage actions in a focused component', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const workflowActions = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/TopicWorkflowActions.tsx'), 'utf8');

    expect(detailPage.split('\n').length).toBeLessThanOrEqual(2000);
    expect(detailPage).toContain('<TopicWorkflowActions');
    expect(workflowActions).toContain('data-testid="topic-production-handoff-recovery"');
    expect(workflowActions).toContain('data-testid="topic-status-recovery"');
    expect(workflowActions).toContain('当前阶段缺少');
    expect(workflowActions).toContain('推进到下一阶段');
  });

  it('keeps stage writes and readback in a hook while route exit protection stays shared', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const statusWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicStatusWorkflow.ts'), 'utf8');

    expect(detailPage.split('\n').length).toBeLessThanOrEqual(1650);
    expect(detailPage).toContain('useTopicStatusWorkflow({');
    expect(detailPage).not.toContain('const handleUpdateStatus');
    expect(statusWorkflow).toContain('updateTopicStatus(requestedTopicId, status)');
    expect(statusWorkflow).toContain('loadPendingTopicStatusWrite(actorId, topicId)');
    expect(statusWorkflow).toContain('只读核实');
    expect(statusWorkflow).toContain('不会再次提交');
    expect(detailPage).toContain('pendingStatusLeaveAttempt');
    expect(detailPage).toContain("window.addEventListener('beforeunload', warnBeforeUnload)");
    expect(detailPage).toContain('pendingTopicAuditRecovery');
  });

  it('keeps stage-record repair and readback in its own scope-aware hook', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const stageRepair = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicStageRecordRepair.ts'), 'utf8');

    expect(detailPage).toContain('useTopicStageRecordRepair({');
    expect(detailPage).not.toContain('const handleRepairStageRecord');
    expect(stageRepair).toContain('repairCurrentTopicStageRecord(requestedTopicId, topic.status)');
    expect(stageRepair).toContain("getTopic(topicId, { cache: 'no-store' })");
    expect(stageRepair).toContain("getTopic(requestedTopicId, { cache: 'no-store' })");
    expect(stageRepair).toContain('useAuthStore.getState().user?.id !== actorId');
    expect(stageRepair).toContain('status === 409');
    expect(stageRepair).toContain('!hasValidStageRecordPresence(refreshed)');
    expect(stageRepair).toContain('服务端已确认结果，但页面刷新失败');
  });

  it('keeps audit submission and recovery in a scope-aware hook while route guards stay shared', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const auditWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicAuditWorkflow.ts'), 'utf8');

    expect(detailPage.split('\n').length).toBeLessThanOrEqual(1400);
    expect(detailPage).toContain('useTopicAuditWorkflow({');
    expect(detailPage).not.toContain('const handleAudit');
    expect(detailPage).not.toContain('const verifyAuditStatus');
    expect(detailPage).toContain('pendingStatusLeaveAttempt');
    expect(detailPage).toContain("window.addEventListener('beforeunload', warnBeforeUnload)");
    expect(auditWorkflow).toContain('persistTopicAuditRecovery(window.sessionStorage, pending)');
    expect(auditWorkflow).toContain('await auditTopic(pending.topicId');
    expect(auditWorkflow).toContain('isCurrentRecovery(pending)');
    expect(auditWorkflow).toContain('useAuthStore.getState().user?.id');
    expect(auditWorkflow).toContain('getAuditVerificationKey(pending)');
    expect(auditWorkflow).toContain('confirmAuditRetry');
    expect(auditWorkflow).toContain('不会自动重发');
  });

  it('keeps aggregate save orchestration in a focused hook and page saves on the editor bridge', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const saveRecovery = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicDetailSaveRecovery.ts'), 'utf8');
    const aggregateSave = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicDetailAggregateSave.ts'), 'utf8');

    expect(detailPage.split('\n').length).toBeLessThanOrEqual(1200);
    expect(detailPage).toContain('useTopicDetailSaveRecovery({');
    expect(detailPage).toContain('useTopicDetailAggregateSave({');
    expect(detailPage).not.toContain('const persistTopicAggregate =');
    expect(aggregateSave).toContain('const persistTopicAggregate = useCallback(');
    expect(aggregateSave).toContain('aggregatePersistCommandRef.current = persistTopicAggregate');
    expect(aggregateSave).toContain('aggregateSaveGateRef.current.run');
    expect(detailPage).toContain('pendingStatusLeaveAttempt');
    expect(detailPage).not.toContain('const reconcileTopicSaveReadback =');
    expect(detailPage).not.toContain('const adoptServerTopicSaveConflict');
    expect(saveRecovery).toContain('topicMatchesDetailSaveTarget(latest, recovery.target)');
    expect(saveRecovery).toContain('topicMatchesDetailSaveTarget(latest, recovery.baseline)');
    expect(saveRecovery).toContain('useAuthStore.getState().user?.id');
    expect(saveRecovery).toContain('retryingTopicSaveRef.current.has(scopeKey)');
    expect(saveRecovery).toContain('按原操作重试');
  });

  it('keeps initial topic and outline history reads in a focused data hook', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const topicData = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicDetailData.ts'), 'utf8');

    expect(detailPage).toContain('useTopicDetailData({');
    expect(detailPage).not.toContain('detailRequestSequenceRef');
    expect(topicData).toContain('const requestId = ++detailRequestSequenceRef.current');
    expect(topicData).toContain('await getTopic(parseInt(id!, 10))');
    expect(topicData).toContain('await getTopicOutlineVersions(topicData.id)');
    expect(topicData).toContain("setTopicSaveRecovery(recovery, 'unknown')");
    expect(topicData).toContain('reloadOutlineVersions');
  });

  it('keeps manual editor save snapshots and version intent in a focused hook', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const manualSave = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicDetailManualSave.ts'), 'utf8');

    expect(detailPage).toContain('useTopicDetailManualSave({');
    expect(detailPage).not.toContain('const performTopicManualSave');
    expect(detailPage).not.toContain('manualSaveSnapshotsRef');
    expect(manualSave).toContain('manualSaveSnapshotsRef.current.set(saveRevision, saveSnapshot)');
    expect(manualSave).toContain('context.contentRevision');
    expect(manualSave).toContain('pendingTopicVersionActionRef.current = versionAction');
    expect(manualSave).toContain('pendingTopicVersionActionRef.current = null');
    expect(manualSave).toContain("result.status === 'already_destroyed'");
    expect(detailPage).toContain('save: performTopicManualSave');
  });

  it('keeps assignee directory loading and stale response protection in a focused hook', () => {
    const detailPage = fs.readFileSync(path.join(projectRoot, 'src/pages/TopicDetail.tsx'), 'utf8');
    const directoryHook = fs.readFileSync(path.join(projectRoot, 'src/pages/topicDetail/useTopicAssigneeDirectory.ts'), 'utf8');

    expect(detailPage).toContain('useTopicAssigneeDirectory({');
    expect(detailPage).toContain('enabled: !requestedOutlineVersion && Boolean(topic');
    expect(detailPage).not.toContain('const loadUserDirectory');
    expect(detailPage).toContain('重新加载负责人名单');
    expect(directoryHook).toContain('const usersData = await getAssignableTopicUsers(requestedTopicId)');
    expect(directoryHook).toContain('requestScope !== scopeRef.current');
    expect(directoryHook).toContain('Number(currentTopicIdRef.current) !== requestedTopicId');
    expect(directoryHook).toContain("setUserDirectoryLoadState('error')");
  });

  it('preserves the explicit original-version retry and recovery role', () => {
    const recovery: TopicDetailSaveRecovery = {
      version: 1,
      userId: 8,
      topicId: 12,
      baseline: emptyDraft,
      target: emptyDraft,
      versionAction: 'major',
      phase: 'uncertain',
    };
    const retryMarkup = renderSaveSection({ recoveryMode: 'retryable', recovery });
    const invalidMarkup = renderSaveSection({ recoveryMode: 'invalid', recoveryNotice: '本地恢复记录无法读取' });

    expect(retryMarkup).toContain('按原大版本操作重试');
    expect(retryMarkup).toContain('data-reactbits-button="primary"');
    expect(invalidMarkup).toContain('role="alert"');
    expect(invalidMarkup).toContain('本地恢复记录无法读取');
    expect(invalidMarkup).toContain('重新读取并采用服务端内容');
  });

  it('keeps open topic drafts visible while locking writes after edit permission changes', () => {
    const markup = renderSaveSection({
      saveDisabled: true,
      permissionWriteBlockedNotice: '编辑权限已被收回；当前草稿已保留。',
    });
    expect(markup).toContain('data-testid="topic-permission-write-blocked"');
    expect(markup).toContain('编辑权限已被收回');
    expect(markup).toMatch(/<button[^>]*disabled=""/);
    expect(markup).toContain('取消');
  });
});
