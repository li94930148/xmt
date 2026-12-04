import assert from 'node:assert/strict';
import { afterAll, beforeEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api/retrospectives', () => ({
  getRetrospectiveDetailForRecovery: vi.fn(),
  getRetrospectiveUpdateRequestStatus: vi.fn(),
  updateRetrospective: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, retrospectives, { useAuthStore }, { useRetrospectiveSummaryWorkflow }, recoveryStorage] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api/retrospectives'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetrospectiveSummaryWorkflow'),
  import('../../src/pages/retrospectiveDetailRecoveryStorage'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type HookState = ReturnType<typeof useRetrospectiveSummaryWorkflow> & {
  summary: string;
  detail: Detail;
  saving: boolean;
  working: boolean;
};

function detailFixture(id: number, summaryMd: string, version = 4): Detail {
  return {
    retrospective: { id, title: `复盘 ${id}`, summaryMd, version, status: 'draft' },
    snapshots: [],
    actions: [],
    template: null,
    permissions: { canEdit: true, canPublish: true, canArchive: true, canManageActions: true },
  } as Detail;
}

async function settleUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 30 && !predicate(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  assert.ok(predicate(), 'hook did not reach the expected state');
}

function mount(initialSummary = '尚未保存的结论', initialDetail = detailFixture(81, '服务器旧结论')) {
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById('root')!);
  let current: HookState | null = null;
  const addNotification = vi.fn();

  function Harness() {
    const actorId = Number(useAuthStore((state) => state.user?.id || 0));
    const [summary, setSummary] = useState(initialSummary);
    const [detail, setDetail] = useState(initialDetail);
    const [saving, setSaving] = useState(false);
    const [working, setWorking] = useState(false);
    const currentRetroIdRef = useRef(initialDetail.retrospective.id);
    const mutationInFlightRef = useRef(false);
    currentRetroIdRef.current = detail.retrospective.id;

    const applyDetail = useCallback((next: Detail, submittedSummary?: string) => {
      if (next.retrospective.id !== currentRetroIdRef.current) return;
      setDetail(next);
      setSummary(submittedSummary ?? next.retrospective.summaryMd ?? '');
    }, []);
    const beginMutation = useCallback(() => {
      if (mutationInFlightRef.current) return false;
      mutationInFlightRef.current = true;
      setWorking(true);
      return true;
    }, []);
    const endMutation = useCallback(() => {
      mutationInFlightRef.current = false;
      setWorking(false);
    }, []);
    const hook = useRetrospectiveSummaryWorkflow({
      actorId,
      retroId: detail.retrospective.id,
      detail,
      summary,
      setSummary,
      currentRetroIdRef,
      applyDetail,
      beginMutation,
      endMutation,
      setSaving,
      addNotification,
    });
    current = { ...hook, summary, detail, saving, working };
    return createElement('output', null, summary);
  }

  act(() => root.render(createElement(Harness)));
  return {
    root,
    addNotification,
    get state() {
      assert(current);
      return current;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  dom.window.sessionStorage.clear();
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  Object.defineProperty(dom.window.crypto, 'randomUUID', {
    configurable: true,
    value: () => '00000000-0000-4000-8000-000000000041',
  });
  document.body.innerHTML = '<div id="root"></div>';
});

afterAll(() => dom.window.close());

test('writes the recovery marker before saving and clears it after a confirmed response', async () => {
  const submitted = '更新后的复盘结论';
  vi.mocked(retrospectives.updateRetrospective).mockResolvedValue(detailFixture(81, submitted));
  const mounted = mount(submitted);
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 1);
    assert.deepEqual(vi.mocked(retrospectives.updateRetrospective).mock.calls[0], [
      81,
      { title: '复盘 81', summaryMd: submitted, version: 4 },
      '00000000-0000-4000-8000-000000000041',
    ]);
    assert.equal(dom.window.sessionStorage.getItem(recoveryStorage.retroSummaryUpdateStorageKey(41, 81)), null);
    assert.equal(mounted.state.detail.retrospective.summaryMd, submitted);
    assert.equal(mounted.state.summaryUpdateRecovery, null);
    assert.equal(mounted.state.saving, false);
    assert.equal(mounted.state.working, false);
    assert.ok(mounted.addNotification.mock.calls.some(([notice]) => notice.title === '复盘结论已保存'));
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('checks an ambiguous save by request status and detail without replaying the write', async () => {
  const submitted = '服务器已接收的结论';
  vi.mocked(retrospectives.updateRetrospective).mockRejectedValue(Object.assign(new Error('timeout'), { status: 503 }));
  vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mockResolvedValue({ state: 'processed' });
  vi.mocked(retrospectives.getRetrospectiveDetailForRecovery).mockResolvedValue(detailFixture(81, submitted));
  const mounted = mount(submitted);
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 1);
    assert.equal(vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mock.calls.length, 1);
    assert.deepEqual(vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mock.calls[0], [
      81,
      '00000000-0000-4000-8000-000000000041',
    ]);
    assert.equal(vi.mocked(retrospectives.getRetrospectiveDetailForRecovery).mock.calls.length, 1);
    assert.equal(mounted.state.detail.retrospective.summaryMd, submitted);
    assert.equal(mounted.state.summaryUpdateRecovery, null);
    assert.equal(dom.window.sessionStorage.getItem(recoveryStorage.retroSummaryUpdateStorageKey(41, 81)), null);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('retries a confirmed not-found summary save with the original request id', async () => {
  const submitted = '等待安全重试的结论';
  vi.mocked(retrospectives.updateRetrospective)
    .mockRejectedValueOnce(Object.assign(new Error('timeout'), { status: 503 }))
    .mockResolvedValueOnce(detailFixture(81, submitted));
  vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mockResolvedValue({ state: 'not_found' });
  const mounted = mount(submitted);
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });
    assert.equal(mounted.state.summaryUpdateRecovery?.state, 'not_found');
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 1);

    await act(async () => { await mounted.state.retryPendingSummaryUpdate(); });

    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 2);
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls[0][2], '00000000-0000-4000-8000-000000000041');
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls[1][2], '00000000-0000-4000-8000-000000000041');
    assert.equal(mounted.state.detail.retrospective.summaryMd, submitted);
    assert.equal(mounted.state.summaryUpdateRecovery, null);
    assert.equal(dom.window.sessionStorage.getItem(recoveryStorage.retroSummaryUpdateStorageKey(41, 81)), null);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('uses a new request id after a version conflict is reviewed and edited', async () => {
  const firstRequestId = '00000000-0000-4000-8000-000000000041';
  const secondRequestId = '00000000-0000-4000-8000-000000000042';
  const requestIds = [firstRequestId, secondRequestId];
  Object.defineProperty(dom.window.crypto, 'randomUUID', {
    configurable: true,
    value: () => requestIds.shift() || secondRequestId,
  });
  vi.mocked(retrospectives.updateRetrospective)
    .mockRejectedValueOnce(Object.assign(new Error('version conflict'), { status: 409, code: 'VERSION_CONFLICT' }))
    .mockResolvedValueOnce(detailFixture(81, '重新提交后的结论', 5));
  vi.mocked(retrospectives.getRetrospectiveDetailForRecovery).mockResolvedValue(detailFixture(81, '服务器版本 5 的结论', 5));
  const mounted = mount('首次提交的结论', detailFixture(81, '服务器旧结论', 4));
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });
    assert.equal(mounted.state.summaryUpdateRecovery?.state, 'conflict_reedit');
    assert.equal(mounted.state.summary, '首次提交的结论');
    assert.equal(mounted.state.detail.retrospective.summaryMd, '服务器版本 5 的结论');
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 1);

    await act(async () => { mounted.state.handleSummaryChange('重新提交后的结论'); });
    await act(async () => { await mounted.state.handleSaveSummary(); });

    assert.equal(vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mock.calls.length, 0);
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 2);
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls[0][2], firstRequestId);
    assert.deepEqual(vi.mocked(retrospectives.updateRetrospective).mock.calls[1], [
      81,
      { title: '复盘 81', summaryMd: '重新提交后的结论', version: 5 },
      secondRequestId,
    ]);
    assert.equal(mounted.state.summaryUpdateRecovery, null);
    assert.equal(dom.window.sessionStorage.getItem(recoveryStorage.retroSummaryUpdateStorageKey(41, 81)), null);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('keeps the submitted draft when a processed save was followed by a newer server update', async () => {
  const submitted = '已提交但仍需核对的草稿';
  vi.mocked(retrospectives.updateRetrospective).mockRejectedValue(Object.assign(new Error('timeout'), { status: 503 }));
  vi.mocked(retrospectives.getRetrospectiveUpdateRequestStatus).mockResolvedValue({ state: 'processed' });
  vi.mocked(retrospectives.getRetrospectiveDetailForRecovery).mockResolvedValue(detailFixture(81, '服务器随后更新的内容'));
  const mounted = mount(submitted);
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });

    assert.equal(mounted.state.detail.retrospective.summaryMd, '服务器随后更新的内容');
    assert.equal(mounted.state.summary, submitted);
    assert.equal(mounted.state.summaryUpdateRecovery?.state, 'superseded_reedit');
    assert.equal(mounted.state.summaryUpdateRecovery?.marker?.payload.summaryMd, submitted);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('does not apply a delayed save response after the account changes', async () => {
  let resolveUpdate!: (detail: Detail) => void;
  vi.mocked(retrospectives.updateRetrospective).mockReturnValue(new Promise((resolve) => { resolveUpdate = resolve; }));
  const mounted = mount();
  try {
    let saveRequest!: Promise<void>;
    act(() => { saveRequest = mounted.state.handleSaveSummary(); });
    await settleUntil(() => vi.mocked(retrospectives.updateRetrospective).mock.calls.length === 1);

    act(() => useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' }));
    await settleUntil(() => mounted.state.summaryUpdateRecovery === null);
    await act(async () => {
      resolveUpdate(detailFixture(81, '旧账号提交后的响应'));
      await saveRequest;
    });

    assert.equal(mounted.state.summary, '尚未保存的结论');
    assert.equal(mounted.state.detail.retrospective.summaryMd, '服务器旧结论');
    assert.ok(dom.window.sessionStorage.getItem(recoveryStorage.retroSummaryUpdateStorageKey(41, 81)));
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('refuses to submit when the browser cannot store the recovery marker', async () => {
  const originalStorage = dom.window.sessionStorage;
  const blockedStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('storage denied'); },
    removeItem: () => {},
  };
  Object.defineProperty(dom.window, 'sessionStorage', { configurable: true, value: blockedStorage });
  vi.mocked(retrospectives.updateRetrospective).mockResolvedValue(detailFixture(81, '更新后的复盘结论'));
  const mounted = mount();
  try {
    await act(async () => { await mounted.state.handleSaveSummary(); });
    assert.equal(vi.mocked(retrospectives.updateRetrospective).mock.calls.length, 0);
    assert.equal(mounted.state.summaryActionError, '恢复记录写入后未能通过校验，本次复盘结论未提交。');
    assert.equal(mounted.state.working, false);
    assert.ok(mounted.addNotification.mock.calls.some(([notice]) => notice.title === '无法安全保存'));
  } finally {
    Object.defineProperty(dom.window, 'sessionStorage', { configurable: true, value: originalStorage });
    await act(async () => mounted.root.unmount());
  }
});
