import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { persistVerifiedUserRecovery } from '../../src/pages/users/userRecoveryStorage.js';
import { buildLegacyUserEditPatch, buildUserEditPatch } from '../../src/pages/users/userTypes.js';
import { persistUserEditRecovery, readUserEditRecovery, userEditRecoveryStorageKey } from '../../src/pages/users/userRecovery.js';
import type { User } from '../../src/types';
import type { UserFormData } from '../../src/pages/users/userTypes.js';

test('user recovery marker is written and read back exactly', () => {
  const values = new Map<string, string>();
  persistVerifiedUserRecovery({
    setItem: (key, value) => values.set(key, value),
    getItem: (key) => values.get(key) ?? null,
  }, 'xmt:user-create-pending:v1:user:7', { requestId: 'request-1', username: 'editor' });

  assert.equal(
    values.get('xmt:user-create-pending:v1:user:7'),
    JSON.stringify({ requestId: 'request-1', username: 'editor' }),
  );
});

test('a silently dropped recovery marker fails closed', () => {
  let writes = 0;
  assert.throws(() => persistVerifiedUserRecovery({
    setItem: () => { writes += 1; },
    getItem: () => null,
  }, 'xmt:user-update-pending:v1:actor:7', { requestId: 'request-2' }), /未能完整保存/);
  assert.equal(writes, 1);
});

test('a mismatched recovery marker fails closed', () => {
  let saved = '';
  assert.throws(() => persistVerifiedUserRecovery({
    setItem: (_key, value) => { saved = `${value} `; },
    getItem: () => saved,
  }, 'xmt:user-delete-pending:v1:actor:7', { requestId: 'request-3' }), /未能完整保存/);
});

test('storage read failure propagates so callers do not issue a write request', () => {
  let writes = 0;
  assert.throws(() => persistVerifiedUserRecovery({
    setItem: () => { writes += 1; },
    getItem: () => { throw new Error('storage unavailable'); },
  }, 'xmt:user-toggle-pending:v1:actor:7', { requestId: 'request-4' }), /storage unavailable/);
  assert.equal(writes, 1);
});

test('user profile edits only submit fields that actually changed', () => {
  const user: User = {
    id: 7,
    username: 'editor',
    email: 'editor@example.invalid',
    role: 'member',
    name: '成员七',
    enabled: false,
    created_at: '',
    updated_at: '',
  };
  const form: UserFormData = {
    username: user.username,
    password: '',
    email: user.email,
    role: 'camera',
    name: '成员七',
    enabled: user.enabled,
  };

  assert.deepEqual(buildUserEditPatch(user, form), { role: 'camera' }, 'changing a role does not resend the unchanged disabled state');
  assert.deepEqual(buildUserEditPatch(user, { ...form, role: user.role, name: '新姓名' }), { name: '新姓名' });
  assert.deepEqual(buildUserEditPatch(user, { ...form, role: user.role, enabled: true }), { enabled: true });
  assert.deepEqual(buildUserEditPatch(user, { ...form, role: user.role, name: user.name }), {}, 'unchanged fields are omitted');
});

test('user edit recovery keeps the exact sparse request patch and accepts legacy records', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  try {
    const user: User = {
      id: 7,
      username: 'editor',
      email: 'editor@example.invalid',
      role: 'member',
      name: '成员七',
      enabled: true,
      created_at: '',
      updated_at: '',
    };
    const form: UserFormData = {
      username: user.username,
      password: 'temporary-secret',
      email: user.email,
      role: user.role,
      name: '新姓名',
      enabled: user.enabled,
    };
    persistUserEditRecovery(3, user, 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a52', form, { name: '新姓名' });
    const current = readUserEditRecovery(3);
    assert.deepEqual(current?.updatePatch, { name: '新姓名' });
    assert.equal(values.get(userEditRecoveryStorageKey(3))?.includes('temporary-secret'), false, 'passwords are never persisted in recovery data');

    values.set(userEditRecoveryStorageKey(3), JSON.stringify({
      version: 1,
      actorId: 3,
      requestId: 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a53',
      targetUserId: 7,
      username: 'editor',
      email: 'editor@example.invalid',
      role: 'member',
      name: '旧姓名',
      enabled: true,
      hasPassword: false,
    }));
    const legacy = readUserEditRecovery(3);
    assert.equal(legacy?.updatePatch, undefined, 'older unresolved requests remain readable');
    assert.deepEqual(buildLegacyUserEditPatch({ ...form, password: '' }), {
      email: 'editor@example.invalid', role: 'member', name: '新姓名', enabled: true,
    }, 'legacy request retries keep their original full-field shape');
  } finally {
    vi.unstubAllGlobals();
  }
});
