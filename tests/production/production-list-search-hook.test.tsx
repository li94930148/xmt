import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

vi.mock('../../src/api', () => ({ getProduction: vi.fn() }));
vi.mock('../../src/hooks/useSocket', () => ({ useSocket: () => null }));
vi.mock('../../src/hooks/useRealtimeSync', () => ({ useRealtimeSync: () => undefined }));

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const [{ createRoot }, api, { default: useProductionListData }] = await Promise.all([
  import('react-dom/client'), import('../../src/api'), import('../../src/pages/production/useProductionListData'),
]);
let root: ReturnType<typeof createRoot> | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  vi.resetAllMocks();
});
afterAll(() => dom.window.close());

test('production search ignores late page responses and resets pagination', async () => {
  let finishOldPage!: (value: never) => void;
  const oldPage = new Promise<never>(resolve => { finishOldPage = resolve; });
  vi.mocked(api.getProduction)
    .mockResolvedValueOnce({ data: [{ id: 1, topic_title: '第一页' }], total: 40, page: 1, limit: 20 } as never)
    .mockReturnValueOnce(oldPage)
    .mockResolvedValueOnce({ data: [{ id: 2, topic_title: '跨页命中' }], total: 1, page: 1, limit: 20 } as never);
  function Harness() {
    const list = useProductionListData();
    return createElement('main', null,
      createElement('button', { id: 'next', onClick: () => list.stepPage(1, list.totalPages) }, '下一页'),
      createElement('button', { id: 'search', onClick: () => list.setSearchTerm('跨页命中') }, '搜索'),
      createElement('output', { id: 'rows' }, list.productions.map(row => row.topic_title).join(',')),
      createElement('output', { id: 'page' }, String(list.page)),
      createElement('output', { id: 'loading' }, String(list.loading)),
    );
  }
  root = createRoot(document.getElementById('root')!);
  await act(async () => { root!.render(createElement(Harness)); });
  await act(async () => { document.getElementById('next')!.click(); });
  assert.equal(document.getElementById('page')!.textContent, '2');
  await act(async () => { document.getElementById('search')!.click(); });
  await act(async () => {
    finishOldPage({ data: [{ id: 99, topic_title: '迟到的旧页' }], total: 40, page: 2, limit: 20 } as never);
    await Promise.resolve();
  });
  assert.notEqual(document.getElementById('rows')!.textContent, '迟到的旧页');
  assert.equal(document.getElementById('loading')!.textContent, 'true');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  assert.equal(document.getElementById('page')!.textContent, '1');
  assert.equal(document.getElementById('rows')!.textContent, '跨页命中');
  assert.deepEqual(vi.mocked(api.getProduction).mock.calls.map(([params]) => params), [
    { page: 1, limit: 20, list_query: '' }, { page: 2, limit: 20, list_query: '' }, { page: 1, limit: 20, list_query: '跨页命中' },
  ]);
});
