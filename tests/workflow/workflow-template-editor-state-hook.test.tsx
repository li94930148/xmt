import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkflowTemplateCreatePayload } from '../../src/pages/workflowTemplateCreateRecovery';
import type { WorkflowTemplateEditorStateOptions } from '../../src/pages/workflowDesigner/useWorkflowTemplateEditorState';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const [{ createRoot }, { useWorkflowTemplateEditorState, emptyWorkflowTemplateFormData }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateEditorState'),
]);

type Props = WorkflowTemplateEditorStateOptions;
type State = ReturnType<typeof useWorkflowTemplateEditorState>;

function node(name: string, nodeOrder: number) {
  return {
    name,
    node_order: nodeOrder,
    status_from: 'pending',
    status_to: 'approved',
    approver_type: 'role' as const,
    approver_value: 'director',
    is_required: true,
  };
}

function mount(initial: Props) {
  document.body.innerHTML = '<div id="root"></div>';
  let current: State | null = null;
  const root = createRoot(document.getElementById('root')!);
  function Harness(props: Props) {
    const state = useWorkflowTemplateEditorState(props);
    current = state;
    return createElement('output');
  }
  act(() => root.render(createElement(Harness, initial)));
  return {
    root,
    get state() { assert(current); return current; },
    close() { act(() => root.unmount()); },
  };
}

function initialState(): Props {
  return { initialEditingTemplate: null, initialFormData: emptyWorkflowTemplateFormData() };
}

afterAll(() => dom.window.close());

test('selects a template and keeps node edits immutable and ordered', () => {
  const mounted = mount(initialState());
  try {
    const original = node('审核', 1);
    const detail = {
      id: 18,
      name: '标准流程',
      description: '说明',
      is_default: false,
      node_count: 1,
      topic_count: 0,
      creator_name: '测试用户',
      base_fingerprint: 'a'.repeat(64),
      nodes: [original],
    };

    act(() => mounted.state.selectTemplate(detail));
    assert.equal(mounted.state.editingTemplate?.id, 18);
    assert.equal(mounted.state.formData.name, '标准流程');
    assert.notEqual(mounted.state.formData.nodes[0], original);

    act(() => mounted.state.addNode());
    assert.equal(mounted.state.formData.nodes[1].node_order, 2);
    act(() => mounted.state.updateNode(1, 'name', '负责人复核'));
    assert.equal(mounted.state.formData.nodes[1].name, '负责人复核');
    assert.equal(mounted.state.formData.nodes[1].node_order, 2);
    act(() => mounted.state.removeNode(0));
    assert.deepEqual(mounted.state.formData.nodes.map((item) => item.name), ['负责人复核']);
    assert.equal(original.name, '审核');
  } finally {
    mounted.close();
  }
});

test('restores create and update drafts while reset behavior stays explicit', () => {
  const mounted = mount(initialState());
  try {
    const createDraft: WorkflowTemplateCreatePayload = {
      name: '待创建', description: '未提交', nodes: [node('初审', 1)],
    };
    act(() => mounted.state.restoreCreate(createDraft, false));
    assert.equal(mounted.state.showCreateForm, true);
    assert.equal(mounted.state.formData.name, '待创建');

    act(() => mounted.state.resetEditor());
    assert.equal(mounted.state.showCreateForm, false);
    assert.equal(mounted.state.editingTemplate, null);
    assert.equal(mounted.state.formData.name, '待创建');

    act(() => mounted.state.restoreCreate(createDraft, true));
    assert.equal(mounted.state.showCreateForm, false);
    assert.equal(mounted.state.formData.name, '待创建');

    const template = {
      id: 23,
      name: '待更新',
      description: '服务器快照',
      is_default: false,
      node_count: 1,
      topic_count: 0,
      creator_name: '测试用户',
      base_fingerprint: 'b'.repeat(64),
      nodes: [node('复核', 1)],
    };
    act(() => mounted.state.restoreUpdate(template, createDraft));
    assert.equal(mounted.state.editingTemplate?.id, 23);
    assert.equal(mounted.state.showCreateForm, false);

    act(() => mounted.state.resetAfterCreate());
    assert.equal(mounted.state.editingTemplate, null);
    assert.equal(mounted.state.showCreateForm, false);
    assert.deepEqual(mounted.state.formData, { name: '', description: '', nodes: [] });
  } finally {
    mounted.close();
  }
});
