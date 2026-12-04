import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement, useLayoutEffect, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkflowTemplateDetail } from '../../src/pages/workflowDesigner/useWorkflowTemplateData';
import type { WorkflowTemplateSelectionOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateSelection';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const [{ createRoot }, { useWorkflowTemplateSelection }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateSelection'),
]);

type Props = {
  userId: number | null;
  fetchDetail: WorkflowTemplateSelectionOptions['fetchDetail'];
  selected: number[];
};
type State = { selection: ReturnType<typeof useWorkflowTemplateSelection> };

function detail(id: number, name = `模板${id}`): WorkflowTemplateDetail {
  return {
    id,
    name,
    description: '',
    is_default: false,
    node_count: 1,
    topic_count: 0,
    creator_name: '测试用户',
    base_fingerprint: 'a'.repeat(64),
    nodes: [{
      name: '复核', node_order: 1, status_from: 'pending', status_to: 'approved',
      approver_type: 'role', approver_value: 'director', is_required: true,
    }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Props) {
    const [selectedActor, setSelectedActor] = useState(props.userId);
    useLayoutEffect(() => setSelectedActor(props.userId), [props.userId]);
    const selection = useWorkflowTemplateSelection({
      currentUserId: props.userId,
      isCurrentActor: (actorId) => actorId === props.userId,
      canStart: () => true,
      fetchDetail: props.fetchDetail,
      onSelect: (template) => props.selected.push(template.id),
    });
    current = { selection };
    return createElement('output', { 'data-actor': selectedActor ?? '' });
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    rerender(props: Props) { act(() => root.render(createElement(Harness, props))); },
    get state() { assert(current); return current; },
  };
}

function props(overrides: Partial<Props> = {}): Props {
  return { userId: 31, fetchDetail: async (id) => detail(id), selected: [], ...overrides };
}

afterAll(() => dom.window.close());

test('clears a pending template detail read and discards its response after account switch', async () => {
  const pending = deferred<WorkflowTemplateDetail | null>();
  const input = props({ fetchDetail: async () => pending.promise });
  const mounted = mount(input);
  let read!: Promise<void>;
  try {
    act(() => { read = mounted.state.selection.loadForEdit(77, '旧账号模板'); });
    assert.equal(mounted.state.selection.loadingId, 77);
    mounted.rerender({ ...input, userId: 42 });
    assert.equal(mounted.state.selection.loadingId, null);
    assert.equal(mounted.state.selection.loadFailure, null);
    assert.equal(mounted.state.selection.isInFlight(), false);

    pending.resolve(detail(77, '旧账号模板'));
    await act(async () => { await read; });
    assert.deepEqual(input.selected, []);
    assert.equal(mounted.state.selection.loadingId, null);
    assert.equal(mounted.state.selection.isInFlight(), false);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('an old A request cannot clear or overwrite the current request after A to B to A', async () => {
  const oldRead = deferred<WorkflowTemplateDetail | null>();
  const currentRead = deferred<WorkflowTemplateDetail | null>();
  const input = props({
    fetchDetail: async (id) => id === 77 ? oldRead.promise : currentRead.promise,
  });
  const mounted = mount(input);
  let oldRequest!: Promise<void>;
  let currentRequest!: Promise<void>;
  try {
    act(() => { oldRequest = mounted.state.selection.loadForEdit(77, '旧模板'); });
    mounted.rerender({ ...input, userId: 42 });
    mounted.rerender(input);
    act(() => { currentRequest = mounted.state.selection.loadForEdit(88, '当前模板'); });
    assert.equal(mounted.state.selection.loadingId, 88);
    assert.equal(mounted.state.selection.isInFlight(), true);

    oldRead.resolve(detail(77, '旧模板'));
    await act(async () => { await oldRequest; });
    assert.equal(mounted.state.selection.loadingId, 88);
    assert.equal(mounted.state.selection.isInFlight(), true);
    assert.deepEqual(input.selected, []);

    currentRead.resolve(detail(88, '当前模板'));
    await act(async () => { await currentRequest; });
    assert.deepEqual(input.selected, [88]);
    assert.equal(mounted.state.selection.loadingId, null);
    assert.equal(mounted.state.selection.isInFlight(), false);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});

test('surfaces a scoped read failure and permits a later retry', async () => {
  const input = props({ fetchDetail: async () => null });
  const mounted = mount(input);
  try {
    await act(async () => { await mounted.state.selection.loadForEdit(77, '目标模板'); });
    assert.deepEqual(mounted.state.selection.loadFailure, { id: 77, name: '目标模板' });
    mounted.rerender({ ...input, fetchDetail: async (id) => detail(id) });
    await act(async () => { await mounted.state.selection.loadForEdit(77, '目标模板'); });
    assert.deepEqual(input.selected, [77]);
    assert.equal(mounted.state.selection.loadFailure, null);
  } finally {
    await act(async () => mounted.root.unmount());
  }
});
