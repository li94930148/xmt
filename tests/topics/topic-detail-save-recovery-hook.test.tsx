import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { Topic } from '../../src/types';
import {
  cloneTopicDetailDraft,
  createTopicDetailDraft,
  type TopicDetailAggregateDraft,
} from '../../src/pages/topicDetailAggregateDraft';
import {
  persistTopicDetailSaveRecovery,
  readTopicDetailSaveRecovery,
  type TopicDetailSaveRecovery,
} from '../../src/pages/topicDetailSaveRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
  removeItem(key: string) { this.values.delete(key); }
}

const localStorage = new MemoryStorage();
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'localStorage', { configurable: true, value: localStorage });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });

const [{ createRoot }, { default: useTopicDetailSaveRecovery }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/topicDetail/useTopicDetailSaveRecovery'),
  import('../../src/store'),
]);

const serverTopic: Topic = {
  id: 934,
  title: '选题保存核实测试',
  description: '',
  outline: '原始大纲',
  status: 'pending',
  platform: '抖音',
  deadline: '2026-11-30',
  creator_id: 93,
  assignee_id: 0,
  created_at: '2026-11-29 09:00:00',
  updated_at: '2026-11-29 09:00:00',
  history: [],
};

function makeRecovery(userId: number, topicId: number): TopicDetailSaveRecovery {
  const baseline = createTopicDetailDraft(serverTopic);
  const target = { ...baseline, title: '明确要保存的新标题' };
  return { version: 2, userId, topicId, baseline, target, versionAction: null, phase: 'uncertain' };
}

const originalFetch = globalThis.fetch;
type PersistCommand = (snapshot: TopicDetailAggregateDraft, revision: number, versionAction?: 'minor' | 'major') => Promise<void>;

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function mount(persistCommand: PersistCommand = async () => {}) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: ReturnType<typeof useTopicDetailSaveRecovery> | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness() {
    const currentUserId = useAuthStore((state) => state.user?.id);
    const currentTopicIdRef = useRef('934');
    const [topic, setTopic] = useState<Topic | null>(serverTopic);
    const [draft, setDraft] = useState<TopicDetailAggregateDraft>(() => createTopicDetailDraft(serverTopic));
    const draftRef = useRef(cloneTopicDetailDraft(draft));
    const baselineDraftRef = useRef<TopicDetailAggregateDraft | null>(cloneTopicDetailDraft(draft));
    const aggregateRevisionRef = useRef(0);
    const aggregatePersistCommandRef = useRef(persistCommand);
    const pendingTopicVersionActionRef = useRef<'minor' | 'major' | null>(null);
    const [, setDirty] = useState(false);
    const [, setTitleEditing] = useState(false);
    const [, setDetailsEditing] = useState(false);
    const [, setDescriptionEditing] = useState(false);
    const [, setOutlineEditing] = useState(false);
    const [, setFeedback] = useState<string | null>(null);
    const applyDraft = (nextDraft: TopicDetailAggregateDraft) => {
      const copy = cloneTopicDetailDraft(nextDraft);
      draftRef.current = copy;
      setDraft(copy);
    };
    current = useTopicDetailSaveRecovery({
      id: '934', currentUserId, currentTopicIdRef, draftRef, baselineDraftRef, aggregateRevisionRef,
      aggregatePersistCommandRef, pendingTopicVersionActionRef, isAggregateSaving: false, applyDraft, setTopic,
      setIsTopicDirty: setDirty, setEditTitle: setTitleEditing, setEditDetails: setDetailsEditing,
      setEditDescription: setDescriptionEditing, setEditOutline: setOutlineEditing, setTopicSaveFeedback: setFeedback,
    });
    return createElement('output', { 'data-mode': current.topicSaveRecoveryMode }, current.topicSaveRecoveryNotice, topic?.title, draft.title);
  }
  act(() => root.render(createElement(Harness)));
  return { root, get hook() { assert(current); return current; } };
}

test('late readback failure from an old account does not alter the new account recovery state', async () => {
  localStorage.clear();
  const recovery = makeRecovery(93, serverTopic.id);
  persistTopicDetailSaveRecovery(recovery);
  useAuthStore.setState({ user: { id: 93 } as never, token: 'actor-93' });

  let rejectRead!: (error: Error) => void;
  let readCount = 0;
  globalThis.fetch = (() => {
    readCount += 1;
    return new Promise<Response>((_resolve, reject) => { rejectRead = reject; });
  }) as typeof fetch;

  const mounted = mount();
  let readback!: Promise<unknown>;
  try {
    await act(async () => {
      mounted.hook.setTopicSaveRecovery(recovery, 'unknown');
      readback = mounted.hook.verifyTopicDetailSave();
    });
    for (let attempt = 0; attempt < 10 && readCount === 0; attempt += 1) await settle();
    assert.equal(readCount, 1, 'verification makes one read-only request');

    act(() => useAuthStore.setState({ user: { id: 94 } as never, token: 'actor-94' }));
    await settle();
    assert.equal(mounted.hook.topicSaveRecoveryMode, 'none', 'the prior account recovery state is cleared from the active view');

    rejectRead(new Error('actor 93 save readback failed'));
    await act(async () => { await readback; });
    assert.equal(mounted.hook.topicSaveRecoveryNotice.includes('actor 93 save readback failed'), false);
    assert.equal(mounted.hook.topicSaveRecoveryMode, 'none');
    assert.equal(mounted.hook.verifyingTopicSave, false);
    assert.notEqual(readTopicDetailSaveRecovery(93, serverTopic.id), null, 'the previous account marker remains available for later recovery');
    assert.equal(readTopicDetailSaveRecovery(94, serverTopic.id), null);
    assert.equal(readCount, 1, 'the stale failure cannot issue a second read or any save request');
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
    useAuthStore.setState({ user: null, token: null });
    localStorage.clear();
  }
});

test('an explicit save retry dispatches at most one persist command per actor and topic', async () => {
  localStorage.clear();
  const recovery = makeRecovery(93, serverTopic.id);
  useAuthStore.setState({ user: { id: 93 } as never, token: 'actor-93' });
  let releasePersist!: () => void;
  let persistCount = 0;
  const mounted = mount(async () => {
    persistCount += 1;
    await new Promise<void>((resolve) => { releasePersist = resolve; });
  });
  try {
    act(() => mounted.hook.setTopicSaveRecovery(recovery, 'retryable'));
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = mounted.hook.retryTopicDetailSaveExplicitly();
      second = mounted.hook.retryTopicDetailSaveExplicitly();
    });
    assert.equal(persistCount, 1, 'only the explicit retry invokes persistence once');
    releasePersist();
    await act(async () => { await Promise.all([first, second]); });
    assert.equal(persistCount, 1);
  } finally {
    await act(async () => mounted.root.unmount());
    globalThis.fetch = originalFetch;
    useAuthStore.setState({ user: null, token: null });
    localStorage.clear();
  }
});

afterAll(() => dom.window.close());
