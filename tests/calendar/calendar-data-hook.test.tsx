import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';

const api = vi.hoisted(() => ({ getCalendarEvents: vi.fn(), getTopics: vi.fn() }));
vi.mock('../../src/api', () => api);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
const [{ createRoot }, { useCalendarData }] = await Promise.all([
  import('react-dom/client'), import('../../src/hooks/useCalendarData'),
]);
type Session = { userId: number | undefined; token: string | null };
type Result = ReturnType<typeof useCalendarData>;
let root: ReturnType<typeof createRoot> | null = null;
let current: Result | null = null;

async function mount(session: Session = { userId: 1, token: 'actor-a' }) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness({ actor }: { actor: Session }) {
    current = useCalendarData(2026, 12, actor);
    return createElement('output');
  }
  async function render(actor: Session) {
    await act(async () => { root?.render(createElement(Harness, { actor })); });
  }
  await render(session);
  return { get: () => current!, render };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-29T12:00:00+08:00'));
  api.getCalendarEvents.mockResolvedValue({ data: [] });
  api.getTopics.mockResolvedValue({ data: [] });
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  vi.resetAllMocks();
  vi.useRealTimers();
});
afterAll(() => dom.window.close());

test('uses the calendar response once and keeps other-month picker topics out of month totals', async () => {
  api.getCalendarEvents.mockResolvedValue({ data: [
    { id: 7, source_type: 'topic', title: '本月选题', event_type: 'douyin', event_date: '2026-12-29' },
    { id: 7, source_type: 'event', title: '本月发布', event_type: 'publish', event_date: '2026-12-29' },
  ] });
  api.getTopics.mockResolvedValue({ data: [
    { id: 7, title: '本月选题', deadline: '2026-12-29' },
    { id: 8, title: '其他月份', deadline: '2027-01-02' },
  ] });
  const hook = await mount();
  assert.equal(hook.get().eventsByDate['2026-12-29']?.length, 2, 'one topic deadline plus one independent event');
  const deadline = hook.get().eventsByDate['2026-12-29']?.find((event) => event.source_type === 'topic');
  assert.equal(deadline?.event_type, 'deadline');
  assert.equal(deadline?.topic_id, 7, 'server topic rows must keep their deep link');
  assert.equal(deadline?.id, -7, 'a topic and event with the same database ID remain distinct');
  assert.equal(hook.get().deadlineCount, 1);
  assert.equal(hook.get().thisWeekPublishCount, 1);
  assert.equal(hook.get().eventsByDate['2027-01-02'], undefined);
  assert.equal(hook.get().topics.length, 2, 'picker choices remain independent of the calendar projection');
});

test('groups explicit offsets by Beijing date and ignores unreadable historical dates', async () => {
  api.getCalendarEvents.mockResolvedValue({ data: [
    { id: 1, title: '北京时间月初', event_date: '2026-11-30T16:30:00Z' },
    { id: 2, title: '北京时间月末', event_date: '2026-12-31 23:30:00' },
    { id: 3, title: '历史坏日期', event_date: 'not-a-date' },
    { id: 4, title: '下个月', event_date: '2026-12-31T16:30:00Z' },
  ] });
  const hook = await mount();
  assert.equal(hook.get().eventsByDate['2026-12-01']?.[0]?.id, 1);
  assert.equal(hook.get().eventsByDate['2026-12-31']?.[0]?.id, 2);
  assert.equal(Object.values(hook.get().eventsByDate).flat().length, 2);
});

test('an unavailable topic picker does not hide successfully read calendar events', async () => {
  api.getCalendarEvents.mockResolvedValue({ data: [{ id: 1, title: '已读取事项', event_date: '2026-12-29' }] });
  api.getTopics.mockRejectedValue(new Error('选题名单读取失败'));
  const hook = await mount();
  assert.equal(hook.get().loadError, '');
  assert.equal(hook.get().eventsByDate['2026-12-29']?.[0]?.title, '已读取事项');
  assert.match(hook.get().topicsLoadError, /选题名单读取失败/);
});

test('account and token changes clear prior data and reject late requests across A-B-A', async () => {
  api.getCalendarEvents.mockResolvedValue({ data: [{ id: 1, title: 'A 的事项', event_date: '2026-12-29' }] });
  const hook = await mount();
  let resolveOld!: (value: unknown) => void;
  let resolveB!: (value: unknown) => void;
  api.getCalendarEvents
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));
  await act(async () => { void hook.get().fetchEvents(); });
  await hook.render({ userId: 2, token: 'actor-b' });
  assert.deepEqual(hook.get().eventsByDate, {});
  assert.equal(hook.get().loading, true);
  api.getCalendarEvents.mockResolvedValue({ data: [{ id: 3, title: 'A 的新会话', event_date: '2026-12-29' }] });
  await hook.render({ userId: 1, token: 'actor-a-new' });
  await act(async () => {
    resolveOld({ data: [{ id: 4, title: '旧 A 的迟到事项', event_date: '2026-12-29' }] });
    resolveB({ data: [{ id: 5, title: '旧 B 的迟到事项', event_date: '2026-12-29' }] });
  });
  assert.equal(hook.get().eventsByDate['2026-12-29']?.[0]?.id, 3);
  assert.equal(hook.get().loading, false);
});

test('refreshes today when returning to the page after Beijing midnight', async () => {
  const hook = await mount();
  assert.equal(hook.get().todayKey, '2026-12-29');
  await act(async () => {
    vi.setSystemTime(new Date('2026-12-30T00:01:00+08:00'));
    window.dispatchEvent(new dom.window.Event('focus'));
  });
  assert.equal(hook.get().todayKey, '2026-12-30');
});
