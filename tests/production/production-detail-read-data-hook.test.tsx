import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { VersionSupersededPayload } from '../../src/collaboration/core/events';
import type { Production, Topic } from '../../src/types';
import type { HistoryVersion } from '../../src/pages/production/productionDetailVersions';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useProductionDetailReadData }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/production/useProductionDetailReadData'),
  import('../../src/store'),
]);

type ReadData = ReturnType<typeof useProductionDetailReadData>;
type Modules = {
  workflow: {
    getProductionById: ReturnType<typeof vi.fn>;
    getProductionByIdForRecovery: ReturnType<typeof vi.fn>;
    getProductionHistory: ReturnType<typeof vi.fn>;
  };
  topics: { getTopic: ReturnType<typeof vi.fn> };
  setDocument: ReturnType<typeof vi.fn>;
  notifications: Array<{ title: string; message: string; type: string }>;
};
type HarnessState = {
  readData: ReadData;
  production: Production | null;
  topic: Topic | null;
  history: HistoryVersion[];
  historyLoadError: boolean;
  linkedHistory: HistoryVersion | null;
  loading: boolean;
  recoveryReadInFlight: boolean;
  detailLoadError: string;
  selectedVersionId: string;
};
type Props = { userId: number; productionId: string; requestedVersion?: string };

let root: ReturnType<typeof createRoot> | null = null;
let current: HarnessState | null = null;
const originalAuth = useAuthStore.getState();

function makeProduction(id: number, topicTitle = '当前稿') {
  return {
    id,
    topic_id: 910,
    topic_title: topicTitle,
    version: 'v2.0',
    content: `正文 ${topicTitle}`,
    status: 'draft',
    created_at: '2026-11-20 10:00:00',
    updated_at: '2026-11-21 10:00:00',
  } as Production;
}

function makeHistory(id: number, version: string) {
  return {
    id,
    production_id: 410,
    version,
    change_type: 'minor',
    content: `历史 ${version}`,
    content_markdown: `历史 ${version}`,
    status: 'review',
    operator_name: '编辑 A',
    created_at: '2026-11-19 10:00:00',
  } as HistoryVersion;
}

function makeModules(): Modules {
  return {
    workflow: {
      getProductionById: vi.fn(),
      getProductionByIdForRecovery: vi.fn(),
      getProductionHistory: vi.fn(),
    },
    topics: { getTopic: vi.fn() },
    setDocument: vi.fn(async (_production: unknown, isCurrent?: () => boolean) => isCurrent?.() ?? true),
    notifications: [],
  };
}

function mount(props: Props, modules: Modules) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness({ userId, productionId, requestedVersion = '' }: Props) {
    const authUserIdRef = useRef<number | undefined>(userId);
    authUserIdRef.current = userId;
    const currentProductionIdRef = useRef<string | undefined>(productionId);
    currentProductionIdRef.current = productionId;
    const statusTransitionVerificationLockRef = useRef(false);
    const persistedContentRef = useRef('');
    const latestEditContentRef = useRef('');
    const confirmedRefreshLockRef = useRef(false);
    const [production, setProduction] = useState<Production | null>(null);
    const [topic, setTopic] = useState<Topic | null>(null);
    const [history, setHistory] = useState<HistoryVersion[]>([]);
    const [linkedHistoryVersion, setLinkedHistoryVersion] = useState<HistoryVersion | null>(null);
    const [, setHistoryPage] = useState(1);
    const [, setHistoryTotal] = useState(0);
    const [, setHistoryLoading] = useState(false);
    const [historyLoadError, setHistoryLoadError] = useState(false);
    const [loading, setLoading] = useState(true);
    const [detailLoadError, setDetailLoadError] = useState('');
    const [recoveryReadInFlight, setRecoveryReadInFlight] = useState(false);
    const [, setEditData] = useState({ content: '', status: 'draft' });
    const [selectedVersionId, setSelectedVersionId] = useState('current');
    const [, setSuperseded] = useState<VersionSupersededPayload | null>(null);
    const [, setConfirmedVersionRefreshPending] = useState(false);
    const [, setConfirmedReviewRefreshPending] = useState(false);
    const [, setConfirmedStatusRefreshPending] = useState(false);
    const [, setConfirmedDeleteRefreshPending] = useState(false);
    const readData = useProductionDetailReadData({
      id: productionId,
      requestedVersion,
      authUserIdRef,
      currentProductionIdRef,
      statusTransitionVerificationLockRef,
      persistedContentRef,
      latestEditContentRef,
      confirmedRefreshLockRef,
      loadProductionApi: async () => modules.workflow as unknown as typeof import('../../src/api/workflow'),
      loadTopicApi: async () => modules.topics as unknown as typeof import('../../src/api/topics'),
      setProductionContentDocument: modules.setDocument as unknown as (
        productionRecord: Pick<Production, 'id' | 'topic_title'>,
        isCurrentScope?: () => boolean,
      ) => Promise<boolean>,
      addNotification: (notification) => modules.notifications.push(notification),
      setters: {
        setProduction,
        setTopic,
        setHistory,
        setLinkedHistoryVersion,
        setHistoryPage,
        setHistoryTotal,
        setHistoryLoading,
        setHistoryLoadError,
        setLoading,
        setDetailLoadError,
        setRecoveryReadInFlight,
        setEditData,
        setSelectedVersionId,
        setSuperseded,
        setConfirmedVersionRefreshPending,
        setConfirmedReviewRefreshPending,
        setConfirmedStatusRefreshPending,
        setConfirmedDeleteRefreshPending,
      },
    });
    current = { readData, production, topic, history, historyLoadError, linkedHistoryVersion, loading, recoveryReadInFlight, detailLoadError, selectedVersionId };
    return createElement('output');
  }
  act(() => root?.render(createElement(Harness, props)));
  assert(current);
  return {
    root,
    rerender(next: Props) { act(() => root?.render(createElement(Harness, next))); },
    get state() { assert(current); return current; },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  vi.restoreAllMocks();
});

afterAll(() => dom.window.close());

test('rejects malformed production links before issuing any detail requests', async () => {
  useAuthStore.setState({ user: { id: 71 } as never, token: 'actor-71' });
  for (const productionId of ['new', 'undefined', '12abc', '0', '9007199254740992']) {
    const modules = makeModules();
    const mounted = mount({ userId: 71, productionId }, modules);
    let outcome: string | undefined;
    await act(async () => { outcome = await mounted.state.readData.fetchData(); });
    assert.equal(outcome, 'failed');
    assert.match(mounted.state.detailLoadError, /创作链接中的编号无效/);
    assert.equal(modules.workflow.getProductionById.mock.calls.length, 0);
    assert.equal(modules.workflow.getProductionHistory.mock.calls.length, 0);
    assert.equal(modules.topics.getTopic.mock.calls.length, 0);
    await act(async () => mounted.root.unmount());
    root = null;
  }
});

test('loads the production, related topic, and exact linked version through read-only API methods', async () => {
  useAuthStore.setState({ user: { id: 71 } as never, token: 'actor-71' });
  const modules = makeModules();
  const production = makeProduction(410);
  const topic = { id: 910, title: '关联选题' } as Topic;
  const history = makeHistory(99, 'v1.3');
  modules.workflow.getProductionById.mockResolvedValue(production);
  modules.workflow.getProductionHistory.mockImplementation(async (_id: number, _page: number, _limit: number, _includeContent: boolean, version?: string) => ({
    data: version ? [history] : [],
    total: version ? 1 : 0,
    page: version ? 1 : 1,
    limit: 1,
  }));
  modules.topics.getTopic.mockResolvedValue(topic);
  const mounted = mount({ userId: 71, productionId: '410', requestedVersion: 'v1.3' }, modules);

  let outcome: string | undefined;
  await act(async () => { outcome = await mounted.state.readData.fetchData(); });

  assert.equal(outcome, 'success');
  assert.equal(mounted.state.production?.id, 410);
  assert.equal(mounted.state.topic?.id, 910);
  assert.deepEqual(mounted.state.history, []);
  assert.equal(mounted.state.linkedHistoryVersion?.version, 'v1.3');
  assert.equal(mounted.state.selectedVersionId, 'history-99');
  assert.equal(mounted.state.loading, false);
  assert.equal(modules.workflow.getProductionById.mock.calls.length, 1);
  assert.equal(modules.workflow.getProductionByIdForRecovery.mock.calls.length, 0);
  assert.equal(modules.workflow.getProductionHistory.mock.calls.length, 2);
  assert.equal(modules.topics.getTopic.mock.calls[0]?.[0], 910);
  assert.equal(modules.setDocument.mock.calls.length, 1);
  assert.deepEqual(modules.notifications, []);
});

test('keeps a production detail readable when its optional topic association is invalid', async () => {
  useAuthStore.setState({ user: { id: 74 } as never, token: 'actor-74' });
  const modules = makeModules();
  const production = { ...makeProduction(411), topic_id: null } as unknown as Production;
  modules.workflow.getProductionById.mockResolvedValue(production);
  modules.workflow.getProductionHistory.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  const mounted = mount({ userId: 74, productionId: '411' }, modules);

  let outcome: string | undefined;
  await act(async () => { outcome = await mounted.state.readData.fetchData(); });

  assert.equal(outcome, 'success');
  assert.equal(mounted.state.production?.id, 411);
  assert.equal(mounted.state.topic, null);
  assert.equal(mounted.state.detailLoadError, '');
  assert.equal(modules.topics.getTopic.mock.calls.length, 0, 'do not request /topics/null');
  assert.deepEqual(modules.notifications, [{
    title: '关联选题编号无效',
    message: '创作记录已读取，但没有有效的关联选题编号。请检查该记录的选题关联后再执行后续流转。',
    type: 'warning',
  }]);
});

test('skips a non-positive linked topic id that the topic API rejects as an invalid request', async () => {
  useAuthStore.setState({ user: { id: 76 } as never, token: 'actor-76' });
  const modules = makeModules();
  const production = { ...makeProduction(413), topic_id: -1 } as unknown as Production;
  modules.workflow.getProductionById.mockResolvedValue(production);
  modules.workflow.getProductionHistory.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  const mounted = mount({ userId: 76, productionId: '413' }, modules);

  let outcome: string | undefined;
  await act(async () => { outcome = await mounted.state.readData.fetchData(); });

  assert.equal(outcome, 'success');
  assert.equal(mounted.state.production?.id, 413);
  assert.equal(mounted.state.topic, null);
  assert.equal(mounted.state.detailLoadError, '');
  assert.equal(modules.topics.getTopic.mock.calls.length, 0, 'do not request /topics/-1');
  assert.equal(modules.notifications[0]?.title, '关联选题编号无效');
  assert.equal(modules.workflow.getProductionHistory.mock.calls.length, 1);
});

test('keeps a production detail readable when the linked topic lookup fails', async () => {
  useAuthStore.setState({ user: { id: 75 } as never, token: 'actor-75' });
  const modules = makeModules();
  const production = makeProduction(412);
  modules.workflow.getProductionById.mockResolvedValue(production);
  modules.workflow.getProductionHistory.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  modules.topics.getTopic.mockRejectedValue(new Error('请求参数不合法'));
  const mounted = mount({ userId: 75, productionId: '412' }, modules);

  let outcome: string | undefined;
  await act(async () => { outcome = await mounted.state.readData.fetchData(); });

  assert.equal(outcome, 'success');
  assert.equal(mounted.state.production?.id, 412);
  assert.equal(mounted.state.topic, null);
  assert.equal(mounted.state.detailLoadError, '');
  assert.equal(modules.topics.getTopic.mock.calls[0]?.[0], 910);
  assert.equal(modules.notifications.length, 1);
  assert.equal(modules.notifications[0]?.title, '关联选题暂不可用');
  assert.equal(modules.notifications[0]?.type, 'warning');
});

test('keeps the current production readable when history fails and clears the warning after a successful read', async () => {
  useAuthStore.setState({ user: { id: 77 } as never, token: 'actor-77' });
  const modules = makeModules();
  modules.workflow.getProductionById.mockResolvedValue(makeProduction(414));
  modules.topics.getTopic.mockResolvedValue({ id: 910, title: '关联选题' } as Topic);
  modules.workflow.getProductionHistory.mockRejectedValueOnce(new Error('请求参数不合法'))
    .mockResolvedValueOnce({ data: [makeHistory(100, 'v1.0')], total: 1, page: 1, limit: 20 });
  const mounted = mount({ userId: 77, productionId: '414' }, modules);

  await act(async () => { assert.equal(await mounted.state.readData.fetchData(), 'success'); });
  assert.equal(mounted.state.production?.id, 414);
  assert.equal(mounted.state.detailLoadError, '');
  assert.equal(mounted.state.historyLoadError, true);
  assert.deepEqual(mounted.state.history, []);

  await act(async () => { assert.equal(await mounted.state.readData.fetchData(), 'success'); });
  assert.equal(mounted.state.historyLoadError, false);
  assert.equal(mounted.state.history[0]?.id, 100);
});

test('A to B to A account switches invalidate an old detail read and its recovery finalizer', async () => {
  useAuthStore.setState({ user: { id: 72 } as never, token: 'actor-72' });
  const modules = makeModules();
  const oldProduction = deferred<Production>();
  const currentProduction = deferred<Production>();
  modules.workflow.getProductionById.mockReturnValue(oldProduction.promise);
  modules.workflow.getProductionByIdForRecovery.mockReturnValue(currentProduction.promise);
  modules.workflow.getProductionHistory.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  modules.topics.getTopic.mockResolvedValue({ id: 910, title: '当前选题' } as Topic);
  const mounted = mount({ userId: 72, productionId: '410' }, modules);

  let oldOutcome: string | undefined;
  let currentOutcome: string | undefined;
  let oldRead!: Promise<string>;
  await act(async () => { oldRead = mounted.state.readData.fetchData().then((value) => { oldOutcome = value; return value; }); });

  await act(async () => {
    useAuthStore.setState({ user: { id: 73 } as never, token: 'actor-73' });
    mounted.rerender({ userId: 73, productionId: '410' });
    useAuthStore.setState({ user: { id: 72 } as never, token: 'actor-72-again' });
    mounted.rerender({ userId: 72, productionId: '410' });
  });
  let currentRead!: Promise<string>;
  await act(async () => { currentRead = mounted.state.readData.fetchData({ recovery: true }).then((value) => { currentOutcome = value; return value; }); });
  assert.equal(mounted.state.recoveryReadInFlight, true);

  await act(async () => { oldProduction.resolve(makeProduction(410, '旧账号响应')); });
  await oldRead;
  assert.equal(oldOutcome, 'stale');
  assert.equal(mounted.state.recoveryReadInFlight, true, 'the old request cannot clear the active recovery read indicator');

  await act(async () => { currentProduction.resolve(makeProduction(410, '当前账号响应')); });
  await currentRead;

  assert.equal(currentOutcome, 'success');
  assert.equal(mounted.state.production?.topic_title, '当前账号响应');
  assert.equal(mounted.state.recoveryReadInFlight, false);
  assert.equal(modules.setDocument.mock.calls.length, 1);
});
