import assert from 'node:assert/strict';
import { afterAll, beforeEach, test, vi } from 'vitest';
import { act, createElement, useCallback, useState } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api/retrospectives', () => ({
  getRetrospectiveDetail: vi.fn(),
  getRetroDailyRisks: vi.fn(),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { getRetrospectiveDetail, getRetroDailyRisks }, { useRetrospectiveDetailData }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api/retrospectives'),
  import('../../src/pages/retrospectiveDetail/useRetrospectiveDetailData'),
]);

type Detail = import('../../src/api/retrospectives').RetrospectiveDetail;
type HookState = ReturnType<typeof useRetrospectiveDetailData> & { appliedSummaryId: number | null };
type Props = { retroId: number; onInvalidId: () => void };

function detailFixture(id: number): Detail {
  return {
    retrospective: { id, summaryMd: `复盘${id}` },
    snapshots: [],
    actions: [],
    template: null,
    permissions: { canEdit: false, canPublish: false, canArchive: false, canManageActions: false },
  } as Detail;
}

function riskFixture(id: number) {
  return {
    itemId: id,
    reportId: id,
    reportDate: '2026-11-30',
    userId: id,
    userName: `成员${id}`,
    sectionKey: 'risk',
    contentMd: `风险${id}`,
    riskLevel: 'medium',
    reportStatus: 'submitted',
  };
}

async function settleUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 25 && !predicate(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  assert.ok(predicate(), 'hook did not reach the expected state');
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: HookState | null = null;
  const root = createRoot(document.getElementById('root')!);

  function Harness({ retroId, onInvalidId }: Props) {
    const [appliedSummaryId, setAppliedSummaryId] = useState<number | null>(null);
    const onDetailLoaded = useCallback((detail: Detail) => setAppliedSummaryId(detail.retrospective.id), []);
    const hook = useRetrospectiveDetailData({ retroId, onInvalidId, onDetailLoaded });
    current = { ...hook, appliedSummaryId };
    return createElement('output', null, current.detail?.retrospective.id ?? '');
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
  document.body.innerHTML = '<div id="root"></div>';
});

afterAll(() => dom.window.close());

test('loads detail and daily risks independently and applies the summary baseline', async () => {
  vi.mocked(getRetrospectiveDetail).mockResolvedValue(detailFixture(81));
  vi.mocked(getRetroDailyRisks).mockResolvedValue({ risks: [riskFixture(81)] });
  const onInvalidId = vi.fn();
  const mounted = mount({ retroId: 81, onInvalidId });
  try {
    await settleUntil(() => !mounted.state.loading && !mounted.state.loadingRisks);
    assert.equal(mounted.state.detail?.retrospective.id, 81);
    assert.equal(mounted.state.appliedSummaryId, 81);
    assert.deepEqual(mounted.state.dailyRisks.map((risk) => risk.itemId), [81]);
    assert.equal(mounted.state.detailError, null);
    assert.equal(mounted.state.dailyRisksError, null);
    assert.equal(onInvalidId.mock.calls.length, 0);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('discards late detail and risk responses after switching retrospectives', async () => {
  const pendingDetails: Array<{ id: number; resolve: (detail: Detail) => void }> = [];
  const pendingRisks: Array<{ id: number; resolve: (result: { risks: ReturnType<typeof riskFixture>[] }) => void }> = [];
  vi.mocked(getRetrospectiveDetail).mockImplementation((id) => new Promise((resolve) => pendingDetails.push({ id, resolve })));
  vi.mocked(getRetroDailyRisks).mockImplementation((id) => new Promise((resolve) => pendingRisks.push({ id, resolve })));
  const onInvalidId = vi.fn();
  const mounted = mount({ retroId: 82, onInvalidId });
  try {
    await settleUntil(() => pendingDetails.length === 1 && pendingRisks.length === 1);
    mounted.render({ retroId: 83, onInvalidId });
    await settleUntil(() => pendingDetails.length === 2 && pendingRisks.length === 2);

    await act(async () => {
      pendingDetails.find((entry) => entry.id === 83)!.resolve(detailFixture(83));
      pendingRisks.find((entry) => entry.id === 83)!.resolve({ risks: [riskFixture(83)] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settleUntil(() => mounted.state.detail?.retrospective.id === 83 && !mounted.state.loadingRisks);
    assert.equal(mounted.state.appliedSummaryId, 83);

    await act(async () => {
      pendingDetails.find((entry) => entry.id === 82)!.resolve(detailFixture(82));
      pendingRisks.find((entry) => entry.id === 82)!.resolve({ risks: [riskFixture(82)] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(mounted.state.detail?.retrospective.id, 83);
    assert.equal(mounted.state.appliedSummaryId, 83);
    assert.deepEqual(mounted.state.dailyRisks.map((risk) => risk.itemId), [83]);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('keeps detail and daily-risk errors separate and supports explicit detail retry', async () => {
  vi.mocked(getRetrospectiveDetail)
    .mockRejectedValueOnce(new Error('temporary detail failure'))
    .mockResolvedValueOnce(detailFixture(84));
  vi.mocked(getRetroDailyRisks).mockRejectedValueOnce(new Error('temporary risk failure'));
  const mounted = mount({ retroId: 84, onInvalidId: vi.fn() });
  try {
    await settleUntil(() => !mounted.state.loading && !mounted.state.loadingRisks);
    assert.ok(mounted.state.detailError);
    assert.ok(mounted.state.dailyRisksError);
    let retry!: Promise<void>;
    act(() => { retry = mounted.state.loadDetail(); });
    await act(async () => { await retry; });
    assert.equal(mounted.state.detail?.retrospective.id, 84);
    assert.equal(mounted.state.detailError, null);
    assert.equal(mounted.state.loading, false);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('redirects invalid retrospective ids without making data requests', async () => {
  const onInvalidId = vi.fn();
  const mounted = mount({ retroId: Number.NaN, onInvalidId });
  try {
    await settleUntil(() => onInvalidId.mock.calls.length === 1);
    assert.equal(vi.mocked(getRetrospectiveDetail).mock.calls.length, 0);
    assert.equal(vi.mocked(getRetroDailyRisks).mock.calls.length, 0);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});
