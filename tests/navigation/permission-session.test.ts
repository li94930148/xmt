import assert from 'node:assert/strict';
import { afterAll, describe, it } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from '../../src/types';
import { canAccessNavigationItem, canAccessNavigationSection, navigationSections } from '../../src/config/navigation';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { usePermission }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/hooks/usePermission.js'),
  import('../../src/store/index.js'),
]);

type PermissionState = ReturnType<typeof usePermission>;
const authUser: User = {
  id: 91,
  username: 'permission-check',
  email: '',
  role: 'member',
  name: '权限验收成员',
  enabled: true,
  force_change_password: false,
  created_at: '',
  updated_at: '',
};

afterAll(() => dom.window.close());

describe('session permissions and navigation visibility', () => {
  it('shows permission-based navigation and synchronizes refresh, failure, reconnect, and admin permissions across hooks', async () => {
    const systemSection = navigationSections.find((section) => section.id === 'system-management');
    assert.ok(systemSection);
    const usersItem = systemSection.items.find((item) => item.id === 'users');
    const productionItem = navigationSections.flatMap((section) => section.items).find((item) => item.id === 'production');
    const feedbackItem = systemSection.items.find((item) => item.id === 'anonymous-feedback');
    assert.ok(usersItem);
    assert.ok(productionItem);
    assert.ok(feedbackItem);

    const memberPermissions = ['user:view'];
    const helpers = {
      hasAnyPermission: (codes: string[]) => codes.some((code) => memberPermissions.includes(code)),
      hasAllPermissions: (codes: string[]) => codes.every((code) => memberPermissions.includes(code)),
    };
    assert.equal(canAccessNavigationSection(systemSection, 'member'), true);
    assert.equal(canAccessNavigationItem(usersItem, helpers, 'member'), true);
    assert.equal(canAccessNavigationItem(productionItem, helpers, 'member'), false, 'production navigation requires view permission');
    memberPermissions.push('production:view');
    assert.equal(canAccessNavigationItem(productionItem, helpers, 'member'), true);
    assert.equal(canAccessNavigationItem(feedbackItem, helpers, 'member'), false, 'admin-only navigation stays hidden from permissioned members');

    let calls = 0;
    let responseMode: 'failure' | 'success' = 'failure';
    let responsePermissions: string[] = ['user:view'];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls += 1;
      if (responseMode === 'failure') return { ok: false, status: 503, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ success: true, data: responsePermissions }) } as Response;
    }) as typeof fetch;

    const root = createRoot(document.getElementById('root')!);
    let first: PermissionState | null = null;
    let second: PermissionState | null = null;
    function Probe({ capture }: { capture: (state: PermissionState) => void }) {
      capture(usePermission());
      return null;
    }
    const render = () => createElement(Fragment, null,
      createElement(Probe, { capture: (state) => { first = state; } }),
      createElement(Probe, { capture: (state) => { second = state; } }),
    );

    try {
      useAuthStore.setState({ user: authUser, token: 'member-token' });
      await act(async () => root.render(render()));
      await waitFor(() => first?.error === true && second?.error === true);
      assert.equal(calls, 1, 'multiple mounted hooks share the same first permission request');
      assert.equal(first?.hasPermission('user:view'), false, 'a read failure fails closed without being reported as an authorization grant');

      responseMode = 'success';
      await act(async () => { await first?.refreshPermissions(); });
      assert.equal(first?.error, false);
      assert.equal(first?.hasPermission('user:view'), true);
      assert.equal(second?.hasPermission('user:view'), true, 'one refresh updates all mounted permission consumers');

      responsePermissions = [];
      await act(async () => { window.dispatchEvent(new dom.window.Event('online')); });
      await waitFor(() => first?.hasPermission('user:view') === false && calls === 3);
      assert.equal(first?.error, false, 'a successful response with an empty set means no permission, not a load failure');

      const adminUser = { ...authUser, id: 92, role: 'admin' as const };
      await act(async () => useAuthStore.setState({ user: adminUser, token: 'admin-token' }));
      await waitFor(() => first?.error === false && calls === 4);
      assert.equal(first?.hasPermission('system:role'), false, 'administrator UI follows the effective database permission list');
    } finally {
      await act(async () => root.unmount());
      useAuthStore.setState({ user: null, token: null, isLoggedIn: false });
      globalThis.fetch = originalFetch;
    }
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 2_000) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('permission state did not settle before timeout');
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
