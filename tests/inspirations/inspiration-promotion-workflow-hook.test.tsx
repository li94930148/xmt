import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  getInspirationDetailForRecovery: vi.fn(),
  promoteInspiration: vi.fn(),
}));
vi.mock('../../src/utils/topic-title-similarity', () => ({
  findSimilarTopicsByTitle: vi.fn(),
  normalizeTopicTitle: (value: string) => value.trim().toLowerCase(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window.crypto, 'randomUUID', {
  configurable: true,
  value: () => '44444444-4444-4444-8444-444444444444',
});

const [{ createRoot }, { useAuthStore }, api, similarities, storage, { useInspirationPromotionWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/api'),
  import('../../src/utils/topic-title-similarity'),
  import('../../src/pages/inspirationPromotionRecovery'),
  import('../../src/pages/inspirations/useInspirationPromotionWorkflow'),
]);

type PromotionReview = {
  inspirationId: number;
  title: string;
  topics: import('../../src/utils/topic-title-similarity').SimilarTopic[];
  checkFailed: boolean;
} | null;
type RecoveryDetail = Awaited<ReturnType<typeof api.getInspirationDetailForRecovery>>;
type Workflow = ReturnType<typeof useInspirationPromotionWorkflow>;
type Current = {
  workflow: Workflow;
  promotingIds: Set<number>;
  verificationIds: Set<number>;
  review: PromotionReview;
  requests: Map<number, import('../../src/pages/inspirationPromotionRecovery').PendingInspirationPromotion>;
  uncertain: Set<number>;
};
let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
let verifiedDetail: RecoveryDetail = {
  inspiration: { id: 73, title: '测试灵感', status: 'promoted', topic_id: 1701 } as never,
  comments: [],
};
const addNotification = vi.fn();
const syncInspirationPatch = vi.fn();
const closeDetail = vi.fn();
const navigate = vi.fn();
const originalAuth = useAuthStore.getState();

async function mount(actorId = 41) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ id }: { id: number }) {
    const mountedRef = useRef(true);
    useEffect(() => {
      mountedRef.current = true;
      return () => { mountedRef.current = false; };
    }, []);
    const [promotingIds, setPromotingIds] = useState(new Set<number>());
    const [verificationIds, setPromotionVerificationIds] = useState(new Set<number>());
    const [review, setSimilarTopicReview] = useState<PromotionReview>(null);
    const promoteInFlightRef = useRef(new Set<number>());
    const uncertainRef = useRef(new Set<number>());
    const requestsRef = useRef(new Map<number, import('../../src/pages/inspirationPromotionRecovery').PendingInspirationPromotion>());
    const verificationInFlightRef = useRef(new Set<number>());
    const reviewRef = useRef<number | null>(null);
    const reviewedTitlesRef = useRef(new Set<string>());
    const recoveryReadbacks = {
      verifyPromotion: async (_userId: number, _id: number, handlers: {
        onStart?: () => void;
        onRead: (detail: RecoveryDetail) => void;
        onError: (error: unknown) => void;
        onFinish?: () => void;
      }) => {
        handlers.onStart?.();
        handlers.onRead(verifiedDetail);
        handlers.onFinish?.();
      },
    } as never;
    const workflow = useInspirationPromotionWorkflow({
      actorId: id,
      mountedRef,
      recoveryReady: true,
      recoveryStorageBlocked: false,
      inspirations: [{ id: 73, title: '测试灵感', voted: false, votes: 4 } as never],
      promoteInFlightRef,
      promotionUncertainRef: uncertainRef,
      promotionRequestsRef: requestsRef,
      promotionVerificationInFlightRef: verificationInFlightRef,
      promotionReviewRef: reviewRef,
      reviewedPromotionTitles: reviewedTitlesRef,
      setPromotingIds,
      setPromotionVerificationIds,
      setSimilarTopicReview,
      addNotification,
      recoveryReadbacks,
      syncInspirationPatch,
      closeDetail,
      navigate,
    });
    current = {
      workflow,
      promotingIds,
      verificationIds,
      review,
      requests: requestsRef.current,
      uncertain: uncertainRef.current,
    };
    return createElement('output', null, promotingIds.size);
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
  verifiedDetail = { inspiration: { id: 73, title: '测试灵感', status: 'promoted', topic_id: 1701 } as never, comments: [] };
});

afterAll(() => dom.window.close());

test('persists the recovery marker before promotion and clears it on confirmed success', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(similarities.findSimilarTopicsByTitle).mockResolvedValue([]);
  vi.mocked(api.promoteInspiration).mockImplementation(async (id) => {
    assert.notEqual(storage.readInspirationPromotionRecovery(window.sessionStorage, 41, id), null);
    return { message: 'ok', topicId: 1701 };
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handlePromote(73); });

  assert.equal(storage.readInspirationPromotionRecovery(window.sessionStorage, 41, 73), null);
  assert.equal(syncInspirationPatch.mock.calls.at(-1)?.[1]?.topic_id, 1701);
  assert.equal(closeDetail.mock.calls.length, 1);
  assert.equal(navigate.mock.calls.at(-1)?.[0], '/topics/1701');
});

test('keeps similar-topic review ahead of the write request', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(similarities.findSimilarTopicsByTitle).mockResolvedValue([{ id: 19, title: '现有选题' }] as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handlePromote(73); });

  assert.equal(hook.get().review?.inspirationId, 73);
  assert.equal(hook.get().review?.topics.length, 1);
  assert.equal(vi.mocked(api.promoteInspiration).mock.calls.length, 0);
  assert.equal(storage.readInspirationPromotionRecovery(window.sessionStorage, 41, 73), null);
});

test('permits a retry after detail readback confirms no promotion, and retains safety state when readback is unavailable', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(similarities.findSimilarTopicsByTitle).mockResolvedValue([]);
  vi.mocked(api.promoteInspiration).mockRejectedValueOnce(new Error('write response lost'));
  vi.mocked(api.getInspirationDetailForRecovery).mockResolvedValue({
    inspiration: { id: 73, title: '测试灵感', status: 'pending', topic_id: null } as never,
    comments: [],
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handlePromote(73); });

  assert.equal(storage.readInspirationPromotionRecovery(window.sessionStorage, 41, 73), null);
  assert.equal(hook.get().uncertain.has(73), false);
  assert.equal(addNotification.mock.calls.at(-1)?.[0]?.title, '转为选题失败');

  vi.mocked(api.promoteInspiration).mockRejectedValueOnce(new Error('write response lost'));
  vi.mocked(api.getInspirationDetailForRecovery).mockRejectedValueOnce(new Error('readback failed'));
  await act(async () => { await hook.get().workflow.handlePromote(73); });
  const pending = storage.readInspirationPromotionRecovery(window.sessionStorage, 41, 73);
  assert(pending);
  assert.equal(hook.get().uncertain.has(73), true);
  assert.equal(hook.get().verificationIds.has(73), true);
  await act(async () => { await hook.get().workflow.handlePromote(73); });
  assert.equal(vi.mocked(api.promoteInspiration).mock.calls.length, 2, 'uncertain promotion remains paused');
});

test('read-only verification opens the already linked topic and clears the recovery marker', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  vi.mocked(similarities.findSimilarTopicsByTitle).mockResolvedValue([]);
  vi.mocked(api.promoteInspiration).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationDetailForRecovery).mockRejectedValue(new Error('initial readback failed'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handlePromote(73); });
  verifiedDetail = { inspiration: { id: 73, title: '测试灵感', status: 'promoted', topic_id: 1701 } as never, comments: [] };
  await act(async () => {
    hook.get().workflow.verifyPromotionState(73);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(storage.readInspirationPromotionRecovery(window.sessionStorage, 41, 73), null);
  assert.equal(hook.get().uncertain.has(73), false);
  assert.equal(navigate.mock.calls.at(-1)?.[0], '/topics/1701');
});
