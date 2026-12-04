import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({
  createRetroAction: vi.fn(),
  getRetroActionCreateRequestStatus: vi.fn(),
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

const [{ createRoot }, { useAuthStore }, { useRetroActionCreateWorkflow }, storage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetroActionCreateWorkflow'),
  import('../../src/pages/retrospectiveDetailRecoveryStorage'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type CreatePayload = import('../../src/api/retrospectives').CreateRetroActionPayload;
type Props = { actorId: number; retroId: number; detail: Detail };
type HookValue = ReturnType<typeof useRetroActionCreateWorkflow> & { detail: Detail };
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
let activeRequestId = '22222222-2222-4222-8222-222222222222';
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
    actions: [],
    template: null,
    permissions: { canEdit: true, canPublish: false, canArchive: false, canManageActions: true },
  } as Detail;
}

const payload: CreatePayload = {
  title: '跟进数据质量报警',
  descriptionMd: '补充每日检查与负责人通知。',
  ownerId: 42,
  dueDate: '2026-12-15',
};

async function mount(props: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ actorId, retroId, detail: initialDetail }: Props) {
    const [detail, setDetail] = useState(initialDetail);
    const currentRetroIdRef = useRef(retroId);
    currentRetroIdRef.current = retroId;
    const applyDetail = useCallback((next: Detail) => setDetail(next), []);
    const workflow = useRetroActionCreateWorkflow({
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
  activeRequestId = '22222222-2222-4222-8222-222222222222';
});

afterAll(() => dom.window.close());

test('persists the request marker before creating and clears it after the confirmed write', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.createRetroAction.mockImplementation(async (retroId: number, submitted: CreatePayload, requestId: string) => {
    const marker = window.sessionStorage.getItem(storage.retroActionCreateStorageKey(41, retroId));
    assert.ok(marker, 'the marker is durable before the write starts');
    assert.equal(JSON.parse(marker).requestId, requestId);
    assert.deepEqual(submitted, payload);
    return detailFixture(retroId, '创建后已刷新');
  });
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });
  let result = false;

  await act(async () => {
    result = await hook.get().handleCreateAction(payload);
  });

  assert.equal(result, true);
  assert.deepEqual(api.createRetroAction.mock.calls[0], [81, payload, activeRequestId]);
  assert.equal(window.sessionStorage.getItem(storage.retroActionCreateStorageKey(41, 81)), null);
  assert.equal(hook.get().detail.retrospective.summaryMd, '创建后已刷新');
  assert.equal(hook.get().actionCreateRecoveryState, null);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '行动项已创建');
  assert.equal(beginMutation.mock.calls.length, 1);
  assert.equal(endMutation.mock.calls.length, 1);
});

test('checks an uncertain create before retry and reuses the original request id', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.createRetroAction
    .mockRejectedValueOnce(Object.assign(new Error('服务暂不可用'), { status: 503 }))
    .mockResolvedValueOnce(detailFixture(81, '已重试创建'));
  api.getRetroActionCreateRequestStatus.mockResolvedValueOnce({ state: 'not_found' });
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });

  await act(async () => {
    await hook.get().handleCreateAction(payload);
  });

  assert.equal(api.createRetroAction.mock.calls.length, 1, 'an uncertain response does not resend automatically');
  assert.equal(api.getRetroActionCreateRequestStatus.mock.calls.length, 1);
  assert.equal(api.getRetrospectiveDetailForRecovery.mock.calls.length, 0);
  assert.equal(hook.get().actionCreateRecoveryState, 'not_found');
  assert.ok(window.sessionStorage.getItem(storage.retroActionCreateStorageKey(41, 81)));

  await act(async () => {
    await hook.get().handleRetryPendingActionCreate();
  });

  assert.equal(api.createRetroAction.mock.calls.length, 2);
  assert.equal(api.createRetroAction.mock.calls[0]?.[2], api.createRetroAction.mock.calls[1]?.[2]);
  assert.equal(api.createRetroAction.mock.calls[1]?.[2], activeRequestId);
  assert.equal(window.sessionStorage.getItem(storage.retroActionCreateStorageKey(41, 81)), null);
  assert.equal(hook.get().detail.retrospective.summaryMd, '已重试创建');
  assert.equal(hook.get().actionCreateDraftResetSequence, 1);
});

test('does not apply an old actor create response after an account switch', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  let resolveCreate!: (detail: Detail) => void;
  api.createRetroAction.mockImplementation(() => new Promise((resolve) => { resolveCreate = resolve; }));
  const hook = await mount({ actorId: 41, retroId: 81, detail: detailFixture(81) });
  let completion!: Promise<boolean>;

  await act(async () => {
    completion = hook.get().handleCreateAction(payload);
    await Promise.resolve();
  });

  useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' });
  await hook.render({ actorId: 42, retroId: 81, detail: detailFixture(81) });
  await act(async () => {
    resolveCreate(detailFixture(81, '旧账号响应'));
    await completion;
  });

  assert.equal(hook.get().detail.retrospective.summaryMd, '原结论');
  assert.equal(api.createRetroAction.mock.calls.length, 1);
  assert.ok(window.sessionStorage.getItem(storage.retroActionCreateStorageKey(41, 81)));
  assert.equal(hook.get().actionCreateRecoveryState, null);
  assert.equal(endMutation.mock.calls.length, 1);
});
