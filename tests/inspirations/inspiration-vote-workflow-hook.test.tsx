import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  getInspirationCreateRequest: vi.fn(),
  getInspirationDetailForRecovery: vi.fn(),
  getInspirationVoteRequest: vi.fn(),
  voteInspiration: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [
  { createRoot },
  { useAuthStore },
  api,
  storage,
  { useInspirationRecoveryReadbacks },
  { useInspirationVoteRecoveryState },
  { useInspirationVoteWorkflow },
] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/api'),
  import('../../src/pages/inspirationRecoveryStorage'),
  import('../../src/pages/inspirations/useInspirationRecoveryReadbacks'),
  import('../../src/pages/inspirations/useInspirationVoteRecoveryState'),
  import('../../src/pages/inspirations/useInspirationVoteWorkflow'),
]);

type PendingVote = import('../../src/pages/inspirationRecoveryStorage').PendingInspirationVote;
type HookValue = {
  state: ReturnType<typeof useInspirationVoteRecoveryState>;
  workflow: ReturnType<typeof useInspirationVoteWorkflow>;
};
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
const notifications = vi.fn();
const patchInspiration = vi.fn();
const finishDelete = vi.fn();
const originalAuth = useAuthStore.getState();

function pendingVote(needsVerification = true): PendingVote {
  return {
    clientRequestId: '44444444-4444-4444-8444-444444444444',
    userId: 41,
    inspirationId: 73,
    desiredVoted: true,
    needsVerification,
  };
}

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    const voteRecoveryState = useInspirationVoteRecoveryState({ actorId: id, addNotification: notifications });
    const recoveryReadbacks = useInspirationRecoveryReadbacks();
    const workflow = useInspirationVoteWorkflow({
      actorId: id,
      inspirations: [{ id: 73, title: '测试灵感', voted: false, votes: 4 } as never],
      addNotification: notifications,
      recoveryReadbacks,
      voteRecoveryState,
      syncInspirationPatch: patchInspiration,
      finishConfirmedDelete: finishDelete,
    });
    current = { state: voteRecoveryState, workflow };
    return createElement('output', null, voteRecoveryState.votePendingIds.size);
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
  dom.window.sessionStorage.clear();
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.clearAllMocks();
});

afterAll(() => dom.window.close());

test('writes the requested vote with a saved request id and clears it after confirmation', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(api.voteInspiration).mockResolvedValue({ voted: true, votes: 5 });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleVote(73); });

  const [id, request] = vi.mocked(api.voteInspiration).mock.calls[0]!;
  assert.equal(id, 73);
  assert.equal(request?.voted, true);
  assert.match(request?.clientRequestId ?? '', /^[0-9a-f-]{36}$/i);
  assert.equal(storage.readStoredInspirationVote(41, 73), null);
  assert.equal(patchInspiration.mock.calls.at(-1)?.[1]?.voted, true);
  assert.equal(patchInspiration.mock.calls.at(-1)?.[1]?.votes, 5);
});

test('retries a missing request with the same id after detail readback confirms safe retry', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(api.voteInspiration)
    .mockRejectedValueOnce(new Error('write response lost'))
    .mockResolvedValueOnce({ voted: true, votes: 5 });
  vi.mocked(api.getInspirationVoteRequest).mockResolvedValue(null);
  vi.mocked(api.getInspirationDetailForRecovery).mockResolvedValue({
    inspiration: { id: 73, title: '测试灵感', voted: false, votes: 4 } as never,
    comments: [],
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleVote(73); });
  const saved = storage.readStoredInspirationVote(41, 73);
  assert(saved);
  assert.equal(saved.needsVerification, false);
  assert.equal(hook.get().state.voteRetryIds.has(73), true);

  await act(async () => { await hook.get().workflow.handleVote(73); });

  assert.equal(vi.mocked(api.voteInspiration).mock.calls.length, 2);
  assert.equal(vi.mocked(api.voteInspiration).mock.calls[1]?.[1]?.clientRequestId, saved.clientRequestId);
  assert.equal(storage.readStoredInspirationVote(41, 73), null);
});

test('keeps uncertain votes paused when both request and detail readbacks fail', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(api.voteInspiration).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationVoteRequest).mockRejectedValue(new Error('request read failed'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleVote(73); });
  await act(async () => { await hook.get().workflow.handleVote(73); });

  assert.equal(vi.mocked(api.voteInspiration).mock.calls.length, 1);
  assert.equal(vi.mocked(api.getInspirationDetailForRecovery).mock.calls.length, 0);
  assert.equal(storage.readStoredInspirationVote(41, 73)?.needsVerification, true);
  assert.equal(hook.get().state.voteVerificationIds.has(73), true);
});

test('read-only verification clears a confirmed request and updates the list', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  storage.persistInspirationVote(pendingVote());
  vi.mocked(api.getInspirationVoteRequest).mockResolvedValue({ inspirationId: 73, voted: true, votes: 5 } as never);
  const hook = await mount();

  await act(async () => {
    hook.get().workflow.verifyVoteState(73);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(storage.readStoredInspirationVote(41, 73), null);
  assert.equal(patchInspiration.mock.calls.at(-1)?.[1]?.voted, true);
  assert.equal(hook.get().state.voteVerificationIds.has(73), false);
});
