import assert from 'node:assert/strict';
import { createListFetchController, listErrorKey } from '../../src/utils/listFetchNotify.js';
import { test } from 'vitest';

function testControllerDedupsIdenticalErrors() {
  const controller = createListFetchController();
  const key = listErrorKey('获取选题列表失败', '获取选题列表失败', 'error');

  const id1 = controller.begin();
  assert.equal(controller.isCurrent(id1), true);
  assert.equal(controller.shouldNotifyError(key), true, '首次失败应提示');
  assert.equal(controller.shouldNotifyError(key), false, '相同错误连续失败只提示一次');

  controller.markSettledSuccess();
  assert.equal(controller.shouldNotifyError(key), true, '成功后的再次失败应重新提示');
}

function testControllerAllowsDistinctErrors() {
  const controller = createListFetchController();
  assert.equal(controller.shouldNotifyError(listErrorKey('A', 'm1')), true);
  assert.equal(controller.shouldNotifyError(listErrorKey('A', 'm2')), true);
  assert.equal(controller.shouldNotifyError(listErrorKey('A', 'm2')), false);
}

function testControllerDropsStaleResponses() {
  const controller = createListFetchController();
  const first = controller.begin();
  const second = controller.begin();
  assert.equal(controller.isCurrent(first), false, '过期请求应被丢弃');
  assert.equal(controller.isCurrent(second), true);
}

function testControllerResetAllowsRetryToast() {
  const controller = createListFetchController();
  const key = listErrorKey('获取选题列表失败', '超时');
  assert.equal(controller.shouldNotifyError(key), true);
  assert.equal(controller.shouldNotifyError(key), false);
  controller.resetErrorNotify();
  assert.equal(controller.shouldNotifyError(key), true, '用户重试前应允许再次提示');
}

function testStoreDedupsConsecutiveIdenticalNotifications() {
  // 同步导入 store（zustand create 在 import 时执行）
  return import('../../src/store/index.js').then(({ useAppStore }) => {
    useAppStore.getState().notifications.forEach((item) => {
      useAppStore.getState().removeNotification(item.id);
    });

    const payload = { title: '获取选题列表失败', message: '获取选题列表失败', type: 'error' as const };
    useAppStore.getState().addNotification({ ...payload });
    const afterFirst = useAppStore.getState().notifications.length;
    useAppStore.getState().addNotification({ ...payload });
    const afterDup = useAppStore.getState().notifications.length;
    assert.equal(afterFirst, 1);
    assert.equal(afterDup, 1, '连续相同错误 toast 应去重');

    useAppStore.getState().addNotification({ ...payload, message: '网络错误' });
    assert.equal(useAppStore.getState().notifications.length, 2, '不同 message 仍应展示');

    // 唯一 id
    const ids = useAppStore.getState().notifications.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length, 'notification id 不应冲突');

    useAppStore.getState().notifications.forEach((item) => {
      useAppStore.getState().removeNotification(item.id);
    });
  });
}

function testGetTopicsUsesServerErrorMessage() {
  return (async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      return {
        ok: false,
        json: async () => ({ message: '没有权限访问选题列表' }),
      } as Response;
    }) as typeof fetch;

    try {
      // 动态导入，避免顶层 await 与 store 初始化相互干扰
      const { getTopics } = await import('../../src/api/topics.js');
      await assert.rejects(
        () => getTopics(),
        (error: Error) => {
          assert.equal(error.message, '没有权限访问选题列表');
          return true;
        },
        '失败时应透出服务端真实错误，而不是吞掉',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  })();
}


async function testGetTopicsOmitsEmptyFilters() {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrl = String(input);
    return {
      ok: true,
      json: async () => ({ success: true, data: [], pagination: { total: 0, page: 1, limit: 15 } }),
    } as Response;
  }) as typeof fetch;

  try {
    const { getTopics } = await import('../../src/api/topics.js');
    await getTopics({ status: '', search: '', page: 1, limit: 15 });
    assert.ok(!requestedUrl.includes('status='), '空 status 不应进入查询串');
    assert.ok(!requestedUrl.includes('search='), '空 search 不应进入查询串');
    assert.ok(requestedUrl.includes('page=1'));
    assert.ok(requestedUrl.includes('limit=15'));

    await getTopics({ topic_filter: 'mine', page: 2, limit: 20 });
    assert.ok(requestedUrl.includes('topic_filter=mine'), 'the mobile per-topic filter is sent to the server');
    assert.ok(requestedUrl.includes('page=2'), 'filter requests retain the current page');

    await getTopics({ association_stage: 'shooting', search: '第 11 条', page: 2, limit: 20 });
    assert.ok(requestedUrl.includes('association_stage=shooting'), 'association stage filtering is sent to the server');
    assert.ok(requestedUrl.includes('search=%E7%AC%AC+11+%E6%9D%A1'), 'association search text is encoded in the server query');
    assert.ok(requestedUrl.includes('page=2') && requestedUrl.includes('limit=20'), 'association searches retain server pagination');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function testGetTopicsReadsErrorField() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: false,
    json: async () => ({ success: false, error: '请求参数不合法' }),
  } as Response)) as typeof fetch;

  try {
    const { getTopics } = await import('../../src/api/topics.js');
    await assert.rejects(
      () => getTopics({ status: '', search: '', page: 1, limit: 15 }),
      (error: Error) => {
        assert.equal(error.message, '请求参数不合法');
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function testGetTopicPreservesForbiddenStatusAndMessage() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: false,
    status: 403,
    json: async () => ({ message: '无权限查看该选题' }),
  } as Response)) as typeof fetch;

  try {
    const { getTopic, TopicApiError } = await import('../../src/api/topics.js');
    await assert.rejects(
      () => getTopic(17),
      (error: Error) => {
        assert.ok(error instanceof TopicApiError);
        assert.equal((error as InstanceType<typeof TopicApiError>).status, 403);
        assert.equal(error.message, '无权限查看该选题');
        return true;
      },
      '详情接口应保留 HTTP 状态，供页面拒绝展示失效缓存',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function testTopicMutationsPreserveServerErrors() {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests.push(String(input));
    const message = String(input).endsWith('/audit') ? '审核服务暂不可用，请稍后重试' : '选题标题与现有记录重复';
    return {
      ok: false,
      status: 503,
      json: async () => ({ message }),
    } as Response;
  }) as typeof fetch;

  try {
    const { createTopic, auditTopic } = await import('../../src/api/topics.js');
    await assert.rejects(
      () => createTopic({ title: '失败恢复测试', description: '', platform: '', deadline: '' }),
      (error: Error) => error.message === '选题标题与现有记录重复',
      '创建失败应保留服务端可操作的错误说明',
    );
    await assert.rejects(
      () => auditTopic(17, { status: 'rejected', comment: '补充拍摄依据' }),
      (error: Error) => error.message === '审核服务暂不可用，请稍后重试',
      '审核失败应保留服务端可操作的错误说明',
    );
    assert.equal(requests.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function testTopicQuerySchemaAcceptsEmptyStrings() {
  const { topicQuerySchema } = await import('../../shared/schema/topics.schema.js');
  const parsed = topicQuerySchema.parse({ status: '', search: '', page: '1', limit: '15' });
  assert.equal(parsed.status, undefined);
  assert.equal(parsed.search, undefined);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, 15);
  assert.equal(topicQuerySchema.parse({ status: 'creation' }).status, 'creation', 'the dashboard creation-stage alias is accepted by topic list queries');
  assert.equal(topicQuerySchema.parse({ topic_filter: 'mine' }).topic_filter, 'mine');
  assert.equal(topicQuerySchema.parse({ topic_filter: 'active' }).topic_filter, 'active');
  assert.equal(topicQuerySchema.parse({ association_stage: 'shooting' }).association_stage, 'shooting');
  assert.throws(() => topicQuerySchema.parse({ topic_filter: 'all' }));
  assert.throws(() => topicQuerySchema.parse({ association_stage: 'unknown' }));
}

test('deduplicates identical list errors until a successful fetch', testControllerDedupsIdenticalErrors);
test('allows distinct errors to notify independently', testControllerAllowsDistinctErrors);
test('drops stale list responses', testControllerDropsStaleResponses);
test('allows a repeated toast after resetting the retry state', testControllerResetAllowsRetryToast);
test('deduplicates consecutive identical notifications', testStoreDedupsConsecutiveIdenticalNotifications);
test('preserves the server message when loading topics fails', testGetTopicsUsesServerErrorMessage);
test('omits empty topic filters and keeps pagination values', testGetTopicsOmitsEmptyFilters);
test('reads the API error field from failed topic requests', testGetTopicsReadsErrorField);
test('preserves forbidden status and message for topic details', testGetTopicPreservesForbiddenStatusAndMessage);
test('preserves actionable server errors for topic mutations', testTopicMutationsPreserveServerErrors);
test('accepts empty topic query filters and the supported ownership filters', testTopicQuerySchemaAcceptsEmptyStrings);
