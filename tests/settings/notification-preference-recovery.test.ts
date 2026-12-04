import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'vitest';
import {
  clearNotificationPreferenceRecovery,
  normalizePendingNotificationPreferenceRecovery,
  persistNotificationPreferenceRecovery,
  readNotificationPreferenceRecovery,
  type NotificationPreferenceRecoveryStorage,
  type PendingNotificationPreferenceRecovery,
} from '../../src/pages/notificationPreferenceRecovery';

class MemoryStorage implements NotificationPreferenceRecoveryStorage {
  values = new Map<string, string>();
  dropWrites = false;
  retainOnRemove = false;

  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { if (!this.dropWrites) this.values.set(key, value); }
  removeItem(key: string) { if (!this.retainOnRemove) this.values.delete(key); }
}

const recovery: PendingNotificationPreferenceRecovery = {
  version: 1,
  actorId: 73,
  requestId: '123e4567-e89b-42d3-a456-426614174000',
  draft: [{ channel: 'email', event_type: 'review', enabled: false, config: null }],
};

test('notification recovery persists a normalized account-scoped draft', () => {
  const storage = new MemoryStorage();
  assert.equal(persistNotificationPreferenceRecovery(recovery, storage), true);
  assert.deepEqual(readNotificationPreferenceRecovery(73, storage), { state: 'valid', recovery });
  assert.deepEqual(readNotificationPreferenceRecovery(74, storage), { state: 'none' });
});

test('notification recovery rejects malformed, mismatched, and unknown data', () => {
  assert.equal(normalizePendingNotificationPreferenceRecovery({ ...recovery, actorId: 74 }, 73), null);
  assert.equal(normalizePendingNotificationPreferenceRecovery({ ...recovery, requestId: 'bad-id' }, 73), null);
  assert.equal(normalizePendingNotificationPreferenceRecovery({ ...recovery, draft: [{ ...recovery.draft[0], enabled: 'false' }] }, 73), null);
  const storage = new MemoryStorage();
  storage.values.set('xmt:notification-preferences-recovery:v1:actor:73', '{');
  assert.deepEqual(readNotificationPreferenceRecovery(73, storage), { state: 'invalid' });
});

test('a silently dropped notification recovery marker prevents its PUT prerequisite', () => {
  const storage = new MemoryStorage();
  storage.dropWrites = true;
  assert.equal(persistNotificationPreferenceRecovery(recovery, storage), false);
  assert.deepEqual(readNotificationPreferenceRecovery(73, storage), { state: 'none' });
});

test('notification recovery clears only the owning request and verifies removal', () => {
  const storage = new MemoryStorage();
  assert.equal(persistNotificationPreferenceRecovery(recovery, storage), true);
  const otherRequest = { ...recovery, requestId: '123e4567-e89b-42d3-a456-426614174001' };
  assert.equal(clearNotificationPreferenceRecovery(otherRequest, storage), false);
  assert.deepEqual(readNotificationPreferenceRecovery(73, storage), { state: 'valid', recovery });
  storage.retainOnRemove = true;
  assert.equal(clearNotificationPreferenceRecovery(recovery, storage), false);
  storage.retainOnRemove = false;
  assert.equal(clearNotificationPreferenceRecovery(recovery, storage), true);
  assert.deepEqual(readNotificationPreferenceRecovery(73, storage), { state: 'none' });
});

test('notification preference hook loads, tracks edits, persists before saving, and blocks writes when persistence fails', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
  const storage = new MemoryStorage();
  const originalFetch = globalThis.fetch;
  const globalKeys = ['window', 'document', 'HTMLElement', 'navigator', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const originalDescriptors = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const { useAuthStore } = await import('../../src/store');
  const originalAuth = useAuthStore.getState();
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  Object.defineProperty(dom.window, 'sessionStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });

  const { useNotificationPreferences } = await import('../../src/pages/notificationSettings/useNotificationPreferences');
  const { createRoot } = await import('react-dom/client');
  const recoveryKey = 'xmt:notification-preferences-recovery:v1:actor:73';
  const notices: Array<{ title: string; message: string; type: string }> = [];
  const addNotification = (notice: { title: string; message: string; type: 'success' | 'error' | 'info' }) => notices.push(notice);
  let hook!: ReturnType<typeof useNotificationPreferences>;
  let putCount = 0;
  let markerPresentBeforePut = false;
  useAuthStore.setState({ user: { id: 73 } as never, token: 'notification-test-token' });
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      putCount += 1;
      markerPresentBeforePut = storage.getItem(recoveryKey) !== null;
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  function Harness() {
    hook = useNotificationPreferences({
      token: 'notification-test-token',
      actorId: 73,
      accountKey: 73,
      addNotification,
    });
    return createElement('output', null, hook.loaded ? 'loaded' : 'loading');
  }
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  let root: ReturnType<typeof createRoot> | null = null;

  try {
    root = createRoot(document.getElementById('root')!);
    act(() => root!.render(createElement(Harness)));
    await settle();
    assert.equal(hook.loaded, true);
    assert.equal(hook.hasUnsavedChanges, false);
    act(() => hook.togglePreference('email', 'review'));
    assert.deepEqual(hook.preferences, [{ channel: 'email', event_type: 'review', enabled: true }]);
    assert.equal(hook.hasUnsavedChanges, true);
    await act(async () => { await hook.save(); });
    assert.equal(putCount, 1);
    assert.equal(markerPresentBeforePut, true, 'a durable recovery receipt exists before the preference PUT');
    assert.equal(storage.getItem(recoveryKey), null, 'a confirmed save clears its recovery receipt');
    assert.equal(hook.hasUnsavedChanges, false);
    assert.equal(notices.at(-1)?.title, '保存成功');

    await act(async () => root!.unmount());
    root = null;
    storage.dropWrites = true;
    root = createRoot(document.getElementById('root')!);
    act(() => root!.render(createElement(Harness)));
    await settle();
    act(() => hook.togglePreference('email', 'review'));
    await act(async () => { await hook.save(); });
    assert.equal(putCount, 1, 'a failed receipt write blocks the remote mutation');
    assert.equal(hook.recovery?.kind, 'blocked');
  } finally {
    if (root) await act(async () => root!.unmount());
    globalThis.fetch = originalFetch;
    useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
    for (const key of globalKeys) {
      const descriptor = originalDescriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
