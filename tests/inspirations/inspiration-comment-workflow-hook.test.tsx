import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  createInspirationComment: vi.fn(),
  getInspirationCreateRequest: vi.fn(),
  getInspirationDetailForRecovery: vi.fn(),
  getInspirationVoteRequest: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useAuthStore }, api, storage, { useInspirationRecoveryReadbacks }, { useInspirationCommentWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/api'),
  import('../../src/pages/inspirationRecoveryStorage'),
  import('../../src/pages/inspirations/useInspirationRecoveryReadbacks'),
  import('../../src/pages/inspirations/useInspirationCommentWorkflow'),
]);

type PendingComment = import('../../src/pages/inspirationRecoveryStorage').PendingCommentRequest;
type Comment = import('../../src/api/inspirations').InspirationComment;
type Inspiration = import('../../src/api/inspirations').Inspiration;
type Detail = { inspiration: Inspiration; comments: Comment[] } | null;
type Workflow = ReturnType<typeof useInspirationCommentWorkflow>;
type Current = {
  workflow: Workflow;
  commentText: string;
  uncertain: Set<string>;
  submitting: Set<number>;
  requests: Map<string, PendingComment>;
};
let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
const notifications = vi.fn();
const syncInspirationPatch = vi.fn();
const originalAuth = useAuthStore.getState();

function comment(clientRequestId: string, content = '一条测试评论') {
  return { id: 901, inspiration_id: 73, content, client_request_id: clientRequestId, creator_id: 41 } as never;
}

function detail(comments: Comment[]): { inspiration: Inspiration; comments: Comment[] } {
  return { inspiration: { id: 73, title: '测试灵感', comment_count: comments.length } as never, comments };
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
    const selectedId = 73;
    const selectedIdRef = useRef<number | null>(73);
    const [commentText, setCommentText] = useState('一条测试评论');
    const [detailData, setDetailData] = useState<Detail>(null);
    const [submitting, setCommentSubmittingIds] = useState(new Set<number>());
    const [uncertain, setCommentUncertainKeys] = useState(new Set<string>());
    const [, setCommentRecoveryStorageWarningKeys] = useState(new Set<string>());
    const [, setCommentVerifyingKeys] = useState(new Set<string>());
    const commentInFlightRef = useRef(new Set<number>());
    const commentUncertainRef = useRef(new Set<string>());
    const commentVerificationInFlightRef = useRef(new Set<string>());
    const commentRequestByKeyRef = useRef(new Map<string, PendingComment>());
    const recoveryReadbacks = useInspirationRecoveryReadbacks();
    const workflow = useInspirationCommentWorkflow({
      actorId: id,
      selectedId,
      commentText,
      mountedRef,
      selectedIdRef,
      commentInFlightRef,
      commentUncertainRef,
      commentVerificationInFlightRef,
      commentRequestByKeyRef,
      setCommentSubmittingIds,
      setCommentUncertainKeys,
      setCommentRecoveryStorageWarningKeys,
      setCommentVerifyingKeys,
      setCommentText,
      setDetailData,
      addNotification: notifications,
      recoveryReadbacks,
      syncInspirationPatch,
    });
    current = { workflow, commentText, uncertain, submitting, requests: commentRequestByKeyRef.current };
    return createElement('output', null, `${detailData?.comments.length ?? 0}:${submitting.size}`);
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
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
});

test('persists the exact comment request before writing and clears it after success', async () => {
  vi.mocked(api.createInspirationComment).mockImplementation(async (id, content, requestId) => {
    assert.equal(storage.readStoredCommentRequest(41, id)?.clientRequestId, requestId);
    return { comment: comment(requestId, content), comment_count: 1 } as never;
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });

  assert.equal(storage.readStoredCommentRequest(41, 73), null);
  assert.equal(hook.get().commentText, '');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '评论已发布');
});

test('recovers a saved comment after a lost write response', async () => {
  vi.mocked(api.createInspirationComment).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationDetailForRecovery).mockImplementation(async () => {
    const pending = storage.readStoredCommentRequest(41, 73);
    assert(pending);
    return detail([comment(pending.clientRequestId, pending.content)]);
  });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });

  assert.equal(storage.readStoredCommentRequest(41, 73), null);
  assert.equal(hook.get().commentText, '');
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '评论结果已核实');
});

test('reuses the same request id after readback confirms no comment was saved', async () => {
  vi.mocked(api.createInspirationComment)
    .mockRejectedValueOnce(new Error('write response lost'))
    .mockImplementationOnce(async (_id, content, requestId) => ({ comment: comment(requestId, content), comment_count: 1 } as never));
  vi.mocked(api.getInspirationDetailForRecovery).mockResolvedValue(detail([]));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });
  const pending = storage.readStoredCommentRequest(41, 73);
  assert(pending);
  assert.equal(pending.needsVerification, false);

  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });

  assert.equal(vi.mocked(api.createInspirationComment).mock.calls.length, 2);
  assert.equal(vi.mocked(api.createInspirationComment).mock.calls[1]?.[2], pending.clientRequestId);
  assert.equal(storage.readStoredCommentRequest(41, 73), null);
});

test('pauses uncertain comments and resumes only after a read-only verification', async () => {
  vi.mocked(api.createInspirationComment).mockRejectedValue(new Error('write response lost'));
  vi.mocked(api.getInspirationDetailForRecovery)
    .mockRejectedValueOnce(new Error('initial readback failed'))
    .mockImplementationOnce(async () => {
      const pending = storage.readStoredCommentRequest(41, 73);
      assert(pending);
      return detail([comment(pending.clientRequestId, pending.content)]);
    });
  const hook = await mount();

  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });
  assert.equal(storage.readStoredCommentRequest(41, 73)?.needsVerification, true);
  assert.equal(hook.get().uncertain.has('41:73'), true);
  await act(async () => { await hook.get().workflow.handleCommentSubmit(); });
  assert.equal(vi.mocked(api.createInspirationComment).mock.calls.length, 1);

  await act(async () => {
    hook.get().workflow.verifyCommentState(73);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(storage.readStoredCommentRequest(41, 73), null);
  assert.equal(hook.get().uncertain.has('41:73'), false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '评论状态已核实');
});
