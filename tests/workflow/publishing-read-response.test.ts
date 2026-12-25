import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  createPublishing,
  deletePublishing,
  getPublishing,
  getPublishingById,
  getPublishingCreateStatus,
  getPublishingDeleteStatus,
  getPublishingDouyinCandidates,
  getPublishingDouyinLinkState,
  getPublishingScriptVersions,
  reconcilePublishingDouyin,
  syncPublishingPublishedArchive,
  updatePublishing,
  updatePublishingDouyinLink,
} from '../../src/api/workflow';

test('publishing clients normalize standard and legacy read responses without caching private data', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = (async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify(nextPayload), {
      status: nextStatus,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const rows = [{ id: 51, topic_id: 12, status: 'published' }];
  const detail = { id: 51, topic_id: 12, douyin_work_id: null, published_archive_script_sync_pending: false };
  const summary = { today: 1, pending: 2, published: 3, failed: 4 };
  const versions = [{ id: 71, document_type: 'publishing_script', document_id: '51', version: 'v1.0', content: '发布稿' }];
  const candidates = { publishing: { id: 51, title: '测试发布' }, candidates: [{ id: 81, linked_publishing_id: 51 }] };
  const assertNoStore = () => assert.equal(calls.at(-1)?.init?.cache, 'no-store');

  try {
    nextPayload = { success: true, data: rows, pagination: { page: 2, limit: 20, total: 31 }, total: 31, page: 2, limit: 20, summary };
    assert.deepEqual(await getPublishing({ page: 2, limit: 20, list_query: '跨页平台' }), { data: rows, total: 31, page: 2, limit: 20, summary });
    assert.equal(new URL(String(calls.at(-1)?.input), 'http://xmt.test').searchParams.get('list_query'), '跨页平台');
    assertNoStore();

    nextPayload = { data: rows, total: 31, page: 2, limit: 20, summary };
    assert.deepEqual(await getPublishing({ page: 2, limit: 20 }), { data: rows, total: 31, page: 2, limit: 20, summary }, 'legacy flat pagination remains readable');

    nextPayload = { success: true, data: detail };
    assert.deepEqual(await getPublishingById(51), detail);
    assertNoStore();
    nextPayload = detail;
    assert.deepEqual(await getPublishingById(51), detail, 'legacy bare details remain readable');

    nextPayload = { success: true, data: detail };
    assert.equal(await getPublishingDeleteStatus(51), 'exists');
    nextPayload = detail;
    assert.equal(await getPublishingDeleteStatus(51), 'exists', 'legacy delete-status details remain readable');
    nextStatus = 404;
    assert.equal(await getPublishingDeleteStatus(51), 'deleted');
    nextStatus = 200;

    nextPayload = { success: true, data: { publishingId: 51 }, publishingId: 51 };
    assert.deepEqual(await getPublishingCreateStatus('create-key'), { status: 'created', publishingId: 51 });
    assertNoStore();
    nextPayload = { publishingId: 51 };
    assert.deepEqual(await getPublishingCreateStatus('create-key'), { status: 'created', publishingId: 51 }, 'legacy create status remains readable');
    nextStatus = 404;
    assert.deepEqual(await getPublishingCreateStatus('create-key'), { status: 'missing' });
    nextStatus = 410;
    assert.deepEqual(await getPublishingCreateStatus('create-key'), { status: 'deleted' });
    nextStatus = 200;

    nextPayload = { success: true, data: versions };
    assert.deepEqual(await getPublishingScriptVersions(51), versions);
    assertNoStore();
    nextPayload = { data: versions };
    assert.deepEqual(await getPublishingScriptVersions(51), versions, 'legacy version envelopes remain readable');

    nextPayload = { success: true, data: candidates };
    assert.deepEqual(await getPublishingDouyinCandidates(51, ' 标题 '), candidates);
    assertNoStore();
    nextPayload = candidates;
    assert.deepEqual(await getPublishingDouyinCandidates(51), candidates, 'legacy candidate payloads remain readable');

    nextPayload = { success: true, data: detail };
    assert.deepEqual(await getPublishingDouyinLinkState(51), { status: 'exists', publishingId: 51, douyinWorkId: null });
    assertNoStore();
    nextPayload = detail;
    assert.deepEqual(await getPublishingDouyinLinkState(51), { status: 'exists', publishingId: 51, douyinWorkId: null }, 'legacy link-state details remain readable');

    nextStatus = 403;
    nextPayload = { success: false, code: 'PERMISSION_DENIED', message: '无权限查看该发布记录' };
    await assert.rejects(getPublishingById(51), (error: unknown) => {
      assert.equal((error as Error).message, '无权限查看该发布记录');
      assert.equal((error as Error & { status?: number }).status, 403);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publishing mutation clients unwrap standard and legacy response bodies and retain HTTP status', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const created = { message: '发布记录添加成功', publishingId: 51, idempotent_replay: false };
  const updated = { message: '发布记录更新成功', archiveSync: 'synced' };
  const archived = { message: '发布归档已同步', archiveSync: 'synced' };
  const removed = { message: '发布记录删除成功' };
  const reconciled = { message: '抖音作品关联已刷新', linked: 2, reviewed: 3, ambiguous: 1, unmatched: 0, archiveSyncPending: 0 };
  const linked = { message: '已关联抖音作品', publishingId: 51, douyinWorkId: 81, linked: true };
  try {
    nextPayload = { success: true, data: created, ...created };
    assert.deepEqual(await createPublishing({ topic_id: 12, status: 'pending' }, 'create-key'), created);
    nextPayload = created;
    assert.deepEqual(await createPublishing({ topic_id: 12, status: 'pending' }), created, 'legacy create replies remain readable');

    nextPayload = { success: true, data: updated, ...updated };
    assert.deepEqual(await updatePublishing(51, { platform: '测试平台' }), updated);
    nextPayload = updated;
    assert.deepEqual(await updatePublishing(51, { platform: '测试平台' }), updated, 'legacy update replies remain readable');

    nextPayload = { success: true, data: archived, ...archived };
    assert.deepEqual(await syncPublishingPublishedArchive(51), archived);
    nextPayload = archived;
    assert.deepEqual(await syncPublishingPublishedArchive(51), archived, 'legacy archive replies remain readable');

    nextPayload = { success: true, data: removed, ...removed };
    assert.deepEqual(await deletePublishing(51), removed);
    nextPayload = removed;
    assert.deepEqual(await deletePublishing(51), removed, 'legacy delete replies remain readable');

    nextPayload = { success: true, data: reconciled, ...reconciled };
    assert.deepEqual(await reconcilePublishingDouyin(), reconciled);
    nextPayload = reconciled;
    assert.deepEqual(await reconcilePublishingDouyin(), reconciled, 'legacy reconcile replies remain readable');

    nextPayload = { success: true, data: linked, ...linked };
    assert.deepEqual(await updatePublishingDouyinLink(51, 81), linked);
    nextPayload = linked;
    assert.deepEqual(await updatePublishingDouyinLink(51, 81), linked, 'legacy Douyin link replies remain readable');

    nextStatus = 409;
    nextPayload = { success: false, code: 'PUBLISHING_UPDATE_BASELINE_CONFLICT', message: '发布记录已被其他协作者修改' };
    await assert.rejects(updatePublishing(51, { platform: '测试平台' }), (error: unknown) => {
      assert.equal((error as Error).message, '发布记录已被其他协作者修改');
      assert.equal((error as Error & { status?: number }).status, 409);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
