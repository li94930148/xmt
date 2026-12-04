import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({
  generateRetroSnapshot: vi.fn(),
  getRetrospectiveDetailForRecovery: vi.fn(),
}));
vi.mock('../../src/api/retrospectives', () => api);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useAuthStore }, { useRetroSnapshotWorkflow }, storage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetroSnapshotWorkflow'),
  import('../../src/pages/retrospectiveDetailRecoveryStorage'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type Props = { actorId: number; retroId: number; detail: Detail };
type HookValue = ReturnType<typeof useRetroSnapshotWorkflow> & { detail: Detail };
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
let activeRequestId = '33333333-3333-4333-8333-333333333333';
const originalAuth = useAuthStore.getState();
const notifications = vi.fn();
const beginMutation = vi.fn(() => true);
const endMutation = vi.fn();

Object.defineProperty(dom.window.crypto, 'randomUUID', {
  configurable: true,
  value: () => activeRequestId,
});

function detailFixture(retroId: number, snapshotIds: number[], summaryMd = '原结论'): Detail {
  return {
    retrospective: { id: retroId, summaryMd },
    snapshots: snapshotIds.map((id) => ({ id })),
    actions: [],
    template: null,
    permissions: { canEdit: true, canPublish: false, canArchive: false, canManageActions: true },
  } as Detail;
}

async function settleUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 25 && !predicate(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  assert.ok(predicate(), 'hook did not reach the expected state');
}

async function mount(props: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ actorId, retroId, detail: initialDetail }: Props) {
    const [detail, setDetail] = useState(initialDetail);
    useEffect(() => setDetail(initialDetail), [actorId, retroId, initialDetail]);
    const currentRetroIdRef = useRef(retroId);
    currentRetroIdRef.current = retroId;
    const applyDetail = useCallback((next: Detail) => setDetail(next), []);
    const workflow = useRetroSnapshotWorkflow({
      actorId,
      retroId,
      detail,
      currentRetroIdRef,
      applyDetail,
      beginMutation,
      endMutation,
      addNotification: notifications,
    });
    current = { ...workflow, detail };
    return createElement('output', null, detail.retrospective.summaryMd);
  }

  async function render(nextProps: Props) {
    await act(async () => {
      root?.render(createElement(Harness, nextProps));
      await Promise.resolve();
    });
  }

  await render(props);
  assert(current);
  return { render, get: () => current! };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  window.sessionStorage.clear();
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.resetAllMocks();
  beginMutation.mockImplementation(() => true);
  activeRequestId = '33333333-3333-4333-8333-333333333333';
});

afterAll(() => dom.window.close());

test('persists a scoped marker before replacing snapshots and clears it after confirmation', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.generateRetroSnapshot.mockImplementation(async (retroId: number) => {
    const marker = window.sessionStorage.getItem(storage.retroSnapshotStorageKey(41, retroId));
    assert.ok(marker, 'the recovery marker is durable before the write starts');
    assert.equal(JSON.parse(marker).requestId, activeRequestId);
    return detailFixture(retroId, [91, 92], '快照更新');
  });
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, [81]) });
  let result = false;

  await act(async () => {
    result = await hook.get().generateSnapshot();
  });

  assert.equal(result, true);
  assert.deepEqual(api.generateRetroSnapshot.mock.calls[0], [81, { mode: 'replace' }]);
  assert.equal(window.sessionStorage.getItem(storage.retroSnapshotStorageKey(41, 81)), null);
  assert.deepEqual(hook.get().detail.snapshots.map((item) => item.id), [91, 92]);
  assert.equal(hook.get().snapshotRecovery, null);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '指标快照已更新');
  assert.equal(endMutation.mock.calls.length, 1);
});

test('read-only verifies an uncertain result and never automatically repeats the write', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.generateRetroSnapshot.mockRejectedValueOnce(Object.assign(new Error('服务暂不可用'), { status: 503 }));
  api.getRetrospectiveDetailForRecovery.mockResolvedValue(detailFixture(81, [81]));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, [81]) });

  await act(async () => {
    await hook.get().generateSnapshot();
  });

  assert.equal(api.generateRetroSnapshot.mock.calls.length, 1);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 1);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls[0]?.[0], 81);
  assert.equal(window.sessionStorage.getItem(storage.retroSnapshotStorageKey(41, 81)), null);
  assert.equal(hook.get().snapshotRecovery, null);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '快照结果已核实未更新');
});

test('restores and verifies a persisted marker without sending another snapshot request', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const marker = { actorId: 41, retroId: 81, requestId: activeRequestId, beforeSnapshotIds: [81] };
  assert.equal(storage.persistRetroSnapshotMarker(window.sessionStorage, marker), true);
  api.getRetrospectiveDetailForRecovery.mockResolvedValue(detailFixture(81, [95]));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, [81]) });

  await settleUntil(() => hook.get().snapshotRecovery === null && api.getRetrospectiveDetailForRecovery.mock.calls.length === 1);

  assert.equal(api.generateRetroSnapshot.mock.calls.length, 0);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls[0]?.[0], 81);
  assert.equal(window.sessionStorage.getItem(storage.retroSnapshotStorageKey(41, 81)), null);
  assert.deepEqual(hook.get().detail.snapshots.map((item) => item.id), [95]);
});

test('ignores a late snapshot write after switching accounts and retains its recovery marker', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  let resolveWrite!: (detail: Detail) => void;
  api.generateRetroSnapshot.mockImplementation(() => new Promise((resolve) => { resolveWrite = resolve; }));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, [81]) });
  let completion!: Promise<boolean>;

  await act(async () => {
    completion = hook.get().generateSnapshot();
    await Promise.resolve();
  });

  useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' });
  await hook.render({ actorId: 42, retroId: 81, detail: detailFixture(81, [81], '新账号结论') });
  await act(async () => {
    resolveWrite(detailFixture(81, [99], '旧账号响应'));
    await completion;
  });

  assert.equal(hook.get().detail.retrospective.summaryMd, '新账号结论');
  assert.deepEqual(hook.get().detail.snapshots.map((item) => item.id), [81]);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 0);
  assert.ok(window.sessionStorage.getItem(storage.retroSnapshotStorageKey(41, 81)));
  assert.equal(hook.get().snapshotRecovery, null);
  assert.equal(endMutation.mock.calls.length, 1);
});
