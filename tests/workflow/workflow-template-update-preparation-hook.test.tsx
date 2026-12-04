import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkflowTemplateCreatePayload } from '../../src/pages/workflowTemplateCreateRecovery';
import type { WorkflowTemplateUpdateRecovery } from '../../src/pages/workflowTemplateUpdateRecovery';
import type { WorkflowTemplateUpdatePreparationOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateUpdatePreparation';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const [{ createRoot }, { useWorkflowTemplateUpdatePreparation }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateUpdatePreparation'),
]);

type Options = WorkflowTemplateUpdatePreparationOptions & {
  updated: WorkflowTemplateUpdateRecovery[];
  notifications: Array<{ title: string; message: string; type: 'success' | 'error' }>;
};
type State = ReturnType<typeof useWorkflowTemplateUpdatePreparation>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function template(overrides: Partial<NonNullable<Options['editingTemplate']>> = {}) {
  return {
    id: 18,
    name: '标准流程',
    description: '',
    is_default: false,
    node_count: 1,
    topic_count: 0,
    creator_name: '测试用户',
    base_fingerprint: 'a'.repeat(64),
    nodes: [{
      name: '审核', node_order: 1, status_from: 'pending', status_to: 'approved',
      approver_type: 'role' as const, approver_value: 'director', is_required: true,
    }],
    ...overrides,
  };
}

function payload(): WorkflowTemplateCreatePayload {
  return {
    name: '更新流程',
    description: '新说明',
    nodes: [{
      name: '复核', node_order: 1, status_from: 'pending', status_to: 'approved',
      approver_type: 'role', approver_value: 'manager', is_required: true,
    }],
  };
}

function options(overrides: Partial<Options> = {}): Options {
  const updated: WorkflowTemplateUpdateRecovery[] = [];
  const notifications: Options['notifications'] = [];
  const result: Options = {
    currentUserId: 31,
    editingTemplate: template(),
    formData: payload(),
    isCurrentActor: (actorId) => actorId === result.currentUserId,
    canStart: () => true,
    invalidNodeReason: () => null,
    updated,
    notifications,
    dependencies: {
      createRequestId: () => 'c4e77f02-15d6-4a2c-8014-33fa13a814c0',
      createBaseFingerprint: async () => 'a'.repeat(64),
      createRequestFingerprint: async () => 'b'.repeat(64),
    },
    update: async (recovery) => { updated.push(recovery); },
    addNotification: (notice) => { notifications.push(notice); },
    ...overrides,
  };
  result.isCurrentActor = (actorId) => actorId === result.currentUserId;
  return result;
}

function mount(initial: Options) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Options) {
    current = useWorkflowTemplateUpdatePreparation(props);
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    get state() { assert(current); return current; },
    rerender(props: Options) { act(() => root.render(createElement(Harness, props))); },
    close() { act(() => root.unmount()); },
  };
}

afterAll(() => dom.window.close());

test('prepares one immutable request with verified base and updated payload fingerprints', async () => {
  const input = options();
  const mounted = mount(input);
  try {
    await act(async () => { await mounted.state.prepare(); });
    assert.equal(input.updated.length, 1);
    assert.equal(input.updated[0].actorId, 31);
    assert.equal(input.updated[0].templateId, 18);
    assert.equal(input.updated[0].requestId, 'c4e77f02-15d6-4a2c-8014-33fa13a814c0');
    assert.equal(input.updated[0].requestFingerprint, 'b'.repeat(64));
    assert.equal(input.updated[0].baseFingerprint, 'a'.repeat(64));
    assert.equal(input.updated[0].payload.name, '更新流程');
    assert.equal(input.updated[0].basePayload.name, '标准流程');
    assert.equal(input.updated[0].rejected, false);
    assert.equal(mounted.state.preparing, false);
    assert.deepEqual(input.notifications, []);
  } finally {
    mounted.close();
  }
});

test('blocks invalid nodes and a stale server base without creating a request', async () => {
  const invalid = options({ invalidNodeReason: () => '需要先修复审批节点' });
  const invalidMount = mount(invalid);
  try {
    await act(async () => { await invalidMount.state.prepare(); });
    assert.equal(invalid.updated.length, 0);
    assert.match(invalid.notifications[0]?.message ?? '', /修复审批节点/);
  } finally {
    invalidMount.close();
  }

  const changedBase = options({ dependencies: {
    createRequestId: () => 'c4e77f02-15d6-4a2c-8014-33fa13a814c0',
    createBaseFingerprint: async () => 'c'.repeat(64),
    createRequestFingerprint: async () => 'b'.repeat(64),
  } });
  const changedBaseMount = mount(changedBase);
  try {
    await act(async () => { await changedBaseMount.state.prepare(); });
    assert.equal(changedBase.updated.length, 0);
    assert.match(changedBase.notifications[0]?.message ?? '', /指纹不一致/);
  } finally {
    changedBaseMount.close();
  }
});

test('account switch releases the preparation lock and discards late fingerprints', async () => {
  const baseFingerprint = deferred<string>();
  const input = options({ dependencies: {
    createRequestId: () => 'c4e77f02-15d6-4a2c-8014-33fa13a814c0',
    createBaseFingerprint: () => baseFingerprint.promise,
    createRequestFingerprint: async () => 'b'.repeat(64),
  } });
  const mounted = mount(input);
  let preparation!: Promise<void>;
  try {
    act(() => { preparation = mounted.state.prepare(); });
    assert.equal(mounted.state.preparing, true);
    const switched = options({ ...input, currentUserId: 42 });
    mounted.rerender(switched);
    assert.equal(mounted.state.preparing, false);
    baseFingerprint.resolve('a'.repeat(64));
    await act(async () => { await preparation; });
    assert.equal(input.updated.length, 0);
    assert.equal(switched.updated.length, 0);
    assert.deepEqual(input.notifications, []);
    assert.deepEqual(switched.notifications, []);
  } finally {
    mounted.close();
  }
});

test('ignores a duplicate preparation while fingerprint work is pending', async () => {
  const baseFingerprint = deferred<string>();
  let requestIds = 0;
  const input = options({ dependencies: {
    createRequestId: () => { requestIds += 1; return 'c4e77f02-15d6-4a2c-8014-33fa13a814c0'; },
    createBaseFingerprint: () => baseFingerprint.promise,
    createRequestFingerprint: async () => 'b'.repeat(64),
  } });
  const mounted = mount(input);
  let first!: Promise<void>;
  try {
    act(() => { first = mounted.state.prepare(); });
    await act(async () => { await mounted.state.prepare(); });
    assert.equal(requestIds, 1);
    assert.equal(mounted.state.preparing, true);
    baseFingerprint.resolve('a'.repeat(64));
    await act(async () => { await first; });
    assert.equal(input.updated.length, 1);
    assert.equal(mounted.state.preparing, false);
  } finally {
    mounted.close();
  }
});
