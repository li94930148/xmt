import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import {
  isProductionUpdateRecord,
  loadPendingProductionCreateVerification,
  loadPendingProductionUpdateVerification,
  matchesProductionUpdateOriginal,
  matchesProductionUpdateTarget,
  persistPendingProductionCreateVerification,
  persistPendingProductionUpdateVerification,
  removeStoredProductionCreateVerification,
  removeStoredProductionUpdateVerification,
  snapshotProductionRecord,
  type PendingProductionCreateVerification,
  type PendingProductionUpdateVerification,
} from '../../src/pages/production/productionListRecovery';
import type { Production } from '../../src/types';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const storage = new MemoryStorage();

function installStorage(next: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = storage) {
  vi.stubGlobal('window', { sessionStorage: next });
  vi.stubGlobal('sessionStorage', next);
}

const production: Production = {
  id: 42,
  topic_id: 7,
  version: 'v1.0',
  content: '<p>原稿</p>',
  status: 'draft',
  file_path: null,
  content_json: null,
  content_markdown: null,
  operator_id: null,
  operator_name: '历史用户',
  topic_title: '验收选题',
  topic_status: 'production',
  created_at: '2026-11-20 09:00:00',
  updated_at: '2026-11-20 09:00:00',
};

afterEach(() => {
  storage.removeItem('xmt:production-create-pending:v1:user:21');
  storage.removeItem('xmt:production-update-pending:v1:user:21');
  vi.unstubAllGlobals();
});

test('create recovery is actor scoped and reload always requires a read-only check', () => {
  installStorage();
  const pending: PendingProductionCreateVerification = {
    clientRequestId: '7de57aca-8a68-42f6-83dd-b76af565c950',
    userId: 21,
    payload: { topic_id: 7, version: 'v1.0', content: '<p>保留稿</p>', status: 'draft' },
    topicTitle: '验收选题',
    page: 3,
    status: 'ready',
    readError: null,
  };

  persistPendingProductionCreateVerification(pending);

  assert.deepEqual(loadPendingProductionCreateVerification(21), { ...pending, status: 'uncertain', readError: null });
  assert.equal(loadPendingProductionCreateVerification(22), null);
  removeStoredProductionCreateVerification(21, 'another-request');
  assert.ok(loadPendingProductionCreateVerification(21), 'a different request cannot clear the recovery marker');
  removeStoredProductionCreateVerification(21, pending.clientRequestId);
  assert.equal(loadPendingProductionCreateVerification(21), null);
});

test('update recovery validates snapshots and checks exact original or intended server state', () => {
  installStorage();
  assert.equal(isProductionUpdateRecord(production), true, 'historical rows without an operator ID remain readable');
  const original = snapshotProductionRecord(production);
  const pending: PendingProductionUpdateVerification = {
    id: production.id,
    userId: 21,
    page: 2,
    topicTitle: production.topic_title,
    targetTopicTitle: production.topic_title,
    targetTopicStatus: production.topic_status,
    targetOperatorName: '当前用户',
    original,
    payload: { topic_id: 7, version: 'v1.1', content: '<p>更新稿</p>', status: 'draft' },
    status: 'checking',
    readError: null,
  };

  persistPendingProductionUpdateVerification(pending);
  assert.equal(loadPendingProductionUpdateVerification(22), null);
  assert.equal(loadPendingProductionUpdateVerification(21)?.status, 'uncertain');
  assert.equal(matchesProductionUpdateOriginal(production, pending), true);
  assert.equal(matchesProductionUpdateTarget({
    ...production,
    version: pending.payload.version,
    content: pending.payload.content,
    content_json: pending.payload.content,
    content_markdown: pending.payload.content,
    operator_id: pending.userId,
    operator_name: pending.targetOperatorName,
  }, pending), true);
  removeStoredProductionUpdateVerification(21, 99);
  assert.ok(loadPendingProductionUpdateVerification(21));
  removeStoredProductionUpdateVerification(21, production.id);
  assert.equal(loadPendingProductionUpdateVerification(21), null);
});

test('malformed request IDs and invalid update snapshots are not restored', () => {
  installStorage();
  storage.setItem('xmt:production-create-pending:v1:user:21', JSON.stringify({
    clientRequestId: 'not-a-uuid', userId: 21, payload: { topic_id: 7, version: 'v1.0', content: 'x', status: 'draft' }, topicTitle: 'x', page: 1,
  }));
  storage.setItem('xmt:production-update-pending:v1:user:21', JSON.stringify({ id: 42, userId: 21, page: 1, original: {}, payload: {} }));

  assert.equal(loadPendingProductionCreateVerification(21), null);
  assert.equal(loadPendingProductionUpdateVerification(21), null);
});

test('failed recovery read-back blocks a create or update from proceeding', () => {
  installStorage({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  const create: PendingProductionCreateVerification = {
    clientRequestId: '7de57aca-8a68-42f6-83dd-b76af565c950', userId: 21,
    payload: { topic_id: 7, version: 'v1.0', content: '稿', status: 'draft' }, topicTitle: '选题', page: 1, status: 'uncertain', readError: null,
  };
  const update: PendingProductionUpdateVerification = {
    id: 42, userId: 21, page: 1, topicTitle: '选题', targetTopicTitle: '选题', targetTopicStatus: 'production', targetOperatorName: '用户',
    original: snapshotProductionRecord(production), payload: { topic_id: 7, version: 'v1.1', content: '新稿', status: 'draft' }, status: 'saving', readError: null,
  };

  assert.throws(() => persistPendingProductionCreateVerification(create), /恢复状态未能完整保存/);
  assert.throws(() => persistPendingProductionUpdateVerification(update), /恢复状态未能完整保存/);
});
