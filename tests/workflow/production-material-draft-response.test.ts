import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  getProductionMaterialDraft,
  getProductionResourceInsertions,
  updateProductionMaterialDraft,
} from '../../src/api/workflow';

test('production material draft client accepts standard and legacy response payloads', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(nextPayload), {
      status: nextStatus,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const draft = {
    production_id: 42,
    content_html: '<p>草稿</p>',
    revision: 3,
    created_by: 7,
    updated_by: 8,
    created_at: '2026-11-26 10:00:00',
    updated_at: '2026-11-26 10:05:00',
  };
  const inserted = {
    resource_id: 15,
    title: '来源资料',
    content_html: '<p>资料正文</p>',
  };

  try {
    nextPayload = { success: true, data: draft };
    assert.deepEqual(await getProductionMaterialDraft(42), draft);
    assert.equal(calls.at(-1)?.init?.cache, 'no-store');

    nextPayload = { data: draft };
    assert.deepEqual(await getProductionMaterialDraft(42), draft, 'legacy data envelopes remain readable');

    nextPayload = { success: true, data: draft };
    assert.deepEqual(await updateProductionMaterialDraft(42, { content_html: '<p>更新</p>', revision: 3 }), draft);
    assert.equal(calls.at(-1)?.init?.method, 'PUT');

    nextPayload = { data: draft };
    assert.deepEqual(await updateProductionMaterialDraft(42, { content_html: '<p>旧服务</p>', revision: 3 }), draft);

    nextPayload = { success: true, data: { data: [inserted], empty_resource_ids: [16] }, message: '部分资料无正文' };
    assert.deepEqual(await getProductionResourceInsertions(42, [15, 16]), {
      data: [inserted],
      empty_resource_ids: [16],
      message: '部分资料无正文',
    }, 'nested success envelopes preserve the public return shape');

    nextPayload = { success: true, data: [inserted], empty_resource_ids: [16], message: '部分资料无正文' };
    assert.deepEqual(await getProductionResourceInsertions(42, [15, 16]), {
      data: [inserted],
      empty_resource_ids: [16],
      message: '部分资料无正文',
    });

    nextPayload = { data: [inserted], empty_resource_ids: [16] };
    assert.deepEqual(await getProductionResourceInsertions(42, [15, 16]), nextPayload);

    nextStatus = 409;
    nextPayload = { success: false, error: '草稿版本冲突', message: '草稿版本冲突', code: 'CONFLICT' };
    await assert.rejects(
      getProductionMaterialDraft(42),
      (error: unknown) => {
        assert.equal((error as { status?: number }).status, 409);
        assert.equal((error as Error).message, '草稿版本冲突');
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
