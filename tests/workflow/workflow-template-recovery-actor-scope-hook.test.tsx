import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { afterAll, test } from 'vitest';
import { act, createElement, useRef } from 'react';
import { JSDOM } from 'jsdom';
import {
  persistWorkflowTemplateDeleteRecovery,
  workflowTemplateDeleteRecoveryStorageKey,
} from '../../src/pages/workflowTemplateDeleteRecovery';
import {
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  persistWorkflowTemplateUpdateRecovery,
  workflowTemplateUpdateRecoveryStorageKey,
  type WorkflowTemplateUpdateRecovery,
} from '../../src/pages/workflowTemplateUpdateRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useWorkflowTemplateRecoveryActorScope }, { readDeleteRecoveryForActor, readUpdateRecoveryForActor }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/workflowDesigner/useWorkflowTemplateRecoveryActorScope'),
  import('../../src/pages/workflowDesigner/workflowTemplateRecoveryBrowserStorage'),
]);

const payload = {
  name: '账号 B 待恢复模板',
  description: '恢复内容只属于当前账号',
  nodes: [{
    name: '负责人审核',
    node_order: 1,
    status_from: 'pending',
    status_to: 'approved',
    approver_type: 'role' as const,
    approver_value: 'director',
    is_required: true,
  }],
};
const basePayload = { ...payload, name: '账号 B 更新前模板' };

async function makeUpdateRecovery(actorId: number): Promise<WorkflowTemplateUpdateRecovery> {
  const baseFingerprint = await createWorkflowTemplateUpdateFingerprint(basePayload, webcrypto);
  const requestFingerprint = await createWorkflowTemplateUpdateRequestFingerprint(payload, baseFingerprint, webcrypto);
  return {
    version: 1,
    actorId,
    templateId: actorId * 10,
    requestId: 'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
    requestFingerprint,
    baseFingerprint,
    payload,
    basePayload,
    rejected: false,
  };
}

type HookState = ReturnType<typeof useWorkflowTemplateRecoveryActorScope>;
type HarnessProps = { userId: number | null; onRender: (state: HookState) => void; restoreCalls: number[]; clearEditorCalls: number[]; clearDeleteCalls: number[] };

function Harness(props: HarnessProps) {
  const currentUserIdRef = useRef(props.userId);
  currentUserIdRef.current = props.userId;
  const state = useWorkflowTemplateRecoveryActorScope({
    currentUserId: props.userId,
    initialUpdateRecovery: readUpdateRecoveryForActor(props.userId),
    initialDeleteRecovery: readDeleteRecoveryForActor(props.userId),
    isCurrentActor: (actorId) => currentUserIdRef.current === actorId,
    restoreUpdate: (recovery) => props.restoreCalls.push(recovery.actorId),
    clearEditingTemplate: () => props.clearEditorCalls.push(1),
    clearDeleteTarget: () => props.clearDeleteCalls.push(1),
  });
  props.onRender(state);
  return null;
}

afterAll(() => dom.window.close());

test('recovery actor scope switches to the new account and does not carry the prior editor or delete target', async () => {
  const updateRecovery = await makeUpdateRecovery(42);
  const deleteRecovery = { version: 1 as const, actorId: 42, templateId: 421, name: '账号 B 删除待核实模板' };
  persistWorkflowTemplateUpdateRecovery(dom.window.sessionStorage, dom.window.localStorage, updateRecovery);
  persistWorkflowTemplateDeleteRecovery(dom.window.sessionStorage, deleteRecovery);

  const container = document.getElementById('root')!;
  const root = createRoot(container);
  let current: HookState | null = null;
  const restoreCalls: number[] = [];
  const clearEditorCalls: number[] = [];
  const clearDeleteCalls: number[] = [];
  const props = (userId: number): HarnessProps => ({ userId, onRender: (state) => { current = state; }, restoreCalls, clearEditorCalls, clearDeleteCalls });

  await act(async () => root.render(createElement(Harness, props(41))));
  assert.equal(current?.pendingUpdateRecovery, null);
  await act(async () => root.render(createElement(Harness, props(42))));

  assert.equal(current?.pendingUpdateRecovery?.actorId, 42);
  assert.equal(current?.pendingDeleteRecovery?.actorId, 42);
  assert.equal(current?.updateRecoveryState, 'checking');
  assert.equal(current?.deleteRecoveryState, 'checking');
  assert.equal(current?.updateRecoveryActorReady, true);
  assert.deepEqual(restoreCalls, [42]);
  assert.equal(clearDeleteCalls.length, 1);
  assert.equal(current?.isCurrentTemplateUpdateRecovery(updateRecovery), true);
  assert.equal(current?.isCurrentTemplateDeleteRecovery(deleteRecovery), true);

  await act(async () => root.unmount());
});

test('recovery actor scope locks corrupt records and clears the previous editor when the new account has no update recovery', async () => {
  dom.window.sessionStorage.setItem(workflowTemplateUpdateRecoveryStorageKey(43), '{bad-json');
  dom.window.sessionStorage.setItem(workflowTemplateDeleteRecoveryStorageKey(43), '{bad-json');
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  let current: HookState | null = null;
  const restoreCalls: number[] = [];
  const clearEditorCalls: number[] = [];
  const clearDeleteCalls: number[] = [];
  const props = (userId: number): HarnessProps => ({ userId, onRender: (state) => { current = state; }, restoreCalls, clearEditorCalls, clearDeleteCalls });

  await act(async () => root.render(createElement(Harness, props(42))));
  await act(async () => root.render(createElement(Harness, props(43))));

  assert.equal(current?.pendingUpdateRecovery, null);
  assert.equal(current?.pendingDeleteRecovery, null);
  assert.equal(current?.updateRecoveryInvalid, true);
  assert.equal(current?.deleteRecoveryInvalid, true);
  assert.equal(current?.updateRecoveryActorReady, true);
  assert.deepEqual(restoreCalls, []);
  assert.equal(clearEditorCalls.length, 1);
  assert.equal(clearDeleteCalls.length, 1);
  assert.equal(current?.isCurrentTemplateUpdateActor(42), false);
  assert.equal(current?.isCurrentTemplateDeleteActor(43), true);

  await act(async () => root.unmount());
});
