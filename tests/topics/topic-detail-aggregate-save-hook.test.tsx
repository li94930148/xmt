import assert from 'node:assert/strict';
import { afterAll, beforeEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api/topics', () => ({
  getTopic: vi.fn(),
  getTopicOutlineVersions: vi.fn(),
  updateTopic: vi.fn(),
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

const [{ createRoot }, { getTopic, getTopicOutlineVersions, updateTopic }, { default: useTopicDetailAggregateSave }, draftModule] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api/topics'),
  import('../../src/pages/topicDetail/useTopicDetailAggregateSave'),
  import('../../src/pages/topicDetailAggregateDraft'),
]);

type Topic = import('../../src/types').Topic;
type TopicDetailSaveRecovery = import('../../src/pages/topicDetailSaveRecovery').TopicDetailSaveRecovery;
type TopicDetailSaveRecoveryMode = import('../../src/pages/topicDetail/useTopicDetailSaveRecovery').TopicDetailSaveRecoveryMode;
type TopicDetailAggregateDraft = import('../../src/pages/topicDetailAggregateDraft').TopicDetailAggregateDraft;
type WorkflowDocumentVersion = import('../../src/api/workflow').WorkflowDocumentVersion;
type Notification = { title: string; message: string; type: 'error' | 'warning' | 'success' };
type SaveCommand = (snapshot: TopicDetailAggregateDraft, revision: number, versionAction?: 'minor' | 'major') => Promise<void>;
type Hook = ReturnType<typeof useTopicDetailAggregateSave>;
type Snapshot = Hook & {
  topic: Topic;
  draft: TopicDetailAggregateDraft;
  isSaving: boolean;
  isDirty: boolean;
  recoveryMode: TopicDetailSaveRecoveryMode;
  recoveryNotice: string;
  versionsLoadState: 'loading' | 'ready' | 'error';
  notifications: Notification[];
};

const baseTopic: Topic = {
  id: 934,
  title: '原始标题',
  description: '【项目背景】\n背景',
  outline: '<p>原始大纲</p>',
  status: 'pending',
  platform: 'video',
  deadline: '2026-07-17',
  creator_id: 1,
  assignee_id: 2,
  created_at: '2026-07-17 00:00:00',
  updated_at: '2026-07-17 00:00:00',
};
const initialDraft = draftModule.createTopicDetailDraft(baseTopic);
const saveDraft = { ...initialDraft, details: { ...initialDraft.details }, parsedFields: { ...initialDraft.parsedFields }, title: '保存后的标题' };

function mount() {
  document.body.innerHTML = '<div id="root"></div>';
  let current: Snapshot | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness() {
    const currentTopicIdRef = useRef('934');
    const [topic, setTopic] = useState(baseTopic);
    const [draft, setDraft] = useState(initialDraft);
    const [isSaving, setIsSaving] = useState(false);
    const [isDirty, setIsDirty] = useState(true);
    const [recoveryMode, setRecoveryModeState] = useState<TopicDetailSaveRecoveryMode>('none');
    const [recoveryNotice, setRecoveryNotice] = useState('');
    const [versionsLoadState, setVersionsLoadState] = useState<'loading' | 'ready' | 'error'>('ready');
    const [notifications, setNotifications] = useState<Notification[]>([]);
    const draftRef = useRef(initialDraft);
    const baselineDraftRef = useRef<TopicDetailAggregateDraft | null>(initialDraft);
    const aggregateRevisionRef = useRef(0);
    const aggregatePersistCommandRef = useRef<SaveCommand>(async () => {});
    const topicSaveRecoveryModeRef = useRef<TopicDetailSaveRecoveryMode>('none');
    const retryingTopicSaveRef = useRef(new Set<string>());
    const setRecovery = useCallback((recovery: TopicDetailSaveRecovery | null, mode: TopicDetailSaveRecoveryMode) => {
      void recovery;
      topicSaveRecoveryModeRef.current = mode;
      setRecoveryModeState(mode);
    }, []);
    const applyDraft = useCallback((next: TopicDetailAggregateDraft) => {
      draftRef.current = next;
      setDraft(next);
    }, []);
    const verifyTopicDetailSave = useCallback(async (
      recovery?: TopicDetailSaveRecovery,
      revision?: number,
    ): Promise<'confirmed'> => {
      void recovery;
      void revision;
      return 'confirmed';
    }, []);
    const notify = useCallback((notification: Notification) => {
      setNotifications((currentNotifications) => [...currentNotifications, notification]);
    }, []);
    const hook = useTopicDetailAggregateSave({
      id: '934',
      currentUserId: 93,
      canEditTopic: true,
      currentTopicIdRef,
      topic,
      draftRef,
      baselineDraftRef,
      aggregateRevisionRef,
      aggregatePersistCommandRef,
      topicSaveRecoveryModeRef,
      retryingTopicSaveRef,
      applyDraft,
      setTopic,
      setIsAggregateSaving: setIsSaving,
      setIsTopicDirty: setIsDirty,
      setTopicSaveRecovery: setRecovery,
      setTopicSaveRecoveryNotice: setRecoveryNotice,
      verifyTopicDetailSave,
      setEditTitle: useState(false)[1],
      setEditDetails: useState(false)[1],
      setEditDescription: useState(false)[1],
      setEditOutline: useState(false)[1],
      setOutlineVersions: useState<WorkflowDocumentVersion[]>([])[1],
      setOutlineVersionsLoadState: setVersionsLoadState,
      notify,
    });
    current = { ...hook, topic, draft, isSaving, isDirty, recoveryMode, recoveryNotice, versionsLoadState, notifications };
    return createElement('output', null, topic.title);
  }
  act(() => root.render(createElement(Harness)));
  return {
    root,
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

test('writes its recovery marker before a single-flight update and refreshes the confirmed topic', async () => {
  let markerExistedAtWrite = false;
  let finishWrite!: (value: { message: string }) => void;
  vi.mocked(updateTopic).mockImplementation(() => {
    markerExistedAtWrite = window.localStorage.getItem('xmt:topic-detail-save-recovery:v1:user:93:topic:934') !== null;
    return new Promise((resolve) => { finishWrite = resolve; });
  });
  vi.mocked(getTopic).mockResolvedValue({ ...baseTopic, title: '保存后的标题' });
  vi.mocked(getTopicOutlineVersions).mockResolvedValue([]);
  const mounted = mount();
  try {
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = mounted.state.persistTopicAggregate(saveDraft, 0);
      second = mounted.state.persistTopicAggregate(saveDraft, 0);
    });
    assert.equal(first, second);
    assert.equal(vi.mocked(updateTopic).mock.calls.length, 1);
    assert.equal(markerExistedAtWrite, true);

    await act(async () => {
      finishWrite({ message: 'ok' });
      await first;
    });
    assert.equal(window.localStorage.getItem('xmt:topic-detail-save-recovery:v1:user:93:topic:934'), null);
    assert.equal(mounted.state.topic.title, '保存后的标题');
    assert.equal(mounted.state.draft.title, '保存后的标题');
    assert.equal(mounted.state.isDirty, false);
    assert.equal(mounted.state.isSaving, false);
    assert.equal(mounted.state.notifications.at(-1)?.type, 'success');
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('a confirmed outline save stays confirmed when version history cannot be reloaded', async () => {
  vi.mocked(updateTopic).mockResolvedValue({ message: 'ok' });
  vi.mocked(getTopic).mockResolvedValue({ ...baseTopic, title: '保存后的标题' });
  vi.mocked(getTopicOutlineVersions).mockRejectedValue(new Error('history unavailable'));
  const mounted = mount();
  try {
    await act(async () => { await mounted.state.persistTopicAggregate(saveDraft, 0, 'major'); });
    assert.equal(mounted.state.topic.title, '保存后的标题');
    assert.equal(mounted.state.versionsLoadState, 'error');
    assert.equal(mounted.state.recoveryMode, 'none');
    assert.match(mounted.state.notifications.at(-1)?.message ?? '', /重新加载大纲历史/);
    assert.equal(vi.mocked(updateTopic).mock.calls.length, 1);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('an uncertain save is verified without automatically sending a second update', async () => {
  vi.mocked(updateTopic).mockRejectedValue(new Error('network lost'));
  const mounted = mount();
  try {
    await act(async () => { await mounted.state.persistTopicAggregate(saveDraft, 0); });
    assert.equal(vi.mocked(updateTopic).mock.calls.length, 1);
    assert.equal(vi.mocked(getTopic).mock.calls.length, 0);
    assert.equal(mounted.state.isSaving, false);
    assert.equal(mounted.state.recoveryMode, 'unknown');
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

afterAll(() => dom.window.close());
