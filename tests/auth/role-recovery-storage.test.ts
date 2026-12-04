import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  clearRoleRecoveryMarker,
  loadPendingRoleCreateVerification,
  loadPendingRoleDeleteVerification,
  loadPendingRoleVerification,
  persistRoleDeleteRecovery,
  persistRoleRecovery,
  persistRoleUpdateRecovery,
  persistVerifiedRoleRecovery,
} from '../../src/pages/permission-management/roleRecoveryStorage.js';

function createRecoveryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('role recovery snapshot is saved and read back exactly', () => {
  const values = new Map<string, string>();
  const snapshot = { roleId: 12, name: '内容编辑', permissionIds: [3, 8] };
  persistVerifiedRoleRecovery({
    setItem: (key, value) => values.set(key, value),
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
  }, 'xmt:role-update-pending:v1:user:7', snapshot);

  assert.equal(values.get('xmt:role-update-pending:v1:user:7'), JSON.stringify(snapshot));
});

test('a silently dropped role recovery write fails closed', () => {
  assert.throws(() => persistVerifiedRoleRecovery({
    setItem: () => undefined,
    getItem: () => null,
    removeItem: () => undefined,
  }, 'xmt:role-create-pending:v1:user:7', { code: 'content_editor' }), /未能完整保存/);
});

test('a role recovery mismatch fails closed', () => {
  let saved = '';
  assert.throws(() => persistVerifiedRoleRecovery({
    setItem: (_key, value) => { saved = `${value} `; },
    getItem: () => saved,
    removeItem: () => undefined,
  }, 'xmt:role-delete-pending:v1:user:7', { roleId: 12, name: '内容编辑' }), /未能完整保存/);
});

test('role recovery read failure propagates to the handler before its API request', () => {
  assert.throws(() => persistVerifiedRoleRecovery({
    setItem: () => undefined,
    getItem: () => { throw new Error('storage unavailable'); },
    removeItem: () => undefined,
  }, 'xmt:role-update-pending:v1:user:7', { roleId: 12, name: '内容编辑', permissionIds: [] }), /storage unavailable/);
});

test('role recovery records keep create, update, and delete scopes separate by actor', () => {
  const storage = createRecoveryStorage();
  persistRoleRecovery(7, { code: 'content_editor', name: '内容编辑', description: '', permissionIds: [3] }, storage);
  persistRoleUpdateRecovery(7, { roleId: 12, name: '内容编辑', description: '', permissionIds: [3] }, storage);
  persistRoleDeleteRecovery(7, { roleId: 13, name: '审核员' }, storage);

  assert.equal(loadPendingRoleCreateVerification(7, storage)?.code, 'content_editor');
  assert.equal(loadPendingRoleVerification(7, storage)?.roleId, 12);
  assert.equal(loadPendingRoleDeleteVerification(7, storage)?.roleId, 13);
  assert.equal(loadPendingRoleCreateVerification(8, storage), null);
  assert.equal(loadPendingRoleVerification(8, storage), null);
  assert.equal(loadPendingRoleDeleteVerification(8, storage), null);
  assert.deepEqual([...storage.values.keys()].sort(), [
    'xmt:role-create-pending:v1:user:7',
    'xmt:role-delete-pending:v1:user:7',
    'xmt:role-update-pending:v1:user:7',
  ]);
});

test('role recovery readers reject malformed or incomplete records', () => {
  const storage = createRecoveryStorage();
  storage.setItem('xmt:role-create-pending:v1:user:7', JSON.stringify({ code: ' ', name: '内容编辑', description: '', permissionIds: [3] }));
  storage.setItem('xmt:role-update-pending:v1:user:7', JSON.stringify({ roleId: 12, name: '内容编辑', description: '', permissionIds: [0] }));
  storage.setItem('xmt:role-delete-pending:v1:user:7', '{invalid');

  assert.equal(loadPendingRoleCreateVerification(7, storage), null);
  assert.equal(loadPendingRoleVerification(7, storage), null);
  assert.equal(loadPendingRoleDeleteVerification(7, storage), null);
  assert.equal(loadPendingRoleCreateVerification(undefined, storage), null);
});

test('role recovery cleanup removes only the selected actor snapshot', () => {
  const storage = createRecoveryStorage();
  persistRoleRecovery(7, { code: 'content_editor', name: '内容编辑', description: '', permissionIds: [] }, storage);
  persistRoleRecovery(8, { code: 'reviewer', name: '审核员', description: '', permissionIds: [] }, storage);

  clearRoleRecoveryMarker('xmt:role-create-pending:v1:user:7', storage);

  assert.equal(loadPendingRoleCreateVerification(7, storage), null);
  assert.equal(loadPendingRoleCreateVerification(8, storage)?.code, 'reviewer');
});
