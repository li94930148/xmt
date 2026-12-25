import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api/workflow', () => ({
  getShootingById: vi.fn(),
  getShootingScriptVersions: vi.fn(),
  updateShooting: vi.fn(),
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

const [{ createRoot }, api, auth, recovery, { useShootingDetailScriptSaveWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api/workflow'),
  import('../../src/store'),
  import('../../src/pages/shootingDetailRecoveryStorage'),
  import('../../src/pages/useShootingDetailScriptSaveWorkflow'),
]);
const apiMocks = {
  getShootingById: vi.mocked(api.getShootingById),
  getShootingScriptVersions: vi.mocked(api.getShootingScriptVersions),
  updateShooting: vi.mocked(api.updateShooting),
};

type Detail = import('../../src/pages/useShootingDetailStatusWorkflow').ShootingDetailData;
type Pending = import('../../src/pages/shootingDetailRecoveryStorage').PendingShootingScriptSaveVerification;
type Version = import('../../src/api/workflow').WorkflowDocumentVersion;
type Workflow = ReturnType<typeof useShootingDetailScriptSaveWorkflow>;
type HarnessState = {
  workflow: Workflow;
  shooting: Detail;
  scriptContent: string;
  scriptVersions: Version[];
  versionsLoadError: boolean;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: HarnessState | null = null;
const notifications = vi.fn();

function detail(id = 301, content = '原始成片剧本', actorId = 41): Detail {
  return {
    id,
    topic_id: 61,
    topic_title: `账号${actorId}的拍摄项`,
    topic_description: '',
    topic_platform: 'douyin',
    topic_deadline: '',
    topic_status: 'shooting',
    plan_date: '',
    location: '',
    equipment: '',
    status: 'shooting',
    script_content: content,
    script_source_production_id: 73,
    script_source_version: 'v2.1',
    production: {
      id: 73,
      version: 'v2.1',
      content: '创作来源原稿',
      content_markdown: '创作来源原稿',
      status: 'approved',
      operator_name: '测试',
    },
  } as Detail;
}

function version(id: number, content: string, action: 'minor' | 'major' | 'baseline' = 'minor'): Version {
  return {
    id,
    document_type: 'shooting_script',
    document_id: '301',
    version: `v${id}.0`,
    content,
    change_type: action,
    is_baseline: action === 'baseline' ? 1 : 0,
    operator_id: 41,
    operator_name: '测试',
    source_production_id: 73,
    source_production_version: 'v2.1',
    created_at: null,
  };
}

function pending(userId = 41, shootingId = 301, requestId = '00000000-0000-4000-8000-000000000001'): Pending {
  return {
    shootingId,
    userId,
    requestId,
    topicTitle: `拍摄项 ${shootingId}`,
    scriptContent: '待保存的新成片剧本',
    sourceProductionId: 73,
    sourceVersion: 'v2.1',
    originalScriptContent: '原始成片剧本',
    originalSourceProductionId: 73,
    originalSourceVersion: 'v2.1',
    expectedContent: '原始成片剧本',
    versionAction: 'minor',
    baselineMaxVersionId: 0,
    status: 'uncertain',
    readError: null,
  };
}

function setActor(userId: number) {
  auth.useAuthStore.setState({ user: { id: userId } as never, token: `token-${userId}`, isLoggedIn: true });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function mount(actorId = 41, recordId = 301) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  setActor(actorId);

  function Harness({ userId, shootingId }: { userId: number; shootingId: number }) {
    const [shooting, setShooting] = useState(() => detail(shootingId, '原始成片剧本', userId));
    const [scriptContent, setScriptContent] = useState('待保存的新成片剧本');
    const [scriptVersions, setVersions] = useState<Version[]>([]);
    const [, setVersionsLoading] = useState(false);
    const [versionsLoadError, setVersionsLoadError] = useState(false);
    const [, setArchiveSyncPending] = useState(false);
    const runtimeHandleRef = useRef({ flush: vi.fn().mockResolvedValue({ status: 'synced' }) });
    const statusWorkflowGuardRef = useRef({ pendingStatusVerification: null as unknown, statusRecoveryStorageReadBlocked: false });
    const currentShootingIdRef = useRef(String(shootingId));
    currentShootingIdRef.current = String(shootingId);
    const scriptEditBaselineRef = useRef({ shootingId, content: '原始成片剧本', sourceProductionId: 73, sourceVersion: 'v2.1' });
    if (scriptEditBaselineRef.current.shootingId !== shootingId) {
      scriptEditBaselineRef.current = { shootingId, content: '原始成片剧本', sourceProductionId: 73, sourceVersion: 'v2.1' };
    }
    const workflow = useShootingDetailScriptSaveWorkflow({
      actorId: userId,
      recordId: String(shootingId),
      shooting,
      setShooting,
      currentShootingIdRef,
      scriptContent,
      scriptEditBaselineRef,
      setScriptContent,
      setScriptVersions: setVersions as never,
      setScriptVersionsLoading: setVersionsLoading,
      setScriptVersionsLoadError: setVersionsLoadError,
      setArchiveSyncPending,
      runtimeHandleRef: runtimeHandleRef as never,
      statusWorkflowGuardRef,
      addNotification: notifications,
      loadWorkflowApi: async () => api as never,
    });
    current = { workflow, shooting, scriptContent, scriptVersions, versionsLoadError };
    return createElement('output', null, `${shooting.topic_title}:${workflow.savingScriptVersion}`);
  }

  await act(async () => {
    root?.render(createElement(Harness, { userId: actorId, shootingId: recordId }));
    await Promise.resolve();
  });
  assert(current);
  return {
    get: () => current!,
    async rerender(userId: number, shootingId: number) {
      setActor(userId);
      await act(async () => {
        root?.render(createElement(Harness, { userId, shootingId }));
        await Promise.resolve();
      });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions.mockResolvedValue([]);
  apiMocks.updateShooting.mockResolvedValue({ message: 'saved', archiveSync: 'synced' });
  notifications.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  sessionStorage.clear();
});

afterAll(() => dom.window.close());

test('does not replace a collaborator’s newer content or source with a stale version draft', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValueOnce(detail(301, '另一位协作者已保存的剧本') as never);
  const result = await act(async () => current!.workflow.handleSaveScriptVersion('minor'));
  assert.equal(result, false);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 0);
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(current!.scriptContent, '待保存的新成片剧本');
  assert.match(notifications.mock.calls.at(-1)?.[0].message, /剧本或来源已变化/);
});

test('rejects a changed source even when the current script text is identical', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValueOnce({ ...detail(), script_source_version: 'v2.2' } as never);
  const result = await act(async () => current!.workflow.handleSaveScriptVersion('major'));
  assert.equal(result, false);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 0);
  assert.equal(current!.scriptContent, '待保存的新成片剧本');
});

test('flushes the collaborative editor, writes a recovery marker before the version request, and clears it after confirmation', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions
    .mockResolvedValueOnce([version(3, '原始成片剧本', 'baseline')] as never)
    .mockResolvedValueOnce([version(3, '原始成片剧本', 'baseline'), version(4, '待保存的新成片剧本')] as never);
  let markerAtWrite: string | null = null;
  apiMocks.updateShooting.mockImplementation(async () => {
    markerAtWrite = sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301');
    return { message: 'saved', archiveSync: 'pending' };
  });

  await act(async () => { await current!.workflow.handleSaveScriptVersion('minor'); });

  assert.ok(markerAtWrite, 'the session recovery marker exists before updateShooting begins');
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1);
  assert.deepEqual(apiMocks.updateShooting.mock.calls[0]?.[1], {
    script_content: '待保存的新成片剧本',
    expected_content: '原始成片剧本',
    expected_source_production_id: 73,
    expected_source_version: 'v2.1',
    version_action: 'minor',
    script_source_production_id: 73,
    script_source_version: 'v2.1',
  });
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(current!.workflow.savingScriptVersion, false);
  assert.equal(current!.shooting.published_archive_script_sync_pending, undefined);
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '版本已保存');
});

test('keeps confirmed save success distinct when the history refresh fails', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(Object.assign(new Error('history unavailable'), { status: 503 }));

  const result = await act(async () => current!.workflow.handleSaveScriptVersion('minor'));

  assert.equal(result, true);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1, 'the confirmed version write is not repeated');
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(current!.workflow.hasPendingScriptSaveForCurrentRecord, false);
  assert.equal(current!.versionsLoadError, true, 'the UI retains the failed history refresh state');
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '版本已保存，历史列表未刷新');
});

test('deduplicates two save clicks before React has rendered the in-flight state', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([version(1, '待保存的新成片剧本')]);
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  await act(async () => {
    first = current!.workflow.handleSaveScriptVersion('minor');
    second = current!.workflow.handleSaveScriptVersion('minor');
    await Promise.resolve();
  });
  const [firstResult, secondResult] = await act(async () => Promise.all([first, second]));
  assert.equal(firstResult, true);
  assert.equal(secondResult, false);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1);
});

test('verifies an ambiguous committed request without sending a second version write', async () => {
  await mount();
  apiMocks.getShootingById
    .mockResolvedValueOnce(detail() as never)
    .mockResolvedValueOnce(detail(301, '待保存的新成片剧本') as never);
  apiMocks.getShootingScriptVersions
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([version(1, '待保存的新成片剧本')]);
  apiMocks.updateShooting.mockRejectedValueOnce(Object.assign(new Error('response lost'), { status: 500 }));

  const result = await act(async () => current!.workflow.handleSaveScriptVersion('minor'));

  assert.equal(result, true);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1);
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '版本保存结果已核实');
  apiMocks.getShootingById.mockResolvedValue(detail(301, '待保存的新成片剧本') as never);
  apiMocks.getShootingScriptVersions.mockResolvedValue([]);
  await act(async () => { await current!.workflow.handleSaveScriptVersion('major'); });
  assert.equal(apiMocks.updateShooting.mock.calls[1]?.[1].expected_content, '待保存的新成片剧本', 'verified content becomes the next edit baseline');
});

test('keeps the draft and unlocks only after read-back confirms no server change', async () => {
  await mount();
  apiMocks.getShootingById
    .mockResolvedValueOnce(detail() as never)
    .mockResolvedValueOnce(detail() as never);
  apiMocks.getShootingScriptVersions.mockResolvedValue([]);
  apiMocks.updateShooting.mockRejectedValueOnce(Object.assign(new Error('response lost'), { status: 500 }));

  const result = await act(async () => current!.workflow.handleSaveScriptVersion('major'));

  assert.equal(result, false);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1);
  assert.equal(current!.scriptContent, '待保存的新成片剧本');
  assert.equal(current!.workflow.hasPendingScriptSaveForCurrentRecord, false);
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '剧本版本尚未保存');
});

test('retains the draft and does not retry a definitive baseline conflict', async () => {
  await mount();
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions.mockResolvedValue([]);
  apiMocks.updateShooting.mockRejectedValueOnce(Object.assign(new Error('基线冲突'), { status: 409 }));

  const result = await act(async () => current!.workflow.handleSaveScriptVersion('minor'));

  assert.equal(result, false);
  assert.equal(apiMocks.updateShooting.mock.calls.length, 1);
  assert.equal(current!.scriptContent, '待保存的新成片剧本');
  assert.equal(current!.workflow.hasPendingScriptSaveForCurrentRecord, false);
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '版本保存未生效');
});

test('ignores a delayed baseline read after an A to B to A account switch before React renders', async () => {
  const baseline = deferred<Version[]>();
  apiMocks.getShootingScriptVersions.mockReturnValueOnce(baseline.promise as never);
  await mount();
  // The mount above consumed no version read; configure the deferred after render.
  apiMocks.getShootingById.mockResolvedValue(detail() as never);
  apiMocks.getShootingScriptVersions.mockReturnValueOnce(baseline.promise as never);
  let savePromise!: Promise<boolean>;
  await act(async () => {
    savePromise = current!.workflow.handleSaveScriptVersion('minor');
    await Promise.resolve();
  });
  await act(async () => {
    setActor(42);
    setActor(41);
    baseline.resolve([]);
    await savePromise;
  });
  assert.equal(apiMocks.updateShooting.mock.calls.length, 0);
  assert.equal(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'), null);
  assert.equal(notifications.mock.calls.length, 0);
});

test('a stale verification cannot clear a newer request marker', async () => {
  const detailRead = deferred<Detail>();
  const versionsRead = deferred<Version[]>();
  const newerDetailRead = deferred<Detail>();
  const newerVersionsRead = deferred<Version[]>();
  await mount();
  const old = pending();
  recovery.persistPendingShootingScriptSaveVerification(old);
  apiMocks.getShootingById
    .mockReturnValueOnce(detailRead.promise as never)
    .mockReturnValueOnce(newerDetailRead.promise as never);
  apiMocks.getShootingScriptVersions
    .mockReturnValueOnce(versionsRead.promise as never)
    .mockReturnValueOnce(newerVersionsRead.promise as never);
  let verifyPromise!: Promise<boolean>;
  await act(async () => {
    verifyPromise = current!.workflow.verifyPendingShootingScriptSave(old);
    await Promise.resolve();
  });
  const newer = { ...old, requestId: '00000000-0000-4000-8000-000000000002', scriptContent: '更新后的草稿' };
  recovery.persistPendingShootingScriptSaveVerification(newer);
  const markerBeforeOldReadCompletes = recovery.loadPendingShootingScriptSaveVerification(41, 301);
  assert.equal(markerBeforeOldReadCompletes.kind, 'ready');
  if (markerBeforeOldReadCompletes.kind === 'ready') assert.equal(markerBeforeOldReadCompletes.value.requestId, newer.requestId);
  await act(async () => {
    detailRead.resolve(detail(301, '待保存的新成片剧本'));
    versionsRead.resolve([version(1, '待保存的新成片剧本')]);
    await verifyPromise;
  });
  const stored = recovery.loadPendingShootingScriptSaveVerification(41, 301);
  assert.equal(stored.kind, 'ready');
  if (stored.kind === 'ready') assert.equal(stored.value.requestId, newer.requestId);
  assert.equal(current!.workflow.hasPendingScriptSaveForCurrentRecord, true);
  assert.equal(current!.scriptContent, newer.scriptContent);
  assert.equal(notifications.mock.calls.length, 0, 'the old response does not notify for the replaced request');
  await act(async () => {
    newerDetailRead.resolve(detail(301, '更新后的草稿'));
    newerVersionsRead.resolve([]);
    await Promise.resolve();
    await Promise.resolve();
  });
});

test('ignores delayed verification after the route switches away and returns to the same record', async () => {
  const currentRecordRead = deferred<Detail>();
  const historyRead = deferred<Version[]>();
  const nextRecordRead = deferred<Detail>();
  const nextHistoryRead = deferred<Version[]>();
  const harness = await mount();
  const original = pending();
  recovery.persistPendingShootingScriptSaveVerification(original);
  apiMocks.getShootingById
    .mockReturnValueOnce(currentRecordRead.promise as never)
    .mockReturnValueOnce(nextRecordRead.promise as never);
  apiMocks.getShootingScriptVersions
    .mockReturnValueOnce(historyRead.promise as never)
    .mockReturnValueOnce(nextHistoryRead.promise as never);
  let oldVerifyPromise!: Promise<boolean>;
  await act(async () => {
    oldVerifyPromise = current!.workflow.verifyPendingShootingScriptSave(original);
    await Promise.resolve();
  });
  await harness.rerender(41, 302);
  await harness.rerender(41, 301);
  await act(async () => {
    currentRecordRead.resolve(detail(301, '待保存的新成片剧本'));
    historyRead.resolve([version(1, '待保存的新成片剧本')]);
    await oldVerifyPromise;
    await Promise.resolve();
  });
  assert.ok(sessionStorage.getItem('xmt:shooting-script-save-pending:v1:user:41:shooting:301'));
  assert.equal(notifications.mock.calls.length, 0, 'the stale response does not notify the reselected record');
  await act(async () => {
    nextRecordRead.resolve(detail(301, '待保存的新成片剧本'));
    nextHistoryRead.resolve([version(1, '待保存的新成片剧本')]);
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(notifications.mock.calls.at(-1)?.[0].title, '版本保存结果已核实');
});
