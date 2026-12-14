import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  getShootingById: vi.fn(),
  getShootingScriptVersions: vi.fn(),
  updateShooting: vi.fn(),
  syncShootingPublishedArchive: vi.fn(),
  addNotification: vi.fn(),
  restoreStatusAfterDetailFailure: vi.fn(() => false),
  restoreStatusForLoadedDetail: vi.fn(),
  restoreForLoadedDetail: vi.fn(() => ({ kind: 'missing' })),
  setScriptContent: null as null | ((value: string) => void),
  recoveredDraft: '',
  hasPendingScriptSaveForCurrentRecord: false,
  pendingScriptSaveVerification: null as null | { id: number; requestId: string; status: string; readError: string | null },
  pendingStatusVerification: null as null | { topicTitle: string; readError: string | null },
  createShootingEditorAdapter: vi.fn((options: { initialContent: string }) => {
    void options.initialContent;
    return {};
  }),
  verifyPendingShootingStatus: vi.fn(),
  verifyPendingShootingScriptSave: vi.fn(),
  handleSaveScriptVersion: vi.fn(),
}));

vi.mock('../../src/api/workflow', () => ({
  getShootingById: mocks.getShootingById,
  getShootingScriptVersions: mocks.getShootingScriptVersions,
  updateShooting: mocks.updateShooting,
  syncShootingPublishedArchive: mocks.syncShootingPublishedArchive,
}));
vi.mock('../../src/store', () => ({
  useAppStore: (selector?: (state: { addNotification: typeof mocks.addNotification }) => unknown) => {
    const state = { addNotification: mocks.addNotification };
    return selector ? selector(state) : state;
  },
  useAuthStore: (selector: (state: { user: { id: number } }) => unknown) => selector({ user: { id: 41 } }),
}));
vi.mock('../../src/hooks/usePermission', () => ({ usePermission: () => ({ hasPermission: () => false }) }));
vi.mock('../../src/hooks/useThemeStyles', () => ({ useThemeStyles: () => new Proxy({}, { get: () => '' }) }));
vi.mock('../../src/hooks/useCompactEditorToolbar', () => ({ useCompactEditorToolbar: () => false }));
vi.mock('../../src/editor/state/editorStateManager', () => ({
  editorStateLabel: () => '已保存',
  useEditorEventState: () => 'idle',
}));
vi.mock('../../src/editor/timeline/unifiedContentTimeline', () => ({
  getTimelineView: () => ({ timeline: [] }),
  recordTimelineEvent: vi.fn(),
}));
vi.mock('../../src/editor/adapters/shootingEditorAdapter', () => ({ createShootingEditorAdapter: mocks.createShootingEditorAdapter }));
vi.mock('../../src/content/orchestrator/currentContentDocument', () => ({ setCurrentContentDocument: vi.fn() }));
vi.mock('../../src/hooks/useRouteNavigationGuard', () => ({ useRouteNavigationGuard: vi.fn() }));
vi.mock('../../src/hooks/useEditorLeaveGuard', () => ({
  useEditorLeaveGuard: () => ({ requestLeave: vi.fn(), retry: vi.fn(), discardAndLeave: vi.fn(), state: 'idle', result: null }),
}));
vi.mock('../../src/pages/useShootingDetailStatusWorkflow', () => ({
  useShootingDetailStatusWorkflow: () => ({
    pendingStatusVerification: mocks.pendingStatusVerification,
    statusChangePending: false,
    statusVerificationLoading: false,
    statusRecoveryReadBlocked: false,
    recoveryStorageReadBlocked: false,
    handleStatusChange: vi.fn(),
    restoreStatusAfterDetailFailure: mocks.restoreStatusAfterDetailFailure,
    restoreStatusForLoadedDetail: mocks.restoreStatusForLoadedDetail,
    verifyPendingShootingStatus: mocks.verifyPendingShootingStatus,
  }),
}));
vi.mock('../../src/pages/useShootingDetailScriptSaveWorkflow', () => ({
  useShootingDetailScriptSaveWorkflow: ({ setScriptContent }: { setScriptContent: (value: string) => void }) => {
    mocks.setScriptContent = setScriptContent;
    return {
      pendingScriptSaveVerification: mocks.pendingScriptSaveVerification,
      scriptSaveRecoveryReadBlocked: false,
      scriptSaveVerificationLoading: false,
      savingScriptVersion: false,
      hasPendingScriptSaveForCurrentRecord: mocks.hasPendingScriptSaveForCurrentRecord,
      restoreForLoadedDetail: mocks.restoreForLoadedDetail,
      verifyPendingShootingScriptSave: mocks.verifyPendingShootingScriptSave,
      handleSaveScriptVersion: mocks.handleSaveScriptVersion,
    };
  },
}));
vi.mock('../../src/components/ContentEditor', () => ({ default: () => null }));
vi.mock('../../src/components/editor/EditorLeaveFailureDialog', () => ({ default: () => null }));
vi.mock('../../src/components/topic/SanitizedTopicHtml', () => ({ default: () => null }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { default: ShootingDetail }, { classifyShootingDetailReadFailure }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/ShootingDetail'),
  import('../../src/pages/shootingDetailReadState'),
]);

let root: ReturnType<typeof createRoot> | null = null;

function shooting(id: number) {
  return {
    id,
    topic_id: 10,
    topic_title: `测试成片 ${id}`,
    status: 'planned',
    plan_date: '2026-12-09',
    created_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    production: null,
    script_content: null,
    can_sync_published_archive: false,
    equipment: '',
    location: '',
    operator_name: '',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function RouteHarness() {
  const navigate = useNavigate();
  return createElement('div', null,
    createElement('button', { type: 'button', onClick: () => navigate('/shooting/2') }, '切换到记录 2'),
    createElement(Routes, null,
      createElement(Route, { path: '/shooting/:id', element: createElement(ShootingDetail) }),
    ),
  );
}

async function mount(path = '/shooting/1') {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => {
    root?.render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(RouteHarness)));
    await Promise.resolve();
  });
  return {
    async click(name: string) {
      const button = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === name);
      assert(button, `button not found: ${name}`);
      await act(async () => { button.click(); await Promise.resolve(); });
    },
    text() { return document.body.textContent ?? ''; },
    async waitFor(predicate: () => boolean) {
      for (let attempt = 0; attempt < 30 && !predicate(); attempt += 1) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      }
      assert(predicate(), 'expected page state did not appear');
    },
  };
}

beforeEach(() => {
  mocks.getShootingById.mockReset();
  mocks.getShootingScriptVersions.mockReset().mockResolvedValue([]);
  mocks.updateShooting.mockReset();
  mocks.syncShootingPublishedArchive.mockReset();
  mocks.addNotification.mockReset();
  mocks.restoreStatusAfterDetailFailure.mockReset().mockReturnValue(false);
  mocks.restoreStatusForLoadedDetail.mockReset();
  mocks.restoreForLoadedDetail.mockReset().mockReturnValue({ kind: 'missing' });
  mocks.setScriptContent = null;
  mocks.recoveredDraft = '';
  mocks.hasPendingScriptSaveForCurrentRecord = false;
  mocks.pendingScriptSaveVerification = null;
  mocks.pendingStatusVerification = null;
  mocks.createShootingEditorAdapter.mockReset().mockReturnValue({});
  mocks.verifyPendingShootingStatus.mockReset();
  mocks.verifyPendingShootingScriptSave.mockReset();
  mocks.handleSaveScriptVersion.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

afterAll(() => dom.window.close());

test('classifies only HTTP 404 as missing and gives forbidden and retryable failures distinct states', () => {
  assert.equal(classifyShootingDetailReadFailure(Object.assign(new Error('missing'), { status: 404 })).kind, 'not_found');
  assert.equal(classifyShootingDetailReadFailure(Object.assign(new Error('denied'), { status: 403 })).kind, 'forbidden');
  for (const status of [0, 408, 425, 429, 500, 503]) {
    assert.equal(classifyShootingDetailReadFailure(Object.assign(new Error('temporary'), { status })).kind, 'temporary');
  }
  assert.equal(classifyShootingDetailReadFailure(new TypeError('Failed to fetch')).kind, 'temporary');
  assert.equal(classifyShootingDetailReadFailure(Object.assign(new Error('请求参数不合法'), { status: 400 })).kind, 'rejected');
});

test('a 503 detail read shows an inline retry; retry performs only a GET and recovers', async () => {
  mocks.recoveredDraft = '尚未确认的本地草稿';
  mocks.restoreForLoadedDetail.mockImplementation(() => {
    if (mocks.recoveredDraft && mocks.setScriptContent) {
      mocks.setScriptContent(mocks.recoveredDraft);
      return { kind: 'ready' };
    }
    return { kind: 'missing' };
  });
  mocks.getShootingById
    .mockRejectedValueOnce(Object.assign(new Error('服务暂时不可用'), { status: 503 }))
    .mockResolvedValueOnce(shooting(1));
  const page = await mount();
  await page.waitFor(() => page.text().includes('暂时无法读取成片详情'));
  assert(!page.text().includes('成片制作记录不存在'));
  await page.click('重新读取成片详情');
  await page.waitFor(() => page.text().includes('测试成片 1'));
  assert.equal(mocks.getShootingById.mock.calls.length, 2, 'one initial GET and one retry GET');
  assert.equal(mocks.createShootingEditorAdapter.mock.calls.at(-1)?.[0]?.initialContent, '尚未确认的本地草稿', 'retry keeps the locally recovered draft instead of replacing it with server content');
  assert.equal(mocks.updateShooting.mock.calls.length, 0, 'read retry does not update the script or status');
  assert.equal(mocks.syncShootingPublishedArchive.mock.calls.length, 0, 'read retry does not write archive state');
});

test('pending write recovery remains the first screen after a detail read failure', async () => {
  mocks.hasPendingScriptSaveForCurrentRecord = true;
  mocks.pendingScriptSaveVerification = { id: 1, requestId: 'request-1', status: 'uncertain', readError: null };
  mocks.getShootingById.mockRejectedValueOnce(Object.assign(new Error('服务暂时不可用'), { status: 503 }));
  const page = await mount();
  await page.waitFor(() => page.text().includes('剧本版本结果尚未确认'));
  assert(!page.text().includes('暂时无法读取成片详情'));
  assert(!page.text().includes('成片制作记录不存在'));
  assert.equal(mocks.updateShooting.mock.calls.length, 0);
});

test('pending status recovery remains the first screen after a detail read failure', async () => {
  mocks.pendingStatusVerification = { topicTitle: '待核实成片', readError: '服务暂时不可用' };
  mocks.getShootingById.mockRejectedValueOnce(Object.assign(new Error('服务暂时不可用'), { status: 503 }));
  const page = await mount();
  await page.waitFor(() => page.text().includes('成片状态尚未确认'));
  assert(!page.text().includes('暂时无法读取成片详情'));
  assert(!page.text().includes('成片制作记录不存在'));
  assert.equal(mocks.updateShooting.mock.calls.length, 0);
});

test('only a real 404 shows missing and 403 explicitly shows denied access', async () => {
  mocks.getShootingById.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
  const missingPage = await mount('/shooting/1');
  await missingPage.waitFor(() => missingPage.text().includes('成片制作记录不存在'));
  assert(!missingPage.text().includes('重新读取成片详情'));
  assert.equal(mocks.updateShooting.mock.calls.length, 0);
  await act(async () => { root?.unmount(); });
  root = null;

  mocks.getShootingById.mockRejectedValueOnce(Object.assign(new Error('无权限查看该成片制作记录'), { status: 403 }));
  const deniedPage = await mount('/shooting/1');
  await deniedPage.waitFor(() => deniedPage.text().includes('无权查看成片详情'));
  assert(!deniedPage.text().includes('成片制作记录不存在'));
  assert(!deniedPage.text().includes('重新读取成片详情'));
  assert.equal(mocks.updateShooting.mock.calls.length, 0);
});

test('a stale read from the previous record cannot replace the current record failure', async () => {
  const firstRead = deferred<ReturnType<typeof shooting>>();
  mocks.getShootingById.mockImplementation((id: number) => (
    id === 1 ? firstRead.promise : Promise.reject(Object.assign(new Error('服务暂时不可用'), { status: 503 }))
  ));
  const page = await mount('/shooting/1');
  await page.click('切换到记录 2');
  await page.waitFor(() => page.text().includes('暂时无法读取成片详情'));
  await act(async () => { firstRead.resolve(shooting(1)); await Promise.resolve(); });
  assert(page.text().includes('暂时无法读取成片详情'));
  assert(!page.text().includes('测试成片 1'));
  assert.equal(mocks.updateShooting.mock.calls.length, 0);
});
