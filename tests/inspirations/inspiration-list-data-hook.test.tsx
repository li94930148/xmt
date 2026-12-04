import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({ getInspirations: vi.fn() }));
vi.mock('../../src/api/inspirations', () => api);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useInspirationListData }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/inspirations/useInspirationListData'),
]);

type HookOptions = Parameters<typeof useInspirationListData>[0];
type HookResult = ReturnType<typeof useInspirationListData>;
let root: ReturnType<typeof createRoot> | null = null;
let current: HookResult | null = null;

async function mount(options: HookOptions) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness(props: HookOptions) {
    current = useInspirationListData(props);
    return createElement('output');
  }

  async function render(nextOptions: HookOptions) {
    await act(async () => {
      root?.render(createElement(Harness, nextOptions));
      await Promise.resolve();
    });
  }

  await render(options);
  assert(current);
  return { render, get: () => current! };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

test('requests the selected page and filters, then clamps a page after the result count shrinks', async () => {
  api.getInspirations.mockResolvedValue({ data: [{ id: 1 }], total: 41 });
  const hook = await mount({ userId: 41, search: '水处理', category: '科普' });

  assert.deepEqual(api.getInspirations.mock.calls[0]?.[0], {
    search: '水处理', category: '科普', page: 1, limit: 20,
  });
  assert.equal(hook.get().inspirations[0]?.id, 1);
  assert.equal(hook.get().displayedPage, 1);
  assert.equal(hook.get().total, 41);

  api.getInspirations.mockResolvedValue({ data: [{ id: 2 }], total: 20 });
  await act(async () => {
    hook.get().setPage(3);
    await Promise.resolve();
  });

  assert.deepEqual(api.getInspirations.mock.calls.slice(1).map(([params]) => params?.page), [3, 1]);
  assert.equal(hook.get().page, 1);
  assert.equal(hook.get().displayedPage, 1);
  assert.equal(hook.get().inspirations[0]?.id, 2);
});

test('clears the old actor list and ignores its late response after an account switch', async () => {
  api.getInspirations.mockResolvedValue({ data: [{ id: 41 }], total: 41 });
  const hook = await mount({ userId: 41, search: '', category: '' });
  let resolveOld!: (value: { data: { id: number }[]; total: number }) => void;
  let resolveNew!: (value: { data: { id: number }[]; total: number }) => void;
  api.getInspirations
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveNew = resolve; }));

  await act(async () => {
    void hook.get().fetchInspirations();
    await Promise.resolve();
  });
  await hook.render({ userId: 42, search: '', category: '' });

  assert.deepEqual(hook.get().inspirations, []);
  assert.equal(hook.get().total, 0);
  assert.equal(hook.get().page, 1);
  assert.equal(hook.get().displayedPage, 1);

  await act(async () => {
    resolveOld({ data: [{ id: 41 }], total: 41 });
    await Promise.resolve();
  });
  assert.deepEqual(hook.get().inspirations, []);
  assert.equal(hook.get().loading, true);

  await act(async () => {
    resolveNew({ data: [{ id: 42 }], total: 1 });
    await Promise.resolve();
  });
  assert.equal(hook.get().inspirations[0]?.id, 42);
  assert.equal(hook.get().loading, false);
});

test('an older same-actor refresh cannot overwrite a newer refresh or clear its loading state', async () => {
  api.getInspirations.mockResolvedValue({ data: [{ id: 7 }], total: 1 });
  const hook = await mount({ userId: 7, search: '', category: '' });
  const resolvers: Array<(value: { data: { id: number }[]; total: number }) => void> = [];
  api.getInspirations.mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve); }));

  await act(async () => {
    void hook.get().fetchInspirations();
    void hook.get().fetchInspirations();
    await Promise.resolve();
  });
  assert.equal(resolvers.length, 2);

  await act(async () => {
    resolvers[1]!({ data: [{ id: 2 }], total: 1 });
    await Promise.resolve();
  });
  assert.equal(hook.get().inspirations[0]?.id, 2);
  assert.equal(hook.get().loading, false);

  await act(async () => {
    resolvers[0]!({ data: [{ id: 1 }], total: 1 });
    await Promise.resolve();
  });
  assert.equal(hook.get().inspirations[0]?.id, 2);
  assert.equal(hook.get().loading, false);
});

test('keeps a current read error visible until a successful manual retry', async () => {
  api.getInspirations
    .mockRejectedValueOnce(new Error('暂时无法连接'))
    .mockResolvedValueOnce({ data: [{ id: 9 }], total: 1 });
  const hook = await mount({ userId: 9, search: '', category: '' });

  assert.ok(hook.get().listError);
  assert.equal(hook.get().loading, false);

  await act(async () => {
    void hook.get().fetchInspirations();
    await Promise.resolve();
  });

  assert.equal(hook.get().listError, null);
  assert.equal(hook.get().inspirations[0]?.id, 9);
  assert.equal(hook.get().loading, false);
});
