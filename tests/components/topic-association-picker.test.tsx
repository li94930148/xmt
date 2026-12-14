import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { default: TopicAssociationPicker }, { getTopicAssociationPermissionMessage }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/components/TopicAssociationPicker'),
  import('../../src/lib/topicAssociation'),
]);

const originalFetch = globalThis.fetch;
const calls: URL[] = [];
const methods: string[] = [];

function topic(id: number, title: string, status = 'production') {
  return { id, title, status, creator_id: 17 };
}

function response(status: number, topics: ReturnType<typeof topic>[], total = topics.length, page = 1) {
  return new Response(JSON.stringify(status === 200
    ? { success: true, data: topics, pagination: { total, page, limit: 20 } }
    : { success: false, message: status === 403 ? '无权限读取选题' : '选题目录暂不可用' }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mount(stage: 'production' | 'shooting' | 'publishing') {
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById('root')!);
  function Harness() {
    const [value, setValue] = useState('');
    const [selected, setSelected] = useState<{ id: number; title: string } | null>(null);
    return createElement('div', null,
      createElement(TopicAssociationPicker, {
        id: `picker-${stage}`,
        name: 'topic_id',
        value,
        stage,
        selectedTopic: selected,
        required: true,
        onChange: setValue,
        onTopicSelected: (next: { id: number; title: string }) => setSelected({ id: next.id, title: next.title }),
      }),
      createElement('output', { 'data-testid': 'selected' }, selected ? `${selected.id}:${selected.title}` : '未选择'),
    );
  }
  act(() => root.render(createElement(Harness)));
  return {
    root,
    get input() { return document.querySelector(`#picker-${stage}`) as HTMLInputElement; },
  };
}

async function settle(milliseconds = 220) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, milliseconds)); });
}

test('picker searches through the server and selects a topic beyond the old first-page limit without a write', async () => {
  calls.length = 0;
  const originalFetchImpl = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://xmt.test');
    calls.push(url);
    methods.push(init?.method || 'GET');
    const search = url.searchParams.get('search') || '';
    const page = Number(url.searchParams.get('page') || 1);
    if (search) return response(200, [topic(101, '第101条旧选题')], 1, 1);
    if (page === 2) return response(200, [topic(101, '第101条旧选题')], 101, 2);
    return response(200, Array.from({ length: 20 }, (_, index) => topic(index + 1, `第${index + 1}条选题`)), 101, 1);
  }) as typeof fetch;
  const mounted = mount('shooting');
  try {
    await act(async () => mounted.input.focus());
    await settle();
    assert.equal(calls.at(-1)?.searchParams.get('association_stage'), 'shooting');
    assert.equal(calls.at(-1)?.searchParams.get('limit'), '20');

    const nextPage = document.querySelector('button[aria-label="下一页选题"]') as HTMLButtonElement;
    await act(async () => nextPage.click());
    await settle();
    assert.equal(calls.at(-1)?.searchParams.get('page'), '2');
    assert.ok(document.body.textContent?.includes('第101条旧选题'));

    const option = document.querySelector('[role="option"]') as HTMLButtonElement;
    await act(async () => option.click());
    assert.equal(document.querySelector('[data-testid="selected"]')?.textContent, '101:第101条旧选题');
    assert.equal(mounted.input.value, '第101条旧选题');

    await act(async () => mounted.input.focus());
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
    assert(setter);
    await act(async () => {
      setter.call(mounted.input, '第101条');
      mounted.input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await settle();
    assert.equal(calls.at(-1)?.searchParams.get('search'), '第101条', 'typed text is sent to the server before pagination');
    assert.equal(calls.at(-1)?.searchParams.get('page'), '1', 'changing search resets server pagination');
    assert.ok(document.body.textContent?.includes('第101条旧选题'));
    assert.ok(methods.every((method) => method === 'GET'), 'selecting a topic performs no business write');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetchImpl;
  }
});

test('picker distinguishes an empty result, a failed catalog read, and a forbidden catalog read', async () => {
  const originalFetchImpl = globalThis.fetch;
  let nextStatus = 200;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method || 'GET');
    if (nextStatus === 200) return response(200, [], 0, 1);
    return response(nextStatus, []);
  }) as typeof fetch;
  const mounted = mount('production');
  try {
    await act(async () => mounted.input.focus());
    await settle();
    assert.ok(document.body.textContent?.includes('没有符合当前环节、可见范围和搜索条件的选题。'));

    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
    assert(setter);
    nextStatus = 503;
    await act(async () => {
      setter.call(mounted.input, '故障重试');
      mounted.input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await settle();
    assert.ok(document.body.textContent?.includes('选题目录暂时无法读取'));

    nextStatus = 403;
    const forbiddenRetry = [...document.querySelectorAll('button')].find((button) => button.textContent?.includes('重新读取')) as HTMLButtonElement;
    await act(async () => forbiddenRetry.click());
    await settle();
    assert.ok(document.body.textContent?.includes('当前账号无权读取可关联选题目录'));
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetchImpl;
  }
});

test('a denied association write is reported separately from directory or search errors', () => {
  assert.match(getTopicAssociationPermissionMessage(Object.assign(new Error('无权限操作该选题的成片制作记录'), { status: 403 })) || '', /无权在此选题下创建/);
  assert.equal(getTopicAssociationPermissionMessage(Object.assign(new Error('选题目录暂不可用'), { status: 503 })), null);
  assert.equal(getTopicAssociationPermissionMessage(Object.assign(new Error('缺少权限 workflow:shooting'), { status: 403 })), null);
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  dom.window.close();
});
