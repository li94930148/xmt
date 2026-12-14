import assert from 'node:assert/strict';
import { afterAll, beforeEach, test } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { ContentEditorRuntimeHandle, ContentEditorSaveContext } from '../../src/editor/contracts/contentEditorAdapter';
import { createTopicDetailDraft, type TopicDetailAggregateDraft } from '../../src/pages/topicDetailAggregateDraft';
import { resolveTopicDetailEditorBranch } from '../../src/pages/topicDetailEditorBranch';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { default: useTopicDetailManualSave }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/topicDetail/useTopicDetailManualSave'),
]);

type Topic = import('../../src/types').Topic;
type TopicDetailSaveRecoveryMode = import('../../src/pages/topicDetail/useTopicDetailSaveRecovery').TopicDetailSaveRecoveryMode;
type Hook = ReturnType<typeof useTopicDetailManualSave>;
type SaveCall = { snapshot: TopicDetailAggregateDraft; revision: number; versionAction?: 'minor' | 'major' };
type Props = {
  manualSaveStatus: 'saved' | 'failed' | 'cancelled' | 'already_destroyed';
  recoveryMode: TopicDetailSaveRecoveryMode;
  canEditTopic?: boolean;
};
type State = Hook & {
  feedback: string | null;
  recoveryNotice: string;
  saveCalls: SaveCall[];
  notifications: Array<{ title: string; message: string; type: 'error' | 'warning' | 'success' }>;
};

const topic: Topic = {
  id: 934, title: '桥接标题', description: '', outline: '<p>桥接大纲</p>', status: 'pending', platform: 'video',
  deadline: '2026-07-17', creator_id: 93, assignee_id: 93,
  created_at: '2026-07-17 00:00:00', updated_at: '2026-07-17 00:00:00',
};
const initialDraft = createTopicDetailDraft(topic);

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ recoveryMode, canEditTopic = true }: Props) {
    const [feedback, setFeedback] = useState<string | null>(null);
    const [recoveryNotice, setRecoveryNotice] = useState('');
    const [notifications, setNotifications] = useState<State['notifications']>([]);
    const [saveCalls, setSaveCalls] = useState<SaveCall[]>([]);
    const topicSaveRecoveryModeRef = useRef(recoveryMode);
    topicSaveRecoveryModeRef.current = recoveryMode;
    const pendingTopicVersionActionRef = useRef<'minor' | 'major' | null>(null);
    const aggregateRevisionRef = useRef(12);
    const draftRef = useRef(initialDraft);
    const aggregatePersistCommand = useCallback(async (snapshot: TopicDetailAggregateDraft, revision: number, versionAction?: 'minor' | 'major') => {
      setSaveCalls((calls) => [...calls, { snapshot, revision, ...(versionAction ? { versionAction } : {}) }]);
    }, []);
    const aggregatePersistCommandRef = useRef(aggregatePersistCommand);
    aggregatePersistCommandRef.current = aggregatePersistCommand;
    const persistTopicAggregate = useCallback((snapshot: TopicDetailAggregateDraft, revision: number, versionAction?: 'minor' | 'major') => (
      aggregatePersistCommandRef.current(snapshot, revision, versionAction)
    ), []);
    const notify = useCallback((notification: State['notifications'][number]) => {
      setNotifications((currentNotifications) => [...currentNotifications, notification]);
    }, []);
    const hook = useTopicDetailManualSave({
      topicEditorBranch: resolveTopicDetailEditorBranch(934, true, { defaultMode: 'runtime' }),
      editOutline: true,
      canEditTopic,
      isAggregateSaving: false,
      topicSaveRecoveryModeRef,
      pendingTopicVersionActionRef,
      aggregateRevisionRef,
      draftRef,
      aggregatePersistCommandRef,
      persistTopicAggregate,
      setTopicSaveRecoveryNotice: setRecoveryNotice,
      setTopicSaveFeedback: setFeedback,
      notify,
    });
    current = { ...hook, feedback, recoveryNotice, saveCalls, notifications };
    return createElement('output', null, String(hook.hasTopicManualRuntimeHandle));
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    get state() {
      assert(current);
      return current;
    },
    installManualRuntime(status: Props['manualSaveStatus'] = initial.manualSaveStatus) {
      let state: State | null = current;
      const runtime: ContentEditorRuntimeHandle = {
        scheduleSave: () => {},
        flush: async () => ({ status: 'synced', revision: 12 }),
        gracefulDispose: async () => ({
          outcome: 'durable', reason: 'explicit_leave',
          durability: { id: 'topic', role: 'durability', status: 'synced' }, bestEffort: [],
          latestRevision: 12, persistedRevision: 12, degraded: false,
        }),
        cancel: () => {},
        getStatus: () => 'idle',
        destroy: async () => {},
        manualSave: async (content, revision) => {
          const context: ContentEditorSaveContext = { reason: 'manual', documentId: 'topic:934', contentRevision: revision };
          await state!.persistTopicManualBridge(content, context);
          if (status === 'failed') return { status, revision, error: new Error('manual save failed') };
          return { status, revision };
        },
      };
      act(() => current?.handleTopicRuntimeHandleChange(runtime));
      state = current;
    },
    rerender(next: Props) {
      act(() => root.render(createElement(Harness, next)));
    },
  };
}

beforeEach(() => window.localStorage.clear());

test('manual runtime save bridges the snapshot matching its content revision', async () => {
  const mounted = mount({ manualSaveStatus: 'saved', recoveryMode: 'none' });
  try {
    mounted.installManualRuntime();
    assert.equal(mounted.state.hasTopicManualRuntimeHandle, true);
    await act(async () => { await mounted.state.performTopicManualSave(); });
    assert.equal(mounted.state.saveCalls.length, 1);
    assert.equal(mounted.state.saveCalls[0].revision, 12);
    assert.equal(mounted.state.saveCalls[0].snapshot.outline, '<p>桥接大纲</p>');
    assert.equal(mounted.state.saveCalls[0].versionAction, undefined);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('outline version intent is passed through the bridge and cleared after the save', async () => {
  const mounted = mount({ manualSaveStatus: 'saved', recoveryMode: 'none' });
  try {
    mounted.installManualRuntime();
    await act(async () => { await mounted.state.handleCreateOutlineVersion('major'); });
    assert.equal(mounted.state.saveCalls.length, 1);
    assert.equal(mounted.state.saveCalls[0].versionAction, 'major');
    await act(async () => { await mounted.state.performTopicManualSave(); });
    assert.equal(mounted.state.saveCalls[1].versionAction, undefined);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('manual save cancellation remains an error and leaves the page draft intact', async () => {
  const mounted = mount({ manualSaveStatus: 'cancelled', recoveryMode: 'none' });
  try {
    mounted.installManualRuntime();
    await act(async () => {
      await assert.rejects(mounted.state.performTopicManualSave(), /保存已取消，当前修改仍保留/);
    });
    assert.equal(mounted.state.saveCalls.length, 1);
    assert.equal(mounted.state.feedback, null);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('save recovery lock prevents manual writes and asks for read-only verification', async () => {
  const mounted = mount({ manualSaveStatus: 'saved', recoveryMode: 'unknown' });
  try {
    mounted.installManualRuntime();
    await act(async () => {
      await assert.rejects(mounted.state.performTopicManualSave(), /请先核实上一次选题内容保存结果/);
    });
    assert.equal(mounted.state.saveCalls.length, 0);
    assert.match(mounted.state.recoveryNotice, /核实/);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('revoked edit permission blocks a save from an already-open editor and retains the local draft', async () => {
  const mounted = mount({ manualSaveStatus: 'saved', recoveryMode: 'none' });
  try {
    mounted.installManualRuntime();
    mounted.rerender({ manualSaveStatus: 'saved', recoveryMode: 'none', canEditTopic: false });
    await act(async () => {
      await assert.rejects(mounted.state.performTopicManualSave(), /编辑权限未确认或已变更/);
    });
    assert.equal(mounted.state.saveCalls.length, 0, 'permission revoke must stop before the aggregate write bridge');
    assert.match(mounted.state.feedback || '', /当前修改仍保留/);
    assert.match(mounted.state.recoveryNotice, /当前修改仍保留/);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

afterAll(() => dom.window.close());
