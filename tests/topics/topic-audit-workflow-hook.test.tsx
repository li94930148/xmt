import assert from 'node:assert/strict';
import { test } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { Topic } from '../../src/types';
import {
  persistTopicAuditRecovery,
  type PendingTopicAuditWrite,
  type TopicAuditRecoveryStorage,
} from '../../src/pages/topicAuditRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });

class MemoryStorage implements TopicAuditRecoveryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const storage = new MemoryStorage();
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
Object.defineProperty(dom.window, 'sessionStorage', { configurable: true, value: storage });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
Object.defineProperty(dom.window, 'localStorage', { configurable: true, value: storage });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

const [{ createRoot }, { default: useTopicAuditWorkflow }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/topicDetail/useTopicAuditWorkflow'),
  import('../../src/store'),
]);

const pending: PendingTopicAuditWrite = {
  kind: 'write', version: 1, requestId: 'audit-scope-switch-1', userId: 93, topicId: 934,
  beforeStatus: 'pending', beforeAssigneeId: 0, baselineHistoryId: 12,
  target: 'approved', comment: '通过', assigneeId: 96, createdAt: Date.now(),
};

const topic: Topic = {
  id: pending.topicId,
  title: '恢复审核账号隔离',
  description: '',
  status: 'pending',
  platform: '抖音',
  deadline: '2026-11-30',
  creator_id: pending.userId,
  assignee_id: pending.beforeAssigneeId,
  created_at: '2026-11-29 09:00:00',
  updated_at: '2026-11-29 09:00:00',
  history: [{ id: pending.baselineHistoryId, topic_id: pending.topicId, action: 'created', comment: '', operator_id: pending.userId }],
};

const originalFetch = globalThis.fetch;

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

test('stale audit readback failure from a previous account cannot pollute the new account state', async () => {
  persistTopicAuditRecovery(storage, pending);
  useAuthStore.setState({ user: { id: 93 } as never, token: 'actor-93' });

  let rejectRead!: (error: Error) => void;
  let readCount = 0;
  globalThis.fetch = (() => {
    readCount += 1;
    return new Promise<Response>((_resolve, reject) => { rejectRead = reject; });
  }) as typeof fetch;

  document.body.innerHTML = '<div id="root"></div>';
  let current: ReturnType<typeof useTopicAuditWorkflow> | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness() {
    const currentUserId = useAuthStore((state) => state.user?.id);
    const [currentTopic, setCurrentTopic] = useState<Topic | null>(topic);
    const currentTopicIdRef = useRef('934');
    const topicSaveRecoveryModeRef = useRef<'none' | 'unknown' | 'retryable' | 'conflict' | 'invalid'>('none');
    const [, setTopicSaveRecoveryNotice] = useState('');
    current = useTopicAuditWorkflow({
      id: '934', currentUserId, currentTopicIdRef, topicAuditRecoveryScope: `${currentUserId ?? 0}:934`,
      topic: currentTopic, canAudit: true, topicSaveRecoveryModeRef, setTopicSaveRecoveryNotice, setTopic: setCurrentTopic,
    });
    return createElement('output', null, current.auditVerificationNotice);
  }

  try {
    act(() => root.render(createElement(Harness)));
    for (let attempt = 0; attempt < 10 && readCount === 0; attempt += 1) await settle();
    assert.equal(readCount, 1, 'the pending audit marker starts one read-only lookup');
    assert.equal(current?.pendingTopicAuditRecovery?.userId, 93);

    act(() => useAuthStore.setState({ user: { id: 94 } as never, token: 'actor-94' }));
    await settle();
    assert.equal(current?.pendingTopicAuditRecovery, null, 'the new account does not inherit the previous account marker');
    assert.equal(current?.hasPendingAuditRecovery, false);

    rejectRead(new Error('actor 93 readback failed'));
    await settle();
    assert.equal(current?.auditVerificationNotice.includes('actor 93 readback failed'), false);
    assert.equal(current?.auditNeedsVerification, false);
    assert.equal(current?.verifyingAudit, false);
    assert.equal(readCount, 1, 'the old result cannot trigger a lookup or write under the new account');
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    useAuthStore.setState({ user: null, token: null });
    dom.window.close();
  }
});
