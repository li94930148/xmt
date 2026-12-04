import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkflowTemplateCreateRecoveryNoticeState } from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';
import {
  createWorkflowTemplateRequestFingerprint,
  type WorkflowTemplateCreatePayload,
  type WorkflowTemplateCreateRecovery,
} from '../../src/pages/workflowTemplateCreateRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto });

const [{ createRoot }, { useWorkflowTemplateCreateRecovery }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateCreateRecovery'),
]);

type Hook = ReturnType<typeof useWorkflowTemplateCreateRecovery>;
type Props = { userId: number; marker: WorkflowTemplateCreateRecovery };
type State = {
  hook: Hook;
  pending: WorkflowTemplateCreateRecovery | null;
  recoveryState: WorkflowTemplateCreateRecoveryNoticeState;
  confirmedCount: number;
  deletedCount: number;
};

const payload: WorkflowTemplateCreatePayload = {
  name: '创建恢复模板',
  description: '保留原始创建内容',
  nodes: [{ name: '复核', node_order: 1, status_from: 'pending', status_to: 'approved', approver_type: 'role', approver_value: 'director', is_required: true }],
};

async function makeRecovery(actorId = 31): Promise<WorkflowTemplateCreateRecovery> {
  return {
    version: 1,
    actorId,
    requestId: 'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
    payload,
  };
}

function statusResponse(templateId: number, status = 200) {
  return new Response(JSON.stringify({ success: true, data: { templateId } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ userId, marker }: Props) {
    const pendingRef = useRef<WorkflowTemplateCreateRecovery | null>(marker);
    const [pending, setPendingState] = useState<WorkflowTemplateCreateRecovery | null>(marker);
    const [recoveryState, setRecoveryState] = useState<WorkflowTemplateCreateRecoveryNoticeState>('unavailable');
    const [confirmedCount, setConfirmedCount] = useState(0);
    const [deletedCount, setDeletedCount] = useState(0);
    const setPending = useCallback((next: WorkflowTemplateCreateRecovery | null) => {
      pendingRef.current = next;
      setPendingState(next);
    }, []);
    const isCurrentRecovery = useCallback((recovery: WorkflowTemplateCreateRecovery) => (
      userId === recovery.actorId
      && pendingRef.current?.actorId === recovery.actorId
      && pendingRef.current.requestId === recovery.requestId
    ), [userId]);
    const isCurrentActor = useCallback((actorId: number) => userId === actorId, [userId]);
    const finishConfirmed = useCallback(async (
      recovery: WorkflowTemplateCreateRecovery,
      replayed: boolean,
      isCurrentScope: () => boolean,
    ) => {
      void recovery;
      void replayed;
      if (!isCurrentScope()) return;
      setConfirmedCount((count) => count + 1);
      setPending(null);
    }, [setPending]);
    const finishDeleted = useCallback(async (
      recovery: WorkflowTemplateCreateRecovery,
      isCurrentScope: () => boolean,
    ) => {
      void recovery;
      if (!isCurrentScope()) return;
      setDeletedCount((count) => count + 1);
      setPending(null);
    }, [setPending]);
    const hook = useWorkflowTemplateCreateRecovery({
      currentUserId: userId,
      token: 'hook-token',
      pendingRecovery: pending,
      recoveryState,
      isCurrentRecovery,
      isCurrentActor,
      setRecoveryState,
      finishConfirmed,
      finishDeleted,
    });
    current = { hook, pending, recoveryState, confirmedCount, deletedCount };
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() { assert(current); return current; },
  };
}

test('a read-only success finalizes the matching request without sending POST', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), init });
    return statusResponse(740);
  });
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery });
  try {
    let status: string | undefined;
    await act(async () => { status = await mounted.state.hook.verifyTemplateCreateStatus(recovery); });
    const fingerprint = await createWorkflowTemplateRequestFingerprint(payload);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.url, `/api/workflow-templates/create-requests/${recovery.requestId}?fingerprint=${fingerprint}`);
    assert.equal(requests[0]?.init?.method, undefined);
    assert.equal((requests[0]?.init?.headers as Record<string, string>).Authorization, 'Bearer hook-token');
    assert.equal(status, 'created');
    assert.equal(mounted.state.confirmedCount, 1);
    assert.equal(mounted.state.pending, null);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('not-found and conflict outcomes keep their request marker for deliberate recovery', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const requests: Array<{ url: string; method?: string }> = [];
  const responses = [new Response(null, { status: 404 }), new Response(null, { status: 409 })];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), method: init?.method });
    return responses.shift()!;
  });
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery });
  try {
    let status: string | undefined;
    await act(async () => { status = await mounted.state.hook.verifyTemplateCreateStatus(recovery); });
    assert.equal(status, 'not_found');
    assert.equal(mounted.state.recoveryState, 'not_found');
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
    await act(async () => { await mounted.state.hook.verifyTemplateCreateStatus(recovery); });
    assert.equal(mounted.state.recoveryState, 'conflict');
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
    assert.equal(requests.length, 2, 'both checks are reads, with no automatic retry');
    assert.equal(requests.every((request) => request.method === undefined), true);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('410 confirms a created template was later deleted and does not recreate it', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const fetchMock = vi.fn(async () => new Response(null, { status: 410 }));
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery });
  try {
    let status: string | undefined;
    await act(async () => { status = await mounted.state.hook.verifyTemplateCreateStatus(recovery); });
    assert.equal(status, 'deleted');
    assert.equal(mounted.state.deletedCount, 1);
    assert.equal(mounted.state.confirmedCount, 0);
    assert.equal(mounted.state.pending, null);
    assert.equal(fetchMock.mock.calls.length, 1);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a stale response and finally block cannot clear a new actor-generation request lock', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const resolvers: Array<(response: Response) => void> = [];
  const fetchMock = vi.fn(async () => new Promise<Response>((resolve) => resolvers.push(resolve)));
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery });
  try {
    let oldVerification!: Promise<unknown>;
    await act(async () => {
      oldVerification = mounted.state.hook.verifyTemplateCreateStatus(recovery);
      while (resolvers.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    mounted.rerender({ userId: recovery.actorId + 1, marker: recovery });
    mounted.rerender({ userId: recovery.actorId, marker: recovery });
    let currentVerification!: Promise<unknown>;
    await act(async () => {
      currentVerification = mounted.state.hook.verifyTemplateCreateStatus(recovery);
      while (resolvers.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await act(async () => { resolvers[0]?.(statusResponse(740)); });
    await act(async () => { await oldVerification; });
    assert.equal(mounted.state.confirmedCount, 0);
    assert.equal(mounted.state.hook.isVerifyingRecovery(recovery), true);

    await act(async () => { resolvers[1]?.(new Response(null, { status: 409 })); });
    await act(async () => { await currentVerification; });
    assert.equal(mounted.state.recoveryState, 'conflict');
    assert.equal(mounted.state.hook.isVerifyingRecovery(recovery), false);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
