import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  deleteShooting: vi.fn(),
  getShootingCompletionStatus: vi.fn(),
  getShootingDeleteStatus: vi.fn(),
  updateShooting: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, api, storage, { useShootingTransitionWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api'),
  import('../../src/pages/shootingMutationRecoveryStorage'),
  import('../../src/pages/useShootingTransitionWorkflow'),
]);

type Workflow = ReturnType<typeof useShootingTransitionWorkflow>;
type Shooting = import('../../src/types').Shooting;
type PendingDelete = import('../../src/pages/shootingMutationRecoveryStorage').PendingShootingDeleteVerification;
type Current = {
  workflow: Workflow;
  shootings: Shooting[];
  page: number;
  total: number;
  mutationLoading: boolean;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
const notifications = vi.fn();
const onUncertainOperation = vi.fn();
const fetchData = vi.fn(async () => true);
const refreshAfterConfirmedMutation = vi.fn(async () => true);

function shooting(): Shooting {
  return { id: 73, topic_id: 55, topic_title: '测试制作计划', status: 'in_progress' } as never;
}

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    const [shootings, setShootings] = useState([shooting()]);
    const [page, setPage] = useState(2);
    const [total, setTotal] = useState(1);
    const [mutationLoading, setMutationLoading] = useState(false);
    const mutationLockRef = useRef(false);
    const workflow = useShootingTransitionWorkflow({
      actorId: id,
      page,
      shootings,
      hasOtherPendingWrite: false,
      mutationLockRef,
      fetchData,
      refreshAfterConfirmedMutation,
      setMutationLoading,
      setShootings,
      setTotal,
      setPage,
      addNotification: notifications,
      onUncertainOperation,
    });
    current = { workflow, shootings, page, total, mutationLoading };
    return createElement('output', null, `${page}:${total}:${shootings.length}:${mutationLoading}`);
  }

  await act(async () => {
    root?.render(createElement(Harness, { id: actorId }));
    await Promise.resolve();
  });
  assert(current);
  return {
    get: () => current!,
    async rerender(id: number) {
      await act(async () => {
        root?.render(createElement(Harness, { id }));
        await Promise.resolve();
      });
    },
  };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  dom.window.sessionStorage.clear();
  dom.window.localStorage.clear();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  notifications.mockClear();
  onUncertainOperation.mockClear();
  fetchData.mockClear();
  refreshAfterConfirmedMutation.mockClear();
});

test('persists the delete recovery marker before sending and clears it after confirmation', async () => {
  vi.mocked(api.deleteShooting).mockImplementation(async (id) => {
    assert.equal(storage.loadPendingShootingDeleteVerification(41)?.id, id);
    return { message: 'deleted' } as never;
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(storage.loadPendingShootingDeleteVerification(41), null);
  assert.equal(hook.get().shootings.length, 0);
  assert.equal(hook.get().total, 0);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除成功');
});

test('does not send a delete when the recovery marker cannot be persisted', async () => {
  vi.spyOn(dom.window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage denied'); });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(vi.mocked(api.deleteShooting).mock.calls.length, 0);
  assert.equal(hook.get().shootings.length, 1);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除未发送');
});

test('recovers a lost delete response from the read-only status endpoint', async () => {
  vi.mocked(api.deleteShooting).mockRejectedValue(new Error('delete response lost'));
  vi.mocked(api.getShootingDeleteStatus).mockResolvedValue('deleted');
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(vi.mocked(api.deleteShooting).mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingDeleteVerification(41), null);
  assert.equal(hook.get().shootings.length, 0);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除已确认');
});

test('preserves a definitive delete rejection without an unnecessary status read', async () => {
  vi.mocked(api.deleteShooting).mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });

  assert.equal(vi.mocked(api.getShootingDeleteStatus).mock.calls.length, 0);
  assert.equal(storage.loadPendingShootingDeleteVerification(41), null);
  assert.equal(hook.get().shootings.length, 1);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '删除失败');
  assert.equal(onUncertainOperation.mock.calls.length, 0);
});

test('keeps deletion locked until an unreadable status can be checked again', async () => {
  vi.mocked(api.deleteShooting).mockRejectedValue(new Error('delete response lost'));
  vi.mocked(api.getShootingDeleteStatus)
    .mockRejectedValueOnce(new Error('read unavailable'))
    .mockResolvedValueOnce('deleted');
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleDelete(73); });
  const pending = storage.loadPendingShootingDeleteVerification(41);
  assert(pending);
  assert.equal(hook.get().workflow.mutationWritesLocked, true);
  assert.match(hook.get().workflow.pendingDeleteVerification?.readError ?? '', /只读重试核实/);

  await act(async () => { await hook.get().workflow.verifyDeleteStatus(pending as PendingDelete); });

  assert.equal(vi.mocked(api.deleteShooting).mock.calls.length, 1);
  assert.equal(vi.mocked(api.getShootingDeleteStatus).mock.calls.length, 2);
  assert.equal(hook.get().workflow.mutationWritesLocked, false);
  assert.equal(hook.get().shootings.length, 0);
});

test('restores the active account receipt and ignores a late readback from the previous account', async () => {
  let resolveOldReadback: ((value: 'deleted' | 'exists') => void) | undefined;
  vi.mocked(api.getShootingDeleteStatus)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOldReadback = resolve; }))
    .mockRejectedValueOnce(new Error('read unavailable'));
  storage.persistPendingShootingDeleteVerification(41, { id: 73, topicTitle: '旧账号制作计划', page: 2, readError: null });
  storage.persistPendingShootingDeleteVerification(42, { id: 74, topicTitle: '当前账号制作计划', page: 1, readError: null });
  const hook = await mount(41);

  await hook.rerender(42);
  await act(async () => { await Promise.resolve(); });

  assert.deepEqual(vi.mocked(api.getShootingDeleteStatus).mock.calls.map(([id]) => id), [73, 74]);
  assert.equal(hook.get().workflow.pendingDeleteVerification?.id, 74);
  assert.match(hook.get().workflow.pendingDeleteVerification?.readError ?? '', /只读重试核实/);

  await act(async () => {
    resolveOldReadback?.('deleted');
    await Promise.resolve();
  });

  assert.equal(storage.loadPendingShootingDeleteVerification(41)?.id, 73);
  assert.equal(storage.loadPendingShootingDeleteVerification(42)?.id, 74);
  assert.equal(hook.get().workflow.pendingDeleteVerification?.id, 74);
  assert.equal(hook.get().workflow.mutationWritesLocked, true);
});

test('keeps completion recovery scoped to the active account when an older account read finishes late', async () => {
  let resolveOldReadback: ((value: { state: 'completed' }) => void) | undefined;
  vi.mocked(api.getShootingCompletionStatus)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOldReadback = resolve; }))
    .mockRejectedValueOnce(new Error('read unavailable'));
  storage.persistPendingShootingCompletionVerification(41, { id: 73, topicTitle: '旧账号制作计划', page: 2, readError: null });
  storage.persistPendingShootingCompletionVerification(42, { id: 74, topicTitle: '当前账号制作计划', page: 1, readError: null });
  const hook = await mount(41);

  await hook.rerender(42);
  await act(async () => { await Promise.resolve(); });

  assert.deepEqual(vi.mocked(api.getShootingCompletionStatus).mock.calls.map(([id]) => id), [73, 74]);
  assert.equal(hook.get().workflow.pendingCompletionVerification?.id, 74);
  assert.match(hook.get().workflow.pendingCompletionVerification?.readError ?? '', /只读重试核实/);

  await act(async () => {
    resolveOldReadback?.({ state: 'completed' });
    await Promise.resolve();
  });

  assert.equal(storage.loadPendingShootingCompletionVerification(41)?.id, 73);
  assert.equal(storage.loadPendingShootingCompletionVerification(42)?.id, 74);
  assert.equal(hook.get().workflow.pendingCompletionVerification?.id, 74);
  assert.equal(hook.get().workflow.mutationWritesLocked, true);
});

test('confirms a completion after a lost update response without resending it', async () => {
  vi.mocked(api.updateShooting).mockRejectedValue(new Error('update response lost'));
  vi.mocked(api.getShootingCompletionStatus).mockResolvedValue({ state: 'completed' } as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleComplete(shooting()); });

  assert.equal(vi.mocked(api.updateShooting).mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingCompletionVerification(41), null);
  assert.equal(hook.get().shootings[0]?.status, 'completed');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '完成已确认');
});

test('blocks other writes when completion outcome and its readback are both unknown', async () => {
  vi.mocked(api.updateShooting).mockRejectedValue(new Error('update response lost'));
  vi.mocked(api.getShootingCompletionStatus).mockRejectedValue(new Error('read unavailable'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleComplete(shooting()); });

  assert.equal(vi.mocked(api.updateShooting).mock.calls.length, 1);
  assert.equal(hook.get().workflow.mutationWritesLocked, true);
  assert.match(hook.get().workflow.pendingCompletionVerification?.readError ?? '', /只读重试核实/);
  assert.equal(storage.loadPendingShootingCompletionVerification(41)?.id, 73);
  assert.equal(onUncertainOperation.mock.calls.length, 1);
});

test('clears a completion marker when readback confirms the source state is unchanged', async () => {
  vi.mocked(api.updateShooting).mockRejectedValue(new Error('update response lost'));
  vi.mocked(api.getShootingCompletionStatus).mockResolvedValue({ state: 'current', status: 'in_progress' } as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleComplete(shooting()); });

  assert.equal(vi.mocked(api.updateShooting).mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingCompletionVerification(41), null);
  assert.equal(hook.get().workflow.mutationWritesLocked, false);
  assert.equal(hook.get().shootings[0]?.status, 'in_progress');
  assert.match(hook.get().workflow.completionVerificationNotice ?? '', /本次没有重复提交完成操作/);
});
