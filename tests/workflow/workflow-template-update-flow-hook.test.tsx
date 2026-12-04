import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useLayoutEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  type WorkflowTemplateUpdateRecovery,
} from '../../src/pages/workflowTemplateUpdateRecovery';
import type { WorkflowTemplateUpdateFlowOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateUpdateFlow';
import type { WorkflowTemplateUpdateRecoveryNoticeState } from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto });

const [{ createRoot }, { useWorkflowTemplateUpdateFlow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateUpdateFlow'),
]);

const updatedPayload = {
  name: '更新后的审批模板',
  description: '更新说明',
  nodes: [{
    name: '复核', node_order: 1, status_from: 'pending', status_to: 'approved',
    approver_type: 'role' as const, approver_value: 'director', is_required: true,
  }],
};
const basePayload = { ...updatedPayload, name: '原审批模板', description: '原说明' };
const requestIds = [
  'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
  'b3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
];

async function makeRecovery(actorId = 31): Promise<WorkflowTemplateUpdateRecovery> {
  const baseFingerprint = await createWorkflowTemplateUpdateFingerprint(basePayload, webcrypto);
  const requestFingerprint = await createWorkflowTemplateUpdateRequestFingerprint(updatedPayload, baseFingerprint, webcrypto);
  return {
    version: 1,
    actorId,
    templateId: 77,
    requestId: requestIds[actorId === 31 ? 0 : 1]!,
    requestFingerprint,
    baseFingerprint,
    payload: updatedPayload,
    basePayload,
    rejected: false,
  };
}

type Notification = { title: string; message: string; type: string };
type Props = {
  userId: number;
  canStart?: (mode: 'update' | 'retry') => boolean;
  initialRecovery?: WorkflowTemplateUpdateRecovery | null;
  initialState?: WorkflowTemplateUpdateRecoveryNoticeState;
  verify: (recovery: WorkflowTemplateUpdateRecovery) => Promise<'updated' | 'not_found' | 'unavailable' | 'conflict'>;
  releaseCalls: Array<{ recovery: WorkflowTemplateUpdateRecovery; message: string; refresh: boolean }>;
  persisted: WorkflowTemplateUpdateRecovery[];
  methods: string[];
  editorEvents: string[];
  notices: Notification[];
  refreshFailures: string[];
};
type State = {
  flow: ReturnType<typeof useWorkflowTemplateUpdateFlow>;
  pending: WorkflowTemplateUpdateRecovery | null;
  recoveryState: WorkflowTemplateUpdateRecoveryNoticeState;
  mutationLock: boolean;
};

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Props) {
    const mutationInFlightRef = useRef(false);
    const pendingRecoveryRef = useRef(props.initialRecovery ?? null);
    const [pendingRecovery, setPendingRecoveryState] = useState(props.initialRecovery ?? null);
    pendingRecoveryRef.current = pendingRecovery;
    const [recoveryState, setRecoveryState] = useState<WorkflowTemplateUpdateRecoveryNoticeState>(props.initialState ?? null);
    const actorRef = useRef(props.userId);
    const flow = useWorkflowTemplateUpdateFlow({
      actor: {
        currentUserId: props.userId,
        token: `token-${props.userId}`,
        isCurrentActor: (actorId) => actorId === props.userId,
      },
      list: { readInFlightRef: useRef<Promise<boolean> | null>(null), isRefreshing: () => false },
      writeGate: { canStart: (mode) => props.canStart?.(mode) ?? true },
      mutation: { inFlightRef: mutationInFlightRef },
      recovery: {
        pending: pendingRecovery,
        pendingRef: pendingRecoveryRef,
        state: recoveryState,
        isCurrent: (recovery) => pendingRecoveryRef.current?.actorId === recovery.actorId
          && pendingRecoveryRef.current.requestId === recovery.requestId,
        setPending: (recovery) => {
          pendingRecoveryRef.current = recovery;
          setPendingRecoveryState(recovery);
        },
        setState: setRecoveryState,
        setInvalid: () => undefined,
        setNotice: () => undefined,
        verify: props.verify,
        releaseRejected: (recovery, message, refresh = false) => {
          props.releaseCalls.push({ recovery, message, refresh });
          pendingRecoveryRef.current = null;
          setPendingRecoveryState(null);
        },
      },
      storage: { persist: (recovery) => { props.persisted.push(recovery); } },
      editor: { restoreForSubmission: (recovery) => { props.editorEvents.push(`restore:${recovery.actorId}:${recovery.requestId}`); } },
      addNotification: (notice) => { props.notices.push(notice); },
    } satisfies WorkflowTemplateUpdateFlowOptions);
    useLayoutEffect(() => {
      if (actorRef.current === props.userId) return;
      actorRef.current = props.userId;
      const recovery = props.initialRecovery ?? null;
      pendingRecoveryRef.current = recovery;
      setPendingRecoveryState(recovery);
      setRecoveryState(props.initialState ?? null);
    }, [props.userId, props.initialRecovery, props.initialState]);
    current = { flow, pending: pendingRecovery, recoveryState, mutationLock: mutationInFlightRef.current };
    return createElement('output');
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
    verify: async () => 'updated',
    releaseCalls: [],
    persisted: [],
    methods: [],
    editorEvents: [],
    notices: [],
    refreshFailures: [],
    ...overrides,
  };
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('persists update recovery before PUT and delegates confirmed result to read-only verification', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps();
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(props.persisted.length, 1, 'the recovery marker is stored before the PUT begins');
    props.methods.push(init?.method || 'GET');
    return response({ message: 'accepted' });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.update(recovery); });
    assert.deepEqual(props.methods, ['PUT']);
    assert.equal(props.persisted[0]?.requestId, recovery.requestId);
    assert.deepEqual(props.editorEvents, [`restore:${recovery.actorId}:${recovery.requestId}`]);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('rechecks the current write gate after asynchronous fingerprint verification', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps({ canStart: () => true });
  const originalDigestDescriptor = Object.getOwnPropertyDescriptor(webcrypto.subtle, 'digest');
  const originalDigest = webcrypto.subtle.digest.bind(webcrypto.subtle);
  let releaseDigest!: () => void;
  let markDigestStarted!: () => void;
  const digestGate = new Promise<void>((resolve) => { releaseDigest = resolve; });
  const digestStarted = new Promise<void>((resolve) => { markDigestStarted = resolve; });
  let digestCalls = 0;
  Object.defineProperty(webcrypto.subtle, 'digest', {
    configurable: true,
    value: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      digestCalls += 1;
      if (digestCalls === 2) markDigestStarted();
      await digestGate;
      return originalDigest(algorithm, data);
    },
  });
  globalThis.fetch = vi.fn(async () => response({ message: 'should not be called' }, 500)) as typeof fetch;
  const mounted = mount(props);
  try {
    let submission!: Promise<void>;
    await act(async () => {
      submission = mounted.state.flow.update(recovery);
      await digestStarted;
    });
    mounted.rerender({ ...props, canStart: () => false });
    releaseDigest();
    await act(async () => { await submission; });
    assert.equal(props.methods.length, 0);
    assert.equal(props.persisted.length, 0, 'a changed list/write gate prevents persisting a stale submission');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
    if (originalDigestDescriptor) Object.defineProperty(webcrypto.subtle, 'digest', originalDigestDescriptor);
    else Reflect.deleteProperty(webcrypto.subtle, 'digest');
  }
});

test('base-fingerprint conflict releases the rejected receipt and refreshes the template', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps();
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    props.methods.push(init?.method || 'GET');
    return response({ code: 'WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT', message: '模板已有新版本' }, 409);
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.update(recovery); });
    assert.equal(props.releaseCalls.length, 1);
    assert.equal(props.releaseCalls[0]?.refresh, true);
    assert.equal(props.methods.length, 1);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('ambiguous update response only verifies status and does not automatically send a second PUT', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps();
  let verifications = 0;
  props.verify = async () => { verifications += 1; return 'unavailable'; };
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    props.methods.push(init?.method || 'GET');
    return response({ message: 'temporarily unavailable' }, 503);
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.update(recovery); });
    assert.deepEqual(props.methods, ['PUT']);
    assert.equal(verifications, 1);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('retry uses the same request only after explicit retry while state is not_found', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps({ initialRecovery: recovery, initialState: 'not_found' });
  const requestBodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    props.methods.push(init?.method || 'GET');
    if (typeof init?.body === 'string') requestBodies.push(JSON.parse(init.body) as Record<string, unknown>);
    return response({ message: 'accepted' });
  }) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.retry(); });
    assert.deepEqual(props.methods, ['PUT']);
    assert.equal(props.persisted[0]?.requestId, recovery.requestId);
    assert.equal(requestBodies[0]?.client_request_id, recovery.requestId);
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('late actor A response cannot release actor B mutation lock', async () => {
  const originalFetch = globalThis.fetch;
  const recoveryA = await makeRecovery(31);
  const recoveryB = await makeRecovery(32);
  const props = baseProps();
  const resolvers: Array<(result: Response) => void> = [];
  globalThis.fetch = vi.fn(async () => new Promise<Response>((resolve) => resolvers.push(resolve))) as typeof fetch;
  const mounted = mount(props);
  let actorA!: Promise<void>;
  let actorB!: Promise<void>;
  try {
    await act(async () => {
      actorA = mounted.state.flow.update(recoveryA);
      while (resolvers.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(resolvers.length, 1);
    const actorBProps = { ...props, userId: 32 };
    mounted.rerender(actorBProps);
    await act(async () => {
      actorB = mounted.state.flow.update(recoveryB);
      while (resolvers.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(resolvers.length, 2);
    await act(async () => { resolvers[0]?.(response({ message: 'late A' }, 503)); await actorA; });
    assert.equal(mounted.state.mutationLock, true);
    assert.equal(props.releaseCalls.length, 0);
    await act(async () => { resolvers[1]?.(response({ message: 'accepted' })); await actorB; });
    assert.equal(mounted.state.mutationLock, false);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('confirmed result remains owned by read-only recovery when its list refresh fails', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const props = baseProps();
  props.verify = async () => {
    props.refreshFailures.push('更新列表刷新失败');
    return 'updated';
  };
  globalThis.fetch = vi.fn(async () => response({ message: 'accepted' })) as typeof fetch;
  const mounted = mount(props);
  try {
    await act(async () => { await mounted.state.flow.update(recovery); });
    assert.deepEqual(props.refreshFailures, ['更新列表刷新失败']);
    assert.equal(mounted.state.pending?.requestId, recovery.requestId, 'the read-only recovery owner retains confirmed state until cleanup is explicitly handled');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
