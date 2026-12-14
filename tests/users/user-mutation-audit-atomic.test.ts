import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { test } from 'vitest';
import { getApiErrorMessage, readApiResponse, unwrapApiResponse } from '../../src/api/response';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('API response envelope adapter supports new and legacy payloads', () => {
  const roles = [{ id: 1, name: '管理员' }];
  assert.equal(unwrapApiResponse<typeof roles>({ success: true, data: roles }), roles);
  assert.equal(unwrapApiResponse<typeof roles>(roles), roles);
  assert.equal(getApiErrorMessage({ success: false, message: '角色读取失败' }, '备用提示'), '角色读取失败');
  assert.equal(getApiErrorMessage({ success: false, error: '权限不足' }, '备用提示'), '权限不足');
  assert.equal(getApiErrorMessage({ success: false, error: { message: '角色已删除' } }, '备用提示'), '角色已删除');
  assert.equal(getApiErrorMessage(null, '备用提示'), '备用提示');
  assert.throws(() => unwrapApiResponse({ success: false, error: '权限不足' }), /权限不足/);
});

test('API response reader surfaces standardized server errors and unwraps success bodies', async () => {
  const success = new Response(JSON.stringify({ success: true, data: { saved: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.deepEqual(await readApiResponse(success, '请求失败'), { saved: true });

  const conflict = new Response(JSON.stringify({ success: false, error: '请求编号冲突', code: 'CONFLICT' }), {
    status: 409,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(readApiResponse(conflict, '请求失败'), /请求编号冲突/);
});

test('user mutations and audit writes remain atomic and recoverable', async () =>
  withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-user-audit-atomic-'));
process.env.XMT_DB_PATH = path.join(directory, 'user-audit-atomic.db');
process.env.JWT_SECRET = 'user-audit-atomic-isolated-test-secret';

const { initDatabase, closeDatabase } = await import('../../api/database/db.js');
const { execute, executeInsert, queryAll, queryOne } = await import('../../api/database/utils.js');
const { clearPermissionCache } = await import('../../api/middleware/permissions.js');
const { default: routes } = await import('../../api/routes/users.js');
const { default: roleRoutes } = await import('../../api/routes/roles.js');
const { default: permissionRoutes } = await import('../../api/routes/permissions.js');
const { signToken } = await import('../../api/utils/jwt.js');

await initDatabase();
const adminId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['user-audit-admin', 'unused', 'user-audit@example.invalid', 'admin', '隔离用户管理员'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
clearPermissionCache();

const targetId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['user-audit-target', 'unused', 'target@example.invalid', 'member', '原用户名称'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [targetId, 'member']);
const profileTargetId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['user-profile-target', 'unused', 'profile-target@example.invalid', 'member', '双角色原姓名'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code IN (?,?)', [profileTargetId, 'member', 'director']);
await execute(`INSERT INTO auth_sessions(id,user_id,client_type,created_at,last_seen_at,idle_expires_at,absolute_expires_at)
  VALUES('user-profile-edit-session',?,'web','2026-10-22 10:00:00','2026-10-22 10:00:00','2026-10-23 10:00:00','2026-11-22 10:00:00')`, [profileTargetId]);
const disabledProfileTargetId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,0,0)',
  ['user-disabled-profile-target', 'unused', 'disabled-profile@example.invalid', 'member', '停用成员原姓名'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [disabledProfileTargetId, 'member']);
const otherAdminId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['user-audit-other-admin', 'unused', 'other-admin@example.invalid', 'admin', '另一隔离管理员'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [otherAdminId, 'admin']);
clearPermissionCache();

const app = express();
app.use(express.json());
let loseNextUserUpdateResponse = false;
let loseNextUserCreateResponse = false;
let loseNextUserDeleteResponse = false;
app.use('/api/users', (req, res, next) => {
  if (req.method === 'PUT' || req.method === 'POST' || req.method === 'DELETE') {
    const sendJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if ((req.method === 'PUT' && loseNextUserUpdateResponse && req.path === `/${targetId}`)
        || (req.method === 'POST' && loseNextUserCreateResponse && req.path === '/')
        || (req.method === 'DELETE' && loseNextUserDeleteResponse && req.path !== '/')) {
        if (req.method === 'PUT') loseNextUserUpdateResponse = false;
        else if (req.method === 'POST') loseNextUserCreateResponse = false;
        else loseNextUserDeleteResponse = false;
        res.statusCode = 503;
      }
      return sendJson(body);
    }) as typeof res.json;
  }
  next();
});
app.use('/api/users', routes);
app.use('/api/roles', roleRoutes);
app.use('/api/permissions', permissionRoutes);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const address = server.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/users`;
const rolesBase = `http://127.0.0.1:${address.port}/api/roles`;
const permissionsBase = `http://127.0.0.1:${address.port}/api/permissions`;
const headers = {
  Authorization: `Bearer ${signToken({ userId: adminId })}`,
  'Content-Type': 'application/json',
};
const otherAdminHeaders = {
  Authorization: `Bearer ${signToken({ userId: otherAdminId })}`,
  'Content-Type': 'application/json',
};

async function createUser(username: string, clientRequestId?: string) {
  return fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify({ username, password: 'isolated-password', email: `${username}@example.invalid`, role: 'member', name: '隔离新用户', ...(clientRequestId ? { client_request_id: clientRequestId } : {}) }),
  });
}

async function countActivity(action: string, detailLike: string) {
  return Number((await queryOne<{ count: number }>(
    'SELECT COUNT(*) AS count FROM activity_log WHERE user_id=? AND action=? AND target=? AND detail LIKE ?',
    [adminId, action, 'user', detailLike],
  ))?.count || 0);
}

async function countRoleActivity(action: string, target: string, detailLike: string) {
  return Number((await queryOne<{ count: number }>(
    'SELECT COUNT(*) AS count FROM activity_log WHERE user_id=? AND action=? AND target=? AND detail LIKE ?',
    [adminId, action, target, detailLike],
  ))?.count || 0);
}

async function assertRoleActivityVisible(action: string, target: string, detailLike: string) {
  const response = await fetch(`${base}/logs`, { headers });
  assert.equal(response.status, 200, 'authorized administrators can read the activity log');
  const body = await response.json() as {
    success: boolean;
    data: Array<{ user_id: number; action: string; target: string; detail: string }>;
    pagination: { page: number; limit: number; total: number };
  };
  assert.equal(body.success, true, 'activity logs use the standard response envelope');
  assert.ok(body.pagination.total >= body.data.length, 'activity log pagination is included in response metadata');
  assert.ok(body.data.some((entry) => entry.user_id === adminId
    && entry.action === action
    && entry.target === target
    && entry.detail.includes(detailLike)), `the activity log exposes ${target} change ${detailLike}`);
}

function assertNoStore(response: Response, context: string) {
  assert.equal(response.headers.get('Cache-Control'), 'no-store', `${context} must not be cached`);
}

try {
  const memberRole = await queryOne<{ id: number }>(`SELECT id FROM roles WHERE code='member'`);
  const directorRole = await queryOne<{ id: number }>(`SELECT id FROM roles WHERE code='director'`);
  const cameraRole = await queryOne<{ id: number }>(`SELECT id FROM roles WHERE code='camera'`);
  const userLogsPermission = await queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code='user:logs'`);
  const roleUserCreatePermission = await queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code='user:create'`);
  const systemPermission = await queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code='system:permission'`);
  assert.ok(memberRole?.id && directorRole?.id && cameraRole?.id && userLogsPermission?.id && roleUserCreatePermission?.id && systemPermission?.id);

  const profileBefore = await queryOne<{ auth_version: number }>('SELECT auth_version FROM users WHERE id=?', [profileTargetId]);
  const profileEditRequestId = 'c01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a51';
  const nameOnlyEdit = await fetch(`${base}/${profileTargetId}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ name: '双角色新姓名', client_request_id: profileEditRequestId }),
  });
  assert.equal(nameOnlyEdit.status, 200, 'a profile edit can update a user without resending unchanged enabled/role fields');
  assert.deepEqual(await queryOne<{ role: string; name: string }>('SELECT role,name FROM users WHERE id=?', [profileTargetId]), {
    role: 'member', name: '双角色新姓名',
  });
  assert.deepEqual(
    (await queryAll<{ role_id: number }>('SELECT role_id FROM user_roles WHERE user_id=? ORDER BY role_id', [profileTargetId])).map((row) => row.role_id),
    [memberRole.id, directorRole.id].sort((left, right) => left - right),
    'changing a name preserves every attached role',
  );
  assert.equal(Number((await queryOne<{ auth_version: number }>('SELECT auth_version FROM users WHERE id=?', [profileTargetId]))?.auth_version), Number(profileBefore?.auth_version),
    'a name-only edit does not invalidate account identity');
  assert.equal(Number((await queryOne<{ identity_changed: number }>(
    'SELECT identity_changed FROM user_update_request_keys WHERE client_request_id=?', [profileEditRequestId],
  ))?.identity_changed), 0, 'a profile-only request records that authentication state did not change');
  assert.equal((await queryOne<{ revoked_at: string | null }>("SELECT revoked_at FROM auth_sessions WHERE id='user-profile-edit-session'"))?.revoked_at, null,
    'a name-only edit preserves the existing login session');
  assert.equal(await countActivity('update', '%user-profile-target%'), 1);
  const replayedNameOnlyEdit = await fetch(`${base}/${profileTargetId}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ name: '双角色新姓名', client_request_id: profileEditRequestId }),
  });
  assert.deepEqual(await replayedNameOnlyEdit.json(), { success: true, data: { idempotent_replay: true }, message: '用户更新成功' });
  assert.equal(await countActivity('update', '%user-profile-target%'), 1, 'retrying the same committed profile edit does not duplicate its audit');

  const invalidEnabledEdit = await fetch(`${base}/${profileTargetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ enabled: 1 }),
  });
  assert.equal(invalidEnabledEdit.status, 400, 'the server continues to require a strict boolean for status writes');
  assert.deepEqual(await invalidEnabledEdit.json(), { success: false, error: '启用状态必须为布尔值' });

  const explicitRoleRequestId = 'c01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a52';
  const roleOnlyEdit = await fetch(`${base}/${profileTargetId}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ role: 'camera', client_request_id: explicitRoleRequestId }),
  });
  assert.equal(roleOnlyEdit.status, 200, 'an enabled user can change only the role without touching the checkbox');
  assert.deepEqual(await queryOne<{ role: string; enabled: number; auth_version: number }>(
    'SELECT role,enabled,auth_version FROM users WHERE id=?', [profileTargetId],
  ), { role: 'camera', enabled: 1, auth_version: Number(profileBefore?.auth_version) + 1 });
  assert.deepEqual(
    (await queryAll<{ role_id: number }>('SELECT role_id FROM user_roles WHERE user_id=? ORDER BY role_id', [profileTargetId])).map((row) => row.role_id),
    [cameraRole.id, directorRole.id].sort((left, right) => left - right),
    'changing the primary role preserves an unrelated attached role',
  );
  assert.equal(Number((await queryOne<{ identity_changed: number }>(
    'SELECT identity_changed FROM user_update_request_keys WHERE client_request_id=?', [explicitRoleRequestId],
  ))?.identity_changed), 1, 'an actual role change records that authorization must be invalidated on replay');
  assert.equal(await countActivity('update', '%user-profile-target%'), 2);
  const replayedRoleOnlyEdit = await fetch(`${base}/${profileTargetId}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ role: 'camera', client_request_id: explicitRoleRequestId }),
  });
  assert.deepEqual(await replayedRoleOnlyEdit.json(), { success: true, data: { idempotent_replay: true }, message: '用户更新成功' });
  assert.equal(await countActivity('update', '%user-profile-target%'), 2, 'role-change retry does not repeat the identity mutation');

  const disabledNameEdit = await fetch(`${base}/${disabledProfileTargetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ name: '停用成员新姓名' }),
  });
  assert.equal(disabledNameEdit.status, 200, 'a disabled account can receive a name-only edit');
  const disabledRoleEdit = await fetch(`${base}/${disabledProfileTargetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ role: 'camera' }),
  });
  assert.equal(disabledRoleEdit.status, 200, 'a disabled account can receive a role-only edit');
  assert.deepEqual(await queryOne<{ name: string; role: string; enabled: number }>(
    'SELECT name,role,enabled FROM users WHERE id=?', [disabledProfileTargetId],
  ), { name: '停用成员新姓名', role: 'camera', enabled: 0 }, 'editing either profile field preserves the disabled state');
  const disabledProfileDetail = await fetch(`${base}/${disabledProfileTargetId}`, { headers });
  assert.equal((await disabledProfileDetail.json() as { data: { enabled: unknown } }).data.enabled, false,
    'the disabled user detail remains a strict boolean read after the edits');

  const permissionListResponse = await fetch(permissionsBase, { headers });
  assert.equal(permissionListResponse.status, 200);
  const permissionListEnvelope = await permissionListResponse.json() as {
    success: boolean;
    data: { permissions: Array<{ code: string }>; grouped: Record<string, Array<{ code: string }>> };
  };
  assert.equal(permissionListEnvelope.success, true);
  assert.ok(permissionListEnvelope.data.permissions.some((permission) => permission.code === 'system:permission'));
  assert.ok(permissionListEnvelope.data.grouped.system.some((permission) => permission.code === 'system:permission'));
  const currentPermissionResponse = await fetch(`${permissionsBase}/my`, { headers });
  assert.equal(currentPermissionResponse.status, 200);
  const currentPermissionEnvelope = await currentPermissionResponse.json() as { success: boolean; data: string[] };
  assert.equal(currentPermissionEnvelope.success, true);
  assert.ok(currentPermissionEnvelope.data.includes('system:permission'));

  const missingPermissionFields = await fetch(permissionsBase, { method: 'POST', headers, body: JSON.stringify({ code: 'incomplete' }) });
  assert.equal(missingPermissionFields.status, 400);
  assert.deepEqual(await missingPermissionFields.json(), { success: false, error: '权限编码、名称和模块必填' });
  const duplicatePermission = await fetch(permissionsBase, {
    method: 'POST', headers, body: JSON.stringify({ code: 'system:permission', name: '重复', module: 'system' }),
  });
  assert.equal(duplicatePermission.status, 400);
  assert.deepEqual(await duplicatePermission.json(), { success: false, error: '权限编码已存在' });

  await execute(`
    CREATE TRIGGER reject_permission_create
    BEFORE INSERT ON permissions
    WHEN NEW.code='user-audit-atomic:permission-error'
    BEGIN SELECT RAISE(ABORT, 'simulated permission create failure'); END
  `);
  const failedPermissionCreate = await fetch(permissionsBase, {
    method: 'POST', headers, body: JSON.stringify({ code: 'user-audit-atomic:permission-error', name: '失败权限', module: 'test' }),
  });
  assert.equal(failedPermissionCreate.status, 500);
  assert.deepEqual(await failedPermissionCreate.json(), { success: false, code: 'INTERNAL_ERROR', message: '创建权限失败' });
  assert.equal(await queryOne('SELECT id FROM permissions WHERE code=?', ['user-audit-atomic:permission-error']), null);
  await execute('DROP TRIGGER reject_permission_create');

  const createdPermissionResponse = await fetch(permissionsBase, {
    method: 'POST', headers, body: JSON.stringify({ code: 'user-audit-atomic:permission', name: '隔离权限', module: 'test' }),
  });
  assert.equal(createdPermissionResponse.status, 200);
  const createdPermissionEnvelope = await createdPermissionResponse.json() as { success: boolean; message: string; data: { id: number } };
  assert.equal(createdPermissionEnvelope.success, true);
  assert.equal(createdPermissionEnvelope.message, '权限创建成功');
  const createdPermissionId = createdPermissionEnvelope.data.id;
  assert.ok(createdPermissionId);
  const permissionListAfterCreate = await (await fetch(permissionsBase, { headers })).json() as typeof permissionListEnvelope;
  assert.ok(permissionListAfterCreate.data.grouped.test.some((permission) => permission.code === 'user-audit-atomic:permission'));
  await execute('INSERT INTO role_permissions(role_id,permission_id) VALUES(?,?)', [memberRole.id, createdPermissionId]);
  const assignedPermissionDelete = await fetch(`${permissionsBase}/${createdPermissionId}`, { method: 'DELETE', headers });
  assert.equal(assignedPermissionDelete.status, 400);
  assert.deepEqual(await assignedPermissionDelete.json(), { success: false, error: '该权限被 1 个角色使用，请先移除' });
  await execute('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [memberRole.id, createdPermissionId]);
  const deletedPermissionResponse = await fetch(`${permissionsBase}/${createdPermissionId}`, { method: 'DELETE', headers });
  assert.equal(deletedPermissionResponse.status, 200);
  assert.deepEqual(await deletedPermissionResponse.json(), { success: true, message: '权限删除成功' });
  assert.equal(await queryOne('SELECT id FROM permissions WHERE id=?', [createdPermissionId]), null);

  const roleTargetId = await executeInsert(
    'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
    ['user-role-audit-target', 'unused', 'role-target@example.invalid', 'member', '角色审计目标'],
  );
  await execute('INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', [roleTargetId, memberRole.id]);
  await execute(`
    CREATE TRIGGER reject_role_assignment_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='update' AND NEW.target='user_role'
    BEGIN SELECT RAISE(ABORT, 'simulated role assignment audit failure'); END
  `);
  const roleAssignmentPath = `${rolesBase}/user/${roleTargetId}`;
  const roleAssignmentBody = JSON.stringify({ role_ids: [directorRole.id, memberRole.id] });
  const failedRoleAssignment = await fetch(roleAssignmentPath, { method: 'POST', headers, body: roleAssignmentBody });
  assert.equal(failedRoleAssignment.status, 500, 'a failed role-assignment audit fails the role mutation');
  assert.deepEqual(await failedRoleAssignment.json(), { success: false, code: 'INTERNAL_ERROR', message: '分配用户角色失败' });
  assert.deepEqual(await queryOne<{ role: string }>('SELECT role FROM users WHERE id=?', [roleTargetId]), { role: 'member' });
  assert.deepEqual(
    await queryOne<{ role_id: number }>('SELECT role_id FROM user_roles WHERE user_id=?', [roleTargetId]),
    { role_id: memberRole.id },
    'role mappings roll back when their audit insert fails',
  );
  assert.equal(await countRoleActivity('update', 'user_role', `%#${roleTargetId}%`), 0);
  await execute('DROP TRIGGER reject_role_assignment_audit');
  const assignedRoles = await fetch(roleAssignmentPath, { method: 'POST', headers, body: roleAssignmentBody });
  assert.equal(assignedRoles.status, 200, 'role assignment can be retried after audit storage recovers');
  assert.deepEqual(await assignedRoles.json(), { success: true, message: '用户角色分配成功' });
  assert.equal((await queryOne<{ role: string }>('SELECT role FROM users WHERE id=?', [roleTargetId]))?.role, 'director');
  const assignedRoleIds = await queryAll<{ role_id: number }>(
    'SELECT role_id FROM user_roles WHERE user_id=? ORDER BY role_id', [roleTargetId],
  );
  assert.deepEqual(assignedRoleIds.map((row) => row.role_id), [memberRole.id, directorRole.id].sort((left, right) => left - right));
  const assignedRoleRead = await fetch(`${rolesBase}/user/${roleTargetId}`, { headers });
  assert.equal(assignedRoleRead.status, 200);
  const assignedRoleEnvelope = await assignedRoleRead.json() as { success: boolean; data: Array<{ id: number }> };
  assert.equal(assignedRoleEnvelope.success, true);
  assert.deepEqual(assignedRoleEnvelope.data.map((role) => role.id).sort((left, right) => left - right), [memberRole.id, directorRole.id].sort((left, right) => left - right));
  assert.equal(await countRoleActivity('update', 'user_role', `%#${roleTargetId}%`), 1, 'a failed audit rolls back before retry, so retry adds one record');
  await assertRoleActivityVisible('update', 'user_role', `#${roleTargetId}`);

  await execute(`
    CREATE TRIGGER reject_role_create_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='create' AND NEW.target='role'
    BEGIN SELECT RAISE(ABORT, 'simulated role create audit failure'); END
  `);
  const roleDescriptionSecretCanary = 'role-description-must-not-enter-audit';
  const roleCreateBody = {
    code: 'user-audit-atomic-role',
    name: '用户审计角色',
    description: roleDescriptionSecretCanary,
    permission_ids: [userLogsPermission.id],
  };
  const failedRoleCreate = await fetch(rolesBase, { method: 'POST', headers, body: JSON.stringify(roleCreateBody) });
  assert.equal(failedRoleCreate.status, 500, 'a failed role-create audit fails the role creation');
  assert.deepEqual(await failedRoleCreate.json(), { success: false, code: 'INTERNAL_ERROR', message: '创建角色失败' });
  assert.equal(await queryOne('SELECT id FROM roles WHERE code=?', [roleCreateBody.code]), null, 'role and permission links roll back when audit insert fails');
  assert.equal(await countRoleActivity('create', 'role', '%用户审计角色%'), 0);
  await execute('DROP TRIGGER reject_role_create_audit');
  const createdRoleResponse = await fetch(rolesBase, { method: 'POST', headers, body: JSON.stringify(roleCreateBody) });
  assert.equal(createdRoleResponse.status, 200, 'role creation can be retried after audit storage recovers');
  const createdRoleEnvelope = await createdRoleResponse.json() as { success: boolean; message: string; data: { id: number } };
  assert.equal(createdRoleEnvelope.success, true);
  assert.equal(createdRoleEnvelope.message, '角色创建成功');
  const createdRoleBody = createdRoleEnvelope.data;
  assert.ok(createdRoleBody.id);
  const roleListResponse = await fetch(rolesBase, { headers });
  assert.equal(roleListResponse.status, 200);
  const roleListEnvelope = await roleListResponse.json() as { success: boolean; data: Array<{ id: number }> };
  assert.equal(roleListEnvelope.success, true);
  assert.ok(roleListEnvelope.data.some((role) => role.id === createdRoleBody.id));
  const roleReadResponse = await fetch(`${rolesBase}/${createdRoleBody.id}`, { headers });
  assert.equal(roleReadResponse.status, 200);
  const roleReadEnvelope = await roleReadResponse.json() as { success: boolean; data: { id: number; permissions: Array<{ id: number }> } };
  assert.equal(roleReadEnvelope.success, true);
  assert.equal(roleReadEnvelope.data.id, createdRoleBody.id);
  assert.deepEqual(roleReadEnvelope.data.permissions.map((permission) => permission.id), [userLogsPermission.id]);
  const missingRoleRead = await fetch(`${rolesBase}/2147483647`, { headers });
  assert.equal(missingRoleRead.status, 404);
  assert.deepEqual(await missingRoleRead.json(), { success: false, error: '角色不存在' });
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM role_permissions WHERE role_id=?', [createdRoleBody.id]))?.count || 0), 1);
  assert.equal(await countRoleActivity('create', 'role', `%#${createdRoleBody.id}%`), 1);
  assert.equal(await countRoleActivity('create', 'role', `%${roleDescriptionSecretCanary}%`), 0, 'role descriptions are not copied into audit details');
  await assertRoleActivityVisible('create', 'role', `#${createdRoleBody.id}`);

  await execute(`
    CREATE TRIGGER reject_role_update_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='update' AND NEW.target='role'
    BEGIN SELECT RAISE(ABORT, 'simulated role update audit failure'); END
  `);
  const roleUpdateBody = {
    name: '更新后的用户审计角色',
    description: roleDescriptionSecretCanary,
    permission_ids: [roleUserCreatePermission.id],
  };
  const failedRoleUpdate = await fetch(`${rolesBase}/${createdRoleBody.id}`, { method: 'PUT', headers, body: JSON.stringify(roleUpdateBody) });
  assert.equal(failedRoleUpdate.status, 500, 'a failed role-update audit fails the role update');
  assert.deepEqual(await failedRoleUpdate.json(), { success: false, code: 'INTERNAL_ERROR', message: '更新角色失败' });
  assert.deepEqual(await queryOne<{ name: string }>('SELECT name FROM roles WHERE id=?', [createdRoleBody.id]), { name: '用户审计角色' });
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM role_permissions WHERE role_id=? AND permission_id=?', [createdRoleBody.id, userLogsPermission.id]))?.count || 0), 1);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM role_permissions WHERE role_id=? AND permission_id=?', [createdRoleBody.id, roleUserCreatePermission.id]))?.count || 0), 0);
  assert.equal(await countRoleActivity('update', 'role', `%#${createdRoleBody.id}%`), 0);
  await execute('DROP TRIGGER reject_role_update_audit');
  const updatedRoleResponse = await fetch(`${rolesBase}/${createdRoleBody.id}`, { method: 'PUT', headers, body: JSON.stringify(roleUpdateBody) });
  assert.equal(updatedRoleResponse.status, 200, 'role update can be retried after audit storage recovers');
  assert.deepEqual(await updatedRoleResponse.json(), { success: true, message: '角色更新成功' });
  assert.equal((await queryOne<{ name: string }>('SELECT name FROM roles WHERE id=?', [createdRoleBody.id]))?.name, roleUpdateBody.name);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM role_permissions WHERE role_id=? AND permission_id=?', [createdRoleBody.id, roleUserCreatePermission.id]))?.count || 0), 1);
  assert.equal(await countRoleActivity('update', 'role', `%#${createdRoleBody.id}%`), 1);
  assert.equal(await countRoleActivity('update', 'role', `%${roleDescriptionSecretCanary}%`), 0, 'role descriptions are not copied into update audit details');
  await assertRoleActivityVisible('update', 'role', `#${createdRoleBody.id}`);

  await execute(`
    CREATE TRIGGER reject_role_delete_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='delete' AND NEW.target='role'
    BEGIN SELECT RAISE(ABORT, 'simulated role delete audit failure'); END
  `);
  const failedRoleDelete = await fetch(`${rolesBase}/${createdRoleBody.id}`, { method: 'DELETE', headers });
  assert.equal(failedRoleDelete.status, 500, 'a failed role-delete audit fails the role deletion');
  assert.deepEqual(await failedRoleDelete.json(), { success: false, code: 'INTERNAL_ERROR', message: '删除角色失败' });
  assert.ok(await queryOne('SELECT id FROM roles WHERE id=?', [createdRoleBody.id]), 'the role remains after its audit insert fails');
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM role_permissions WHERE role_id=? AND permission_id=?', [createdRoleBody.id, roleUserCreatePermission.id]))?.count || 0), 1, 'role permissions roll back with the role delete');
  assert.equal(await countRoleActivity('delete', 'role', `%#${createdRoleBody.id}%`), 0);
  await execute('DROP TRIGGER reject_role_delete_audit');
  const deletedRoleResponse = await fetch(`${rolesBase}/${createdRoleBody.id}`, { method: 'DELETE', headers });
  assert.equal(deletedRoleResponse.status, 200, 'role deletion can be retried after audit storage recovers');
  assert.deepEqual(await deletedRoleResponse.json(), { success: true, message: '角色删除成功' });
  assert.equal(await queryOne('SELECT id FROM roles WHERE id=?', [createdRoleBody.id]), null);
  assert.equal(await queryOne('SELECT role_id FROM role_permissions WHERE role_id=?', [createdRoleBody.id]), null);
  assert.equal(await countRoleActivity('delete', 'role', `%#${createdRoleBody.id}%`), 1);
  assert.equal(await countRoleActivity('delete', 'role', `%${roleDescriptionSecretCanary}%`), 0, 'role descriptions are not copied into delete audit details');
  await assertRoleActivityVisible('delete', 'role', `#${createdRoleBody.id}`);

  await execute(`
    CREATE TRIGGER reject_user_create_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='create' AND NEW.target='user'
    BEGIN SELECT RAISE(ABORT, 'simulated user create audit failure'); END
  `);
  const failedCreate = await createUser('user-audit-created');
  assert.equal(failedCreate.status, 500, 'a failed create audit fails the user create request');
  assert.deepEqual(await failedCreate.json(), { success: false, code: 'INTERNAL_ERROR', message: '创建用户失败' }, 'SQLite error text is not returned to callers');
  assert.equal(Number((await queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE username='user-audit-created'"))?.count || 0), 0);
  assert.equal(await countActivity('create', '%user-audit-created%'), 0);

  await execute('DROP TRIGGER reject_user_create_audit');
  const created = await createUser('user-audit-created');
  assert.equal(created.status, 200, 'the same create succeeds once the audit store recovers');
  const createdEnvelope = await created.json() as { success: boolean; message: string; data: { userId: number } };
  assert.equal(createdEnvelope.success, true);
  assert.equal(createdEnvelope.message, '用户创建成功');
  const createdBody = createdEnvelope.data;
  assert.equal(Number((await queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE username='user-audit-created'"))?.count || 0), 1);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [createdBody.userId]))?.count || 0), 1);
  assert.equal(await countActivity('create', '%user-audit-created%'), 1);

  const createReplayRequestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a53';
  const createReplayBody = {
    username: 'user-audit-idempotent-created',
    password: 'isolated-create-reset-password',
    email: 'idempotent-create@example.invalid',
    role: 'member',
    name: '需重试新用户',
    client_request_id: createReplayRequestId,
  };
  loseNextUserCreateResponse = true;
  const committedButUnconfirmedCreate = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify(createReplayBody),
  });
  assert.equal(committedButUnconfirmedCreate.status, 503, 'simulate response loss after the user-create transaction commits');
  const createdForReplay = await queryOne<{ id: number; username: string }>(
    'SELECT id,username FROM users WHERE username=?',
    [createReplayBody.username],
  );
  assert.ok(createdForReplay?.id);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users WHERE username=?', [createReplayBody.username]))?.count || 0), 1);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [createdForReplay?.id]))?.count || 0), 1);
  assert.equal(await countActivity('create', `%${createReplayBody.username}%`), 1);
  const createFingerprint = await queryOne<{ request_fingerprint: string }>(
    'SELECT request_fingerprint FROM user_create_request_keys WHERE client_request_id=?',
    [createReplayRequestId],
  );
  assert.match(createFingerprint?.request_fingerprint || '', /^[0-9a-f]{64}$/);
  assert.equal(createFingerprint?.request_fingerprint.includes(createReplayBody.password), false, 'the create ledger stores an HMAC fingerprint rather than the raw password');

  const confirmedCreateStatus = await fetch(`${base}/create-requests/${createReplayRequestId}`, { headers });
  assert.equal(confirmedCreateStatus.status, 200);
  assertNoStore(confirmedCreateStatus, 'confirmed user-create status');
  assert.deepEqual(await confirmedCreateStatus.json(), { success: true, data: { state: 'created', userId: Number(createdForReplay?.id) } });
  const hiddenCreateStatus = await fetch(`${base}/create-requests/${createReplayRequestId}`, { headers: otherAdminHeaders });
  assert.equal(hiddenCreateStatus.status, 200);
  assertNoStore(hiddenCreateStatus, 'owner-scoped user-create not-found status');
  assert.deepEqual(await hiddenCreateStatus.json(), { success: true, data: { state: 'not_found' } }, 'a different creator cannot discover another actor\'s request result');
  const adminRole = await queryOne<{ id: number }>(`SELECT id FROM roles WHERE code='admin'`);
  const userCreatePermission = await queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code='user:create'`);
  assert.ok(adminRole?.id && userCreatePermission?.id, 'the isolated permission fixture is available');
  await execute('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [adminRole.id, userCreatePermission.id]);
  clearPermissionCache();
  const createStatusWithoutWritePermission = await fetch(`${base}/create-requests/${createReplayRequestId}`, { headers });
  assert.equal(createStatusWithoutWritePermission.status, 200, 'the original creator can perform read-only recovery after user:create is revoked');
  assertNoStore(createStatusWithoutWritePermission, 'user-create status after permission revocation');
  assert.deepEqual(await createStatusWithoutWritePermission.json(), { success: true, data: { state: 'created', userId: Number(createdForReplay?.id) } });
  const deniedCreateAfterRevocation = await createUser('user-audit-create-after-revocation');
  assert.equal(deniedCreateAfterRevocation.status, 403, 'removing user:create still blocks new user creation');
  await execute(
    'INSERT OR IGNORE INTO role_permissions(role_id,permission_id) VALUES(?,?)',
    [adminRole.id, userCreatePermission.id],
  );
  clearPermissionCache();
  const missingCreateStatus = await fetch(`${base}/create-requests/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, { headers });
  assert.equal(missingCreateStatus.status, 200);
  assertNoStore(missingCreateStatus, 'missing user-create status');
  assert.deepEqual(await missingCreateStatus.json(), { success: true, data: { state: 'not_found' } });
  const invalidCreateStatus = await fetch(`${base}/create-requests/not-a-request-id`, { headers });
  assert.equal(invalidCreateStatus.status, 400, 'malformed request ids are rejected');
  assertNoStore(invalidCreateStatus, 'invalid user-create status');
  const unauthenticatedCreateStatus = await fetch(`${base}/create-requests/${createReplayRequestId}`);
  assert.equal(unauthenticatedCreateStatus.status, 401, 'create status still requires authentication');
  assertNoStore(unauthenticatedCreateStatus, 'unauthenticated user-create status');

  const replayedCreate = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify(createReplayBody),
  });
  assert.equal(replayedCreate.status, 200);
  assert.deepEqual(await replayedCreate.json(), {
    success: true,
    message: '用户创建成功',
    data: { userId: Number(createdForReplay?.id), idempotent_replay: true },
  });
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users WHERE username=?', [createReplayBody.username]))?.count || 0), 1,
    'replaying a committed user create does not create a second account');
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [createdForReplay?.id]))?.count || 0), 1,
    'replaying a committed user create does not duplicate role membership');
  assert.equal(await countActivity('create', `%${createReplayBody.username}%`), 1,
    'replaying a committed user create does not duplicate the activity entry');

  const conflictingCreate = await fetch(base, {
    method: 'POST', headers,
    body: JSON.stringify({ ...createReplayBody, name: '不得覆盖', client_request_id: createReplayRequestId }),
  });
  assert.equal(conflictingCreate.status, 409, 'the same create key cannot be rebound to different account details');
  assert.deepEqual(await conflictingCreate.json(), {
    success: false,
    error: '创建请求编号已用于其他内容，请勿更改请求后重复提交。',
    code: 'USER_CREATE_REQUEST_CONFLICT',
  });
  assert.equal((await queryOne<{ name: string }>('SELECT name FROM users WHERE id=?', [createdForReplay?.id]))?.name, '需重试新用户');
  assert.equal(await countActivity('create', `%${createReplayBody.username}%`), 1);

  await execute(`
    CREATE TRIGGER reject_user_update_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='update' AND NEW.target='user'
    BEGIN SELECT RAISE(ABORT, 'simulated user update audit failure'); END
  `);
  const failedUpdate = await fetch(`${base}/${targetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ name: '不应保存的名称', role: 'director' }),
  });
  assert.equal(failedUpdate.status, 500, 'a failed update audit fails the user update request');
  assert.deepEqual(await failedUpdate.json(), { success: false, code: 'INTERNAL_ERROR', message: '更新用户失败' }, 'SQLite error text is not returned to callers');
  assert.deepEqual(
    await queryOne<{ name: string; role: string }>('SELECT name,role FROM users WHERE id=?', [targetId]),
    { name: '原用户名称', role: 'member' },
    'user and role changes roll back when the audit insert fails',
  );
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=? AND role_id=(SELECT id FROM roles WHERE code=?)', [targetId, 'member']))?.count || 0), 1);
  assert.equal(await countActivity('update', '%user-audit-target%'), 0);

  await execute('DROP TRIGGER reject_user_update_audit');
  const updated = await fetch(`${base}/${targetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ name: '更新后的名称', role: 'director' }),
  });
  assert.equal(updated.status, 200, 'the update succeeds once the audit store recovers');
  assert.deepEqual(await queryOne<{ name: string; role: string }>('SELECT name,role FROM users WHERE id=?', [targetId]), { name: '更新后的名称', role: 'director' });
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=? AND role_id=(SELECT id FROM roles WHERE code=?)', [targetId, 'director']))?.count || 0), 1);
  assert.equal(await countActivity('update', '%user-audit-target%'), 1);

  const userBeforeRetry = await queryOne<{ auth_version: number }>('SELECT auth_version FROM users WHERE id=?', [targetId]);
  await execute(`INSERT INTO auth_sessions(id,user_id,client_type,created_at,last_seen_at,idle_expires_at,absolute_expires_at)
    VALUES('user-update-idempotency-session',?,'web','2026-10-22 10:00:00','2026-10-22 10:00:00','2026-10-23 10:00:00','2026-11-22 10:00:00')`, [targetId]);
  const replayRequestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a51';
  const replayBody = {
    password: 'isolated-reset-password',
    email: 'replayed-update@example.invalid',
    role: 'camera',
    name: '重放确认用户',
    enabled: false,
    client_request_id: replayRequestId,
  };
  loseNextUserUpdateResponse = true;
  const committedButUnconfirmedUpdate = await fetch(`${base}/${targetId}`, {
    method: 'PUT', headers, body: JSON.stringify(replayBody),
  });
  assert.equal(committedButUnconfirmedUpdate.status, 503, 'simulate a response loss after the update transaction has committed');
  const confirmedUpdateStatus = await fetch(`${base}/update-requests/${replayRequestId}/${targetId}`, { headers });
  assert.equal(confirmedUpdateStatus.status, 200);
  assertNoStore(confirmedUpdateStatus, 'confirmed user-update status');
  assert.deepEqual(await confirmedUpdateStatus.json(), { success: true, data: { state: 'updated' } }, 'the request actor can verify the committed update without reading profile data');
  const hiddenUpdateStatus = await fetch(`${base}/update-requests/${replayRequestId}/${targetId}`, { headers: otherAdminHeaders });
  assert.equal(hiddenUpdateStatus.status, 200);
  assertNoStore(hiddenUpdateStatus, 'actor-scoped user-update not-found status');
  assert.deepEqual(await hiddenUpdateStatus.json(), { success: true, data: { state: 'not_found' } }, 'a different actor cannot discover another actor update');
  const wrongTargetUpdateStatus = await fetch(`${base}/update-requests/${replayRequestId}/${otherAdminId}`, { headers });
  assert.equal(wrongTargetUpdateStatus.status, 200);
  assertNoStore(wrongTargetUpdateStatus, 'wrong-target user-update not-found status');
  assert.deepEqual(await wrongTargetUpdateStatus.json(), { success: true, data: { state: 'not_found' } }, 'a mismatched target is indistinguishable from a missing request');
  const missingUpdateStatus = await fetch(`${base}/update-requests/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/${targetId}`, { headers });
  assert.equal(missingUpdateStatus.status, 200);
  assertNoStore(missingUpdateStatus, 'missing user-update status');
  assert.deepEqual(await missingUpdateStatus.json(), { success: true, data: { state: 'not_found' } });
  const malformedUpdateStatus = await fetch(`${base}/update-requests/not-a-request-id/${targetId}`, { headers });
  assert.equal(malformedUpdateStatus.status, 400, 'malformed update request ids are rejected');
  assertNoStore(malformedUpdateStatus, 'invalid user-update status');
  const unauthenticatedUpdateStatus = await fetch(`${base}/update-requests/${replayRequestId}/${targetId}`);
  assert.equal(unauthenticatedUpdateStatus.status, 401, 'update status still requires authentication');
  assertNoStore(unauthenticatedUpdateStatus, 'unauthenticated user-update status');

  const statusOnlyActorId = await executeInsert(
    'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
    ['user-update-status-reader', 'unused', 'status-reader@example.invalid', 'member', '只读状态查询账号'],
  );
  await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [statusOnlyActorId, 'member']);
  clearPermissionCache();
  const statusOnlyRequestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a52';
  await execute(
    'INSERT INTO user_update_request_keys(client_request_id,actor_id,target_user_id,request_fingerprint,created_at) VALUES(?,?,?,?,?)',
    [statusOnlyRequestId, statusOnlyActorId, targetId, 'isolated-test-fingerprint', '2026-10-22 10:00:00'],
  );
  const statusOnlyHeaders = { Authorization: `Bearer ${signToken({ userId: statusOnlyActorId })}` };
  const statusWithoutUpdatePermission = await fetch(`${base}/update-requests/${statusOnlyRequestId}/${targetId}`, { headers: statusOnlyHeaders });
  assert.equal(statusWithoutUpdatePermission.status, 200, 'an authenticated actor can recover their own request after losing user:update');
  assertNoStore(statusWithoutUpdatePermission, 'user-update status after permission loss');
  assert.deepEqual(await statusWithoutUpdatePermission.json(), { success: true, data: { state: 'updated' } });

  const selfDisable = await fetch(`${base}/${adminId}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ enabled: false, client_request_id: 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a54' }),
  });
  assert.equal(selfDisable.status, 400, 'an actor cannot disable their own account and lose the only recovery session');
  assert.equal(Number((await queryOne<{ enabled: number }>('SELECT enabled FROM users WHERE id=?', [adminId]))?.enabled), 1);
  assert.deepEqual(
    await queryOne<{ name: string; role: string; enabled: number; auth_version: number }>('SELECT name,role,enabled,auth_version FROM users WHERE id=?', [targetId]),
    { name: '重放确认用户', role: 'camera', enabled: 0, auth_version: Number(userBeforeRetry?.auth_version) + 1 },
  );
  assert.equal(Number((await queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM auth_sessions WHERE id='user-update-idempotency-session' AND revoked_at IS NOT NULL AND revoke_reason='user_disabled'"))?.count || 0), 1);
  assert.equal(await countActivity('update', '%user-audit-target%'), 2);
  const storedFingerprint = await queryOne<{ request_fingerprint: string }>(
    'SELECT request_fingerprint FROM user_update_request_keys WHERE client_request_id=?',
    [replayRequestId],
  );
  assert.match(storedFingerprint?.request_fingerprint || '', /^[0-9a-f]{64}$/);
  assert.equal(storedFingerprint?.request_fingerprint.includes(replayBody.password), false, 'the request ledger stores an HMAC fingerprint rather than the raw password');
  assert.equal(Number((await queryOne<{ identity_changed: number }>(
    'SELECT identity_changed FROM user_update_request_keys WHERE client_request_id=?', [replayRequestId],
  ))?.identity_changed), 1, 'a committed password, role, or status change stores the replay invalidation outcome');

  const replayedUpdate = await fetch(`${base}/${targetId}`, {
    method: 'PUT', headers, body: JSON.stringify(replayBody),
  });
  assert.equal(replayedUpdate.status, 200);
  assert.deepEqual(await replayedUpdate.json(), { success: true, data: { idempotent_replay: true }, message: '用户更新成功' });
  assert.equal(Number((await queryOne<{ auth_version: number }>('SELECT auth_version FROM users WHERE id=?', [targetId]))?.auth_version), Number(userBeforeRetry?.auth_version) + 1,
    'replaying a committed password/role update does not increment auth_version again');
  assert.equal(Number((await queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM auth_sessions WHERE id='user-update-idempotency-session' AND revoked_at IS NOT NULL AND revoke_reason='user_disabled'"))?.count || 0), 1,
    'replay does not repeat session revocation');
  assert.equal(await countActivity('update', '%user-audit-target%'), 2, 'replay does not write a duplicate activity entry');

  const conflictingReplay = await fetch(`${base}/${targetId}`, {
    method: 'PUT', headers, body: JSON.stringify({ ...replayBody, name: '不应覆盖的用户', client_request_id: replayRequestId }),
  });
  assert.equal(conflictingReplay.status, 409, 'the same request key cannot be rebound to another user edit');
  assert.deepEqual(await conflictingReplay.json(), {
    success: false,
    error: '更新请求编号已用于其他内容，请勿更改请求后重复提交。',
    code: 'USER_UPDATE_REQUEST_CONFLICT',
  });
  assert.equal((await queryOne<{ name: string }>('SELECT name FROM users WHERE id=?', [targetId]))?.name, '重放确认用户');
  assert.equal(await countActivity('update', '%user-audit-target%'), 2);

  await execute(`
    CREATE TRIGGER reject_user_delete_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='delete' AND NEW.target='user'
    BEGIN SELECT RAISE(ABORT, 'simulated user delete audit failure'); END
  `);
  const failedDelete = await fetch(`${base}/${targetId}`, { method: 'DELETE', headers });
  assert.equal(failedDelete.status, 500, 'a failed delete audit fails the user delete request');
  assert.deepEqual(await failedDelete.json(), { success: false, code: 'INTERNAL_ERROR', message: '删除用户失败' }, 'SQLite error text is not returned to callers');
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users WHERE id=?', [targetId]))?.count || 0), 1);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [targetId]))?.count || 0), 1);
  assert.equal(await countActivity('delete', '%user-audit-target%'), 0);

  await execute('DROP TRIGGER reject_user_delete_audit');
  const deleted = await fetch(`${base}/${targetId}`, { method: 'DELETE', headers });
  assert.equal(deleted.status, 200, 'the delete succeeds once the audit store recovers');
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users WHERE id=?', [targetId]))?.count || 0), 0);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [targetId]))?.count || 0), 0);
  assert.equal(await countActivity('delete', '%user-audit-target%'), 1);

  const deleteReplayTargetId = await executeInsert(
    'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
    ['user-audit-delete-replay', 'unused', 'delete-replay@example.invalid', 'member', '删除重试目标'],
  );
  await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [deleteReplayTargetId, 'member']);
  const deleteReplayRequestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a56';
  loseNextUserDeleteResponse = true;
  const committedButUnconfirmedDelete = await fetch(`${base}/${deleteReplayTargetId}`, {
    method: 'DELETE', headers, body: JSON.stringify({ client_request_id: deleteReplayRequestId }),
  });
  assert.equal(committedButUnconfirmedDelete.status, 503, 'simulate response loss after the user-delete transaction commits');
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users WHERE id=?', [deleteReplayTargetId]))?.count || 0), 0);
  assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_roles WHERE user_id=?', [deleteReplayTargetId]))?.count || 0), 0);
  assert.equal(await countActivity('delete', '%user-audit-delete-replay%'), 1, 'the delete and activity record commit together once');
  const storedDeleteFingerprint = await queryOne<{ request_fingerprint: string }>(
    'SELECT request_fingerprint FROM user_delete_request_keys WHERE client_request_id=?',
    [deleteReplayRequestId],
  );
  assert.match(storedDeleteFingerprint?.request_fingerprint || '', /^[0-9a-f]{64}$/);

  const confirmedDeleteStatus = await fetch(`${base}/delete-requests/${deleteReplayRequestId}/${deleteReplayTargetId}`, { headers });
  assert.equal(confirmedDeleteStatus.status, 200);
  assertNoStore(confirmedDeleteStatus, 'confirmed user-delete status');
  assert.deepEqual(await confirmedDeleteStatus.json(), { success: true, data: { state: 'deleted' } }, 'the original actor can verify deletion after its target is gone');
  const hiddenDeleteStatus = await fetch(`${base}/delete-requests/${deleteReplayRequestId}/${deleteReplayTargetId}`, { headers: otherAdminHeaders });
  assert.equal(hiddenDeleteStatus.status, 200);
  assertNoStore(hiddenDeleteStatus, 'actor-scoped user-delete not-found status');
  assert.deepEqual(await hiddenDeleteStatus.json(), { success: true, data: { state: 'not_found' } }, 'another actor cannot discover a delete request');
  const wrongTargetDeleteStatus = await fetch(`${base}/delete-requests/${deleteReplayRequestId}/${targetId}`, { headers });
  assert.equal(wrongTargetDeleteStatus.status, 200);
  assertNoStore(wrongTargetDeleteStatus, 'wrong-target user-delete not-found status');
  assert.deepEqual(await wrongTargetDeleteStatus.json(), { success: true, data: { state: 'not_found' } }, 'a mismatched target is indistinguishable from a missing delete request');
  const missingDeleteStatus = await fetch(`${base}/delete-requests/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/${deleteReplayTargetId}`, { headers });
  assert.equal(missingDeleteStatus.status, 200);
  assertNoStore(missingDeleteStatus, 'missing user-delete status');
  assert.deepEqual(await missingDeleteStatus.json(), { success: true, data: { state: 'not_found' } });
  const malformedDeleteStatus = await fetch(`${base}/delete-requests/not-a-request-id/${deleteReplayTargetId}`, { headers });
  assert.equal(malformedDeleteStatus.status, 400, 'malformed delete request ids are rejected');
  assertNoStore(malformedDeleteStatus, 'invalid user-delete status');
  const unauthenticatedDeleteStatus = await fetch(`${base}/delete-requests/${deleteReplayRequestId}/${deleteReplayTargetId}`);
  assert.equal(unauthenticatedDeleteStatus.status, 401, 'delete status requires authentication');
  assertNoStore(unauthenticatedDeleteStatus, 'unauthenticated user-delete status');

  const replayedDelete = await fetch(`${base}/${deleteReplayTargetId}`, {
    method: 'DELETE', headers, body: JSON.stringify({ client_request_id: deleteReplayRequestId }),
  });
  assert.equal(replayedDelete.status, 200, 'the same delete request can be safely replayed after its response was lost');
  assert.deepEqual(await replayedDelete.json(), { success: true, data: { idempotent_replay: true }, message: '用户删除成功' });
  assert.equal(await countActivity('delete', '%user-audit-delete-replay%'), 1, 'replaying the request does not duplicate the activity record');
  const conflictingDelete = await fetch(`${base}/${targetId}`, {
    method: 'DELETE', headers, body: JSON.stringify({ client_request_id: deleteReplayRequestId }),
  });
  assert.equal(conflictingDelete.status, 409, 'a delete request key cannot be rebound to a different target');
  assert.deepEqual(await conflictingDelete.json(), {
    success: false,
    error: '删除请求编号已用于其他内容，请勿更改请求后重复提交。',
    code: 'USER_DELETE_REQUEST_CONFLICT',
  });
  const statusWithoutDeletePermission = await execute('DELETE FROM user_roles WHERE user_id=? AND role_id=(SELECT id FROM roles WHERE code=?)', [adminId, 'admin']);
  assert.equal(statusWithoutDeletePermission, 1);
  clearPermissionCache();
  const deleteStatusAfterPermissionLoss = await fetch(`${base}/delete-requests/${deleteReplayRequestId}/${deleteReplayTargetId}`, { headers });
  assert.equal(deleteStatusAfterPermissionLoss.status, 200, 'status recovery remains available after delete permission is removed');
  assertNoStore(deleteStatusAfterPermissionLoss, 'user-delete status after permission loss');
  assert.deepEqual(await deleteStatusAfterPermissionLoss.json(), { success: true, data: { state: 'deleted' } });

  assert.equal((await queryOne<{ quick_check: string }>('PRAGMA quick_check'))?.quick_check, 'ok');
  console.log('user create/update/delete and activity audit transaction tests passed');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  clearPermissionCache();
  await closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
}
  }),
  120_000,
);
