import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({
  archiveRetrospective: vi.fn(),
  getRetrospectiveDetailForRecovery: vi.fn(),
  publishRetrospective: vi.fn(),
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

const [{ createRoot }, { useAuthStore }, { useRetroTransitionWorkflow }, recoveryStorage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetroTransitionWorkflow'),
  import('../../src/components/retrospectives/retroTransitionRecovery'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type Props = { actorId: number; retroId: number; detail: Detail };
type HookValue = ReturnType<typeof useRetroTransitionWorkflow> & { detail: Detail };
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
let activeRequestId = '44444444-4444-4444-8444-444444444444';
const originalAuth = useAuthStore.getState();
const notifications = vi.fn();
const beginMutation = vi.fn(() => true);
const endMutation = vi.fn();

Object.defineProperty(dom.window.crypto, 'randomUUID', {
  configurable: true,
  value: () => activeRequestId,
});

function detailFixture(retroId: number, status: 'draft' | 'published' | 'archived'): Detail {
  return {
    retrospective: { id: retroId, status, summaryMd: '已保存结论' },
    snapshots: [],
    actions: [],
    template: null,
    permissions: { canEdit: true, canPublish: true, canArchive: true, canManageActions: true },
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
    const workflow = useRetroTransitionWorkflow({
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
    return createElement('output', null, detail.retrospective.status);
  }

  async function render(nextProps: Props) {
    await act(async () => {
      root?.render(createElement(Harness, nextProps));
      await Promise.resolve();
    });
  }

  await render(props);
  assert(current);
  await settleUntil(() => current?.transitionRecoveryReady === true);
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
  activeRequestId = '44444444-4444-4444-8444-444444444444';
});

afterAll(() => dom.window.close());

test('persists a scoped marker before publishing and clears it after confirmed success', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.publishRetrospective.mockImplementation(async (retroId: number) => {
    const result = recoveryStorage.readRetroTransitionRecovery(41, retroId);
    assert.equal(result.state, 'valid', 'the recovery marker is durable before publishing');
    if (result.state === 'valid') assert.equal(result.marker.requestId, activeRequestId);
    return detailFixture(retroId, 'published');
  });
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, 'draft') });

  await act(async () => { await hook.get().publish(); });

  assert.deepEqual(api.publishRetrospective.mock.calls[0], [81]);
  assert.equal(api.archiveRetrospective.mock.calls.length, 0);
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'none');
  assert.equal(hook.get().detail.retrospective.status, 'published');
  assert.equal(hook.get().transitionRecovery, null);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '复盘已发布');
  assert.equal(endMutation.mock.calls.length, 1);
});

test('read-only verifies an uncertain publish and does not automatically repeat it', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.publishRetrospective.mockRejectedValueOnce(Object.assign(new Error('服务暂不可用'), { status: 503 }));
  api.getRetrospectiveDetailForRecovery.mockResolvedValue(detailFixture(81, 'draft'));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, 'draft') });

  await act(async () => { await hook.get().publish(); });

  assert.equal(api.publishRetrospective.mock.calls.length, 1);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 1);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls[0]?.[0], 81);
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'none');
  assert.equal(hook.get().transitionRecovery?.state, 'unchanged');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '发布结果已核实');

  activeRequestId = '55555555-5555-4555-8555-555555555555';
  api.publishRetrospective.mockResolvedValueOnce(detailFixture(81, 'published'));
  await act(async () => { await hook.get().publish(); });

  assert.equal(api.publishRetrospective.mock.calls.length, 2, 'a second write occurs only after an explicit retry action');
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'none');
  assert.equal(hook.get().detail.retrospective.status, 'published');
});

test('restores a pending marker and verifies server state without a second publish', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const marker = {
    version: 1 as const,
    actorId: 41,
    retroId: 81,
    operation: 'publish' as const,
    originalStatus: 'draft' as const,
    targetStatus: 'published' as const,
    requestId: activeRequestId,
  };
  assert.equal(recoveryStorage.persistRetroTransitionRecovery(marker), true);
  api.getRetrospectiveDetailForRecovery.mockResolvedValue(detailFixture(81, 'published'));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, 'draft') });

  await settleUntil(() => hook.get().transitionRecovery === null && api.getRetrospectiveDetailForRecovery.mock.calls.length === 1);

  assert.equal(api.publishRetrospective.mock.calls.length, 0);
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'none');
  assert.equal(hook.get().detail.retrospective.status, 'published');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '复盘已发布');
});

test('ignores a late archive response after switching accounts and retains its marker', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  let resolveArchive!: (detail: Detail) => void;
  api.archiveRetrospective.mockImplementation(() => new Promise((resolve) => { resolveArchive = resolve; }));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, 'published') });
  let completion!: Promise<void>;

  await act(async () => {
    completion = hook.get().archive();
    await Promise.resolve();
  });
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'valid');

  useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' });
  await hook.render({ actorId: 42, retroId: 81, detail: detailFixture(81, 'published') });
  await act(async () => {
    resolveArchive(detailFixture(81, 'archived'));
    await completion;
  });

  assert.equal(hook.get().detail.retrospective.status, 'published');
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'valid');
  assert.equal(hook.get().transitionRecovery, null);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 0);
  assert.equal(endMutation.mock.calls.length, 1);
});

test('discards an old A-to-B-to-A recovery response while the new check is pending', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const marker = {
    version: 1 as const,
    actorId: 41,
    retroId: 81,
    operation: 'publish' as const,
    originalStatus: 'draft' as const,
    targetStatus: 'published' as const,
    requestId: activeRequestId,
  };
  assert.equal(recoveryStorage.persistRetroTransitionRecovery(marker), true);
  const pending: Array<(detail: Detail) => void> = [];
  api.getRetrospectiveDetailForRecovery.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81, 'draft') });
  await settleUntil(() => pending.length === 1);

  await hook.render({ actorId: 41, retroId: 82, detail: detailFixture(82, 'draft') });
  await hook.render({ actorId: 41, retroId: 81, detail: detailFixture(81, 'draft') });
  await settleUntil(() => pending.length === 2);

  await act(async () => {
    pending[0](detailFixture(81, 'draft'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(hook.get().transitionRecovery?.state, 'checking');

  await act(async () => { pending[1](detailFixture(81, 'published')); });
  await settleUntil(() => hook.get().transitionRecovery === null);

  assert.equal(hook.get().detail.retrospective.status, 'published');
  assert.equal(recoveryStorage.readRetroTransitionRecovery(41, 81).state, 'none');
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 2);
});
