import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({
  getInspirationCreateRequest: vi.fn(),
  getInspirationDeleteStatus: vi.fn(),
  getInspirationDetailForRecovery: vi.fn(),
  getInspirationVoteRequest: vi.fn(),
}));

vi.mock('../../src/api', () => api);
vi.mock('../../src/api/inspirations', () => ({ getInspirationDeleteStatus: api.getInspirationDeleteStatus }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useInspirationRecoveryReadbacks }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/inspirations/useInspirationRecoveryReadbacks'),
  import('../../src/store'),
]);

type RecoveryReads = ReturnType<typeof useInspirationRecoveryReadbacks>;
let root: ReturnType<typeof createRoot> | null = null;
let current: RecoveryReads | null = null;
const originalAuth = useAuthStore.getState();

function mount() {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness() {
    current = useInspirationRecoveryReadbacks();
    return createElement('output');
  }
  act(() => root?.render(createElement(Harness)));
  assert(current);
  return current;
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

test('create, vote, delete, promotion, and comment readbacks issue only their scoped GET functions', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  api.getInspirationCreateRequest.mockResolvedValue(null);
  api.getInspirationVoteRequest
    .mockResolvedValueOnce({ inspirationId: 73, processedVoted: true, voted: true, votes: 4 })
    .mockResolvedValueOnce(null);
  api.getInspirationDeleteStatus.mockResolvedValue('missing');
  api.getInspirationDetailForRecovery.mockResolvedValue({ inspiration: { id: 73 }, comments: [] });
  const reads = mount();
  const create = { clientRequestId: 'create-request', userId: 41, title: '灵感', description: '', category: '其他', needsVerification: true };
  const vote = { clientRequestId: 'vote-request', userId: 41, inspirationId: 73, desiredVoted: true, needsVerification: true };
  const comment = { clientRequestId: 'comment-request', userId: 41, inspirationId: 73, content: '评论', needsVerification: true };
  const events: string[] = [];
  await Promise.all([
    reads.verifyCreate(create, {
      onStart: () => events.push('create:start'),
      onCreated: () => events.push('create:created'),
      onDeleted: () => events.push('create:deleted'),
      onNotFound: () => events.push('create:not-found'),
      onError: () => events.push('create:error'),
      onFinish: () => events.push('create:finish'),
    }),
    reads.verifyVote(vote, {
      onStart: () => events.push('vote:start'),
      onDeleted: () => events.push('vote:deleted'),
      onRequestStatus: () => events.push('vote:request'),
      onDetailStatus: () => events.push('vote:detail'),
      onError: () => events.push('vote:error'),
      onFinish: () => events.push('vote:finish'),
    }),
    reads.verifyDelete(41, 73, {
      onStart: () => events.push('delete:start'),
      onRead: (status) => events.push(`delete:${status}`),
      onError: () => events.push('delete:error'),
      onFinish: () => events.push('delete:finish'),
    }),
    reads.verifyPromotion(41, 73, {
      onStart: () => events.push('promotion:start'),
      onRead: () => events.push('promotion:read'),
      onError: () => events.push('promotion:error'),
      onFinish: () => events.push('promotion:finish'),
    }),
    reads.verifyComment(comment, {
      onStart: () => events.push('comment:start'),
      onRead: () => events.push('comment:read'),
      onError: () => events.push('comment:error'),
      onFinish: () => events.push('comment:finish'),
    }),
  ]);

  for (const event of ['create:not-found', 'vote:request', 'delete:missing', 'promotion:read', 'comment:read']) {
    assert.equal(events.includes(event), true, `${event} is dispatched`);
  }
  for (const flow of ['create', 'vote', 'delete', 'promotion', 'comment']) {
    assert.equal(events.includes(`${flow}:start`), true, `${flow} starts its scoped verification`);
    assert.equal(events.includes(`${flow}:finish`), true, `${flow} releases its verification state`);
  }
  const fallbackRead = reads.readVote({ ...vote, clientRequestId: 'vote-not-found' })!;
  assert.deepEqual(await fallbackRead.result, { status: 'read', value: { source: 'detail', detail: { inspiration: { id: 73 }, comments: [] } } });
  assert.equal(api.getInspirationCreateRequest.mock.calls[0]?.[0], 'create-request');
  assert.deepEqual(api.getInspirationVoteRequest.mock.calls.map(([requestId]) => requestId), ['vote-request', 'vote-not-found']);
  assert.equal(api.getInspirationDeleteStatus.mock.calls[0]?.[0], 73);
  assert.equal(api.getInspirationDetailForRecovery.mock.calls.length, 3, 'vote fallback, promotion, and comment use the detail readback');
});

test('a current read failure reports through its error callback and still runs its finalizer', async () => {
  useAuthStore.setState({ user: { id: 45 } as never, token: 'actor-45' });
  api.getInspirationDeleteStatus.mockRejectedValue(new Error('read unavailable'));
  const reads = mount();
  const events: string[] = [];

  await reads.verifyDelete(45, 88, {
    onRead: () => events.push('read'),
    onError: () => events.push('error'),
    onFinish: () => events.push('finish'),
  });

  assert.deepEqual(events, ['error', 'finish']);
});

test('a stale actor generation cannot return data or release a newer same-scope read lock', async () => {
  useAuthStore.setState({ user: { id: 51 } as never, token: 'actor-51' });
  const resolvers: Array<(status: 'missing' | 'present') => void> = [];
  api.getInspirationDeleteStatus.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
  const reads = mount();
  const oldRead = reads.readDelete(51, 73)!;
  assert.equal(reads.readDelete(51, 73), null, 'duplicate same-scope read is suppressed');

  act(() => {
    useAuthStore.setState({ user: { id: 52 } as never, token: 'actor-52' });
    useAuthStore.setState({ user: { id: 51 } as never, token: 'actor-51-again' });
  });
  const currentRead = reads.readDelete(51, 73)!;
  assert.equal(oldRead.isCurrent(), false, 'returning to the same account does not revive an old response');

  resolvers[0]!('missing');
  assert.deepEqual(await oldRead.result, { status: 'stale' });
  assert.equal(reads.readDelete(51, 73), null, 'the old finally block cannot release the new generation lock');
  resolvers[1]!('present');
  assert.deepEqual(await currentRead.result, { status: 'read', value: 'present' });
});
