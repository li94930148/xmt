import assert from 'node:assert/strict';
import { test } from 'vitest';
import { repairCurrentTopicStageRecord, TopicApiError } from '../../src/api/topics';

test('stage repair client checks its response and retains the selected stage', async () => {
  const originalFetch = globalThis.fetch;
  let payload: unknown = { success: true, data: { stage: 'production', created: true } };
  let status = 200;
  let requestBody: unknown;
  globalThis.fetch = (async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await repairCurrentTopicStageRecord(17, 'approved'), { stage: 'production', created: true });
    assert.deepEqual(requestBody, { expected_status: 'approved' });
    payload = { success: true, data: { stage: 'production', created: false } };
    assert.deepEqual(await repairCurrentTopicStageRecord(17, 'production'), { stage: 'production', created: false });
    for (const invalid of [
      {},
      { success: false, data: { stage: 'production', created: true } },
      { success: true, data: { stage: 'shooting', created: true } },
      { success: true, data: { stage: 'production', created: 'yes' } },
    ]) {
      payload = invalid;
      await assert.rejects(repairCurrentTopicStageRecord(17, 'production'), /结果无法确认/);
    }
    status = 409;
    payload = { message: '选题阶段已变化' };
    await assert.rejects(repairCurrentTopicStageRecord(17, 'production'), (error: unknown) =>
      error instanceof TopicApiError && error.status === 409 && error.message === '选题阶段已变化');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
