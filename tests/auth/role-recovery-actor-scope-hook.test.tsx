import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import {
  persistRoleDeleteRecovery,
  persistRoleRecovery,
  persistRoleUpdateRecovery,
} from '../../src/pages/permission-management/roleRecoveryStorage.js';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [{ createRoot }, { useRoleRecoveryActorScope }] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/permission-management/useRoleRecoveryActorScope.js'),
]);

type HookState = ReturnType<typeof useRoleRecoveryActorScope>;
type HarnessProps = { actorId: number; onRender: (state: HookState) => void };

function Harness(props: HarnessProps) {
  const state = useRoleRecoveryActorScope(props.actorId);
  props.onRender(state);
  return null;
}

afterAll(() => dom.window.close());

test('role recovery state reloads on actor switch and ignores late updates from the prior actor', async () => {
  persistRoleRecovery(7, { code: 'writer', name: '撰稿', description: '', permissionIds: [3] });
  persistRoleUpdateRecovery(7, { roleId: 12, name: '撰稿', description: '', permissionIds: [3] });
  persistRoleDeleteRecovery(8, { roleId: 22, name: '审核员' });

  const container = document.getElementById('root')!;
  const root = createRoot(container);
  let current: HookState | null = null;
  const render = (actorId: number) => createElement(Harness, { actorId, onRender: (state) => { current = state; } });

  await act(async () => root.render(render(7)));
  assert.equal(current?.actorScopeReady, true);
  assert.equal(current?.pendingRoleCreateVerification?.code, 'writer');
  assert.equal(current?.pendingRoleVerification?.roleId, 12);
  const updateFromPriorActor = current!.setPendingRoleCreateVerification;

  await act(async () => root.render(render(8)));

  assert.equal(current?.actorScopeReady, true);
  assert.equal(current?.pendingRoleCreateVerification, null);
  assert.equal(current?.pendingRoleVerification, null);
  assert.equal(current?.pendingRoleDeleteVerification?.roleId, 22);
  await act(async () => updateFromPriorActor({
    code: 'wrong-scope', name: '旧账号结果', description: '', permissionIds: [],
    readError: null, observedRole: null, notFound: true,
  }));

  assert.equal(current?.pendingRoleCreateVerification, null);
  assert.equal(dom.window.sessionStorage.getItem('xmt:role-create-pending:v1:user:8'), null);
  assert.notEqual(dom.window.sessionStorage.getItem('xmt:role-create-pending:v1:user:7'), null);

  await act(async () => root.render(render(7)));
  assert.equal(current?.pendingRoleCreateVerification?.code, 'writer');
  await act(async () => updateFromPriorActor({
    code: 'stale-after-return', name: '旧会话迟到结果', description: '', permissionIds: [],
    readError: null, observedRole: null, notFound: true,
  }));
  assert.equal(current?.pendingRoleCreateVerification?.code, 'writer');
  await act(async () => root.unmount());
});
