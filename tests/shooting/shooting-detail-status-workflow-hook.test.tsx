import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/utils/confetti', () => ({ celebrateMilestone: vi.fn() }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  sessionStorage: dom.window.sessionStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, storage, { useShootingDetailStatusWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/shootingDetailRecoveryStorage'),
  import('../../src/pages/useShootingDetailStatusWorkflow'),
]);

type Workflow = ReturnType<typeof useShootingDetailStatusWorkflow>;
type ShootingDetail = import('../../src/pages/useShootingDetailStatusWorkflow').ShootingDetailData;
type PendingStatus = import('../../src/pages/shootingDetailRecoveryStorage').PendingShootingStatusVerification;
type Current = { workflow: Workflow; shooting: ShootingDetail };

let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
const notifications = vi.fn();
const fixedRequestId = '123e4567-e89b-42d3-a456-426614174000';
const loadWorkflowApi = vi.fn();
const workflowApi = {
  updateShooting: vi.fn(async () => ({ message: 'updated' })),
  getShootingById: vi.fn(async () => shooting('completed')),
};

function shooting(status = 'in_progress'): ShootingDetail {
  return { id: 73, topic_id: 55, topic_title: '测试成片', status, production: null } as never;
}

function marker(actorId: number, status = 'uncertain'): PendingStatus {
  return {
    id: 73,
    userId: actorId,
    requestId: fixedRequestId,
    topicTitle: actorId === 41 ? '旧账号成片' : '当前账号成片',
    previousStatus: 'in_progress',
    targetStatus: 'completed',
    status: status as PendingStatus['status'],
    readError: null,
  };
}

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ userId }: { userId: number }) {
    const [record, setRecord] = useState(shooting());
    const runtimeHandleRef = useRef(null);
    const workflow = useShootingDetailStatusWorkflow({
      actorId: userId,
      recordId: '73',
      shooting: record,
      setShooting: setRecord,
      runtimeHandleRef,
      hasPendingScriptSave: false,
      scriptSaveRecoveryReadBlocked: false,
      addNotification: notifications,
      loadWorkflowApi,
    });
    current = { workflow, shooting: record };
    return createElement('output', null, `${record.status}:${workflow.statusChangePending}`);
  }

  await act(async () => {
    root?.render(createElement(Harness, { userId: actorId }));
    await Promise.resolve();
  });
  assert(current);
  return {
    get: () => current!,
    async rerender(userId: number) {
      await act(async () => {
        root?.render(createElement(Harness, { userId }));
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
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  notifications.mockClear();
  loadWorkflowApi.mockResolvedValue(workflowApi);
  workflowApi.updateShooting.mockReset().mockResolvedValue({ message: 'updated' });
  workflowApi.getShootingById.mockReset().mockImplementation(async () => shooting('completed'));
});

test('persists the status receipt before writing and refreshes confirmed state', async () => {
  workflowApi.updateShooting.mockImplementation(async (id) => {
    assert.equal(id, 73);
    const receipt = storage.loadPendingShootingStatusVerification(41, 73);
    assert.equal(receipt.kind, 'ready');
    assert.equal(receipt.kind === 'ready' ? receipt.value.targetStatus : null, 'completed');
    return { message: 'updated' };
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleStatusChange('completed'); });

  assert.equal(workflowApi.updateShooting.mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingStatusVerification(41, 73).kind, 'missing');
  assert.equal(hook.get().shooting.status, 'completed');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '制作完成');
});

test('reads status after an uncertain write and never resends the transition', async () => {
  workflowApi.updateShooting.mockRejectedValue(new Error('write response lost'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleStatusChange('completed'); });

  assert.equal(workflowApi.updateShooting.mock.calls.length, 1);
  assert.equal(workflowApi.getShootingById.mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingStatusVerification(41, 73).kind, 'missing');
  assert.equal(hook.get().shooting.status, 'completed');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '服务器已确认状态更新');
});

test('requires explicit retry after readback confirms the original status is unchanged', async () => {
  storage.persistPendingShootingStatusVerification(marker(41));
  workflowApi.getShootingById.mockImplementation(async () => shooting('completed'));
  workflowApi.updateShooting.mockImplementation(async () => {
    assert.equal(storage.loadPendingShootingStatusVerification(41, 73).kind, 'ready');
    return { message: 'updated' };
  });
  const hook = await mount();

  act(() => { hook.get().workflow.restoreStatusForLoadedDetail(shooting('in_progress')); });
  assert.equal(hook.get().workflow.pendingStatusVerification?.status, 'ready');
  await act(async () => { await hook.get().workflow.handleStatusChange('completed', true); });

  assert.equal(workflowApi.updateShooting.mock.calls.length, 1);
  assert.equal(storage.loadPendingShootingStatusVerification(41, 73).kind, 'missing');
  assert.equal(hook.get().shooting.status, 'completed');
});

test('does not send a status update when recovery persistence fails', async () => {
  vi.spyOn(dom.window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage denied'); });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleStatusChange('completed'); });

  assert.equal(workflowApi.updateShooting.mock.calls.length, 0);
  assert.equal(hook.get().shooting.status, 'in_progress');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '未发送状态更新');
});

test('ignores an older account readback after switching to another account', async () => {
  let resolveOldReadback: ((value: ShootingDetail) => void) | undefined;
  workflowApi.getShootingById.mockImplementationOnce(() => new Promise((resolve) => { resolveOldReadback = resolve; }));
  storage.persistPendingShootingStatusVerification(marker(41));
  storage.persistPendingShootingStatusVerification(marker(42));
  const hook = await mount(41);
  const oldReadback = hook.get().workflow.verifyPendingShootingStatus(marker(41));

  await hook.rerender(42);
  act(() => { hook.get().workflow.restoreStatusForLoadedDetail(shooting('in_progress')); });
  assert.equal(hook.get().workflow.pendingStatusVerification?.userId, 42);
  assert.equal(hook.get().workflow.pendingStatusVerification?.status, 'ready');

  await act(async () => {
    resolveOldReadback?.(shooting('completed'));
    await oldReadback;
  });

  assert.equal(storage.loadPendingShootingStatusVerification(41, 73).kind, 'ready');
  assert.equal(storage.loadPendingShootingStatusVerification(42, 73).kind, 'ready');
  assert.equal(hook.get().workflow.pendingStatusVerification?.userId, 42);
  assert.equal(hook.get().workflow.pendingStatusVerification?.status, 'ready');
  assert.equal(hook.get().shooting.status, 'in_progress');
});
