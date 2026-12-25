import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import FeedbackNotice from '../../src/components/studio/FeedbackNotice';
import FeedbackToast from '../../src/components/studio/FeedbackToast';
import { useAppStore, useAuthStore } from '../../src/store';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import('react-dom/client');
let root: ReturnType<typeof createRoot> | undefined;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  useAppStore.setState({ notifications: [] });
});

test('feedback exposes errors as alerts and other messages as status', () => {
  const error = renderToStaticMarkup(createElement(FeedbackNotice, { type: 'error', title: '登录未完成', message: '请检查账号' }));
  const success = renderToStaticMarkup(createElement(FeedbackNotice, { type: 'success', message: '登录成功' }));
  assert.match(error, /role="alert"/);
  assert.match(error, /登录未完成/);
  assert.match(success, /role="status"/);
});

test('errors remain until dismissed and focus pauses timed notifications', () => {
  const timeout = vi.spyOn(window, 'setTimeout');
  const dismissed = vi.fn();
  root = createRoot(document.getElementById('root')!);
  act(() => root!.render(createElement(FeedbackToast, { type: 'error', title: '失败', message: '请重试', onDismiss: dismissed })));
  assert.equal(timeout.mock.calls.length, 0);
  act(() => document.querySelector('button')!.click());
  assert.equal(dismissed.mock.calls.length, 1);
  act(() => root!.render(createElement(FeedbackToast, { type: 'success', title: '成功', message: '已保存', onDismiss: dismissed })));
  assert.equal(timeout.mock.calls.at(-1)?.[1], 4500);
  const clear = vi.spyOn(window, 'clearTimeout');
  act(() => document.querySelector('button')!.focus());
  assert.ok(clear.mock.calls.length > 0, 'reading or using the close button pauses dismissal');
});

test('repeated pending notifications are deduplicated even when another notice intervenes', () => {
  const add = useAppStore.getState().addNotification;
  const error = { title: '保存失败', message: '请重试', type: 'error' as const };
  add(error);
  add({ title: '已连接', message: '连接恢复', type: 'info' });
  add(error);
  assert.equal(useAppStore.getState().notifications.length, 2);
});

test('account changes clear pending notices from the previous account', () => {
  const previous = useAuthStore.getState();
  try {
    useAuthStore.setState({ user: { id: 101 } as never });
    useAppStore.getState().addNotification({ title: '保存失败', message: '账号 A 的内容', type: 'error' });
    useAuthStore.setState({ user: { id: 102 } as never });
    assert.deepEqual(useAppStore.getState().notifications, []);
  } finally {
    useAuthStore.setState(previous);
  }
});
