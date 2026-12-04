import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement, useCallback, useMemo, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { Production } from '../../src/types';
import {
  fingerprintProductionContent,
  readProductionTransitionRecovery,
  writeProductionTransitionRecovery,
  type ProductionTransitionRecovery,
} from '../../src/pages/production/productionTransitionRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useProductionTransitionRecovery }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/production/useProductionTransitionRecovery'),
]);

type Hook = ReturnType<typeof useProductionTransitionRecovery>;
type Notice = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type Props = {
  id: string;
  userId: number;
  getServerRecord: () => Promise<Production>;
};
type MountedState = {
  hook: Hook;
  pending: ProductionTransitionRecovery | null;
  readError: string;
  notices: Notice[];
  fetchCalls: Array<unknown>;
  applied: Production[];
};

function makeRecovery(userId: number, productionId: number, contentFingerprint: string): ProductionTransitionRecovery {
  return {
    version: 1,
    userId,
    productionId,
    operation: 'status-update',
    previousStatus: 'draft',
    targetStatus: 'review',
    contentFingerprint,
    phase: 'uncertain',
  };
}

function production(id: number, status = 'review', content = '核验正文'): Production {
  return {
    id,
    topic_id: 900 + id,
    status,
    content,
    version: 'v1.0',
  } as Production;
}

async function settleUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 30 && !predicate(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  assert.ok(predicate(), 'hook did not reach the expected state');
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: MountedState | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness({ id, userId, getServerRecord }: Props) {
    const authUser = useMemo(() => ({ id: userId }), [userId]);
    const authUserIdRef = useRef(userId);
    authUserIdRef.current = userId;
    const currentProductionIdRef = useRef(id);
    currentProductionIdRef.current = id;
    const pendingStatusTransitionRef = useRef(readProductionTransitionRecovery(id, userId));
    const statusTransitionVerificationLockRef = useRef(false);
    const confirmedRefreshLockRef = useRef(false);
    const [pending, setPending] = useState<ProductionTransitionRecovery | null>(() => readProductionTransitionRecovery(id, userId));
    const [readError, setReadError] = useState('');
    const [recoveryReadInFlight, setRecoveryReadInFlight] = useState(false);
    const [loading, setLoading] = useState(false);
    const [versionRefreshPending, setVersionRefreshPending] = useState(false);
    const [statusRefreshPending, setStatusRefreshPending] = useState(false);
    const [deleteRefreshPending, setDeleteRefreshPending] = useState(false);
    const [deleteModal, setDeleteModal] = useState(false);
    const [notices, setNotices] = useState<Notice[]>([]);
    const [fetchCalls, setFetchCalls] = useState<unknown[]>([]);
    const [applied, setApplied] = useState<Production[]>([]);
    const updatePendingStatusTransition = useCallback((recovery: ProductionTransitionRecovery | null) => {
      writeProductionTransitionRecovery(id, userId, recovery);
      pendingStatusTransitionRef.current = recovery;
      setPending(recovery);
    }, [id, userId]);
    const fetchData = useCallback(async (options?: { notifyOnFailure?: boolean; recovery?: boolean }) => {
      setFetchCalls((calls) => [...calls, options]);
      return 'success' as const;
    }, []);
    const loadApi = useCallback(async () => ({ getProductionByIdForRecovery: getServerRecord }), [getServerRecord]);
    const addNotification = useCallback((notice: Notice) => setNotices((all) => [...all, notice]), []);
    const navigate = useCallback(() => {}, []);
    const applyProductionSnapshot = useCallback(async (record: Production) => {
      setApplied((all) => [...all, record]);
    }, []);
    const hook = useProductionTransitionRecovery({
      id,
      authUser,
      authUserIdRef,
      currentProductionIdRef,
      pendingStatusTransitionRef,
      statusTransitionVerificationLockRef,
      confirmedRefreshLockRef,
      setPendingStatusTransition: setPending,
      updatePendingStatusTransition,
      setStatusTransitionReadError: setReadError,
      setRecoveryReadInFlight,
      setLoading,
      setConfirmedVersionRefreshPending: setVersionRefreshPending,
      setConfirmedStatusRefreshPending: setStatusRefreshPending,
      setConfirmedDeleteRefreshPending: setDeleteRefreshPending,
      setShowDeleteModal: setDeleteModal,
      addNotification,
      applyProductionSnapshot,
      fetchData,
      loadProductionApi: loadApi,
      navigate,
    });
    current = { hook, pending, readError, notices, fetchCalls, applied };
    void recoveryReadInFlight;
    void loading;
    void versionRefreshPending;
    void statusRefreshPending;
    void deleteRefreshPending;
    void deleteModal;
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() {
      assert(current);
      return current;
    },
  };
}

test('a confirmed status is read once, clears the marker, and never repeats a write', async () => {
  window.sessionStorage.clear();
  const content = '核验正文';
  const fingerprint = await fingerprintProductionContent(content);
  const marker = makeRecovery(21, 410, fingerprint);
  writeProductionTransitionRecovery('410', 21, marker);
  let readCount = 0;
  let resolveRead!: (record: Production) => void;
  const mounted = mount({ id: '410', userId: 21, getServerRecord: () => {
    readCount += 1;
    return new Promise((resolve) => { resolveRead = resolve; });
  } });
  try {
    await settleUntil(() => readCount === 1);
    await act(async () => { await mounted.state.hook.verifyPendingStatusTransition(); });
    assert.equal(readCount, 1, 'duplicate verification is blocked while the read is in flight');
    await act(async () => { resolveRead(production(410, 'review', content)); });
    await settleUntil(() => mounted.state.fetchCalls.length === 1);
    assert.deepEqual(mounted.state.fetchCalls, [{ notifyOnFailure: false, recovery: true }]);
    assert.equal(mounted.state.pending, null);
    assert.equal(readProductionTransitionRecovery('410', 21), null);
    assert.equal(mounted.state.applied.length, 1);
    assert.equal(mounted.state.notices.some((notice) => notice.title === '服务器已完成状态更新'), true);
    assert.equal(readCount, 1, 'verification only performed a GET');
  } finally {
    await act(async () => mounted.root.unmount());
    window.sessionStorage.clear();
  }
});

test('a late read from the previous account and production cannot update the new page', async () => {
  window.sessionStorage.clear();
  const fingerprint = await fingerprintProductionContent('核验正文');
  const marker = makeRecovery(21, 410, fingerprint);
  writeProductionTransitionRecovery('410', 21, marker);
  let resolveRead!: (record: Production) => void;
  let readCount = 0;
  const getServerRecord = () => {
    readCount += 1;
    return new Promise<Production>((resolve) => { resolveRead = resolve; });
  };
  const mounted = mount({ id: '410', userId: 21, getServerRecord });
  try {
    await settleUntil(() => readCount === 1);
    mounted.rerender({ id: '411', userId: 22, getServerRecord });
    await act(async () => { resolveRead(production(410)); });
    await settleUntil(() => mounted.state.pending === null);
    assert.equal(mounted.state.applied.length, 0);
    assert.equal(mounted.state.notices.length, 0);
    assert.equal(mounted.state.fetchCalls.length, 0);
    assert.notEqual(readProductionTransitionRecovery('410', 21), null, 'the old account marker remains available');
    assert.equal(readProductionTransitionRecovery('411', 22), null);
    assert.equal(readCount, 1);
  } finally {
    await act(async () => mounted.root.unmount());
    window.sessionStorage.clear();
  }
});

test('leaving and returning to the same production invalidates the earlier read generation', async () => {
  window.sessionStorage.clear();
  const content = '核验正文';
  const fingerprint = await fingerprintProductionContent(content);
  const marker = makeRecovery(21, 410, fingerprint);
  writeProductionTransitionRecovery('410', 21, marker);
  const pendingReads: Array<(record: Production) => void> = [];
  let readCount = 0;
  const getServerRecord = () => {
    readCount += 1;
    return new Promise<Production>((resolve) => pendingReads.push(resolve));
  };
  const mounted = mount({ id: '410', userId: 21, getServerRecord });
  try {
    await settleUntil(() => readCount === 1);
    mounted.rerender({ id: '411', userId: 21, getServerRecord });
    mounted.rerender({ id: '410', userId: 21, getServerRecord });
    await act(async () => { pendingReads[0](production(410, 'review', content)); });
    await settleUntil(() => readCount === 2);
    assert.equal(mounted.state.applied.length, 0, 'the response from the first visit was discarded');
    await act(async () => { pendingReads[1](production(410, 'review', content)); });
    await settleUntil(() => mounted.state.fetchCalls.length === 1);
    assert.equal(mounted.state.applied.length, 1, 'the current visit applies its own read');
    assert.equal(readCount, 2);
  } finally {
    await act(async () => mounted.root.unmount());
    window.sessionStorage.clear();
  }
});

test('a failed read leaves an uncertain marker and issues no mutation', async () => {
  window.sessionStorage.clear();
  const fingerprint = await fingerprintProductionContent('核验正文');
  const marker = makeRecovery(21, 410, fingerprint);
  writeProductionTransitionRecovery('410', 21, marker);
  const mounted = mount({ id: '410', userId: 21, getServerRecord: async () => { throw new Error('read unavailable'); } });
  try {
    await settleUntil(() => mounted.state.readError.includes('read unavailable'));
    assert.equal(readProductionTransitionRecovery('410', 21)?.phase, 'uncertain');
    assert.equal(mounted.state.pending?.phase, 'uncertain');
    assert.equal(mounted.state.applied.length, 0);
    assert.equal(mounted.state.fetchCalls.length, 0);
    assert.equal(mounted.state.notices.some((notice) => notice.title === '状态仍待核实'), true);
  } finally {
    await act(async () => mounted.root.unmount());
    window.sessionStorage.clear();
  }
});

afterAll(() => dom.window.close());
