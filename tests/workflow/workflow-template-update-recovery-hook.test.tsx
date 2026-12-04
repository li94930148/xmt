import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type {
  WorkflowTemplateRefreshFailure,
  WorkflowTemplateUpdateRecoveryNoticeState,
} from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  sameWorkflowTemplateUpdateRecovery,
  type WorkflowTemplateUpdatePayload,
  type WorkflowTemplateUpdateRecovery,
} from '../../src/pages/workflowTemplateUpdateRecovery';
import type { WorkflowTemplate, WorkflowTemplateDetail } from '../../src/pages/workflowDesigner/useWorkflowTemplateData';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto });

const [{ createRoot }, { useWorkflowTemplateUpdateRecovery }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateUpdateRecovery'),
]);

type Hook = ReturnType<typeof useWorkflowTemplateUpdateRecovery>;
type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type Props = {
  userId: number;
  marker: WorkflowTemplateUpdateRecovery;
  fetchTemplateDetail: (id: number, token?: string, cache?: RequestCache) => Promise<WorkflowTemplateDetail | null>;
  removeRecovery?: (recovery: WorkflowTemplateUpdateRecovery) => boolean;
  fetchTemplates?: () => Promise<boolean>;
};
type State = {
  hook: Hook;
  pending: WorkflowTemplateUpdateRecovery | null;
  recoveryState: WorkflowTemplateUpdateRecoveryNoticeState;
  recoveryNotice: string | null;
  notices: Notice[];
  confirmedRefreshFailures: Array<WorkflowTemplateRefreshFailure>;
  editingTemplate: WorkflowTemplate | null;
  restoredCreate: Array<{ payload: unknown; invalid: boolean }>;
  setRecoveryStateForTest: (state: WorkflowTemplateUpdateRecoveryNoticeState) => void;
};

const payload: WorkflowTemplateUpdatePayload = {
  name: '更新后的审批流',
  description: '保存请求',
  nodes: [{ name: '复核', node_order: 1, status_from: 'pending', status_to: 'approved', approver_type: 'role', approver_value: 'director', is_required: true }],
};
const basePayload: WorkflowTemplateUpdatePayload = {
  ...payload,
  name: '原审批流',
  description: '保存前快照',
};

async function makeRecovery(actorId = 31, templateId = 906): Promise<WorkflowTemplateUpdateRecovery> {
  const baseFingerprint = await createWorkflowTemplateUpdateFingerprint(basePayload, webcrypto);
  const requestFingerprint = await createWorkflowTemplateUpdateRequestFingerprint(payload, baseFingerprint, webcrypto);
  return {
    version: 1,
    actorId,
    templateId,
    requestId: 'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
    requestFingerprint,
    baseFingerprint,
    payload,
    basePayload,
    rejected: false,
  };
}

async function makeDetail(recovery: WorkflowTemplateUpdateRecovery, detailPayload: WorkflowTemplateUpdatePayload): Promise<WorkflowTemplateDetail> {
  return {
    id: recovery.templateId,
    name: detailPayload.name,
    description: detailPayload.description,
    is_default: false,
    node_count: detailPayload.nodes.length,
    topic_count: 0,
    creator_name: '测试账号',
    base_fingerprint: await createWorkflowTemplateUpdateFingerprint(detailPayload, webcrypto),
    nodes: detailPayload.nodes,
  };
}

function statusResponse(state: string, templateId: number, status = 200) {
  return new Response(JSON.stringify({ success: true, data: { state, templateId } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ userId, marker, fetchTemplateDetail, removeRecovery: removeRecoveryOverride, fetchTemplates: fetchTemplatesOverride }: Props) {
    const pendingRef = useRef<WorkflowTemplateUpdateRecovery | null>(marker);
    const [pending, setPendingState] = useState<WorkflowTemplateUpdateRecovery | null>(marker);
    const [recoveryState, setRecoveryState] = useState<WorkflowTemplateUpdateRecoveryNoticeState>('unavailable');
    const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
    const [notices, setNotices] = useState<Notice[]>([]);
    const [confirmedRefreshFailures, setConfirmedRefreshFailures] = useState<Array<WorkflowTemplateRefreshFailure>>([]);
    const [editingTemplate, setEditingTemplate] = useState<WorkflowTemplate | null>(null);
    const [restoredCreate, setRestoredCreate] = useState<Array<{ payload: unknown; invalid: boolean }>>([]);
    const setPending = useCallback((next: WorkflowTemplateUpdateRecovery | null) => {
      pendingRef.current = next;
      setPendingState(next);
    }, []);
    const isCurrentRecovery = useCallback((recovery: WorkflowTemplateUpdateRecovery) => (
      userId === recovery.actorId && sameWorkflowTemplateUpdateRecovery(pendingRef.current, recovery)
    ), [userId]);
    const isCurrentActor = useCallback((actorId: number) => userId === actorId, [userId]);
    const removeRecovery = useCallback((recovery: WorkflowTemplateUpdateRecovery) => {
      if (removeRecoveryOverride) return removeRecoveryOverride(recovery);
      if (!sameWorkflowTemplateUpdateRecovery(pendingRef.current, recovery)) return false;
      pendingRef.current = null;
      return true;
    }, [removeRecoveryOverride]);
    const setConfirmedTemplateRefreshFailure = useCallback((failure: WorkflowTemplateRefreshFailure) => {
      setConfirmedRefreshFailures((all) => [...all, failure]);
    }, []);
    const hook = useWorkflowTemplateUpdateRecovery({
      currentUserId: userId,
      token: 'hook-token',
      pendingRecovery: pending,
      pendingRecoveryRef: pendingRef,
      updateRecoveryState: recoveryState,
      recoveryNotice,
      pendingCreateRecovery: null,
      isCurrentRecovery,
      isCurrentActor,
      markRejected: (recovery) => ({ ...recovery, rejected: true }),
      removeRecovery,
      setPendingRecovery: setPending,
      setRecoveryState,
      setRecoveryInvalid: () => {},
      setRecoveryNotice,
      setEditingTemplate,
      setFormData: () => {},
      setShowCreateForm: () => {},
      restoreCreate: (payload, invalid) => setRestoredCreate((all) => [...all, { payload, invalid }]),
      fetchTemplateDetail,
      fetchTemplates: fetchTemplatesOverride ?? (async () => true),
      setConfirmedTemplateRefreshFailure,
      addNotification: (notice) => setNotices((all) => [...all, notice]),
    });
    current = {
      hook,
      pending,
      recoveryState,
      recoveryNotice,
      notices,
      confirmedRefreshFailures,
      editingTemplate,
      restoredCreate,
      setRecoveryStateForTest: setRecoveryState,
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

test('updated status verifies detail read-only and clears only the confirmed recovery', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const detail = await makeDetail(recovery, payload);
  const fetchMock = vi.fn(async () => statusResponse('updated', recovery.templateId));
  globalThis.fetch = fetchMock as typeof fetch;
  const detailRead = vi.fn(async () => detail);
  const mounted = mount({ userId: recovery.actorId, marker: recovery, fetchTemplateDetail: detailRead });
  try {
    await act(async () => { await mounted.state.hook.verifyTemplateUpdateStatus(recovery); });
    assert.equal(fetchMock.mock.calls.length, 1, 'the hook performs only the status GET');
    assert.equal(fetchMock.mock.calls[0]?.[0], `/api/workflow-templates/${recovery.templateId}/update-requests/${recovery.requestId}?fingerprint=${recovery.requestFingerprint}`);
    assert.equal(fetchMock.mock.calls[0]?.[1]?.method, undefined);
    assert.equal((fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>).Authorization, 'Bearer hook-token');
    assert.equal(detailRead.mock.calls[0]?.[1], 'hook-token');
    assert.equal(mounted.state.pending, null);
    assert.equal(mounted.state.notices[0]?.title, '更新已核实');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('not-found status retains the marker and edit payload without automatically retrying PUT', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const detail = await makeDetail(recovery, basePayload);
  const fetchMock = vi.fn(async () => statusResponse('not_found', recovery.templateId));
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery, fetchTemplateDetail: async () => detail });
  try {
    await act(async () => { await mounted.state.hook.verifyTemplateUpdateStatus(recovery); });
    assert.equal(fetchMock.mock.calls.length, 1, 'only one GET is sent; no automatic PUT follows');
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
    assert.equal(mounted.state.recoveryState, 'not_found');
    assert.equal(mounted.state.editingTemplate?.id, recovery.templateId);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('status conflicts keep recovery locked and do not submit a mutation', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: '编号冲突' }), { status: 409 }));
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery, fetchTemplateDetail: async () => null });
  try {
    await act(async () => { await mounted.state.hook.verifyTemplateUpdateStatus(recovery); });
    assert.equal(fetchMock.mock.calls.length, 1);
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
    assert.equal(mounted.state.recoveryState, 'conflict');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('an older request cannot clear the verification lock after an account switch away and back', async () => {
  const originalFetch = globalThis.fetch;
  const recovery = await makeRecovery();
  const resolvers: Array<(response: Response) => void> = [];
  const fetchMock = vi.fn(async () => new Promise<Response>((resolve) => resolvers.push(resolve)));
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: recovery.actorId, marker: recovery, fetchTemplateDetail: async () => null });
  try {
    let oldVerification!: Promise<unknown>;
    await act(async () => {
      oldVerification = mounted.state.hook.verifyTemplateUpdateStatus(recovery);
      while (resolvers.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    mounted.rerender({ userId: recovery.actorId + 1, marker: recovery, fetchTemplateDetail: async () => null });
    mounted.rerender({ userId: recovery.actorId, marker: recovery, fetchTemplateDetail: async () => null });
    let currentVerification!: Promise<unknown>;
    await act(async () => {
      currentVerification = mounted.state.hook.verifyTemplateUpdateStatus(recovery);
      while (resolvers.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(fetchMock.mock.calls.length, 2, 'the new actor generation may start its own verification');

    await act(async () => { resolvers[0]?.(statusResponse('updated', recovery.templateId)); });
    await act(async () => { await oldVerification; });
    assert.equal(mounted.state.hook.isVerifyingRecovery(recovery), true, 'the stale finally cannot clear the newer generation lock');
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);

    await act(async () => { resolvers[1]?.(new Response(JSON.stringify({ message: '冲突' }), { status: 409 })); });
    await act(async () => { await currentVerification; });
    assert.equal(mounted.state.recoveryState, 'conflict');
    assert.equal(mounted.state.hook.isVerifyingRecovery(recovery), false);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('confirmed update marker stays locked when local cleanup cannot be verified', async () => {
  const recovery = await makeRecovery();
  const mounted = mount({
    userId: recovery.actorId,
    marker: recovery,
    fetchTemplateDetail: async () => null,
    removeRecovery: () => false,
  });
  try {
    act(() => mounted.state.setRecoveryStateForTest('confirmed'));
    let cleared = true;
    act(() => { cleared = mounted.state.hook.clearRecoveryMarker(); });
    assert.equal(cleared, false);
    assert.equal(mounted.state.pending?.requestId, recovery.requestId);
    assert.equal(mounted.state.recoveryState, 'confirmed');
    assert.match(mounted.state.recoveryNotice ?? '', /继续锁定/);
    assert.equal(mounted.state.restoredCreate.length, 0);
    assert.equal(mounted.state.notices.length, 0);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('confirmed update marker cleanup restores the editor, notifies and reloads templates', async () => {
  const recovery = await makeRecovery();
  const fetchTemplates = vi.fn(async () => true);
  const mounted = mount({
    userId: recovery.actorId,
    marker: recovery,
    fetchTemplateDetail: async () => null,
    removeRecovery: () => true,
    fetchTemplates,
  });
  try {
    act(() => mounted.state.setRecoveryStateForTest('confirmed'));
    let cleared = false;
    act(() => { cleared = mounted.state.hook.clearRecoveryMarker(); });
    assert.equal(cleared, true);
    assert.equal(mounted.state.pending, null);
    assert.equal(mounted.state.recoveryState, null);
    assert.deepEqual(mounted.state.restoredCreate, [{ payload: null, invalid: false }]);
    assert.equal(mounted.state.notices[0]?.title, '更新已核实');
    assert.equal(fetchTemplates.mock.calls.length, 1);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('clearing a rejected update marker does not report the update as successful', async () => {
  const recovery = await makeRecovery();
  const mounted = mount({
    userId: recovery.actorId,
    marker: recovery,
    fetchTemplateDetail: async () => null,
    removeRecovery: () => true,
  });
  try {
    act(() => mounted.state.setRecoveryStateForTest('rejected'));
    let cleared = false;
    act(() => { cleared = mounted.state.hook.clearRecoveryMarker(); });
    assert.equal(cleared, true);
    assert.equal(mounted.state.pending, null);
    assert.equal(mounted.state.notices.length, 0);
    assert.deepEqual(mounted.state.restoredCreate, [{ payload: null, invalid: false }]);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

afterAll(() => dom.window.close());
