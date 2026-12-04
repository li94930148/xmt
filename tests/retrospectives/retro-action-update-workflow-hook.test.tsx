import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({
  getRetroActionUpdateRequestStatus: vi.fn(),
  getRetrospectiveDetailForRecovery: vi.fn(),
  updateRetroAction: vi.fn(),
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

const [{ createRoot }, { useAuthStore }, { useRetroActionUpdateWorkflow }, storage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetroActionUpdateWorkflow'),
  import('../../src/pages/retrospectiveDetailRecoveryStorage'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type UpdatePayload = import('../../src/api/retrospectives').UpdateRetroActionPayload;
type Props = { actorId: number; retroId: number; detail: Detail };
type HookValue = ReturnType<typeof useRetroActionUpdateWorkflow> & { detail: Detail };
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
let activeRequestId = '11111111-1111-4111-8111-111111111111';
const originalAuth = useAuthStore.getState();
const notifications = vi.fn();
const beginMutation = vi.fn(() => true);
const endMutation = vi.fn();

Object.defineProperty(dom.window.crypto, 'randomUUID', {
  configurable: true,
  value: () => activeRequestId,
});

function detailFixture(retroId: number, summaryMd = '原结论'): Detail {
  return {
    retrospective: { id: retroId, summaryMd },
    snapshots: [],
    actions: [{ id: 73 }],
    template: null,
    permissions: { canEdit: true, canPublish: false, canArchive: false, canManageActions: true },
  } as Detail;
}

const payload: UpdatePayload = { status: 'done', resultMd: '已完成' };

async function mount(props: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ actorId, retroId, detail: initialDetail }: Props) {
    const [detail, setDetail] = useState(initialDetail);
    const currentRetroIdRef = useRef(retroId);
    currentRetroIdRef.current = retroId;
    const applyDetail = useCallback((next: Detail) => setDetail(next), []);
    const workflow = useRetroActionUpdateWorkflow({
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
  activeRequestId = '11111111-1111-4111-8111-111111111111';
});

afterAll(() => dom.window.close());

test('persists the request marker before updating and clears it after a confirmed write', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.updateRetroAction.mockResolvedValue(detailFixture(81, '已更新结论'));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });
  let result = false;

  await act(async () => {
    result = await hook.get().handleUpdateAction(73, payload, 'table');
  });

  const storageKey = storage.retroActionUpdateStorageKey(41, 73);
  assert.equal(result, true);
  assert.deepEqual(api.updateRetroAction.mock.calls[0], [73, payload, activeRequestId]);
  assert.equal(window.sessionStorage.getItem(storageKey), null);
  assert.equal(hook.get().detail.retrospective.summaryMd, '已更新结论');
  assert.equal(hook.get().actionUpdateRecoveries[73], undefined);
  assert.equal(hook.get().actionDraftResetSignal?.actionId, 73);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '行动项已更新');
  assert.equal(beginMutation.mock.calls.length, 1);
  assert.equal(endMutation.mock.calls.length, 1);
});

test('checks an uncertain write before retry and reuses the original request id', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.updateRetroAction
    .mockRejectedValueOnce(Object.assign(new Error('服务暂不可用'), { status: 503 }))
    .mockResolvedValueOnce(detailFixture(81, '已重试更新'));
  api.getRetroActionUpdateRequestStatus.mockResolvedValueOnce({ state: 'not_found' });
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });

  await act(async () => {
    await hook.get().handleUpdateAction(73, payload, 'drawer');
  });

  assert.equal(api.updateRetroAction.mock.calls.length, 1, 'an uncertain response does not resend automatically');
  assert.equal(api.getRetroActionUpdateRequestStatus.mock.calls.length, 1);
  assert.equal(hook.get().actionUpdateRecoveries[73]?.state, 'not_found');
  assert.ok(window.sessionStorage.getItem(storage.retroActionUpdateStorageKey(41, 73)));

  await act(async () => {
    await hook.get().retryPendingActionUpdate(73);
  });

  assert.equal(api.updateRetroAction.mock.calls.length, 2);
  assert.equal(api.updateRetroAction.mock.calls[0]?.[2], api.updateRetroAction.mock.calls[1]?.[2]);
  assert.equal(api.updateRetroAction.mock.calls[1]?.[2], activeRequestId);
  assert.equal(window.sessionStorage.getItem(storage.retroActionUpdateStorageKey(41, 73)), null);
  assert.equal(hook.get().detail.retrospective.summaryMd, '已重试更新');
});

test('refreshes conflict details while preserving the submitted draft for comparison', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.updateRetroAction.mockRejectedValueOnce(Object.assign(new Error('行动项已变化'), { status: 409, code: 'ACTION_CHANGED' }));
  api.getRetrospectiveDetailForRecovery.mockResolvedValue(detailFixture(81, '服务器当前内容'));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });

  await act(async () => {
    await hook.get().handleUpdateAction(73, payload, 'drawer');
  });

  assert.equal(api.getRetroActionUpdateRequestStatus.mock.calls.length, 0);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls[0]?.[0], 81);
  assert.equal(hook.get().detail.retrospective.summaryMd, '服务器当前内容');
  assert.equal(hook.get().actionUpdateRecoveries[73]?.state, 'conflict_reedit');
  assert.deepEqual(hook.get().actionDraftRestoreSignal?.payload, payload);
  assert.ok(window.sessionStorage.getItem(storage.retroActionUpdateStorageKey(41, 73)));
});

test('does not apply an old actor update response after an account switch', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  let resolveUpdate!: (detail: Detail) => void;
  api.updateRetroAction.mockImplementation(() => new Promise((resolve) => { resolveUpdate = resolve; }));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });
  let completion!: Promise<boolean>;

  await act(async () => {
    completion = hook.get().handleUpdateAction(73, payload, 'table');
    await Promise.resolve();
  });

  useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' });
  await hook.render({ actorId: 42, retroId: 81, detail: detailFixture(81) });
  await act(async () => {
    resolveUpdate(detailFixture(81, '旧账号响应'));
    await completion;
  });

  assert.equal(hook.get().detail.retrospective.summaryMd, '原结论');
  assert.equal(api.updateRetroAction.mock.calls.length, 1);
  assert.ok(window.sessionStorage.getItem(storage.retroActionUpdateStorageKey(41, 73)));
  assert.equal(hook.get().actionUpdateRecoveries[73], undefined);
  assert.equal(endMutation.mock.calls.length, 1);
});
