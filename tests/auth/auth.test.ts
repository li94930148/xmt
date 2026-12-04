import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import bcrypt from 'bcrypt';
import express from 'express';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('auth legacy behavior freeze', async () => {
  await withSanitizedTestEnvironment(async () => {
const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-auth-'));
let server: Server | undefined;
let closeDatabase: (() => void) | undefined;

try {
process.env.XMT_DB_PATH = path.join(tempDirectory, 'auth.test.db');
process.env.JWT_SECRET = 'auth-freeze-test-secret';

const { initDatabase, closeDatabase: closeDatabaseConnection } = await import('../../api/database/db.js');
closeDatabase = closeDatabaseConnection;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { authenticate, requireRole } = await import('../../api/middleware/auth.js');
const { requireAllPermissions } = await import('../../api/middleware/permissions.js');
const { passwordChangeLimiter } = await import('../../api/middleware/rateLimit.js');
const { signToken, verifyToken } = await import('../../api/utils/jwt.js');
const { default: authRoutes } = await import('../../api/routes/auth.js');
const { authRolloutGovernanceRouter } = await import('../../api/modules/auth/rollout/auth-rollout.routes.js');

await initDatabase();

const password = 'legacy-password';
const passwordHash = await bcrypt.hash(password, 10);
const enabledUserId = await executeInsert(
  `INSERT INTO users (username, password, email, role, name, enabled, force_change_password)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ['auth-freeze-user', passwordHash, 'auth-freeze@example.invalid', 'member', 'Auth Freeze', 1, 1],
);
const roleCheckUserId = await executeInsert(
  `INSERT INTO users (username, password, email, role, name, enabled, force_change_password)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ['auth-role-check-user', passwordHash, 'auth-role-check@example.invalid', 'member', 'Auth Role Check', 1, 0],
);
await execute(
  `INSERT INTO users (username, password, email, role, name, enabled, force_change_password)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ['auth-disabled-user', passwordHash, 'auth-disabled@example.invalid', 'member', 'Auth Disabled', 0, 0],
);

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/v1/auth-rollout', authRolloutGovernanceRouter);
app.get('/api/auth-freeze/protected', authenticate, (req, res) => {
  res.json({ id: req.user?.id, role: req.user?.role });
});
app.get('/api/auth-freeze/admin', authenticate, requireRole(['admin']), (_req, res) => res.json({ ok: true }));
app.get('/api/auth-freeze/permission-all', authenticate, requireAllPermissions('system:achievement', 'user:view'), (_req, res) => res.json({ ok: true }));

const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve) => activeServer.once('listening', resolve));
const address = activeServer.address();
assert(address && typeof address !== 'string');
const baseUrl = `http://127.0.0.1:${address.port}`;

async function postLogin(body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function loginSuccessTest() {
  const response = await postLogin({ username: 'auth-freeze-user', password, remember: true });
  assert.equal(response.status, 200);
  const payload = await response.json() as {
    user: Record<string, unknown>;
    token: string;
    forceChangePassword: boolean;
  };

  assert.deepEqual(payload.user, {
    id: enabledUserId,
    username: 'auth-freeze-user',
    name: 'Auth Freeze',
    email: 'auth-freeze@example.invalid',
    role: 'member',
    force_change_password: true,
  });
  assert.equal(typeof payload.token, 'string');
  assert.ok(payload.token.length > 0);
  assert.equal(payload.forceChangePassword, true);

  const decoded = verifyToken(payload.token) as ({ exp?: number; iat?: number } & Record<string, unknown>) | null;
  assert(decoded);
  assert.equal(decoded.userId, enabledUserId);
  assert.equal(decoded.username, 'auth-freeze-user');
  assert.equal(decoded.role, 'member');
  assert.equal(decoded.authVersion, 1);
  assert.equal((decoded.exp ?? 0) - (decoded.iat ?? 0), 7 * 24 * 60 * 60);

  const loginActivity = await queryOne<Record<string, unknown>>(
    'SELECT user_id, action, target, detail FROM activity_log WHERE user_id = ? AND action = ?',
    [enabledUserId, 'login'],
  );
  assert.deepEqual(loginActivity, {
    user_id: enabledUserId,
    action: 'login',
    target: 'auth',
    detail: '用户 Auth Freeze 登录系统',
  });

  return payload.token;
}

async function loginFailureTests() {
  const wrongPassword = await postLogin({ username: 'auth-freeze-user', password: 'wrong-password' });
  assert.equal(wrongPassword.status, 401);
  assert.deepEqual(await wrongPassword.json(), { message: '用户名或密码错误' });

  const missingUser = await postLogin({ username: 'auth-missing-user', password });
  assert.equal(missingUser.status, 401);
  assert.deepEqual(await missingUser.json(), { message: '用户名或密码错误' });

  const disabledUser = await postLogin({ username: 'auth-disabled-user', password });
  assert.equal(disabledUser.status, 401);
  assert.deepEqual(await disabledUser.json(), { message: '账号已被禁用' });
}

async function authenticateFreezeTests(token: string) {
  const missingToken = await fetch(`${baseUrl}/api/auth-freeze/protected`);
  assert.equal(missingToken.status, 401);
  assert.deepEqual(await missingToken.json(), { success: false, error: '未登录', message: '未登录', code: 'AUTH_REQUIRED' });

  const invalidToken = await fetch(`${baseUrl}/api/auth-freeze/protected`, {
    headers: { authorization: 'Bearer invalid-token' },
  });
  assert.equal(invalidToken.status, 401);
  assert.deepEqual(await invalidToken.json(), { success: false, error: '登录已过期，请重新登录', message: '登录已过期，请重新登录', code: 'AUTH_SESSION_EXPIRED' });

  const roleDenied = await fetch(`${baseUrl}/api/auth-freeze/admin`, {
    headers: { authorization: `Bearer ${signToken({ userId: roleCheckUserId })}` },
  });
  assert.equal(roleDenied.status, 403);
  assert.deepEqual(await roleDenied.json(), { success: false, error: '权限不足', message: '权限不足', code: 'PERMISSION_DENIED' });

  const v1RoleDenied = await fetch(`${baseUrl}/api/v1/auth-rollout/status`, {
    headers: { authorization: `Bearer ${signToken({ userId: roleCheckUserId })}` },
  });
  assert.equal(v1RoleDenied.status, 403);
  assert.equal(v1RoleDenied.headers.get('cache-control'), 'no-store');
  const v1RoleDeniedBody = await v1RoleDenied.json() as {
    success?: boolean;
    error?: { code?: string; message?: string };
  };
  assert.equal(v1RoleDeniedBody.success, false);
  assert.deepEqual(v1RoleDeniedBody.error, { code: 'PERMISSION_DENIED', message: '权限不足' });

  const permissionsDenied = await fetch(`${baseUrl}/api/auth-freeze/permission-all`, {
    headers: { authorization: `Bearer ${signToken({ userId: roleCheckUserId })}` },
  });
  assert.equal(permissionsDenied.status, 403);
  assert.deepEqual(await permissionsDenied.json(), {
    success: false,
    error: '权限不足',
    message: '权限不足',
    code: 'PERMISSION_DENIED',
    required: ['system:achievement', 'user:view'],
  });

  await execute('UPDATE users SET role = ? WHERE id = ?', ['director', enabledUserId]);
  const roleChanged = await fetch(`${baseUrl}/api/auth-freeze/protected`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(roleChanged.status, 403);
  assert.deepEqual(await roleChanged.json(), {
    success: false,
    error: '请先修改密码',
    message: '请先修改密码',
    code: 'PASSWORD_CHANGE_REQUIRED',
  });
}

async function getMeFreezeTests(token: string) {
  const valid = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(valid.status, 200);
  const payload = await valid.json() as Record<string, unknown>;
  assert.deepEqual(payload, {
    id: enabledUserId,
    username: 'auth-freeze-user',
    name: 'Auth Freeze',
    email: 'auth-freeze@example.invalid',
    role: 'director',
    enabled: true,
    force_change_password: true,
    created_at: payload.created_at,
    updated_at: payload.updated_at,
  });
  assert.equal(typeof payload.created_at, 'string');
  assert.equal(typeof payload.updated_at, 'string');

  const invalid = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: 'Bearer invalid-token' },
  });
  assert.equal(invalid.status, 401);
  assert.deepEqual(await invalid.json(), {
    success: false,
    error: '登录已过期，请重新登录',
    message: '登录已过期，请重新登录',
    code: 'AUTH_SESSION_EXPIRED',
  });

  const disabledToken = signToken({
    userId: enabledUserId,
    username: 'auth-freeze-user',
    role: 'director',
  });
  await execute('UPDATE users SET enabled = 0 WHERE id = ?', [enabledUserId]);
  const disabled = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${disabledToken}` },
  });
  assert.equal(disabled.status, 401);
  assert.deepEqual(await disabled.json(), {
    success: false,
    error: '账号已被禁用',
    message: '账号已被禁用',
    code: 'AUTH_REQUIRED',
  });
  await execute('UPDATE users SET enabled = 1 WHERE id = ?', [enabledUserId]);
}

async function changePasswordFreezeTests(token: string) {
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };

  const wrongOldPassword = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ oldPassword: 'wrong-password', newPassword: 'new-legacy-password' }),
  });
  assert.equal(wrongOldPassword.status, 401);
  assert.deepEqual(await wrongOldPassword.json(), { code: 'OLD_PASSWORD_INCORRECT', message: '旧密码错误' });

  const shortPassword = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ oldPassword: password, newPassword: '12345' }),
  });
  assert.equal(shortPassword.status, 400);
  assert.deepEqual(await shortPassword.json(), { message: '新密码至少6位' });

  const newPassword = 'new-legacy-password';
  await execute(`
    CREATE TRIGGER reject_change_password_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='change_password' AND NEW.target='auth'
    BEGIN SELECT RAISE(ABORT, 'simulated password audit failure'); END
  `);
  const failedAudit = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ oldPassword: password, newPassword }),
  });
  assert.equal(failedAudit.status, 500);
  assert.deepEqual(await failedAudit.json(), { message: '修改密码失败' }, 'database error details are not exposed');
  const unchangedAfterAuditFailure = await queryOne<Record<string, unknown>>(
    'SELECT password, force_change_password, auth_version FROM users WHERE id = ?',
    [enabledUserId],
  );
  assert(unchangedAfterAuditFailure);
  assert.equal(String(unchangedAfterAuditFailure.password), passwordHash);
  assert.equal(Number(unchangedAfterAuditFailure.force_change_password), 1);
  assert.equal(Number(unchangedAfterAuditFailure.auth_version), 1);
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM activity_log WHERE user_id=? AND action='change_password'",
    [enabledUserId],
  ))?.count || 0), 0);
  await execute('DROP TRIGGER reject_change_password_audit');
  passwordChangeLimiter.resetKey('127.0.0.1');
  passwordChangeLimiter.resetKey('::ffff:127.0.0.1');

  const success = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ oldPassword: password, newPassword }),
  });
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { message: '密码修改成功' });

  const invalidatedAfterPasswordChange = await fetch(`${baseUrl}/api/auth-freeze/protected`, { headers });
  assert.equal(invalidatedAfterPasswordChange.status, 401);
  assert.deepEqual(await invalidatedAfterPasswordChange.json(), {
    success: false,
    error: '登录已失效，请重新登录',
    message: '登录已失效，请重新登录',
    code: 'AUTH_SESSION_EXPIRED',
  });

  const updatedUser = await queryOne<Record<string, unknown>>(
    'SELECT password, force_change_password FROM users WHERE id = ?',
    [enabledUserId],
  );
  assert(updatedUser);
  assert.equal(Number(updatedUser.force_change_password), 0);
  assert.equal(await bcrypt.compare(newPassword, String(updatedUser.password)), true);

  const activity = await queryOne<Record<string, unknown>>(
    'SELECT user_id, action, target, detail FROM activity_log WHERE user_id = ? AND action = ?',
    [enabledUserId, 'change_password'],
  );
  assert.deepEqual(activity, {
    user_id: enabledUserId,
    action: 'change_password',
    target: 'auth',
    detail: '用户修改了密码',
  });

  const oldPasswordLogin = await postLogin({ username: 'auth-freeze-user', password });
  assert.equal(oldPasswordLogin.status, 401);
  assert.deepEqual(await oldPasswordLogin.json(), { message: '用户名或密码错误' });

  const newPasswordLogin = await postLogin({ username: 'auth-freeze-user', password: newPassword });
  assert.equal(newPasswordLogin.status, 200);

  return (await newPasswordLogin.json() as { token: string }).token;
}

async function profileFreezeTests(token: string) {
  await execute(`
    CREATE TRIGGER reject_profile_audit
    BEFORE INSERT ON activity_log
    WHEN NEW.action='update_profile' AND NEW.target='auth'
    BEGIN SELECT RAISE(ABORT, 'simulated profile audit failure'); END
  `);
  const failedAudit = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '不应保存的资料', email: 'should-not-save@example.invalid' }),
  });
  assert.equal(failedAudit.status, 500);
  assert.deepEqual(await failedAudit.json(), { message: '更新个人资料失败' }, 'database error details are not exposed');
  assert.deepEqual(
    await queryOne<{ name: string; email: string }>('SELECT name,email FROM users WHERE id=?', [enabledUserId]),
    { name: 'Auth Freeze', email: 'auth-freeze@example.invalid' },
    'profile values roll back when the activity log cannot be recorded',
  );
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM activity_log WHERE user_id=? AND action='update_profile'",
    [enabledUserId],
  ))?.count || 0), 0);
  await execute('DROP TRIGGER reject_profile_audit');

  const response = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '移动办公成员', email: 'mobile-profile@example.invalid' }),
  });
  assert.equal(response.status, 200);
  const profile = await response.json() as { name: string; email: string };
  assert.deepEqual({ name: profile.name, email: profile.email }, { name: '移动办公成员', email: 'mobile-profile@example.invalid' });
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM activity_log WHERE user_id=? AND action='update_profile'",
    [enabledUserId],
  ))?.count || 0), 1, 'one confirmed profile update has one activity record');
  const invalid = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '', email: 'invalid-email' }),
  });
  assert.equal(invalid.status, 400);
}

async function logoutFreezeTest(token: string) {
  const headers = { authorization: `Bearer ${token}` };
  const logout = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers });
  assert.equal(logout.status, 200);
  assert.deepEqual(await logout.json(), { message: '登出成功' });

  const afterLogout = await fetch(`${baseUrl}/api/auth-freeze/protected`, { headers });
  assert.equal(afterLogout.status, 401);
  assert.deepEqual(await afterLogout.json(), {
    success: false,
    error: '登录已失效，请重新登录',
    message: '登录已失效，请重新登录',
    code: 'AUTH_SESSION_EXPIRED',
  });
}

  const token = await loginSuccessTest();
  await loginFailureTests();
  await authenticateFreezeTests(token);
  await getMeFreezeTests(token);
  const blockedProfile = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '不应保存' }),
  });
  assert.equal(blockedProfile.status, 403);
  const tokenAfterPasswordChange = await changePasswordFreezeTests(token);
  await profileFreezeTests(tokenAfterPasswordChange);
  await logoutFreezeTest(tokenAfterPasswordChange);
  console.log('Auth legacy behavior freeze tests passed');
} finally {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  closeDatabase?.();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
  });
});
