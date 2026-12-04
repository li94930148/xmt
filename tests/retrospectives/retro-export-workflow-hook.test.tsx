import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({ exportRetrospective: vi.fn() }));
vi.mock('../../src/api/retrospectives', () => api);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const originalUrl = globalThis.URL;
Object.defineProperty(globalThis, 'URL', { configurable: true, value: dom.window.URL });

const [{ createRoot }, { useAuthStore }, { useRetroExportWorkflow }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/store'),
  import('../../src/pages/retrospectiveDetail/useRetroExportWorkflow'),
]);

type ExportResult = { filename: string; contentType: string; content: string };
type Props = { actorId: number; retroId: number };
type HookValue = ReturnType<typeof useRetroExportWorkflow>;
let root: ReturnType<typeof createRoot> | null = null;
let current: HookValue | null = null;
let notifications: ReturnType<typeof vi.fn> = vi.fn();
let scheduledTimeouts: Array<{ callback: TimerHandler; delay: number }> = [];
const originalAuth = useAuthStore.getState();

function result(filename = 'retro.md'): ExportResult {
  return { filename, contentType: 'text/markdown;charset=utf-8', content: '# 已保存复盘' };
}

async function mount(props: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);

  function Harness({ actorId, retroId }: Props) {
    current = useRetroExportWorkflow({ actorId, retroId, addNotification: notifications });
    return createElement('output', null, current.exporting ? 'exporting' : 'idle');
  }

  async function render(nextProps: Props) {
    await act(async () => {
      root?.render(createElement(Harness, nextProps));
      await Promise.resolve();
    });
  }

  await render(props);
  assert(current);
  return { render, get: () => current! };
}

function installBlobUrlStubs() {
  const createObjectURL = vi.fn(() => 'blob:retro-export');
  const revokeObjectURL = vi.fn();
  Object.defineProperty(dom.window.URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(dom.window.URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  vi.spyOn(dom.window, 'setTimeout').mockImplementation(((callback: TimerHandler, delay = 0) => {
    scheduledTimeouts.push({ callback, delay });
    return 1;
  }) as typeof dom.window.setTimeout);
  return { createObjectURL, revokeObjectURL };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  dom.window.sessionStorage.clear();
  useAuthStore.setState({ user: originalAuth.user, token: originalAuth.token });
  scheduledTimeouts = [];
  vi.restoreAllMocks();
  vi.resetAllMocks();
  notifications = vi.fn();
});

afterAll(() => {
  Object.defineProperty(globalThis, 'URL', { configurable: true, value: originalUrl });
  dom.window.close();
});

test('downloads a Markdown export and reports completion', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const { createObjectURL, revokeObjectURL } = installBlobUrlStubs();
  let downloadedFilename = '';
  vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloadedFilename = this.download;
  });
  api.exportRetrospective.mockResolvedValue(result());
  const hook = await mount({ actorId: 41, retroId: 81 });

  await act(async () => { await hook.get().handleExport('markdown'); });

  assert.deepEqual(api.exportRetrospective.mock.calls[0], [81, 'markdown']);
  assert.equal(downloadedFilename, 'retro.md');
  assert.equal(createObjectURL.mock.calls.length, 1);
  assert.equal(scheduledTimeouts[0]?.delay, 1_000);
  assert.equal(revokeObjectURL.mock.calls.length, 0);
  if (typeof scheduledTimeouts[0]?.callback === 'function') scheduledTimeouts[0].callback();
  assert.equal(revokeObjectURL.mock.calls.length, 1, 'download URL is revoked after the browser click');
  assert.equal(hook.get().exporting, false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '复盘导出已生成');
});

test('warns and immediately revokes the HTML URL when the browser blocks the print window', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const { revokeObjectURL } = installBlobUrlStubs();
  vi.spyOn(dom.window, 'open').mockReturnValue(null);
  api.exportRetrospective.mockResolvedValue({ ...result(), contentType: 'text/html;charset=utf-8' });
  const hook = await mount({ actorId: 41, retroId: 81 });

  await act(async () => { await hook.get().handleExport('html'); });

  assert.equal(api.exportRetrospective.mock.calls.length, 1);
  assert.equal(revokeObjectURL.mock.calls.length, 1);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '未能打开打印页');
  assert.equal(hook.get().exporting, false);
});

test('opens the HTML print page and clears its opener reference', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  const { revokeObjectURL } = installBlobUrlStubs();
  const printWindow = { opener: {} } as Window;
  vi.spyOn(dom.window, 'open').mockReturnValue(printWindow);
  api.exportRetrospective.mockResolvedValue({ ...result(), contentType: 'text/html;charset=utf-8' });
  const hook = await mount({ actorId: 41, retroId: 81 });

  await act(async () => { await hook.get().handleExport('html'); });

  assert.equal(printWindow.opener, null);
  assert.equal(revokeObjectURL.mock.calls.length, 0, 'the print URL is kept briefly for the new tab');
  assert.equal(scheduledTimeouts[0]?.delay, 60_000);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '复盘导出已生成');
  assert.equal(hook.get().exporting, false);
});

test('ignores a stale export after switching scope and allows the new scope to finish independently', async () => {
  useAuthStore.setState({ user: { id: 41 } as never, token: 'actor-41' });
  installBlobUrlStubs();
  let resolveFirst!: (value: ExportResult) => void;
  let resolveSecond!: (value: ExportResult) => void;
  api.exportRetrospective
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
  let clickCount = 0;
  vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => { clickCount += 1; });
  const hook = await mount({ actorId: 41, retroId: 81 });
  let firstCompletion!: Promise<void>;
  await act(async () => {
    firstCompletion = hook.get().handleExport('markdown');
    await Promise.resolve();
  });
  assert.equal(hook.get().exporting, true);

  useAuthStore.setState({ user: { id: 42 } as never, token: 'actor-42' });
  await hook.render({ actorId: 42, retroId: 82 });
  let secondCompletion!: Promise<void>;
  await act(async () => {
    secondCompletion = hook.get().handleExport('markdown');
    await Promise.resolve();
  });
  assert.equal(api.exportRetrospective.mock.calls.length, 2);

  await act(async () => {
    resolveFirst(result('stale.md'));
    await firstCompletion;
  });
  assert.equal(clickCount, 0);
  assert.equal(hook.get().exporting, true, 'the older request cannot clear the new scope loading state');
  assert.equal(notifications.mock.calls.length, 0);

  await act(async () => {
    resolveSecond(result('current.md'));
    await secondCompletion;
  });
  assert.equal(clickCount, 1);
  assert.equal(hook.get().exporting, false);
  assert.equal(notifications.mock.calls.at(-1)?.[0]?.title, '复盘导出已生成');
});
