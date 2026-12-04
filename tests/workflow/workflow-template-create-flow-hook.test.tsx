import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useRef } from 'react';
import { JSDOM } from 'jsdom';
import type {
  WorkflowTemplateCreatePayload,
  WorkflowTemplateCreateRecovery,
  WorkflowTemplateCreateRecoveryStorage,
} from '../../src/pages/workflowTemplateCreateRecovery';
import type { WorkflowTemplateCreateFlowOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateCreateFlow';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto });

const [{ createRoot }, { useWorkflowTemplateCreateFlow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateCreateFlow'),
]);

const payload: WorkflowTemplateCreatePayload = {
  name: '创建恢复模板',
  description: '保留原始创建内容',
  nodes: [{
    name: '复核',
    node_order: 1,
    status_from: 'pending',
    status_to: 'approved',
    approver_type: 'role',
    approver_value: 'director',
    is_required: true,
  }],
};

const requestIds = [
  'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
  'b3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
];

class MemoryStorage implements WorkflowTemplateCreateRecoveryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

type Props = {
  userId: number;
  storage: MemoryStorage;
  fetchTemplates: () => Promise<boolean>;
  requests: string[];
  notices: Array<{ title: string; message: string; type: string }>;
  refreshFailures: unknown[];
  editorEvents: string[];
  requestIdIndexRef: { current: number };
};

type HookState = {
  flow: ReturnType<typeof useWorkflowTemplateCreateFlow>;
  mutationLock: boolean;
  recovery: WorkflowTemplateCreateRecovery | null;
};

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: HookState | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Props) {
    const mutationInFlightRef = useRef(false);
    const flow = useWorkflowTemplateCreateFlow({
      actor: {
        currentUserId: props.userId,
        token: `token-${props.userId}`,
        isCurrentActor: (actorId) => actorId === props.userId,
      },
      list: {
        fetchTemplates: props.fetchTemplates,
        readInFlightRef: useRef<Promise<boolean> | null>(null),
        isRefreshing: () => false,
        setConfirmedRefreshFailure: (failure) => { props.refreshFailures.push(failure); },
      },
      writeGate: { canStart: () => true },
      mutation: { inFlightRef: mutationInFlightRef },
      editor: {
        restoreFromRecovery: (recovery, invalid) => {
          props.editorEvents.push(`restore:${props.userId}:${recovery?.requestId ?? 'none'}:${invalid}`);
        },
        resetAfterCreate: () => { props.editorEvents.push(`reset:${props.userId}`); },
      },
      addNotification: (notice) => { props.notices.push(notice); },
      storage: props.storage,
      createRequestId: () => requestIds[props.requestIdIndexRef.current++]!,
    } satisfies WorkflowTemplateCreateFlowOptions);
    current = {
      flow,
      mutationLock: mutationInFlightRef.current,
      recovery: flow.pendingRecovery,
    };
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() { assert(current); return current; },
  };
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    userId: 31,
    storage: new MemoryStorage(),
    fetchTemplates: async () => true,
    requests: [],
    notices: [],
    refreshFailures: [],
    editorEvents: [],
    requestIdIndexRef: { current: 0 },
    ...overrides,
  };
}

test('writes and reads back the actor-scoped receipt before sending create POST', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const markersAtPost: WorkflowTemplateCreateRecovery[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    props.requests.push(init?.method || 'GET');
    const stored = props.storage.values.values().next().value as string | undefined;
    if (stored) markersAtPost.push(JSON.parse(stored) as WorkflowTemplateCreateRecovery);
    return response({ success: true, data: { id: 740 } });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.create(payload); });
    assert.equal(props.requests.length, 1);
    assert.equal(props.requests[0], 'POST');
    assert.equal(markersAtPost[0]?.actorId, props.userId);
    assert.equal(markersAtPost[0]?.requestId, requestIds[0]);
    assert.deepEqual(markersAtPost[0]?.payload, payload);
    assert.equal(props.storage.values.size, 0, 'confirmed completion clears the matching marker');
    assert.deepEqual(props.editorEvents.slice(-1), [`reset:${props.userId}`]);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('an ambiguous POST is followed by a read-only check and never auto-posts again', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const calls: Array<{ method: string; url: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method || 'GET';
    calls.push({ method, url: String(input) });
    return method === 'POST' ? response({ message: 'upstream timeout' }, 503) : new Response(null, { status: 503 });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.create(payload); });
    assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
    assert.equal(calls.filter((call) => call.method === 'GET').length, 1);
    assert.equal(mounted.state.flow.recoveryState, 'unavailable');
    assert.equal(mounted.state.flow.pendingRecovery?.requestId, requestIds[0]);
    assert.equal(props.storage.values.size, 1, 'ambiguous result retains the write-ahead marker');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('same-request retry is available only after not_found and runs only on explicit retry action', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method || 'GET';
    calls.push({
      method,
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined,
    });
    if (method === 'GET') return new Response(null, { status: 404 });
    return calls.filter((call) => call.method === 'POST').length === 1
      ? response({ message: 'temporary failure' }, 503)
      : response({ success: true, data: { id: 741, idempotent_replay: true } });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.create(payload); });
    assert.equal(mounted.state.flow.recoveryState, 'not_found');
    assert.equal(calls.filter((call) => call.method === 'POST').length, 1);

    await act(async () => { await mounted.state.flow.retry(); });
    const posts = calls.filter((call) => call.method === 'POST');
    assert.equal(posts.length, 2);
    assert.equal(posts[0]?.body?.client_request_id, requestIds[0]);
    assert.equal(posts[1]?.body?.client_request_id, requestIds[0]);
    assert.equal(posts[0]?.url, posts[1]?.url);
    assert.equal(mounted.state.flow.pendingRecovery, null);
    assert.equal(props.storage.values.size, 0);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a late actor A response cannot reset actor B state or release B mutation lock', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const resolvers: Array<(result: Response) => void> = [];
  globalThis.fetch = vi.fn(async () => {
    return new Promise<Response>((resolve) => resolvers.push(resolve));
  }) as typeof fetch;
  const mounted = mount(props);
  let actorASubmit!: Promise<void>;
  let actorBSubmit!: Promise<void>;
  try {
    await act(async () => {
      actorASubmit = mounted.state.flow.create(payload);
      await Promise.resolve();
    });
    assert.equal(resolvers.length, 1);

    const actorBProps = { ...props, userId: 32 };
    mounted.rerender(actorBProps);
    await act(async () => {
      actorBSubmit = mounted.state.flow.create({ ...payload, name: 'B 的模板' });
      await Promise.resolve();
    });
    assert.equal(resolvers.length, 2);
    assert.equal(mounted.state.flow.pendingRecovery?.actorId, 32);

    await act(async () => {
      resolvers[0]?.(response({ success: true, data: { id: 742 } }));
      await actorASubmit;
    });
    assert.equal(mounted.state.mutationLock, true, 'stale A finally must not clear B lock');
    assert.equal(mounted.state.flow.pendingRecovery?.actorId, 32);
    assert.equal(props.editorEvents.includes('reset:31'), false);
    assert.equal(props.notices.some((notice) => notice.title === '创建成功'), false);

    await act(async () => {
      resolvers[1]?.(response({ success: true, data: { id: 743 } }));
      await actorBSubmit;
    });
    assert.equal(mounted.state.mutationLock, false);
    assert.equal(mounted.state.flow.pendingRecovery, null);
    assert.equal(props.editorEvents.includes('reset:32'), true);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a failed list refresh preserves the confirmed create result and warning state', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps({ fetchTemplates: async () => false });
  globalThis.fetch = vi.fn(async () => response({ success: true, data: { id: 744 } })) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.create(payload); });
    assert.equal(mounted.state.flow.pendingRecovery, null);
    assert.equal(props.storage.values.size, 0);
    assert.equal(props.notices.some((notice) => notice.title === '创建成功'), true);
    assert.deepEqual(props.refreshFailures, [{ action: '创建', name: payload.name }]);
    assert.equal(props.editorEvents.includes(`reset:${props.userId}`), true);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
