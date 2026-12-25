import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  createProduction,
  deleteProduction,
  getProduction,
  getProductionById,
  getProductionReviewThreads,
  getProductionSourceSnapshot,
  createProductionReviewThread,
  replyToProductionReviewThread,
  updateProductionReviewThreadStatus,
  updateProduction,
} from '../../src/api/workflow';

test('production list and detail clients normalize standard and legacy responses', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  let requestUrl = '';
  globalThis.fetch = (async (input) => {
    requestUrl = String(input);
    return new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const rows = [{ id: 77, topic_id: 9 }];
  const detail = { id: 77, topic_id: 9, can_edit: true };
  try {
    nextPayload = { success: true, data: rows, pagination: { page: 2, limit: 20, total: 31 } };
    assert.deepEqual(await getProduction({ page: 2, limit: 20, list_query: '跨页版本' }), {
      data: rows,
      total: 31,
      page: 2,
      limit: 20,
    });
    assert.equal(new URL(requestUrl, 'http://xmt.test').searchParams.get('list_query'), '跨页版本');

    nextPayload = { success: true, data: rows };
    assert.deepEqual(await getProduction(), rows);

    nextPayload = rows;
    assert.deepEqual(await getProduction(), rows, 'legacy list arrays remain readable');

    nextPayload = { success: true, data: detail };
    assert.deepEqual(await getProductionById(77), detail);

    nextPayload = detail;
    assert.deepEqual(await getProductionById(77), detail, 'legacy detail objects remain readable');

    nextStatus = 403;
    nextPayload = {
      success: false,
      error: '无权限查看该创作记录',
      message: '无权限查看该创作记录',
      code: 'PERMISSION_DENIED',
    };
    await assert.rejects(getProductionById(77), (error: unknown) => {
      assert.equal((error as Error).message, '无权限查看该创作记录');
      assert.equal((error as Error & { status?: number }).status, 403);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('production mutation clients unwrap standard envelopes and retain legacy compatibility', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const created = { message: '创作记录添加成功', productionId: 91, idempotent_replay: false };
  const updated = { message: '创作记录更新成功', version: 'v1.1' };
  const deleted = { message: '创作记录删除成功' };
  const snapshot = {
    production_id: 91,
    source_topic_id: 9,
    source_topic_title: '来源选题',
    version: 'v1.0',
    content: '来源正文',
    content_markdown: '来源正文',
    status: 'approved',
    created_at: null,
    version_timestamp: null,
    operator_name: '编辑',
  };
  try {
    nextPayload = { success: true, data: created, ...created };
    assert.deepEqual(await createProduction({ topic_id: 9, content: '新稿' }), created);
    nextPayload = { success: true, data: updated, ...updated };
    assert.deepEqual(await updateProduction(91, { topic_id: 9, content: '更新稿' }), updated);
    nextPayload = { success: true, data: deleted, ...deleted };
    assert.deepEqual(await deleteProduction(91), deleted);
    nextPayload = { success: true, data: snapshot, ...snapshot };
    assert.deepEqual(await getProductionSourceSnapshot(91, 'v1.0'), snapshot);

    nextPayload = created;
    assert.deepEqual(await createProduction({ topic_id: 9, content: '旧稿' }), created, 'legacy flat mutation responses remain readable');
    nextPayload = snapshot;
    assert.deepEqual(await getProductionSourceSnapshot(91, 'v1.0'), snapshot, 'legacy source snapshot responses remain readable');

    nextStatus = 409;
    nextPayload = {
      success: false,
      error: '协作者已保存新内容',
      message: '协作者已保存新内容',
      code: 'PRODUCTION_CONTENT_CONFLICT',
    };
    await assert.rejects(updateProduction(91, { topic_id: 9 }), (error: unknown) => {
      assert.equal((error as Error).message, '协作者已保存新内容');
      assert.equal((error as Error & { status?: number }).status, 409);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('review thread clients normalize standard and legacy response formats', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const threads = [{ id: 13, production_id: 91, version: 'v1.0', kind: 'comment', replies: [] }];
  const created = { message: '批注已添加', id: 13, replayed: false };
  const reply = { message: '回复已添加', id: 14, replayed: false };
  const status = { message: '讨论已结束', replayed: true };
  try {
    nextPayload = { success: true, data: threads };
    assert.deepEqual(await getProductionReviewThreads(91, 'v1.0'), threads);
    nextPayload = { data: threads };
    assert.deepEqual(await getProductionReviewThreads(91, 'v1.0'), threads, 'legacy list envelopes remain readable');

    nextPayload = { success: true, data: created, ...created };
    assert.deepEqual(await createProductionReviewThread(91, {
      version: 'v1.0', kind: 'comment', anchor: { quote: '原文', context: '', from: 0, to: 2 }, summary: '核对',
    }), created);
    nextPayload = { success: true, data: reply, ...reply };
    assert.deepEqual(await replyToProductionReviewThread(91, 13, '补充说明', 'request-id'), reply);
    nextPayload = { success: true, data: status, ...status };
    assert.deepEqual(await updateProductionReviewThreadStatus(91, 13, 'resolved', 'request-id'), status);

    nextPayload = created;
    assert.deepEqual(await createProductionReviewThread(91, {
      version: 'v1.0', kind: 'comment', anchor: { quote: '原文', context: '', from: 0, to: 2 }, summary: '旧格式',
    }), created, 'legacy mutation objects remain readable');

    nextStatus = 409;
    nextPayload = { success: false, error: '讨论已由其他成员处理', message: '讨论已由其他成员处理', code: 'CONFLICT' };
    assert.deepEqual(await updateProductionReviewThreadStatus(91, 13, 'resolved', 'request-id'), { conflict: true });

    nextStatus = 403;
    nextPayload = { success: false, error: '无权限查看该稿件的批注与建议', message: '无权限查看该稿件的批注与建议', code: 'PERMISSION_DENIED' };
    await assert.rejects(getProductionReviewThreads(91, 'v1.0'), (error: unknown) => {
      assert.equal((error as Error).message, '无权限查看该稿件的批注与建议');
      assert.equal((error as Error & { status?: number }).status, 403);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
