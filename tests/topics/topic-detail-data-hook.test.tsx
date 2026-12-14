import assert from 'node:assert/strict';
import { afterAll, beforeEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api/topics', () => ({
  getTopic: vi.fn(),
  getTopicOutlineVersions: vi.fn(),
  TopicApiError: class TopicApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { getTopic, getTopicOutlineVersions }, { default: useTopicDetailData }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api/topics'),
  import('../../src/pages/topicDetail/useTopicDetailData'),
]);

type Topic = import('../../src/types').Topic;
type TopicDetailSaveRecovery = import('../../src/pages/topicDetailSaveRecovery').TopicDetailSaveRecovery;
type TopicDetailAggregateDraft = import('../../src/pages/topicDetailAggregateDraft').TopicDetailAggregateDraft;
type WorkflowDocumentVersion = import('../../src/api/workflow').WorkflowDocumentVersion;
type Props = { id: string; userId: number };
type MountedState = ReturnType<typeof useTopicDetailData> & {
  topic: Topic | null;
  appliedDraft: TopicDetailAggregateDraft | null;
  recoveryMode: string;
  recoveryNotice: string;
};

const topicEditorModePolicy = { defaultMode: 'runtime' } as const;

const topicFixture = (id: number, title = `选题${id}`): Topic => ({
  id,
  title,
  description: '【项目背景】\n背景',
  outline: '<p>大纲</p>',
  status: 'pending',
  platform: 'video',
  deadline: '2026-07-17',
  creator_id: 1,
  assignee_id: 2,
  created_at: '2026-07-17 00:00:00',
  updated_at: '2026-07-17 00:00:00',
});

const versionFixture = (version: string): WorkflowDocumentVersion => ({
  version,
  content: `<p>${version}</p>`,
  created_at: '2026-07-17 00:00:00',
  is_baseline: false,
} as WorkflowDocumentVersion);

async function settleUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 20 && !predicate(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  assert.ok(predicate(), 'hook did not reach the expected state');
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: MountedState | null = null;
  const root = createRoot(document.getElementById('root')!);

  function Harness({ id, userId }: Props) {
    const currentTopicIdRef = useRef(id);
    currentTopicIdRef.current = id;
    const [topic, setTopic] = useState<Topic | null>(null);
    const [appliedDraft, setAppliedDraft] = useState<TopicDetailAggregateDraft | null>(null);
    const [recoveryMode, setRecoveryMode] = useState('none');
    const [recoveryNotice, setRecoveryNotice] = useState('');
    const baselineDraftRef = useRef<TopicDetailAggregateDraft | null>(null);
    const aggregateRevisionRef = useRef(0);
    const setIsTopicDirty = useCallback(() => {}, []);
    const applyDraft = useCallback((draft: TopicDetailAggregateDraft) => setAppliedDraft(draft), []);
    const setTopicSaveRecovery = useCallback((_recovery: TopicDetailSaveRecovery | null, mode: string) => {
      setRecoveryMode(mode);
    }, []);
    const reconcileTopicSaveReadbackRef = useRef((
      _recovery: TopicDetailSaveRecovery,
      _latest: Topic,
      _saveRevision?: number,
    ) => {
      void _recovery;
      void _latest;
      void _saveRevision;
      return 'conflict' as const;
    });
    const hook = useTopicDetailData({
      id,
      currentUserId: userId,
      currentTopicIdRef,
      topicEditorModePolicy,
      setTopic,
      applyDraft,
      baselineDraftRef,
      aggregateRevisionRef,
      setIsTopicDirty,
      setTopicSaveRecovery,
      setTopicSaveRecoveryNotice: setRecoveryNotice,
      reconcileTopicSaveReadbackRef,
    });
    current = { ...hook, topic, appliedDraft, recoveryMode, recoveryNotice };
    return createElement('output', { 'data-loading': String(hook.loading) }, topic?.title ?? '');
  }

  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    render(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() {
      assert(current);
      return current;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

test('an old account response cannot replace the current topic draft', async () => {
  const pending: Array<(topic: Topic) => void> = [];
  vi.mocked(getTopic).mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  vi.mocked(getTopicOutlineVersions).mockResolvedValue([]);
  const mounted = mount({ id: '934', userId: 93 });
  try {
    await settleUntil(() => pending.length === 1);
    mounted.render({ id: '934', userId: 94 });
    await settleUntil(() => pending.length === 2);

    await act(async () => {
      pending[0](topicFixture(934, '旧账号选题'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(mounted.state.topic, null);
    assert.equal(mounted.state.loading, true);

    await act(async () => {
      pending[1](topicFixture(934, '当前账号选题'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settleUntil(() => mounted.state.topic?.title === '当前账号选题');
    assert.equal(mounted.state.topic?.title, '当前账号选题');
    assert.equal(mounted.state.appliedDraft?.title, '当前账号选题');
    assert.equal(mounted.state.loading, false);
    assert.equal(vi.mocked(getTopicOutlineVersions).mock.calls.length, 1);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('a topic 404 remains distinct from a temporary read failure', async () => {
  const { TopicApiError } = await import('../../src/api/topics');
  vi.mocked(getTopic).mockRejectedValueOnce(new TopicApiError('forbidden', 403));
  const forbidden = mount({ id: '934', userId: 93 });
  try {
    await settleUntil(() => !forbidden.state.loading);
    assert.equal(forbidden.state.topicLoadFailure, 'forbidden');
  } finally {
    await act(async () => forbidden.root.unmount());
  }

  vi.mocked(getTopic).mockRejectedValueOnce(new TopicApiError('missing', 404));
  const notFound = mount({ id: '935', userId: 93 });
  try {
    await settleUntil(() => !notFound.state.loading);
    assert.equal(notFound.state.topicLoadFailure, 'not-found');
  } finally {
    await act(async () => notFound.root.unmount());
  }

  vi.mocked(getTopic).mockRejectedValueOnce(new TopicApiError('unavailable', 503));
  const unavailable = mount({ id: '936', userId: 93 });
  try {
    await settleUntil(() => !unavailable.state.loading);
    assert.equal(unavailable.state.topicLoadFailure, 'unavailable');
  } finally {
    await act(async () => unavailable.root.unmount());
  }
});

test('topic content remains available when versions fail, and history can be retried', async () => {
  vi.mocked(getTopic).mockResolvedValue(topicFixture(937));
  vi.mocked(getTopicOutlineVersions)
    .mockRejectedValueOnce(new Error('history unavailable'))
    .mockResolvedValueOnce([versionFixture('v2')]);
  const mounted = mount({ id: '937', userId: 93 });
  try {
    await settleUntil(() => mounted.state.outlineVersionsLoadState === 'error');
    assert.equal(mounted.state.topic?.title, '选题937');
    assert.equal(mounted.state.topicLoadFailure, null);

    let retry!: Promise<void>;
    act(() => { retry = mounted.state.reloadOutlineVersions(mounted.state.topic); });
    await act(async () => { await retry; });
    assert.equal(mounted.state.outlineVersionsLoadState, 'ready');
    assert.deepEqual(mounted.state.outlineVersions.map((entry) => entry.version), ['v2']);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('late outline history from a previous topic is discarded', async () => {
  const pendingVersions: Array<(versions: WorkflowDocumentVersion[]) => void> = [];
  vi.mocked(getTopic)
    .mockResolvedValueOnce(topicFixture(938))
    .mockResolvedValueOnce(topicFixture(939));
  vi.mocked(getTopicOutlineVersions).mockImplementation(() => new Promise((resolve) => pendingVersions.push(resolve)));
  const mounted = mount({ id: '938', userId: 93 });
  try {
    await settleUntil(() => pendingVersions.length === 1);
    mounted.render({ id: '939', userId: 93 });
    await settleUntil(() => pendingVersions.length === 2);

    await act(async () => {
      pendingVersions[1]([versionFixture('new-topic')]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      pendingVersions[0]([versionFixture('old-topic')]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(mounted.state.topic?.id, 939);
    assert.deepEqual(mounted.state.outlineVersions.map((entry) => entry.version), ['new-topic']);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

afterAll(() => dom.window.close());
