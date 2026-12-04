import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({ getInspirationDetail: vi.fn() }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, api, storage, { useInspirationDetailWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api'),
  import('../../src/pages/inspirationRecoveryStorage'),
  import('../../src/pages/inspirations/useInspirationDetailWorkflow'),
]);

type Workflow = ReturnType<typeof useInspirationDetailWorkflow>;
type Detail = NonNullable<import('../../src/pages/inspirations/useInspirationDetailWorkflow').InspirationDetailData>;
type Current = {
  workflow: Workflow;
  selectedId: number | null;
  loading: boolean;
  data: Detail | null;
  commentText: string;
  uncertainKeys: Set<string>;
  recentCommentIds: Set<number>;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: Current | null = null;
const notifications = vi.fn();
const syncInspirationPatch = vi.fn();

function detail(id: number, title = `灵感${id}`): Detail {
  return { inspiration: { id, title, comment_count: 0 } as never, comments: [] };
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
    const [selectedId, setSelectedId] = useState<number | null>(null);
    const [loading, setDetailLoading] = useState(false);
    const [data, setDetailData] = useState<Detail | null>(null);
    const [commentText, setCommentText] = useState('');
    const [uncertainKeys, setCommentUncertainKeys] = useState(new Set<string>());
    const [recentCommentIds, setRecentCommentIds] = useState(new Set([73]));
    const selectedIdRef = useRef<number | null>(null);
    const requestSequence = useRef(0);
    const commentRequestByKeyRef = useRef(new Map());
    const commentUncertainRef = useRef(new Set<string>());
    const workflow = useInspirationDetailWorkflow({
      actorId: id,
      mountedRef,
      selectedIdRef,
      detailRequestSequence: requestSequence,
      commentRequestByKeyRef,
      commentUncertainRef,
      setSelectedId,
      setDetailLoading,
      setDetailData,
      setCommentText,
      setCommentUncertainKeys,
      setRecentCommentIds,
      addNotification: notifications,
      syncInspirationPatch,
    });
    current = { workflow, selectedId, loading, data, commentText, uncertainKeys, recentCommentIds };
    return createElement('output', null, `${selectedId ?? 'none'}:${loading}`);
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
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

beforeEach(() => {
  notifications.mockClear();
  syncInspirationPatch.mockClear();
});

test('loads the selected detail and synchronizes its comment count', async () => {
  vi.mocked(api.getInspirationDetail).mockResolvedValue(detail(73) as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.openDetail(73); });

  assert.equal(hook.get().selectedId, 73);
  assert.equal(hook.get().loading, false);
  assert.equal(hook.get().data?.inspiration.id, 73);
  assert.deepEqual(syncInspirationPatch.mock.calls.at(-1), [73, { comment_count: 0 }]);
  assert.equal(hook.get().recentCommentIds.has(73), false);
});

test('restores the matching pending comment and its uncertain state', async () => {
  const pending = {
    clientRequestId: 'f6e7eb60-671c-47db-9f03-21f5d935f633',
    content: '尚未确认的评论',
    inspirationId: 73,
    userId: 41,
    needsVerification: true,
  };
  storage.persistCommentRequest(73, pending);
  vi.mocked(api.getInspirationDetail).mockResolvedValue(detail(73) as never);
  const hook = await mount();

  await act(async () => { await hook.get().workflow.openDetail(73); });

  assert.equal(hook.get().commentText, pending.content);
  assert.equal(hook.get().uncertainKeys.has('41:73'), true);
});

test('ignores an older detail response after a newer selection', async () => {
  let resolveFirst!: (value: Detail) => void;
  let resolveSecond!: (value: Detail) => void;
  vi.mocked(api.getInspirationDetail)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve as (value: Detail) => void; }) as never)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve as (value: Detail) => void; }) as never);
  const hook = await mount();

  await act(async () => {
    void hook.get().workflow.openDetail(73);
    void hook.get().workflow.openDetail(74);
  });
  await act(async () => { resolveSecond(detail(74)); await Promise.resolve(); });
  await act(async () => { resolveFirst(detail(73)); await Promise.resolve(); });

  assert.equal(hook.get().selectedId, 74);
  assert.equal(hook.get().data?.inspiration.id, 74);
  assert.deepEqual(syncInspirationPatch.mock.calls, [[74, { comment_count: 0 }]]);
});

test('a failed detail read closes the selected item and reports an actionable error', async () => {
  vi.mocked(api.getInspirationDetail).mockRejectedValue(new Error('offline'));
  const hook = await mount();

  await act(async () => { await hook.get().workflow.openDetail(73); });

  assert.equal(hook.get().selectedId, null);
  assert.equal(hook.get().loading, false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '获取灵感详情失败');
});

test('dismiss invalidates a pending detail response', async () => {
  let resolveDetail!: (value: Detail) => void;
  vi.mocked(api.getInspirationDetail).mockImplementation(() => new Promise((resolve) => {
    resolveDetail = resolve as (value: Detail) => void;
  }) as never);
  const hook = await mount();

  await act(async () => { void hook.get().workflow.openDetail(73); });
  await act(async () => { hook.get().workflow.dismissDetail(); });
  await act(async () => { resolveDetail(detail(73)); await Promise.resolve(); });

  assert.equal(hook.get().selectedId, null);
  assert.equal(hook.get().data, null);
  assert.equal(syncInspirationPatch.mock.calls.length, 0);
});
