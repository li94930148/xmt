import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({ getShooting: vi.fn() }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, api, { useShootingListData }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/api'),
  import('../../src/pages/shooting/useShootingListData'),
]);

const summary = { today: 2, active: 3, handoff: 7, done: 11 };
let root: ReturnType<typeof createRoot> | null = null;

function shooting(id: number, title: string) {
  return { id, topic_id: id + 100, topic_title: title, status: 'planned' } as never;
}

function mount() {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness() {
    const list = useShootingListData();
    return createElement('main', null,
      createElement('input', {
        'data-testid': 'search',
        value: list.searchTerm,
        onChange: (event: { target: { value: string } }) => list.setSearchTerm(event.target.value),
      }),
      createElement('button', { 'data-testid': 'page-two', onClick: () => void list.fetchData(2) }, 'page 2'),
      createElement('output', { 'data-testid': 'page' }, String(list.page)),
      createElement('output', { 'data-testid': 'total' }, String(list.total)),
      createElement('output', { 'data-testid': 'rows' }, list.shootings.map((item) => item.topic_title).join(',')),
      createElement('output', { 'data-testid': 'metrics' }, JSON.stringify(list.summary)),
    );
  }
  return act(async () => {
    root?.render(createElement(Harness));
    await Promise.resolve();
  });
}

function output(name: string) {
  return document.querySelector(`[data-testid="${name}"]`)?.textContent ?? '';
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  vi.resetAllMocks();
});

afterAll(() => dom.window.close());

test('server search returns to page one and list paging keeps cross-page summary stable', async () => {
  vi.mocked(api.getShooting)
    .mockResolvedValueOnce({ data: [shooting(1, '第一页记录')], total: 100, page: 1, limit: 50, summary } as never)
    .mockResolvedValueOnce({ data: [shooting(51, '第二页记录')], total: 100, page: 2, limit: 50, summary } as never)
    .mockResolvedValueOnce({ data: [shooting(1, '跨页命中记录')], total: 1, page: 1, limit: 50, summary } as never);

  await mount();
  await act(async () => { await Promise.resolve(); });
  assert.equal(output('page'), '1');
  assert.equal(output('metrics'), JSON.stringify(summary));

  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="page-two"]')!.click();
    await Promise.resolve();
  });
  assert.equal(output('page'), '2');
  assert.equal(output('rows'), '第二页记录');
  assert.equal(output('metrics'), JSON.stringify(summary));

  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="search"]')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set?.call(input, '跨页命中');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(output('page'), '1', 'changing search immediately resets the visible page');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await act(async () => { await Promise.resolve(); });

  assert.equal(output('rows'), '跨页命中记录');
  assert.equal(output('total'), '1');
  assert.equal(output('metrics'), JSON.stringify(summary));
  assert.deepEqual(vi.mocked(api.getShooting).mock.calls.map(([params]) => params), [
    { page: 1, search: '' },
    { page: 2, search: '' },
    { page: 1, search: '跨页命中' },
  ]);
});
