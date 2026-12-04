import assert from 'node:assert/strict';
import { test } from 'vitest';
import { getHomeActivity, getHomeAttention } from '../../src/api/homeDashboard';

const validSummary = {
  scope: 'personal',
  generated_at: '2026-10-31T12:00:00+08:00',
  events: [{
    id: 'version-42',
    kind: 'version',
    label: '稿件版本',
    title: '选题标题',
    detail: '小修 · 基于 v1.0',
    occurred_at: '2026-10-31 11:00:00',
    path: '/production/42?version=v1.0',
  }],
};

const emptyAttentionSummary = {
  scope: 'personal',
  generated_at: '2026-10-31T12:00:00+08:00',
  stale_stage_days: 2,
  active_topics: { total: 0, topics: [] },
  counts: { overdue: 0, due_soon: 0, stalled: 0, stage_time_unknown: 0, total: 0 },
  today_publishing: { total: 0, tasks: [] },
  sync_anomalies: { available: false, total: 0, tasks: [] },
  production_reviews: { available: false, total: 0, tasks: [] },
  retrospectives: { available: false, total: 0, tasks: [] },
  my_retro_actions: { available: false, total: 0, tasks: [] },
  topics: [],
  topic_stages: {
    pending: { total: 0, topics: [] },
    production: { total: 0, topics: [] },
    shooting: { total: 0, topics: [] },
    publishing: { total: 0, topics: [] },
    completed: { total: 0, topics: [] },
  },
  my_drafts: { tasks: [] },
};

async function withResponse(body: string, run: () => Promise<void>) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('最近变化合法空列表与事件保留服务端响应', async () => {
  await withResponse(JSON.stringify({ ...validSummary, events: [] }), async () => {
    assert.deepEqual(await getHomeActivity(), { ...validSummary, events: [] });
  });

  await withResponse(JSON.stringify(validSummary), async () => {
    assert.deepEqual(await getHomeActivity(), validSummary);
  });

  await withResponse(JSON.stringify({ success: true, data: validSummary }), async () => {
    assert.deepEqual(await getHomeActivity(), validSummary);
  });
});

test('工作台摘要读取标准信封且继续兼容旧格式', async () => {
  await withResponse(JSON.stringify({ success: true, data: emptyAttentionSummary }), async () => {
    assert.deepEqual(await getHomeAttention(), emptyAttentionSummary);
  });

  await withResponse(JSON.stringify(emptyAttentionSummary), async () => {
    assert.deepEqual(await getHomeAttention(), emptyAttentionSummary);
  });
});

test('最近变化拒绝 HTTP 200 畸形摘要和事件', async () => {
  const invalidSummaries = [
    { ...validSummary, events: undefined },
    { ...validSummary, events: {} },
    { ...validSummary, events: [{ ...validSummary.events[0], kind: 'unexpected' }] },
    { ...validSummary, events: [{ ...validSummary.events[0], occurred_at: '' }] },
    { ...validSummary, events: [{ ...validSummary.events[0], path: 'https://example.com/' }] },
  ];

  for (const summary of invalidSummaries) {
    await withResponse(JSON.stringify(summary), async () => {
      await assert.rejects(getHomeActivity(), /最近变化数据格式暂不兼容/);
    });
  }
});

test('最近变化拒绝无法解析的 HTTP 200 响应', async () => {
  await withResponse('not-json', async () => {
    await assert.rejects(getHomeActivity(), /最近变化数据格式暂不兼容/);
  });
});

test('首页 API 的标准错误会直接传给调用方', async () => {
  await withResponse(JSON.stringify({ success: false, code: 'INTERNAL_ERROR', message: '工作台摘要暂时无法读取，请重试。' }), async () => {
    await assert.rejects(getHomeAttention(), /工作台摘要暂时无法读取，请重试/);
  });
});
