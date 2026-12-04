import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  createInspirition: vi.fn(),
  getInspirationCreateRequest: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useAuthStore }, api, storage, { useInspirationCreateWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/api'),
  import('../../src/pages/inspirationRecoveryStorage'),
  import('../../src/pages/inspirations/useInspirationCreateWorkflow'),
]);

type Workflow = ReturnType<typeof useInspirationCreateWorkflow>;
type PendingCreate = import('../../src/pages/inspirationRecoveryStorage').PendingInspirationCreate;
type VerifyCreateHandlers = Parameters<ReturnType<typeof import('../../src/pages/inspirations/useInspirationRecoveryReadbacks').useInspirationRecoveryReadbacks>['verifyCreate']>[1];
type Current = {
  workflow: Workflow;
  formData: { title: string; description: string; category: string };
  recoveryPending: boolean;
  uncertain: boolean;
  storageError: string | null;
  creating: boolean;
  modalOpen: boolean;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
let verifyHandlers: VerifyCreateHandlers | null = null;
const notifications = vi.fn();
const refreshInspirationList = vi.fn(async () => undefined);
const originalAuth = useAuthStore.getState();

function inspiration(title: string) {
  return { id: 91, title } as never;
}

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    const mountedRef = useRef(true);
    useEffect(() => {
      mountedRef.current = true;
      return () => { mountedRef.current = false; };
    }, []);
    const [formData, setFormData] = useState({ title: '测试灵感', description: '测试说明', category: '科普' });
    const [creating, setCreatingInspiration] = useState(false);
    const [recoveryPending, setCreateRecoveryPending] = useState(false);
    const [uncertain, setCreateRecoveryUncertain] = useState(false);
    const [storageError, setCreateStorageError] = useState<string | null>(null);
    const [verificationInFlight, setCreateVerificationInFlight] = useState(false);
    const [modalOpen, setShowCreateModal] = useState(false);
    const createInFlightRef = useRef(false);
    const requestRef = useRef<PendingCreate | null>(null);
    const recoveryReadbacks = {
      verifyCreate: (_pending: PendingCreate, handlers: VerifyCreateHandlers) => {
        verifyHandlers = handlers;
      },
    } as never;
    const workflow = useInspirationCreateWorkflow({
      actorId: id,
      formData,
      createRecoveryUncertain: uncertain,
      createVerificationInFlight: verificationInFlight,
      mountedRef,
      createInFlightRef,
      createRequestRef: requestRef,
      setCreatingInspiration,
      setCreateRecoveryPending,
      setCreateRecoveryUncertain,
      setCreateStorageError,
      setCreateVerificationInFlight,
      setShowCreateModal,
      setFormData,
      addNotification: notifications,
      refreshInspirationList,
      recoveryReadbacks,
    });
    current = { workflow, formData, recoveryPending, uncertain, storageError, creating, modalOpen };
    return createElement('output', null, `${creating}:${recoveryPending}:${uncertain}:${modalOpen}`);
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
  verifyHandlers = null;
  dom.window.sessionStorage.clear();
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
});

test('restores the saved create request, form and verification gate on mount', async () => {
  const pending: PendingCreate = {
    clientRequestId: 'f6e7eb60-671c-47db-9f03-21f5d935f633',
    userId: 41,
    title: '已提交灵感',
    description: '恢复说明',
    category: '故事',
    needsVerification: true,
  };
  storage.persistInspirationCreate(pending);

  const hook = await mount();

  assert.equal(hook.get().formData.title, pending.title);
  assert.equal(hook.get().formData.description, pending.description);
  assert.equal(hook.get().formData.category, pending.category);
  assert.equal(hook.get().recoveryPending, true);
  assert.equal(hook.get().uncertain, true);
  assert.equal(hook.get().modalOpen, true);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '上次创建结果待确认');
  assert.equal(vi.mocked(api.createInspirition).mock.calls.length, 0);
});

test('does not restore another account create request', async () => {
  storage.persistInspirationCreate({
    clientRequestId: 'f6e7eb60-671c-47db-9f03-21f5d935f633',
    userId: 41,
    title: '另一账号灵感',
    description: '不应恢复',
    category: '故事',
    needsVerification: false,
  });

  const hook = await mount(42);

  assert.equal(hook.get().formData.title, '测试灵感');
  assert.equal(hook.get().recoveryPending, false);
  assert.equal(hook.get().modalOpen, false);
  assert.equal(notifications.mock.calls.length, 0);
});

test('persists the exact create request before writing and clears it after success', async () => {
  vi.mocked(api.createInspirition).mockImplementation(async (payload, requestId) => {
    const pending = storage.readStoredInspirationCreate(41);
    assert(pending);
    assert.equal(pending.clientRequestId, requestId);
    assert.equal(pending.title, payload.title);
    assert.equal(pending.description, payload.description);
    assert.equal(pending.category, payload.category);
    return { message: 'created', id: 91, inspiration: inspiration(payload.title) } as never;
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });

  assert.equal(storage.readStoredInspirationCreate(41), null);
  assert.equal(hook.get().recoveryPending, false);
  assert.equal(hook.get().formData.title, '');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '提交成功');
});

test('does not send a create request when recovery storage cannot be written', async () => {
  vi.spyOn(dom.window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage denied'); });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });

  assert.equal(vi.mocked(api.createInspirition).mock.calls.length, 0);
  assert.match(hook.get().storageError ?? '', /本次未发送/);
});

test('recovers a create after the write response is lost', async () => {
  vi.mocked(api.createInspirition).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationCreateRequest).mockResolvedValue({ id: 91, inspiration: inspiration('测试灵感'), deleted: false } as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });

  assert.equal(storage.readStoredInspirationCreate(41), null);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '创建结果已核实');
  assert.equal(refreshInspirationList.mock.calls.length, 1);
});

test('retries with the same request id only after the readback confirms no saved item', async () => {
  vi.mocked(api.createInspirition)
    .mockRejectedValueOnce(new Error('write response lost'))
    .mockImplementationOnce(async (payload) => ({ message: 'created', id: 91, inspiration: inspiration(payload.title) } as never));
  vi.mocked(api.getInspirationCreateRequest).mockResolvedValue(null);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });
  const pending = storage.readStoredInspirationCreate(41);
  assert(pending);
  assert.equal(pending.needsVerification, false);

  await act(async () => { await hook.get().workflow.handleCreate(); });

  assert.equal(vi.mocked(api.createInspirition).mock.calls.length, 2);
  assert.equal(vi.mocked(api.createInspirition).mock.calls[1]?.[1], pending.clientRequestId);
  assert.equal(storage.readStoredInspirationCreate(41), null);
});

test('pauses an unknown create result until a read-only check confirms it was not saved', async () => {
  vi.mocked(api.createInspirition).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationCreateRequest).mockRejectedValue(new Error('readback unavailable'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });
  assert.equal(storage.readStoredInspirationCreate(41)?.needsVerification, true);
  assert.equal(hook.get().uncertain, true);

  await act(async () => { await hook.get().workflow.handleCreate(); });
  assert.equal(vi.mocked(api.createInspirition).mock.calls.length, 1);

  await act(async () => {
    hook.get().workflow.verifyInspirationCreate();
    assert(verifyHandlers);
    verifyHandlers.onNotFound();
    verifyHandlers.onFinish?.();
  });

  assert.equal(storage.readStoredInspirationCreate(41)?.needsVerification, false);
  assert.equal(hook.get().uncertain, false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '创建状态已核实');
});

test('a confirmed-deleted create request is cleared without recreating the item', async () => {
  vi.mocked(api.createInspirition).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationCreateRequest).mockResolvedValue({ deleted: true } as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCreate(); });

  assert.equal(storage.readStoredInspirationCreate(41), null);
  assert.equal(vi.mocked(api.createInspirition).mock.calls.length, 1);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '上次创建记录已删除');
});
