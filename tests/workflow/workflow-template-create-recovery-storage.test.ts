import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  persistWorkflowTemplateCreateRecovery,
  readWorkflowTemplateCreateRecovery,
  removeWorkflowTemplateCreateRecovery,
  workflowTemplateCreateRecoveryStorageKey,
  type WorkflowTemplateCreateRecovery,
  type WorkflowTemplateCreateRecoveryStorage,
} from '../../src/pages/workflowTemplateCreateRecovery';

class MemoryStorage implements WorkflowTemplateCreateRecoveryStorage {
  private values = new Map<string, string>();
  dropNextWrite = false;
  failReads = false;

  getItem(key: string) {
    if (this.failReads) throw new Error('storage unavailable');
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.dropNextWrite) {
      this.dropNextWrite = false;
      return;
    }
    this.values.set(key, value);
  }
  removeItem(key: string) { this.values.delete(key); }
}

const requestA = '123e4567-e89b-42d3-a456-426614174000';
const requestB = '223e4567-e89b-42d3-a456-426614174000';

function makeRecovery(overrides: Partial<WorkflowTemplateCreateRecovery> = {}): WorkflowTemplateCreateRecovery {
  return {
    version: 1,
    actorId: 17,
    requestId: requestA,
    payload: {
      name: '基础审核流程',
      description: '适用于常规选题审核。',
      nodes: [{
        name: '内容审核',
        node_order: 0,
        status_from: 'pending',
        status_to: 'approved',
        approver_type: 'role',
        approver_value: 'editor',
        is_required: true,
      }],
    },
    ...overrides,
  };
}

test('create recovery round-trips per actor and normalizes the request id', () => {
  const storage = new MemoryStorage();
  const recovery = makeRecovery();
  persistWorkflowTemplateCreateRecovery(storage, recovery);
  assert.deepEqual(readWorkflowTemplateCreateRecovery(storage, 17), recovery);
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 18), null);

  storage.setItem(workflowTemplateCreateRecoveryStorageKey(17), JSON.stringify({ ...recovery, requestId: requestA.toUpperCase() }));
  assert.deepEqual(readWorkflowTemplateCreateRecovery(storage, 17), recovery);
});

test('create recovery rejects malformed, cross-actor, oversized, and invalid-payload records', () => {
  const storage = new MemoryStorage();
  const key = workflowTemplateCreateRecoveryStorageKey(17);
  storage.setItem(key, '{');
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');

  storage.setItem(key, JSON.stringify({ ...makeRecovery(), actorId: 18 }));
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');

  storage.setItem(key, JSON.stringify({ ...makeRecovery(), requestId: 'not-a-uuid' }));
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');

  storage.setItem(key, JSON.stringify({ ...makeRecovery(), payload: { name: '流程', description: '', nodes: [{}] } }));
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');

  storage.setItem(key, 'x'.repeat(200_001));
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');
});

test('create recovery persistence verifies the stored request and payload', () => {
  const storage = new MemoryStorage();
  storage.dropNextWrite = true;
  assert.throws(() => persistWorkflowTemplateCreateRecovery(storage, makeRecovery()), /未能完整保存/);
});

test('create recovery removal preserves a newer request marker', () => {
  const storage = new MemoryStorage();
  const stale = makeRecovery();
  const current = makeRecovery({ requestId: requestB });
  persistWorkflowTemplateCreateRecovery(storage, current);
  removeWorkflowTemplateCreateRecovery(storage, stale);
  assert.deepEqual(readWorkflowTemplateCreateRecovery(storage, 17), current);
});

test('create recovery reads fail closed when storage is unavailable', () => {
  const storage = new MemoryStorage();
  storage.failReads = true;
  assert.equal(readWorkflowTemplateCreateRecovery(storage, 17), 'invalid');
  assert.equal(readWorkflowTemplateCreateRecovery(null, 17), 'invalid');
  assert.equal(readWorkflowTemplateCreateRecovery(null, null), null);
});

test('create recovery removal is best effort when storage fails', () => {
  const storage = new MemoryStorage();
  storage.failReads = true;
  assert.doesNotThrow(() => removeWorkflowTemplateCreateRecovery(storage, makeRecovery()));
});
