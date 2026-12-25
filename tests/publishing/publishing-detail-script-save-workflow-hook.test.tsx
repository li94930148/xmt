import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({
  getPublishingById: vi.fn(),
  getPublishingScriptVersions: vi.fn(),
  updatePublishing: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  sessionStorage: dom.window.sessionStorage,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, api, auth, recovery, { usePublishingDetailScriptSaveWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api'),
  import('../../src/store'),
  import('../../src/pages/publishing/publishingScriptSaveRecovery'),
  import('../../src/pages/publishing/usePublishingDetailScriptSaveWorkflow'),
]);
const apiMocks = {
  getPublishingById: vi.mocked(api.getPublishingById),
  getPublishingScriptVersions: vi.mocked(api.getPublishingScriptVersions),
  updatePublishing: vi.mocked(api.updatePublishing),
};

type Detail = import('../../src/pages/publishing/publishingDetailTypes').PublishingDetailData;
type Pending = import('../../src/pages/publishing/publishingScriptSaveRecovery').PublishingScriptSaveVerification;
type Workflow = ReturnType<typeof usePublishingDetailScriptSaveWorkflow>;
type HarnessState = {
  workflow: Workflow;
  data: Detail;
  scriptContent: string;
  setScriptContent: (value: string) => void;
  editMode: boolean;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: HarnessState | null = null;
const notifications = vi.fn();

function detail(id = 501, content: string | null = '原始发布剧本', actorId = 41): Detail {
  return {
    id,
    topic_id: 14,
    topic_title: actorId === 41 ? '账号甲发布项' : '账号乙发布项',
    topic_description: '',
    topic_platform: 'douyin',
    topic_deadline: '',
    topic_status: 'publishing',
    platform: 'douyin',
    url: '',
    status: 'pending',
    publish_time: '',
    script_content: content,
    script_source_production_id: content === null ? null : 73,
    script_source_version: content === null ? null : 'v2.1',
    operator_name: '测试',
    created_at: '',
    updated_at: '',
    production: { id: 73, version: 'v2.1', content: '创作来源', content_markdown: '创作来源', status: 'approved', created_at: '', operator_name: '测试' },
    shooting: null,
    topicHistory: [],
    published_archive_script_sync_pending: false,
  };
}

function pending(userId = 41, id = 501, scriptContent = '待保存的新剧本', requestId = 'attempt-a'): Pending {
  return {
    requestId,
    publishingId: id,
    userId,
    title: `测试发布 ${id}`,
    scriptContent,
    sourceProductionId: 73,
    sourceVersion: 'v2.1',
    originalScriptContent: '原始发布剧本',
    originalSourceProductionId: 73,
    originalSourceVersion: 'v2.1',
    expectedContent: '原始发布剧本',
    baselineMaxVersionId: 3,
    status: 'uncertain',
    readError: null,
  };
}

function setActor(userId: number) {
  auth.useAuthStore.setState({
    user: { id: userId } as never,
    token: `token-${userId}`,
    isLoggedIn: true,
  });
}

async function mount(actorId = 41, recordId = 501) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  setActor(actorId);

  function Harness({ userId, publishingId }: { userId: number; publishingId: number }) {
    const [data, setData] = useState(() => detail(publishingId, '原始发布剧本', userId));
    const [scriptContent, setScriptContent] = useState('待保存的新剧本');
    const [editMode, setEditMode] = useState(true);
    const [, setLoading] = useState(false);
    const [, setScriptVersions] = useState<import('../../src/api').WorkflowDocumentVersion[]>([]);
    const [, setScriptVersionsLoadError] = useState(false);
    const [, setArchiveSyncPending] = useState(false);
    const scriptVersionRequestSequenceRef = useRef(0);
    const currentPublishingIdRef = useRef(String(publishingId));
    currentPublishingIdRef.current = String(publishingId);

    const workflow = usePublishingDetailScriptSaveWorkflow({
      authUserId: userId,
      publishingId: String(publishingId),
      currentPublishingIdRef,
      data,
      setData,
      scriptContent,
      setScriptContent,
      setEditMode,
      setLoading,
      scriptVersionRequestSequenceRef,
      setScriptVersions,
      setScriptVersionsLoadError,
      setArchiveSyncPending,
      addNotification: notifications,
    });

    useEffect(() => {
      setData(detail(publishingId, '原始发布剧本', userId));
      setScriptContent('待保存的新剧本');
      setEditMode(true);
    }, [publishingId, userId]);

    current = { workflow, data, scriptContent, setScriptContent, editMode };
    return createElement('output', null, `${data.topic_title}:${workflow.saving}`);
  }

  await act(async () => {
    root?.render(createElement(Harness, { userId: actorId, publishingId: recordId }));
    await Promise.resolve();
  });
  assert(current);
  return {
    get: () => current!,
    async rerender(userId: number, publishingId = recordId) {
      setActor(userId);
      await act(async () => {
        root?.render(createElement(Harness, { userId, publishingId }));
        await Promise.resolve();
      });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  apiMocks.getPublishingById.mockResolvedValue(detail());
  apiMocks.getPublishingScriptVersions.mockResolvedValue([]);
  apiMocks.updatePublishing.mockResolvedValue({ archiveSync: 'skipped' });
  notifications.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  dom.window.sessionStorage.clear();
  auth.useAuthStore.setState({ user: null, token: null, isLoggedIn: false });
  vi.restoreAllMocks();
});

afterAll(() => dom.window.close());

test('saves the current script and clears only its recovery receipt', async () => {
  const hook = await mount();
  let saved = false;
  await act(async () => { saved = await hook.get().workflow.handleSaveScript(); });

  assert.equal(saved, true);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 1);
  assert.equal(apiMocks.updatePublishing.mock.calls[0]?.[0], 501);
  assert.deepEqual(apiMocks.updatePublishing.mock.calls[0]?.[1], {
    script_content: '待保存的新剧本',
    script_source_production_id: 73,
    script_source_version: 'v2.1',
    expected_content: '原始发布剧本',
    expected_source_production_id: 73,
    expected_source_version: 'v2.1',
  });
  assert.equal(hook.get().data.script_content, '待保存的新剧本');
  assert.equal(hook.get().editMode, false);
  assert.equal(hook.get().workflow.pendingScriptSaveVerification, null);
  assert.equal(dom.window.sessionStorage.length, 0);
});

test('advances the source and body baseline after each confirmed ordinary save', async () => {
  const hook = await mount();
  await act(async () => { await hook.get().workflow.handleSaveScript(); });
  await act(async () => { hook.get().setScriptContent('第三稿'); });
  let saved = false;
  await act(async () => { saved = await hook.get().workflow.handleSaveScript(); });

  assert.equal(saved, true);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 2);
  assert.equal(apiMocks.updatePublishing.mock.calls[1]?.[1].expected_content, '待保存的新剧本');
  assert.equal(apiMocks.updatePublishing.mock.calls[1]?.[1].expected_source_production_id, 73);
  assert.equal(apiMocks.updatePublishing.mock.calls[1]?.[1].expected_source_version, 'v2.1');
});

test('read-only confirmation recognizes a saved target without resending the update', async () => {
  apiMocks.updatePublishing.mockRejectedValueOnce(new Error('response lost after write'));
  apiMocks.getPublishingById.mockResolvedValueOnce(detail(501, '待保存的新剧本'));
  const hook = await mount();
  let saved = false;
  await act(async () => { saved = await hook.get().workflow.handleSaveScript(); });

  assert.equal(saved, true);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 1);
  assert.equal(apiMocks.updatePublishing.mock.calls[0]?.[1].expected_content, '原始发布剧本');
  assert.equal(apiMocks.getPublishingById.mock.calls.length, 1);
  assert.equal(hook.get().data.script_content, '待保存的新剧本');
  assert.equal(hook.get().workflow.pendingScriptSaveVerification, null);
  assert.equal(dom.window.sessionStorage.length, 0);
  await act(async () => { hook.get().setScriptContent('核实后的第三稿'); });
  await act(async () => { await hook.get().workflow.handleSaveScript(); });
  assert.equal(apiMocks.updatePublishing.mock.calls[1]?.[1].expected_content, '待保存的新剧本', 'verified content becomes the next edit baseline');
});

test('keeps an unchanged server value and the draft after an uncertain save, without automatic retry', async () => {
  apiMocks.updatePublishing.mockRejectedValueOnce(new Error('response outcome unknown'));
  apiMocks.getPublishingById.mockResolvedValueOnce(detail());
  const hook = await mount();
  let saved = true;
  await act(async () => { saved = await hook.get().workflow.handleSaveScript(); });

  assert.equal(saved, false);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 1);
  assert.equal(apiMocks.updatePublishing.mock.calls[0]?.[1].expected_source_production_id, 73);
  assert.equal(apiMocks.updatePublishing.mock.calls[0]?.[1].expected_source_version, 'v2.1');
  assert.equal(hook.get().data.script_content, '原始发布剧本');
  assert.equal(hook.get().scriptContent, '待保存的新剧本');
  assert.equal(hook.get().editMode, true);
  assert.equal(hook.get().workflow.pendingScriptSaveVerification, null);
  assert.equal(dom.window.sessionStorage.length, 0);
});

test('preserves the draft on a definitive baseline conflict without readback or automatic resend', async () => {
  apiMocks.updatePublishing.mockRejectedValueOnce(Object.assign(new Error('基线冲突'), { status: 409 }));
  const hook = await mount();
  let saved = true;
  await act(async () => { saved = await hook.get().workflow.handleSaveScript(); });

  assert.equal(saved, false);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 1);
  assert.equal(apiMocks.getPublishingById.mock.calls.length, 0, 'a definitive conflict does not start a speculative readback');
  assert.equal(hook.get().scriptContent, '待保存的新剧本');
  assert.equal(hook.get().data.script_content, '原始发布剧本');
  assert.equal(hook.get().editMode, true);
  assert.equal(hook.get().workflow.pendingScriptSaveVerification, null);
  assert.equal(dom.window.sessionStorage.length, 0);
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '剧本基线冲突');
});

test('an older attempt cannot clear a newer identical recovery receipt', () => {
  const older = pending(41, 501, '相同正文', 'attempt-old');
  const newer = pending(41, 501, '相同正文', 'attempt-new');
  recovery.persistPublishingScriptSaveVerification(older);
  recovery.persistPublishingScriptSaveVerification(newer);

  assert.equal(recovery.removePublishingScriptSaveVerification(41, 501, older), false);
  assert.equal(recovery.loadPublishingScriptSaveVerification(41, 501)?.requestId, 'attempt-new');
  assert.equal(recovery.removePublishingScriptSaveVerification(41, 501, newer), true);
});

test('ignores an in-flight readback after switching actors on the same publishing record', async () => {
  let resolveReadback: ((value: Detail) => void) | undefined;
  recovery.persistPublishingScriptSaveVerification(pending());
  apiMocks.getPublishingById.mockImplementationOnce(() => new Promise((resolve) => { resolveReadback = resolve; }));
  const hook = await mount(41, 501);
  await act(async () => { await Promise.resolve(); });
  assert.equal(apiMocks.getPublishingById.mock.calls.length, 1, 'restored recovery starts one read-only verification');

  await hook.rerender(42, 501);
  assert.equal(hook.get().data.topic_title, '账号乙发布项');
  await act(async () => {
    resolveReadback?.(detail(501, '待保存的新剧本', 41));
    await Promise.resolve();
  });

  assert.equal(apiMocks.getPublishingScriptVersions.mock.calls.length, 0, 'stale actor readback stops before loading versions');
  assert.equal(hook.get().data.topic_title, '账号乙发布项');
  assert.equal(hook.get().scriptContent, '待保存的新剧本');
  assert.equal(hook.get().workflow.pendingScriptSaveVerification, null);
  assert.ok(recovery.loadPublishingScriptSaveVerification(41, 501), 'the original actor receipt remains available');
  assert.equal(notifications.mock.calls.length, 0, 'stale verification does not notify the new actor');
});

test('does not send a version save when the account changes during baseline loading', async () => {
  let resolveBaseline: ((value: import('../../src/api').WorkflowDocumentVersion[]) => void) | undefined;
  apiMocks.getPublishingScriptVersions.mockImplementationOnce(() => new Promise((resolve) => { resolveBaseline = resolve; }));
  const hook = await mount(41, 501);
  let result = true;
  let savePromise: Promise<boolean> | undefined;
  await act(async () => {
    savePromise = hook.get().workflow.handleSaveScript('major');
    await Promise.resolve();
  });
  await hook.rerender(42, 501);
  await act(async () => {
    resolveBaseline?.([]);
    result = await savePromise!;
  });

  assert.equal(result, false);
  assert.equal(apiMocks.updatePublishing.mock.calls.length, 0);
  assert.equal(dom.window.sessionStorage.getItem('xmt:publishing-script-save-pending:v1:user:41:publishing:501'), null);
  assert.equal(hook.get().data.topic_title, '账号乙发布项');
});

test('ignores an in-flight readback after switching publishing records', async () => {
  let resolveReadback: ((value: Detail) => void) | undefined;
  recovery.persistPublishingScriptSaveVerification(pending(41, 501));
  apiMocks.getPublishingById.mockImplementationOnce(() => new Promise((resolve) => { resolveReadback = resolve; }));
  const hook = await mount(41, 501);
  await act(async () => { await Promise.resolve(); });
  assert.equal(apiMocks.getPublishingById.mock.calls.length, 1);

  await hook.rerender(41, 502);
  await act(async () => {
    resolveReadback?.(detail(501, '待保存的新剧本'));
    await Promise.resolve();
  });

  assert.equal(hook.get().data.id, 502);
  assert.ok(recovery.loadPublishingScriptSaveVerification(41, 501), 'switching records preserves the old record receipt');
  assert.equal(apiMocks.getPublishingScriptVersions.mock.calls.length, 0);
  assert.equal(notifications.mock.calls.length, 0);
});
