import assert from 'node:assert/strict';
import { test } from 'vitest';
import { getProductionHistory } from '../../src/api/workflow';

test('production history client normalizes standard and legacy pagination responses', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const history = [{ id: 12, production_id: 7, version: 'v3.0', content: '<p>历史稿</p>' }];
  try {
    nextPayload = { success: true, data: history, pagination: { page: 2, limit: 20, total: 31 } };
    assert.deepEqual(await getProductionHistory(7, 2, 20), { data: history, total: 31, page: 2, limit: 20 });

    nextPayload = { data: history, total: 31, page: 2, limit: 20 };
    assert.deepEqual(await getProductionHistory(7, 2, 20), { data: history, total: 31, page: 2, limit: 20 });

    nextStatus = 403;
    nextPayload = { success: false, error: '无权限查看该创作记录历史', message: '无权限查看该创作记录历史', code: 'PERMISSION_DENIED' };
    await assert.rejects(getProductionHistory(7), (error: unknown) => {
      assert.equal((error as Error).message, '无权限查看该创作记录历史');
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
