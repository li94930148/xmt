import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({ deleteInspiration: vi.fn() }));
vi.mock('../../src/api/inspirations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/inspirations')>();
  return { ...actual, getInspirationDeleteStatus: vi.fn() };
});

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useAuthStore }, api, directApi, { useInspirationDeleteWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/api'),
  import('../../src/api/inspirations'),
  import('../../src/pages/inspirations/useInspirationDeleteWorkflow'),
]);

type Workflow = ReturnType<typeof useInspirationDeleteWorkflow>;
type Current = {
  workflow: Workflow;
  deleting: Set<number>;
  verifying: Set<number>;
  verificationIds: Set<number>;
  uncertain: Set<number>;
  realtimeConfirmed: Set<number>;
};
let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
let readbackStatus: 'present' | 'missing' = 'missing';
const notifications = vi.fn();
const completed = vi.fn();
const originalAuth = useAuthStore.getState();

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    const mountedRef = useRef(true);
    useEffect(() => {
      mountedRef.current = true;
      return () => { mountedRef.current = false; };
    }, []);
    const [deleting, setDeletingIds] = useState(new Set<number>());
    const [verificationIds, setDeleteVerificationIds] = useState(new Set<number>());
    const [verifying, setDeleteVerifyingIds] = useState(new Set<number>());
    const deleteInFlightRef = useRef(new Set<number>());
    const uncertainRef = useRef(new Set<number>());
    const verificationInFlightRef = useRef(new Set<number>());
    const realtimeConfirmedRef = useRef(new Set<number>());
    const recoveryReadbacks = {
      verifyDelete: async (_userId: number, _id: number, handlers: {
        onStart?: () => void;
        onRead: (status: 'present' | 'missing') => void;
        onError: (error: unknown) => void;
        onFinish?: () => void;
      }) => {
        handlers.onStart?.();
        handlers.onRead(readbackStatus);
        handlers.onFinish?.();
      },
    } as never;
    const finishConfirmedDelete = (id: number) => {
      uncertainRef.current.delete(id);
      setDeleteVerificationIds((previous) => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      completed(id);
    };
    const workflow = useInspirationDeleteWorkflow({
      actorId: id,
      mountedRef,
      deleteInFlightRef,
      deleteUncertainRef: uncertainRef,
      deleteVerificationInFlightRef: verificationInFlightRef,
      deleteRealtimeConfirmedRef: realtimeConfirmedRef,
      setDeletingIds,
      setDeleteVerificationIds,
      setDeleteVerifyingIds,
      addNotification: notifications,
      recoveryReadbacks,
      finishConfirmedDelete,
    });
    current = {
      workflow,
      deleting,
      verifying,
      verificationIds,
      uncertain: uncertainRef.current,
      realtimeConfirmed: realtimeConfirmedRef.current,
    };
    return createElement('output', null, deleting.size + verifying.size);
  }

  await act(async () => {
    root?.render(createElement(Harness, { id: actorId }));
    await Promise.resolve();
  });
  assert(current);
  return { get: () => current! };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  readbackStatus = 'missing';
});

test('finishes and reports a confirmed delete', async () => {
  vi.mocked(api.deleteInspiration).mockResolvedValue({ message: 'deleted' });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(completed.mock.calls.at(-1)?.[0], 73);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除成功');
  assert.equal(hook.get().deleting.has(73), false);
});

test('preserves permission errors without performing a readback', async () => {
  vi.mocked(api.deleteInspiration).mockRejectedValue(new directApi.InspirationDeleteError('Forbidden', 403));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(completed.mock.calls.length, 0);
  assert.equal(vi.mocked(directApi.getInspirationDeleteStatus).mock.calls.length, 0);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除失败');
});

test('treats a response loss with a present item as not deleted', async () => {
  vi.mocked(api.deleteInspiration).mockRejectedValue(new Error('response lost'));
  vi.mocked(directApi.getInspirationDeleteStatus).mockResolvedValue('present');
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(completed.mock.calls.length, 0);
  assert.equal(hook.get().uncertain.has(73), false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除未完成');
});

test('pauses after unreadable delete status and only finishes after read-only confirmation', async () => {
  vi.mocked(api.deleteInspiration).mockRejectedValue(new Error('response lost'));
  vi.mocked(directApi.getInspirationDeleteStatus).mockRejectedValue(new Error('read failed'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });
  assert.equal(hook.get().uncertain.has(73), true);
  assert.equal(hook.get().verificationIds.has(73), true);
  await act(async () => { await hook.get().workflow.handleDelete(73); });
  assert.equal(vi.mocked(api.deleteInspiration).mock.calls.length, 1);

  await act(async () => {
    hook.get().workflow.verifyInspirationDelete(73);
    await Promise.resolve();
  });

  assert.equal(completed.mock.calls.at(-1)?.[0], 73);
  assert.equal(hook.get().uncertain.has(73), false);
  assert.equal(hook.get().verificationIds.has(73), false);
});

test('honors the realtime delete event if the write request rejects', async () => {
  vi.mocked(api.deleteInspiration).mockRejectedValue(new Error('response lost'));
  const hook = await mount();
  hook.get().realtimeConfirmed.add(73);

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(completed.mock.calls.at(-1)?.[0], 73);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除状态已核实');
  assert.equal(hook.get().realtimeConfirmed.has(73), false);
});
