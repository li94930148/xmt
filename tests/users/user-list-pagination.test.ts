import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('user list pagination, search, and authorization contracts', async () => withSanitizedTestEnvironment(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-user-list-pagination-'));
  process.env.XMT_DB_PATH = path.join(directory, 'users.db');
  process.env.JWT_SECRET = 'user-list-pagination-test-secret';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    const database = await import('../../api/database/db.js');
    closeDatabase = database.closeDatabase;
    const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { default: usersRoutes } = await import('../../api/routes/users.js');

    await database.initDatabase();
    const seededUserCount = Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count || 0);
    const ownerId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
      ['user-pagination-admin', 'unused', 'user-pagination-admin@example.invalid', 'admin', 'User Pagination Admin'],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [ownerId, 'admin']);
    const otherId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
      ['user-pagination-member', 'unused', 'user-pagination-member@example.invalid', 'member', 'Member'],
    );
    const disabledId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,0,0)`,
      ['user-pagination-disabled', 'unused', 'disabled@example.invalid', 'member', 'Disabled Member'],
    );
    const expectedTotal = seededUserCount + 59;

    for (let index = 1; index <= 55; index += 1) {
      await executeInsert(
        `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
        [`team-user-${String(index).padStart(3, '0')}`, 'unused', `person${index}@example.invalid`, 'member', `员工-${String(index).padStart(3, '0')}`],
      );
    }
    await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
      ['special-percent%user', 'unused', 'percent@example.invalid', 'member', '特殊字符测试'],
    );

    const app = express();
    app.use(express.json());
    app.use('/api/users', usersRoutes);
    const activeServer = app.listen(0, '127.0.0.1');
    server = activeServer;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
    const address = activeServer.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/users`;
    const adminHeaders = { Authorization: `Bearer ${signToken({ userId: ownerId })}` };
    const memberHeaders = { Authorization: `Bearer ${signToken({ userId: otherId })}` };
    const assertNoStore = (response: Response, context: string) =>
      assert.equal(response.headers.get('Cache-Control'), 'no-store', `${context} must not be cached`);

    const protectedReads = [
      { path: '/?page=1&limit=50', label: 'user list' },
      { path: '/assignable-roles', label: 'assignable roles' },
      { path: `/${ownerId}`, label: 'user detail' },
      { path: '/logs?page=1&limit=10', label: 'user operation logs' },
      { path: `/activity-logs?page=1&limit=10&user_id=${ownerId}`, label: 'user activity logs' },
    ];
    for (const route of protectedReads) {
      const anonymous = await fetch(`${base}${route.path}`);
      assert.equal(anonymous.status, 401, `${route.label} remains authenticated`);
      assertNoStore(anonymous, `${route.label} anonymous response`);
      await anonymous.arrayBuffer();

      const authorized = await fetch(`${base}${route.path}`, { headers: adminHeaders });
      assert.equal(authorized.status, 200, `${route.label} remains available to an authorized administrator`);
      assertNoStore(authorized, `${route.label} success response`);
      await authorized.arrayBuffer();

      const denied = await fetch(`${base}${route.path}`, { headers: memberHeaders });
      assert.equal(denied.status, 403, `${route.label} retains its existing permission boundary`);
      assertNoStore(denied, `${route.label} permission response`);
      await denied.arrayBuffer();
    }

    async function getUsers(query: string, headers = adminHeaders) {
      const response = await fetch(`${base}${query ? `?${query}` : ''}`, { headers });
      return { response, body: await response.json() as {
        success: boolean;
        data: Array<{ id: number; username: string; enabled: unknown; password?: string }>;
        pagination: { total: number; page: number; limit: number };
      } };
    }

    const firstPage = await getUsers('page=1&limit=50');
    assert.equal(firstPage.response.status, 200);
    assert.equal(firstPage.body.success, true);
    assert.equal(firstPage.body.pagination.total, expectedTotal, 'seeded accounts and new accounts are counted once');
    assert.equal(firstPage.body.pagination.page, 1);
    assert.equal(firstPage.body.pagination.limit, 50);
    assert.equal(firstPage.body.data.length, 50);
    assert.ok(firstPage.body.data.every((item) => item.password === undefined), 'list response never includes password fields');

    const secondPage = await getUsers('page=2&limit=50');
    assert.equal(secondPage.body.pagination.total, expectedTotal);
    assert.equal(secondPage.body.data.length, expectedTotal - 50);
    assert.equal(new Set([...firstPage.body.data, ...secondPage.body.data].map((item) => item.id)).size, expectedTotal, 'stable pages contain no duplicates');
    assert.ok([...firstPage.body.data, ...secondPage.body.data].every((item) => typeof item.enabled === 'boolean'), 'list responses serialize SQLite status values as booleans');

    const search = await getUsers('page=1&limit=50&search=%E5%91%98%E5%B7%A5-054');
    assert.equal(search.body.pagination.total, 1, 'search includes users beyond the first page');
    assert.equal(search.body.data[0]?.username, 'team-user-054');

    const literalPercent = await getUsers('search=%25');
    assert.equal(literalPercent.body.pagination.total, 1, 'search text treats percent as a literal character, not an SQL wildcard');
    assert.equal(literalPercent.body.data[0]?.username, 'special-percent%user');

    const invalid = await getUsers('page=0&limit=invalid');
    assert.equal(invalid.body.pagination.page, 1);
    assert.equal(invalid.body.pagination.limit, 200, 'legacy default remains capped at 200');

    const forbidden = await getUsers('', memberHeaders);
    assert.equal(forbidden.response.status, 403, 'server-side search does not bypass user:view');

    const detailResponse = await fetch(`${base}/${ownerId}`, { headers: adminHeaders });
    const detail = await detailResponse.json() as { success: boolean; data: { id: number; username: string } };
    assert.equal(detailResponse.status, 200);
    assert.equal(detail.success, true);
    assert.equal(Number(detail.data.id), Number(ownerId));
    assert.equal((detail.data as { enabled?: unknown }).enabled, true, 'enabled user details serialize status as boolean');
    const disabledDetailResponse = await fetch(`${base}/${disabledId}`, { headers: adminHeaders });
    const disabledDetail = await disabledDetailResponse.json() as { success: boolean; data: { enabled: unknown } };
    assert.equal(disabledDetailResponse.status, 200);
    assert.equal(disabledDetail.data.enabled, false, 'disabled user details serialize status as boolean false');
    const missingDetailResponse = await fetch(`${base}/999999`, { headers: adminHeaders });
    assert.equal(missingDetailResponse.status, 404);
    assertNoStore(missingDetailResponse, 'missing user detail response');
    await missingDetailResponse.arrayBuffer();

    const assignableRolesResponse = await fetch(`${base}/assignable-roles`, { headers: adminHeaders });
    const assignableRoles = await assignableRolesResponse.json() as { success: boolean; data: Array<{ code: string }> };
    assert.equal(assignableRolesResponse.status, 200);
    assert.equal(assignableRoles.success, true);
    assert.ok(assignableRoles.data.some((role) => role.code === 'member'));

    for (const route of ['/logs?page=1&limit=10', `/activity-logs?page=1&limit=10&user_id=${ownerId}`]) {
      const response = await fetch(`${base}${route}`, { headers: adminHeaders });
      const body = await response.json() as { success: boolean; data: unknown[]; pagination: { page: number; limit: number; total: number } };
      assert.equal(response.status, 200, `${route} is available to an authorized administrator`);
      assert.equal(body.success, true, `${route} uses the standard response envelope`);
      assert.equal(body.pagination.page, 1);
      assert.equal(body.pagination.limit, 10);
      assert.ok(body.pagination.total >= body.data.length);
    }
  } finally {
    try {
      if (server?.listening) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}), 60_000);
