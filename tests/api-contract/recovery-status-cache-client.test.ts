import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';

test('Recovery status cache client contracts', async () => {

  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; cache?: RequestCache }> = [];
  let topicResourceReadCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const pathname = new URL(url, 'http://localhost').pathname;
    requests.push({ url: pathname, cache: init?.cache });

    if (pathname === '/api/topics/13/resources') {
      const payload = topicResourceReadCount++ === 0
        ? { success: true, data: [] }
        : { data: [] };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/topics/13/asset-dimensions') {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/backup/create') {
      return new Response(JSON.stringify({ success: true, message: '备份创建成功', data: { name: 'xmt-test.db' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/backup/create-requests/')) {
      return new Response(JSON.stringify({ success: true, data: { state: 'not_found' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/backup/list') {
      return new Response(JSON.stringify({ success: true, data: [{ name: 'xmt-test.db', size: 16, created: '2026-11-26T00:00:00.000Z' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/backup/inventory') {
      return new Response(JSON.stringify({ success: true, data: { files: [], sources: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/backup/xmt-test.db') {
      return new Response(JSON.stringify({ success: true, data: null, message: '备份已删除' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (pathname === '/api/messages') {
      return new Response(JSON.stringify({
        success: true,
        data: [{ id: 7, title: '标准消息' }],
        pagination: { page: 2, limit: 5, total: 6 },
        summary: { total: 6, unread: 4, actionable: 3 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (pathname === '/api/messages/unread') {
      return new Response(JSON.stringify({ success: true, data: { unreadCount: 4 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/retrospectives/')) {
      return new Response(JSON.stringify({ data: { state: 'not_found' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (/^\/api\/workflow\/production\/\d+$/.test(pathname)) {
      return new Response(JSON.stringify({ success: true, data: { id: 77, topic_id: 9 }, id: 77, topic_id: 9 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/workflow/production') {
      const query = new URL(url, 'http://localhost').searchParams;
      const data = [{ id: 77, topic_id: 9 }];
      const payload = query.has('page')
        ? { success: true, data, total: 1, page: Number(query.get('page')), limit: Number(query.get('limit')) }
        : { success: true, data };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/messages/clear-requests/')) {
      return new Response(JSON.stringify({ state: 'cleared', deletedCount: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/messages/read-all-requests/')) {
      return new Response(JSON.stringify({ state: 'processed', updatedCount: 3 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const messageReadMatch = pathname.match(/^\/api\/messages\/(\d+)\/read-status$/);
    if (messageReadMatch) {
      return new Response(JSON.stringify({
        success: true,
        data: { state: 'available', id: Number(messageReadMatch[1]), read: false },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/calendar/create-request/')) return new Response(null, { status: 404 });
    if (pathname === '/api/inspirations/create-request/inspiration-create-key') {
      return new Response(JSON.stringify({ success: true, data: { id: 30, inspiration: { id: 30, title: '标准创建状态' } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/inspirations/vote-requests/inspiration-vote-key') {
      return new Response(JSON.stringify({
        success: true,
        data: { inspirationId: 30, processedVoted: true, voted: true, votes: 1 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (pathname.startsWith('/api/inspirations/create-request/')
      || pathname.startsWith('/api/inspirations/vote-requests/')) return new Response(null, { status: 404 });
    if (pathname.startsWith('/api/workflow/production/create-request/')
      || pathname.startsWith('/api/workflow/shooting/create-request/')
      || pathname.startsWith('/api/workflow/publishing/create-request/')) {
      return new Response(null, { status: 404 });
    }
    if (pathname === '/api/topics/13' || pathname === '/api/inspirations/31'
      || pathname === '/api/workflow/shooting/35' || pathname === '/api/workflow/publishing/41') {
      return new Response(null, { status: 404 });
    }
    if (pathname === '/api/inspirations') {
      return new Response(JSON.stringify({
        success: true,
        data: [{ id: 30, title: '标准灵感列表项' }],
        pagination: { page: 1, limit: 20, total: 1 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (pathname === '/api/inspirations/32' || pathname === '/api/inspirations/72') {
      return new Response(JSON.stringify({ success: true, data: { inspiration: { id: Number(pathname.split('/').at(-1)) }, comments: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/inspirations/73') {
      return new Response(JSON.stringify({ inspiration: { id: Number(pathname.split('/').at(-1)) }, comments: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/report-summaries/monthly/requests/')
      || pathname.startsWith('/api/report-summaries/yearly/requests/')) {
      if (pathname.endsWith('/monthly-summary-processed-key')) {
        return new Response(JSON.stringify({
          success: true,
          data: { status: 'processed', data: { year: 2026, month: 10, work_summary_md: '已保存' } },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (pathname.endsWith('/monthly-summary-conflict-key')) {
        return new Response(JSON.stringify({
          success: false,
          error: '请求指纹冲突',
          code: 'REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT',
          data: { status: 'conflict' },
        }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      }
      if (pathname.includes('/monthly/requests/')) {
        return new Response(JSON.stringify({ success: true, data: { status: 'not_found' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ status: 'not_found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/workflow/production/77/review-threads') {
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.includes('/review-threads/requests/')
      || pathname.includes('/replies/requests/')
      || pathname.includes('/status-requests/')) {
      return new Response(JSON.stringify({ status: 'not_found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/backup/create-requests/')
      || pathname.startsWith('/api/announcements/create-request/')) {
      return new Response(JSON.stringify({ state: 'not_found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/users') {
      return new Response(JSON.stringify({ success: true, data: [], pagination: { total: 0, page: 1, limit: 20 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/users/assignable-roles') {
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/users/logs' || pathname === '/api/users/activity-logs') {
      return new Response(JSON.stringify({ success: true, data: [], pagination: { total: 0, page: 1, limit: 20 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (/^\/api\/users\/\d+$/.test(pathname)) {
      return new Response(JSON.stringify({ success: true, data: { id: Number(pathname.split('/').at(-1)), username: 'cache-test', enabled: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname.startsWith('/api/users/')) {
      return new Response(JSON.stringify({ state: 'not_found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/api/achievements') {
      return new Response(JSON.stringify({ success: true, data: [{ id: 9, name: '标准成就' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ data: { state: 'not_found' }, state: 'not_found', status: 'not_found' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const inspirations = await import('../../src/api/inspirations.js');
    const retrospectives = await import('../../src/api/retrospectives.js');
    const users = await import('../../src/api/users.js');
    const workflow = await import('../../src/api/workflow.js');
    const topics = await import('../../src/api/topics.js');
    const messages = await import('../../src/api/messages.js');
    const workflowTemplateDetails = await import('../../src/api/workflowTemplateDetails.js');
    const resourceCenter = await import('../../src/api/resourceCenter.js');
    const backup = await import('../../src/api/backup.js');
    const announcements = await import('../../src/api/announcements.js');
    const anonymousFeedback = await import('../../src/api/anonymousFeedback.js');
    const templates = await import('../../src/api/templates.js');
    const dailyReports = await import('../../src/api/dailyReports.js');
    const calendar = await import('../../src/api/calendar.js');
    const creatorCenter = await import('../../src/api/creatorCenter.js');
    const achievementsApi = await import('../../src/api/achievements.js');

    assert.deepEqual(await inspirations.getInspirationCreateRequest('inspiration-create-key'), {
      id: 30,
      inspiration: { id: 30, title: '标准创建状态' },
      deleted: false,
    });
    assert.deepEqual(await inspirations.getInspirationVoteRequest('inspiration-vote-key'), {
      inspirationId: 30,
      processedVoted: true,
      voted: true,
      votes: 1,
    });

    assert.deepEqual(await retrospectives.getRetrospectiveCreateRequestStatus('retro-create-key'), { state: 'not_found' });
    assert.deepEqual(await retrospectives.getRetrospectiveUpdateRequestStatus(17, 'retro-update-key'), { state: 'not_found' });
    assert.deepEqual(await retrospectives.getRetroActionCreateRequestStatus(17, 'retro-action-create-key'), { state: 'not_found' });
    assert.deepEqual(await retrospectives.getRetroActionUpdateRequestStatus(19, 'retro-action-update-key'), { state: 'not_found' });

    assert.deepEqual(await users.getUserCreateRequestStatus('user-create-key'), { state: 'not_found' });
    assert.deepEqual(await users.getUserUpdateRequestStatus('user-update-key', 23), { state: 'not_found' });
    assert.deepEqual(await users.getUserDeleteRequestStatus('user-delete-key', 29), { state: 'not_found' });

    assert.deepEqual(await workflow.getProductionCreateStatus('production-create-key'), { status: 'missing' });
    assert.deepEqual(await workflow.getShootingCreateStatus('shooting-create-key'), { status: 'missing' });
    assert.deepEqual(await workflow.getPublishingCreateStatus('publishing-create-key'), { status: 'missing' });

    assert.equal(await topics.getTopicDeleteStatus(13), 'missing');
    assert.equal(await inspirations.getInspirationDeleteStatus(31), 'missing');
    assert.equal(await inspirations.getInspirationDeleteStatus(32), 'present');
    assert.deepEqual(await inspirations.getInspirations({ page: 1, limit: 20 }), {
      data: [{ id: 30, title: '标准灵感列表项' }],
      total: 1,
    });
    await inspirations.getInspirationDetailForRecovery(72);
    await inspirations.getInspirationDetail(73);
    assert.deepEqual(await topics.getTopicResourcesForRecovery(13), [], 'recovery reads unwrap the standard response');
    assert.deepEqual(await topics.getTopicResources(13), [], 'ordinary reads retain legacy response compatibility');
    await resourceCenter.getContentTopicDimensions(13);
    assert.equal(await workflow.getShootingDeleteStatus(35), 'deleted');
    assert.deepEqual(await workflow.getShootingCompletionStatus(35), { state: 'missing' });
    assert.equal(await workflow.getPublishingDeleteStatus(41), 'deleted');
    assert.deepEqual(await workflow.getPublishingUpdateStatus(41, { status: 'published' }, { status: 'pending' }), { status: 'missing' });
    assert.equal((await workflow.getProductionByIdForRecovery(77)).id, 77);
    assert.equal((await workflow.getProductionById(77)).id, 77);
    assert.deepEqual(await workflow.getProduction(), [{ id: 77, topic_id: 9 }], 'legacy array callers receive the envelope data');
    assert.deepEqual(await workflow.getProduction({ page: 1, limit: 20 }), {
      data: [{ id: 77, topic_id: 9 }], total: 1, page: 1, limit: 20,
    }, 'paginated callers keep the legacy result shape after reading the envelope');
    assert.deepEqual(await workflow.getProductionReviewThreads(77, 'v1.0'), []);
    assert.deepEqual(await workflow.getProductionReviewThreadRequestStatus(77, 'thread-request', {
      version: 'v1.0',
      kind: 'comment',
      anchor: { quote: '', context: '', from: 0, to: 0 },
      summary: '隔离批注',
      proposed_text: null,
    }), { status: 'not_found' });
    assert.deepEqual(await workflow.getProductionReviewReplyRequestStatus(77, 5, 'reply-request', '隔离回复'), { status: 'not_found' });
    assert.deepEqual(await workflow.getProductionReviewStatusRequestStatus(77, 5, 'status-request', 'resolved'), { status: 'not_found' });
    await retrospectives.getRetrospectiveDetailForRecovery(17);
    await retrospectives.getRetrospectiveDetail(17);
    assert.equal((await topics.getTopicCreateRequestStatus('topic-create-key')).state, 'not_found');
    assert.deepEqual(await messages.getMessages({ page: 2, limit: 5 }), {
      data: [{ id: 7, title: '标准消息' }],
      total: 6,
      page: 2,
      limit: 5,
      summary: { total: 6, unread: 4, actionable: 3 },
    });
    assert.deepEqual(await messages.getUnreadCount(), { unreadCount: 4 });
    assert.deepEqual(await messages.getMessageReadStatus(42), { state: 'available', id: 42, read: false });
    assert.deepEqual(await messages.getMessageClearRequestStatus('clear-key'), { state: 'cleared', deletedCount: 2 });
    assert.deepEqual(await messages.getMessageReadAllRequestStatus('read-all-key'), { state: 'processed', updatedCount: 3 });
    await workflowTemplateDetails.requestWorkflowTemplateDetail(53, 'test-token', 'no-store');
    await workflowTemplateDetails.requestWorkflowTemplateDetail(53, 'test-token');
    await resourceCenter.getResourceCreateRequestStatus('resource-create-key');
    await resourceCenter.getResourceUpdateRequestStatus(61, 'resource-update-key');
    await resourceCenter.getResourceCategoryMutationRequestStatus('resource-category-key', 'a'.repeat(64));
    await users.getUsers({ page: 1, limit: 20 });
    await users.getUser(23);
    await users.getAssignableRoles();
    await users.getLogs({ page: 1, limit: 20 });
    await users.getActivityLogs({ page: 1, limit: 20, user_id: 23 });
    assert.deepEqual(await backup.getBackupCreateRequestStatus('backup-create-key'), { state: 'not_found' });
    assert.deepEqual(await backup.createBackup('backup-create-key'), { message: '备份创建成功', name: 'xmt-test.db' });
    assert.deepEqual(await backup.getBackupList(), [{ name: 'xmt-test.db', size: 16, created: '2026-11-26T00:00:00.000Z' }]);
    assert.deepEqual(await backup.getBackupInventory(), { files: [], sources: [] });
    await backup.deleteBackup('xmt-test.db');
    assert.deepEqual(await announcements.getAnnouncementCreateRequestStatus('announcement-create-key'), { state: 'not_found' });
    assert.equal(await anonymousFeedback.getAnonymousFeedbackSubmissionRequestStatus('feedback-submit-key', 'b'.repeat(64)), 'not_found');
    assert.equal(await anonymousFeedback.getAnonymousFeedbackDeleteRequestStatus(67, 'feedback-delete-key'), 'not_found');
    assert.equal(await anonymousFeedback.getAnonymousFeedbackUpdateRequestStatus(67, 'feedback-update-key', 'c'.repeat(64)), 'not_found');
    assert.equal((await templates.getTemplateMutationStatus('template-mutation-key', 'create', 'd'.repeat(64), null)).state, 'not_found');
    assert.equal((await dailyReports.getMonthlyRecordUpdateStatus(2026, 10, 'monthly-summary-key', 'e'.repeat(64))).status, 'not_found');
    assert.equal((await dailyReports.getYearlyRecordUpdateStatus(2026, 'yearly-summary-key', 'f'.repeat(64))).status, 'not_found');
    const recoveredSummary = await dailyReports.getMonthlyRecordUpdateStatus(2026, 10, 'monthly-summary-processed-key', 'e'.repeat(64));
    assert.equal(recoveredSummary.status, 'processed');
    if (recoveredSummary.status === 'processed') assert.equal(recoveredSummary.data.work_summary_md, '已保存');
    assert.deepEqual(
      await dailyReports.getMonthlyRecordUpdateStatus(2026, 10, 'monthly-summary-conflict-key', 'e'.repeat(64)),
      { status: 'conflict' },
    );
    assert.deepEqual(await calendar.getCalendarEventCreateStatus('calendar-create-key'), { status: 'missing' });
    assert.equal((await creatorCenter.getCreatorAgentBindingCodeRecovery('account-7', 'agent-binding-key')).status, 'not_found');
    await creatorCenter.getCreatorReports();
    assert.deepEqual(await achievementsApi.getAchievements(), [{ id: 9, name: '标准成就' }]);
    await achievementsApi.getMyAchievements();
    await achievementsApi.getAchievementProgress();
    await achievementsApi.getAchievementStats();
    await achievementsApi.getLeaderboard();
    await achievementsApi.getRecentAchievements();

    const requiredRecoveryPaths = [
      '/api/inspirations/create-request/inspiration-create-key',
      '/api/inspirations/vote-requests/inspiration-vote-key',
      '/api/retrospectives/create-requests/retro-create-key',
      '/api/retrospectives/17/update-requests/retro-update-key',
      '/api/retrospectives/17/actions/create-requests/retro-action-create-key',
      '/api/retrospectives/actions/19/update-requests/retro-action-update-key',
      '/api/users/create-requests/user-create-key',
      '/api/users/update-requests/user-update-key/23',
      '/api/users/delete-requests/user-delete-key/29',
      '/api/workflow/production/create-request/production-create-key',
      '/api/workflow/shooting/create-request/shooting-create-key',
      '/api/workflow/publishing/create-request/publishing-create-key',
      '/api/topics/13',
      '/api/topics/13/resources',
      '/api/messages',
      '/api/messages/unread',
      '/api/inspirations/72',
      '/api/topics/create-requests/topic-create-key',
      '/api/inspirations/31',
      '/api/workflow/shooting/35',
      '/api/workflow/publishing/41',
      '/api/workflow/production/77/review-threads/requests/thread-request',
      '/api/workflow/production/77/review-threads',
      '/api/workflow/production/77/review-threads/5/replies/requests/reply-request',
      '/api/workflow/production/77/review-threads/5/status-requests/status-request',
      '/api/messages/42/read-status',
      '/api/messages/clear-requests/clear-key',
      '/api/messages/read-all-requests/read-all-key',
      '/api/workflow-templates/53',
      '/api/resource-center/resources/create-requests/resource-create-key',
      '/api/resource-center/resources/61/update-requests/resource-update-key',
      '/api/resource-center/categories/mutation-requests/resource-category-key',
      '/api/backup/create-requests/backup-create-key',
      '/api/announcements/create-request/announcement-create-key',
      '/api/anonymous-feedback/submission-requests/feedback-submit-key',
      '/api/admin/anonymous-feedback/67/delete-requests/feedback-delete-key',
      '/api/admin/anonymous-feedback/67/update-requests/feedback-update-key',
      '/api/templates/requests/template-mutation-key',
      '/api/report-summaries/monthly/requests/monthly-summary-key',
      '/api/report-summaries/yearly/requests/yearly-summary-key',
      '/api/report-summaries/monthly/requests/monthly-summary-processed-key',
      '/api/report-summaries/monthly/requests/monthly-summary-conflict-key',
      '/api/calendar/create-request/calendar-create-key',
      '/api/creator-agent/binding-codes/requests/agent-binding-key',
      '/api/creator-agent/reports',
      '/api/achievements',
      '/api/achievements/me',
      '/api/achievements/progress',
      '/api/achievements/stats',
      '/api/achievements/leaderboard',
      '/api/achievements/recent',
    ];
    const requestedPaths = requests.map((request) => request.url);
    for (const path of requiredRecoveryPaths) {
      assert.ok(requestedPaths.includes(path), `${path} must be exercised by the recovery cache contract`);
    }
    const ordinaryDetailPaths = new Set([
      '/api/workflow/production/77',
      '/api/retrospectives/17',
      '/api/workflow-templates/53',
      '/api/inspirations/73',
      '/api/topics/13/resources',
    ]);
    for (const request of requests) {
      if (ordinaryDetailPaths.has(request.url) && request.cache === undefined) continue;
      assert.equal(request.cache, 'no-store', `${request.url} must bypass the browser cache`);
    }
    const productionDetailRequests = requests.filter((request) => request.url === '/api/workflow/production/77');
    assert.deepEqual(productionDetailRequests.map((request) => request.cache), ['no-store', undefined],
      'production recovery bypasses cache while ordinary detail reads keep their existing request behavior');
    const retrospectiveDetailRequests = requests.filter((request) => request.url === '/api/retrospectives/17');
    assert.deepEqual(retrospectiveDetailRequests.map((request) => request.cache), ['no-store', undefined],
      'retrospective recovery bypasses cache while ordinary detail reads keep their existing request behavior');
    const templateDetailRequests = requests.filter((request) => request.url === '/api/workflow-templates/53');
    assert.deepEqual(templateDetailRequests.map((request) => request.cache), ['no-store', undefined],
      'template recovery bypasses cache while regular template reads keep existing request behavior');
    const inspirationDetailRequests = requests.filter((request) => request.url === '/api/inspirations/72' || request.url === '/api/inspirations/73');
    assert.deepEqual(inspirationDetailRequests.map((request) => [request.url, request.cache]), [
      ['/api/inspirations/72', 'no-store'],
      ['/api/inspirations/73', undefined],
    ], 'inspiration recovery bypasses cache while ordinary detail reads keep existing request behavior');
    const topicResourceRequests = requests.filter((request) => request.url === '/api/topics/13/resources');
    assert.deepEqual(topicResourceRequests.map((request) => request.cache), ['no-store', undefined],
      'topic resource recovery bypasses cache while ordinary resource loading keeps its existing request behavior');

    const topicResourcesPanelSource = fs.readFileSync(new URL('../../src/components/topic/TopicResourcesPanel.tsx', import.meta.url), 'utf8');
    assert.equal((topicResourcesPanelSource.match(/getTopicResourcesForRecovery\(/g) || []).length, 2,
      'mutation verification and stored recovery use the uncached topic resource read');
    assert.equal((topicResourcesPanelSource.match(/getTopicResources\(/g) || []).length, 1,
      'ordinary topic resource loading keeps the existing request behavior');

    const workflowDesignerSource = fs.readFileSync(new URL('../../src/pages/WorkflowDesigner.tsx', import.meta.url), 'utf8');
    const templateSelectionSource = fs.readFileSync(
      new URL('../../src/pages/workflowDesigner/useWorkflowTemplateSelection.ts', import.meta.url),
      'utf8',
    );
    const templateRecoverySource = fs.readFileSync(
      new URL('../../src/pages/workflowDesigner/useWorkflowTemplateUpdateRecovery.ts', import.meta.url),
      'utf8',
    );
    assert.match(templateRecoverySource, /fetchTemplateDetail\(recovery\.templateId, token \|\| '', 'no-store'\)/,
      'template recovery bypasses cache through the focused recovery hook');
    assert.equal((templateRecoverySource.match(/fetchTemplateDetail\(recovery\.templateId, token \|\| '', 'no-store'\)/g) || []).length, 2,
      'template update verification and post-write confirmation both use uncached reads');
    assert.match(workflowDesignerSource, /fetchDetail:\s*fetchTemplateDetail/,
      'ordinary template edit loads use the standard workflow detail reader');
    assert.match(templateSelectionSource, /current\.fetchDetail\(templateId\)/,
      'ordinary template detail selection does not pass a recovery cache override');

    const inspirationApiSource = fs.readFileSync(new URL('../../src/api/inspirations.ts', import.meta.url), 'utf8');
    assert.match(inspirationApiSource, /return requestInspirationDetail\(id, 'no-store'\)/,
      'inspiration recovery detail reads bypass cache');
    for (const workflowPath of [
      '../../src/pages/inspirations/useInspirationVoteWorkflow.ts',
      '../../src/pages/inspirations/useInspirationPromotionWorkflow.ts',
      '../../src/pages/inspirations/useInspirationCommentWorkflow.ts',
      '../../src/pages/inspirations/useInspirationRecoveryReadbacks.ts',
    ]) {
      const workflowSource = fs.readFileSync(new URL(workflowPath, import.meta.url), 'utf8');
      assert.match(workflowSource, /getInspirationDetailForRecovery/,
        `${workflowPath} uses the uncached recovery detail request`);
    }
    const inspirationDetailWorkflowSource = fs.readFileSync(
      new URL('../../src/pages/inspirations/useInspirationDetailWorkflow.ts', import.meta.url),
      'utf8',
    );
    assert.match(inspirationDetailWorkflowSource, /getInspirationDetail\(id\)/,
      'ordinary inspiration detail loading keeps its existing request mode');
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('Recovery status client cache contract passed.');

}, 60_000);
