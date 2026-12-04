import assert from 'node:assert/strict';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useLayoutEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type {
  WorkflowTemplateDeleteRecoveryNoticeState,
  WorkflowTemplateRefreshFailure,
} from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';
import {
  sameWorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecovery,
} from '../../src/pages/workflowTemplateDeleteRecovery';
import type { WorkflowTemplateDeleteFlowOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateDeleteFlow';
import type { WorkflowTemplate } from '../../src/pages/workflowDesigner/useWorkflowTemplateData';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useWorkflowTemplateDeleteFlow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateDeleteFlow'),
]);

type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type Props = {
  userId: number;
  fetchTemplates: () => Promise<boolean>;
  persistFails?: boolean;
  refreshFailures: WorkflowTemplateRefreshFailure[];
  verificationCalls: WorkflowTemplateDeleteRecovery[];
  notifications: Notice[];
  removed: number[];
  editorTargets: Array<WorkflowTemplate | null>;
};
type State = {
  flow: ReturnType<typeof useWorkflowTemplateDeleteFlow>;
  marker: WorkflowTemplateDeleteRecovery | null;
  mutationLock: boolean;
  recoveryState: WorkflowTemplateDeleteRecoveryNoticeState;
};

function recoveryFor(actorId: number): WorkflowTemplateDeleteRecovery {
  return { version: 1, actorId, templateId: 906, name: '待删除模板' };
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Props) {
    const mutationLock = useRef(false);
    const activeUserIdRef = useRef(props.userId);
    const pendingRef = useRef<WorkflowTemplateDeleteRecovery | null>(null);
    const [pending, setPending] = useState<WorkflowTemplateDeleteRecovery | null>(null);
    const [recoveryState, setRecoveryState] = useState<WorkflowTemplateDeleteRecoveryNoticeState>(null);
    const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
    useLayoutEffect(() => {
      if (activeUserIdRef.current === props.userId) return;
      activeUserIdRef.current = props.userId;
      pendingRef.current = null;
      setPending(null);
      setRecoveryState(null);
      setRecoveryNotice(null);
    }, [props.userId]);
    const flow = useWorkflowTemplateDeleteFlow({
      actor: {
        currentUserId: props.userId,
        token: `token-${props.userId}`,
        isCurrentActor: (actorId) => actorId === props.userId,
      },
      list: {
        removeTemplate: (templateId) => { props.removed.push(templateId); },
        fetchTemplates: props.fetchTemplates,
        setConfirmedRefreshFailure: (failure) => { props.refreshFailures.push(failure); },
      },
      writeGate: { canDelete: () => true },
      mutation: { inFlightRef: mutationLock },
      recovery: {
        pendingRef,
        setPending: (recovery) => {
          pendingRef.current = recovery;
          setPending(recovery);
        },
        setState: (state) => setRecoveryState(state),
        setNotice: setRecoveryNotice,
        isCurrent: (recovery) => props.userId === recovery.actorId
          && sameWorkflowTemplateDeleteRecovery(pendingRef.current, recovery),
        persist: (recovery) => {
          if (props.persistFails) throw new Error('storage unavailable');
          const existing = pendingRef.current;
          if (existing && !sameWorkflowTemplateDeleteRecovery(existing, recovery)) throw new Error('different marker already exists');
        },
        clear: (recovery) => {
          if (!sameWorkflowTemplateDeleteRecovery(pendingRef.current, recovery)) return false;
          pendingRef.current = null;
          setPending(null);
          setRecoveryState(null);
          setRecoveryNotice(null);
          return true;
        },
        verify: async (recovery) => {
          props.verificationCalls.push(recovery);
          return 'unavailable';
        },
      },
      editor: { setDeleteTarget: (template) => { props.editorTargets.push(template); } },
      addNotification: (notification) => { props.notifications.push(notification); },
    } satisfies WorkflowTemplateDeleteFlowOptions);
    current = { flow, marker: pending, mutationLock: mutationLock.current, recoveryState };
    return createElement('output', { 'data-notice': recoveryNotice || '' });
  }

  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() { assert(current); return current; },
  };
}

function baseProps(overrides: Partial<Props> = {}): Props {
  return {
    userId: 31,
    fetchTemplates: async () => true,
    refreshFailures: [],
    verificationCalls: [],
    notifications: [],
    removed: [],
    editorTargets: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('confirmed delete clears recovery, removes the list row, and refreshes', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const methods: string[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method || 'GET');
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.deepEqual(methods, ['DELETE']);
    assert.equal(mounted.state.marker, null);
    assert.deepEqual(props.removed, [906]);
    assert.equal(props.editorTargets.at(-1), null);
    assert.deepEqual(props.notifications.map(({ title }) => title), ['删除成功']);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('recovery persistence failure prevents DELETE', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps({ persistFails: true });
  const fetchSpy = vi.fn();
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.equal(fetchSpy.mock.calls.length, 0);
    assert.equal(mounted.state.marker, null);
    assert.deepEqual(props.notifications.map(({ title }) => title), ['无法安全删除']);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a deterministic client rejection clears its receipt and reports the server message', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const methods: string[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method || 'GET');
    return jsonResponse({ message: '无删除权限' }, 403);
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.deepEqual(methods, ['DELETE']);
    assert.equal(mounted.state.marker, null);
    assert.deepEqual(props.notifications, [{ title: '删除失败', message: '无删除权限', type: 'error' }]);
    assert.deepEqual(props.removed, []);
    assert.equal(props.verificationCalls.length, 0);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('an ambiguous server result triggers only read-only recovery, never a second DELETE', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const methods: string[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method || 'GET');
    return jsonResponse({ message: 'temporary failure' }, 503);
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.deepEqual(methods, ['DELETE']);
    assert.equal(props.verificationCalls.length, 1);
    assert.equal(props.verificationCalls[0]?.templateId, 906);
    assert.equal(mounted.state.marker?.templateId, 906);
    assert.equal(mounted.state.recoveryState, 'checking');
    assert.deepEqual(props.removed, []);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a network exception also enters read-only recovery without a second DELETE', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const fetchSpy = vi.fn(async () => { throw new Error('connection reset'); });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.equal(fetchSpy.mock.calls.length, 1, 'only the original DELETE is sent');
    assert.equal(props.verificationCalls.length, 1);
    assert.equal(mounted.state.marker?.templateId, 906);
    assert.equal(mounted.state.recoveryState, 'checking');
    assert.deepEqual(props.removed, []);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a late actor A response cannot release actor B mutation lock or clear B state', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps();
  const resolvers: Array<(result: Response) => void> = [];
  globalThis.fetch = vi.fn(async () => new Promise<Response>((resolve) => resolvers.push(resolve))) as typeof fetch;
  const mounted = mount(props);
  let actorASubmit!: Promise<void>;
  let actorBSubmit!: Promise<void>;
  try {
    await act(async () => {
      actorASubmit = mounted.state.flow.confirmDelete(recoveryFor(31));
      await Promise.resolve();
    });
    assert.equal(resolvers.length, 1);

    const actorBProps = { ...props, userId: 32 };
    mounted.rerender(actorBProps);
    await act(async () => {
      actorBSubmit = mounted.state.flow.confirmDelete(recoveryFor(32));
      await Promise.resolve();
    });
    assert.equal(resolvers.length, 2);
    assert.equal(mounted.state.marker?.actorId, 32);

    await act(async () => {
      resolvers[0]?.(new Response(null, { status: 204 }));
      await actorASubmit;
    });
    assert.equal(mounted.state.mutationLock, true, 'stale actor A finally must not clear actor B lock');
    assert.equal(mounted.state.marker?.actorId, 32);
    assert.equal(props.removed.includes(906), false);

    await act(async () => {
      resolvers[1]?.(new Response(null, { status: 204 }));
      await actorBSubmit;
    });
    assert.equal(mounted.state.mutationLock, false);
    assert.equal(mounted.state.marker, null);
    assert.deepEqual(props.removed, [906]);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('list refresh failure preserves the confirmed delete and records refresh recovery', async () => {
  const originalFetch = globalThis.fetch;
  const props = baseProps({ fetchTemplates: async () => false });
  globalThis.fetch = vi.fn(async () => new Response(null, { status: 204 })) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.confirmDelete(recoveryFor(props.userId)); });
    assert.equal(mounted.state.marker, null);
    assert.deepEqual(props.removed, [906]);
    assert.deepEqual(props.refreshFailures, [{ action: '删除', name: '待删除模板' }]);
    assert.deepEqual(props.notifications.map(({ title }) => title), ['删除成功']);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
