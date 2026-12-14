import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement, useRef } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { default: useTopicAssigneeDirectory }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/topicDetail/useTopicAssigneeDirectory'),
]);

const originalFetch = globalThis.fetch;

function response(users: Array<{ id: number; name: string }>, status = 200) {
  return new Response(JSON.stringify(status === 200 ? { success: true, data: users } : { message: '目录暂不可用' }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function mount(initialScope: string, initialEnabled = true) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: ReturnType<typeof useTopicAssigneeDirectory> | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ scope, enabled }: { scope: string; enabled: boolean }) {
    const currentTopicIdRef = useRef<string | undefined>('934');
    current = useTopicAssigneeDirectory({ id: '934', scope, currentTopicIdRef, enabled });
    return createElement('output', { 'data-state': current.userDirectoryLoadState }, current.users.map((user) => user.name).join(','));
  }
  act(() => root.render(createElement(Harness, { scope: initialScope, enabled: initialEnabled })));
  return {
    root,
    renderScope(scope: string) {
      act(() => root.render(createElement(Harness, { scope, enabled: initialEnabled })));
    },
    get hook() {
      assert(current);
      return current;
    },
  };
}

test('an inaccessible or non-editable topic never triggers the assignee directory request', async () => {
  let requestCount = 0;
  globalThis.fetch = (() => {
    requestCount += 1;
    return Promise.resolve(response([]));
  }) as typeof fetch;
  const mounted = mount('934:93:custom:token-93', false);
  try {
    await settle();
    assert.equal(mounted.hook.userDirectoryLoadState, 'ready');
    assert.equal(requestCount, 0);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('late directory response from a previous account cannot replace the current account list', async () => {
  const pending: Array<(value: Response) => void> = [];
  let requestCount = 0;
  globalThis.fetch = (() => {
    requestCount += 1;
    return new Promise<Response>((resolve) => pending.push(resolve));
  }) as typeof fetch;

  const mounted = mount('934:93:editor:token-93');
  try {
    for (let attempt = 0; attempt < 10 && pending.length < 1; attempt += 1) await settle();
    assert.equal(pending.length, 1);

    mounted.renderScope('934:94:editor:token-94');
    for (let attempt = 0; attempt < 10 && pending.length < 2; attempt += 1) await settle();
    assert.equal(pending.length, 2);

    await act(async () => {
      pending[0](response([{ id: 93, name: '旧账号成员' }]));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(mounted.hook.users, []);
    assert.equal(mounted.hook.userDirectoryLoadState, 'loading');

    await act(async () => {
      pending[1](response([{ id: 94, name: '当前账号成员' }]));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(mounted.hook.users.map((user) => user.name), ['当前账号成员']);
    assert.equal(mounted.hook.userDirectoryLoadState, 'ready');
    assert.equal(requestCount, 2);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a failed directory read can be retried explicitly', async () => {
  const pending: Array<(value: Response) => void> = [];
  globalThis.fetch = (() => new Promise<Response>((resolve) => pending.push(resolve))) as typeof fetch;

  const mounted = mount('934:93:editor:token-93');
  try {
    for (let attempt = 0; attempt < 10 && pending.length < 1; attempt += 1) await settle();
    await act(async () => {
      pending[0](response([], 503));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(mounted.hook.userDirectoryLoadState, 'error');

    let retry!: Promise<void>;
    act(() => { retry = mounted.hook.loadUserDirectory(); });
    for (let attempt = 0; attempt < 10 && pending.length < 2; attempt += 1) await settle();
    assert.equal(pending.length, 2);
    await act(async () => {
      pending[1](response([{ id: 95, name: '重试后成员' }]));
      await retry;
    });
    assert.deepEqual(mounted.hook.users.map((user) => user.name), ['重试后成员']);
    assert.equal(mounted.hook.userDirectoryLoadState, 'ready');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
