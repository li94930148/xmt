import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'vitest';
import {
  markWorkflowTemplateUpdateRecoveryRejected,
  persistWorkflowTemplateUpdateRecovery,
  workflowTemplateUpdateRecoveryStorageKey,
  workflowTemplateUpdateRejectedRecoveryStorageKey,
  createWorkflowTemplateUpdateFingerprint,
  createWorkflowTemplateUpdateRequestFingerprint,
  type SessionStorageLike,
  type WorkflowTemplateUpdateRecovery,
} from '../../src/pages/workflowTemplateUpdateRecovery';
import {
  WORKFLOW_TEMPLATE_DELETE_RECOVERY_VERSION,
  workflowTemplateDeleteRecoveryStorageKey,
  type WorkflowTemplateDeleteRecovery,
} from '../../src/pages/workflowTemplateDeleteRecovery';
import {
  markUpdateRecoveryRejected,
  persistDeleteRecovery,
  persistUpdateRecovery,
  readDeleteRecoveryForActor,
  readUpdateRecoveryForActor,
  removeDeleteRecovery,
  removeUpdateRecovery,
  type WorkflowTemplateRecoveryBrowserStorage,
} from '../../src/pages/workflowDesigner/workflowTemplateRecoveryBrowserStorage';

class MemoryStorage implements SessionStorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const makeStorage = (
  session: SessionStorageLike | (() => never) | null,
  local: SessionStorageLike | (() => never) | null,
): WorkflowTemplateRecoveryBrowserStorage => ({
  getSessionStorage: () => typeof session === 'function' ? session() : session,
  getLocalStorage: () => typeof local === 'function' ? local() : local,
});

const rejectStorageAccess = () => { throw new Error('storage access denied'); };

const payload = {
  name: '隔离模板更新',
  description: '浏览器存储适配边界',
  nodes: [{
    id: 14,
    name: '负责人审核',
    node_order: 1,
    status_from: 'pending',
    status_to: 'approved',
    approver_type: 'role' as const,
    approver_value: 'director',
    is_required: true,
  }],
};
const basePayload = { ...payload, name: '更新前模板' };

async function makeUpdateRecovery(actorId = 31): Promise<WorkflowTemplateUpdateRecovery> {
  const baseFingerprint = await createWorkflowTemplateUpdateFingerprint(basePayload, webcrypto);
  const requestFingerprint = await createWorkflowTemplateUpdateRequestFingerprint(payload, baseFingerprint, webcrypto);
  return {
    version: 1,
    actorId,
    templateId: 310,
    requestId: 'a3f6fdc1-5168-4698-b34e-8aed3e4a1c39',
    requestFingerprint,
    baseFingerprint,
    payload,
    basePayload,
    rejected: false,
  };
}

test('delete recovery browser storage keeps actor scoping and fails closed when session storage is unavailable', () => {
  const session = new MemoryStorage();
  const recovery: WorkflowTemplateDeleteRecovery = {
    version: WORKFLOW_TEMPLATE_DELETE_RECOVERY_VERSION,
    actorId: 31,
    templateId: 310,
    name: '待删除模板',
  };
  const browserStorage = makeStorage(session, null);
  session.setItem(workflowTemplateDeleteRecoveryStorageKey(31), JSON.stringify(recovery));

  assert.deepEqual(readDeleteRecoveryForActor(31, browserStorage), recovery);
  assert.equal(readDeleteRecoveryForActor(32, browserStorage), null);
  assert.equal(readDeleteRecoveryForActor(31, makeStorage(rejectStorageAccess, null)), 'invalid');
  assert.equal(readDeleteRecoveryForActor(31, null), null);
  assert.throws(() => persistDeleteRecovery(recovery, null), /无法安全保存删除请求/);
  assert.equal(removeDeleteRecovery(recovery, null), false);
});

test('update recovery browser storage retains session writes and actor-isolated reads', async () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  const recovery = await makeUpdateRecovery();
  const browserStorage = makeStorage(session, local);

  persistUpdateRecovery(recovery, browserStorage);
  assert.deepEqual(readUpdateRecoveryForActor(31, browserStorage), recovery);
  assert.equal(readUpdateRecoveryForActor(32, browserStorage), null);
  assert.equal(session.getItem(workflowTemplateUpdateRecoveryStorageKey(31)) !== null, true);
  assert.equal(removeUpdateRecovery(recovery, browserStorage), true);
  assert.equal(readUpdateRecoveryForActor(31, browserStorage), null);
});

test('update recovery reads a rejected local marker when session storage access is denied', async () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  const recovery = await makeUpdateRecovery();
  persistWorkflowTemplateUpdateRecovery(session, local, recovery);
  markWorkflowTemplateUpdateRecoveryRejected(session, local, recovery);

  const browserStorage = makeStorage(rejectStorageAccess, local);
  const stored = readUpdateRecoveryForActor(31, browserStorage);
  assert.ok(stored && stored !== 'invalid');
  assert.equal(stored.rejected, true);
  assert.equal(local.getItem(workflowTemplateUpdateRejectedRecoveryStorageKey(31)) !== null, true);
  assert.equal(markUpdateRecoveryRejected(recovery, null), null);
});

test('update recovery access errors stay fail-closed and never attempt a write without session storage', async () => {
  const recovery = await makeUpdateRecovery();
  const inaccessible = makeStorage(rejectStorageAccess, rejectStorageAccess);

  assert.equal(readUpdateRecoveryForActor(31, inaccessible), 'invalid');
  assert.throws(() => persistUpdateRecovery(recovery, makeStorage(rejectStorageAccess, new MemoryStorage())));
  assert.equal(removeUpdateRecovery(recovery, inaccessible), false);
});
