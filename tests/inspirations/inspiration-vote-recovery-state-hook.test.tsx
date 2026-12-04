import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useAuthStore }, { useInspirationVoteRecoveryState }, storage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/inspirations/useInspirationVoteRecoveryState'),
  import('../../src/pages/inspirationRecoveryStorage'),
]);

type PendingVote = import('../../src/pages/inspirationRecoveryStorage').PendingInspirationVote;
type HookValue = ReturnType<typeof useInspirationVoteRecoveryState>;
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
const notifications = vi.fn();
const originalAuth = useAuthStore.getState();

function vote(inspirationId: number, needsVerification: boolean, clientRequestId: string): PendingVote {
  return { userId: 41, inspirationId, desiredVoted: true, needsVerification, clientRequestId };
}

async function mount(actorId: number) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    current = useInspirationVoteRecoveryState({ actorId: id, addNotification: notifications });
    return createElement('output', null, current.voteVerificationIds.size);
  }

  async function render(id: number) {
    await act(async () => {
      root?.render(createElement(Harness, { id }));
      await Promise.resolve();
    });
  }

  await render(actorId);
  assert(current);
  return { render, get: () => current! };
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

test('restores only the active account vote markers and separates verification from safe retry', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  storage.persistInspirationVote(vote(73, true, '11111111-1111-4111-8111-111111111111'));
  storage.persistInspirationVote(vote(74, false, '22222222-2222-4222-8222-222222222222'));
  storage.persistInspirationVote({ ...vote(75, true, '33333333-3333-4333-8333-333333333333'), userId: 42 });
  const hook = await mount(41);

  assert.deepEqual([...hook.get().voteVerificationIds], [73]);
  assert.deepEqual([...hook.get().voteRetryIds], [74]);
  assert.equal(hook.get().voteUncertainRef.current.has('41:73'), true);
  assert.equal(hook.get().voteUncertainRef.current.has('42:75'), false);
  assert.equal(hook.get().voteRequestsRef.current.size, 2);
  assert.equal(notifications.mock.calls.length, 1);
  assert.equal(notifications.mock.calls[0]?.[0]?.title, '上次点赞结果待确认');

  await hook.render(41);
  assert.equal(notifications.mock.calls.length, 1, 'same account rerenders do not repeat the recovery notice');
});

test('clears only the confirmed request marker and its visible recovery states', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const pending = vote(73, true, '44444444-4444-4444-8444-444444444444');
  storage.persistInspirationVote(pending);
  const hook = await mount(41);

  await act(async () => { hook.get().clearVoteRecovery(pending); });

  assert.equal(storage.readStoredInspirationVote(41, 73), null);
  assert.equal(hook.get().voteRequestsRef.current.has('41:73'), false);
  assert.equal(hook.get().voteUncertainRef.current.has('41:73'), false);
  assert.equal(hook.get().voteVerificationIds.has(73), false);
  assert.equal(hook.get().voteRetryIds.has(73), false);
});
