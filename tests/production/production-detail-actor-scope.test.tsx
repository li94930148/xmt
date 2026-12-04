import assert from 'node:assert/strict';
import { afterAll, afterEach, test } from 'vitest';
import { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { ProductionDetailActorScope }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/production/ProductionDetailActorScope'),
]);

let root: ReturnType<typeof createRoot> | null = null;

function StatefulDetail({ actorId }: { actorId: number }) {
  const [draft] = useState(`账号 ${actorId} 的页面草稿`);
  return createElement('output', null, draft);
}

function mount(actorId: number) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  const render = (nextActorId: number) => act(() => root?.render(
    createElement(ProductionDetailActorScope, {
      actorId: nextActorId,
      children: createElement(StatefulDetail, { actorId: nextActorId }),
    }),
  ));
  render(actorId);
  return { render, get text() { return document.querySelector('output')?.textContent ?? ''; } };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

afterAll(() => dom.window.close());

test('switching actors remounts the detail state and drops the previous actor view', () => {
  const mounted = mount(81);
  assert.equal(mounted.text, '账号 81 的页面草稿');

  mounted.render(82);

  assert.equal(mounted.text, '账号 82 的页面草稿');
  assert.doesNotMatch(mounted.text, /81/);
});
