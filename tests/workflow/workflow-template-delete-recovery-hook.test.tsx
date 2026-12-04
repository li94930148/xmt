import assert from 'node:assert/strict';
import { afterAll, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkflowTemplateDeleteRecoveryNoticeState, WorkflowTemplateRefreshFailure } from '../../src/components/workflow/WorkflowTemplateRecoveryNotices';
import {
  sameWorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecovery,
} from '../../src/pages/workflowTemplateDeleteRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useWorkflowTemplateDeleteRecovery }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateDeleteRecovery'),
]);

type Hook = ReturnType<typeof useWorkflowTemplateDeleteRecovery>;
type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type Props = { userId: number; marker: WorkflowTemplateDeleteRecovery };
type State = {
  hook: Hook;
  pending: WorkflowTemplateDeleteRecovery | null;
  recoveryState: string | null;
  notices: Notice[];
  removedIds: number[];
  fetchTemplateCalls: number;
  confirmedRefreshFailures: Array<{ action: string; name: string } | null>;
};

const marker: WorkflowTemplateDeleteRecovery = {
  version: 1,
  actorId: 31,
  templateId: 906,
  name: '待删除模板',
};

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ userId, marker: currentMarker }: Props) {
    const currentUserIdRef = useRef(userId);
    currentUserIdRef.current = userId;
    const pendingRecoveryRef = useRef<WorkflowTemplateDeleteRecovery | null>(currentMarker);
    const [pending, setPendingState] = useState<WorkflowTemplateDeleteRecovery | null>(currentMarker);
    const [recoveryState, setRecoveryState] = useState<WorkflowTemplateDeleteRecoveryNoticeState>('unavailable');
    const [notices, setNotices] = useState<Notice[]>([]);
    const [removedIds, setRemovedIds] = useState<number[]>([]);
    const [fetchTemplateCalls, setFetchTemplateCalls] = useState(0);
    const [confirmedRefreshFailures, setConfirmedRefreshFailures] = useState<Array<WorkflowTemplateRefreshFailure>>([]);
    const setPending = useCallback((next: WorkflowTemplateDeleteRecovery | null) => {
      pendingRecoveryRef.current = next;
      setPendingState(next);
    }, []);
    const isCurrentRecovery = useCallback((recovery: WorkflowTemplateDeleteRecovery) => (
      currentUserIdRef.current === recovery.actorId
      && sameWorkflowTemplateDeleteRecovery(pendingRecoveryRef.current, recovery)
    ), []);
    const isCurrentActor = useCallback((actorId: number) => currentUserIdRef.current === actorId, []);
    const removeRecovery = useCallback((recovery: WorkflowTemplateDeleteRecovery) => {
      if (!sameWorkflowTemplateDeleteRecovery(pendingRecoveryRef.current, recovery)) return false;
      pendingRecoveryRef.current = null;
      return true;
    }, []);
    const fetchTemplates = useCallback(async () => {
      setFetchTemplateCalls((count) => count + 1);
      return true;
    }, []);
    const setConfirmedFailure = useCallback((failure: WorkflowTemplateRefreshFailure) => {
      setConfirmedRefreshFailures((failures) => [...failures, failure]);
    }, []);
    const setDeleteTarget = useCallback(() => {}, []);
    const addNotification = useCallback((notice: Notice) => setNotices((all) => [...all, notice]), []);
    const hook = useWorkflowTemplateDeleteRecovery({
      currentUserId: userId,
      token: 'test-token',
      pendingRecovery: pending,
      pendingRecoveryRef,
      recoveryState,
      isCurrentRecovery,
      isCurrentActor,
      removeRecovery,
      setPendingRecovery: setPending,
      setRecoveryState,
      setRecoveryInvalid: () => {},
      setRecoveryNotice: () => {},
      setDeleteTarget,
      removeTemplateFromList: (templateId) => setRemovedIds((ids) => [...ids, templateId]),
      fetchTemplates,
      setConfirmedTemplateRefreshFailure: setConfirmedFailure,
      addNotification,
    });
    current = { hook, pending, recoveryState, notices, removedIds, fetchTemplateCalls, confirmedRefreshFailures };
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() { assert(current); return current; },
  };
}

test('a read-only 404 confirms deletion, clears recovery, and refreshes the list without DELETE', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  const fetchMock = vi.fn(async (url: string) => {
    requestUrl = url;
    return new Response(null, { status: 404 });
  });
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: marker.actorId, marker });
  try {
    await act(async () => { await mounted.state.hook.verifyTemplateDeleteStatus(marker); });
    assert.equal(fetchMock.mock.calls.length, 1);
    assert.equal(requestUrl, `/api/workflow-templates/${marker.templateId}`);
    assert.equal(mounted.state.pending, null);
    assert.deepEqual(mounted.state.removedIds, [marker.templateId]);
    assert.equal(mounted.state.fetchTemplateCalls, 1);
    assert.equal(mounted.state.notices[0]?.title, '删除状态已核实');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a read-only 200 keeps an existing template available for a new explicit delete decision', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  const detail = {
    id: marker.templateId,
    name: marker.name,
    base_fingerprint: 'a'.repeat(64),
    nodes: [{ name: '审核', node_order: 0, status_from: 'pending', status_to: 'approved', approver_type: 'role', approver_value: 'editor', is_required: true }],
  };
  const fetchMock = vi.fn(async (url: string) => {
    requestUrl = url;
    return new Response(JSON.stringify(detail), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: marker.actorId, marker });
  try {
    await act(async () => { await mounted.state.hook.verifyTemplateDeleteStatus(marker); });
    assert.equal(fetchMock.mock.calls.length, 1, 'only the status GET is sent');
    assert.equal(requestUrl, `/api/workflow-templates/${marker.templateId}`);
    assert.equal(mounted.state.pending, null);
    assert.deepEqual(mounted.state.removedIds, []);
    assert.equal(mounted.state.fetchTemplateCalls, 1);
    assert.equal(mounted.state.notices[0]?.title, '模板仍然存在');
    assert.equal(mounted.state.recoveryState, null);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

test('a delayed delete read cannot clear a marker after an account switch away and back', async () => {
  const originalFetch = globalThis.fetch;
  let resolveRead!: (response: Response) => void;
  let requestUrl = '';
  const fetchMock = vi.fn(async (url: string) => {
    requestUrl = url;
    return new Promise<Response>((resolve) => { resolveRead = resolve; });
  });
  globalThis.fetch = fetchMock as typeof fetch;
  const mounted = mount({ userId: marker.actorId, marker });
  try {
    let oldVerification!: Promise<unknown>;
    await act(async () => {
      oldVerification = mounted.state.hook.verifyTemplateDeleteStatus(marker);
      while (!resolveRead) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const resolveOld = resolveRead;
    mounted.rerender({ userId: marker.actorId + 1, marker });
    mounted.rerender({ userId: marker.actorId, marker });
    let currentVerification!: Promise<unknown>;
    await act(async () => {
      currentVerification = mounted.state.hook.verifyTemplateDeleteStatus(marker);
      for (let attempt = 0; attempt < 20 && fetchMock.mock.calls.length < 2; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
    assert.equal(fetchMock.mock.calls.length, 2, 'the new actor generation starts a fresh read');
    await act(async () => { resolveOld(new Response(null, { status: 404 })); });
    await act(async () => { await oldVerification; });
    assert.equal(requestUrl, `/api/workflow-templates/${marker.templateId}`);
    assert.notEqual(mounted.state.pending, null, 'the stale 404 cannot clear the current account recovery');
    assert.deepEqual(mounted.state.removedIds, []);
    assert.equal(mounted.state.fetchTemplateCalls, 0);
    assert.equal(mounted.state.notices.length, 0);
    assert.equal(mounted.state.hook.isVerifyingRecovery(marker), true, 'the old finally cannot unlock the newer request');
    await act(async () => { resolveRead(new Response(null, { status: 404 })); });
    await act(async () => { await currentVerification; });
    assert.equal(mounted.state.pending, null);
    assert.deepEqual(mounted.state.removedIds, [marker.templateId]);
    assert.equal(mounted.state.hook.isVerifyingRecovery(marker), false);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => dom.window.close());
