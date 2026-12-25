import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { act, useState } from 'react';
import { JSDOM } from 'jsdom';

const permission = vi.hoisted(() => ({ loading: false, error: false, allowed: true }));
vi.mock('../../src/hooks/usePermission', () => ({
  usePermission: () => ({
    loading: permission.loading, error: permission.error, refreshPermissions: vi.fn(),
    hasPermission: () => permission.allowed,
    hasAnyPermission: () => permission.allowed, hasAllPermissions: () => permission.allowed,
  }),
}));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const [{ createRoot }, { MemoryRouter, Routes, Route }, { default: RoleGuard }, { useAuthStore }] = await Promise.all([
  import('react-dom/client'), import('react-router-dom'), import('../../src/components/RoleGuard'), import('../../src/store'),
]);

let root: ReturnType<typeof createRoot> | null = null;
function DraftPage() {
  const [count, setCount] = useState(0);
  return <button id="draft" onClick={() => setCount(count + 1)}>草稿 {count}</button>;
}
function render() {
  root ??= createRoot(document.getElementById('root')!);
  act(() => root!.render(<MemoryRouter><Routes>
    <Route element={<RoleGuard permissions={['production:view']} preserveDuringRefresh />}>
      <Route path="/" element={<DraftPage />} />
    </Route>
  </Routes></MemoryRouter>));
}
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  Object.assign(permission, { loading: false, error: false, allowed: true });
});
afterAll(() => dom.window.close());

test('同一会话复核时隐藏并保留页面，确认撤权后卸载', () => {
  useAuthStore.setState({ user: { id: 1 } as never, token: 'test-a' });
  render();
  act(() => document.getElementById('draft')!.click());
  expect(document.getElementById('draft')?.textContent).toContain('1');
  permission.loading = true;
  render();
  expect(document.getElementById('draft')?.closest('[hidden]')).toBeTruthy();
  permission.loading = false;
  render();
  expect(document.getElementById('draft')?.textContent).toContain('1');
  permission.allowed = false;
  render();
  expect(document.getElementById('draft')).toBeNull();
});

test('权限读取失败时不开放页面，切换账号不保留原账号页面', () => {
  useAuthStore.setState({ user: { id: 2 } as never, token: 'test-b' });
  render();
  permission.error = true;
  render();
  expect(document.getElementById('draft')?.closest('[hidden]')).toBeTruthy();
  act(() => useAuthStore.setState({ user: { id: 3 } as never, token: 'test-c' }));
  render();
  expect(document.getElementById('draft')).toBeNull();
  permission.error = false;
  permission.loading = true;
  render();
  expect(document.getElementById('draft')).toBeNull();
});

test('已确认的新会话使用独立页面状态，令牌变化也不继承原草稿', () => {
  useAuthStore.setState({ user: { id: 4 } as never, token: 'session-d' });
  render();
  act(() => document.getElementById('draft')!.click());
  expect(document.getElementById('draft')?.textContent).toContain('1');
  act(() => useAuthStore.setState({ user: { id: 5 } as never, token: 'session-e' }));
  render();
  expect(document.getElementById('draft')?.textContent).toContain('0');
  act(() => document.getElementById('draft')!.click());
  act(() => useAuthStore.setState({ token: 'session-f' }));
  render();
  expect(document.getElementById('draft')?.textContent).toContain('0');
});
