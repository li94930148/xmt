import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('role management enforces system permission boundaries and delete atomicity', async () => withSanitizedTestEnvironment(async () => {
  let directory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-role-management-'));
    process.env.XMT_DB_PATH = path.join(directory, 'security.test.db');
    process.env.JWT_SECRET = 'role-management-test-secret';
    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [{ execute, executeInsert, queryOne, queryAll }, { signToken }, { default: rolesRouter }] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/routes/roles.js'),
    ]);
    await databaseModule.initDatabase();

    const role = async (code: string) => {
      const item = await queryOne<{ id: number; code: string }>('SELECT id,code FROM roles WHERE code=?', [code]);
      assert(item);
      return item;
    };
    const permission = async (code: string) => {
      const item = await queryOne<{ id: number; code: string }>('SELECT id,code FROM permissions WHERE code=?', [code]);
      assert(item);
      return item;
    };
    const adminRole = await role('admin');
    const systemRole = await permission('system:role');
    const systemPermission = await permission('system:permission');
    const managerRoleId = await executeInsert(
      'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
      ['security-role-manager', 'Security role manager', 'fixture'],
    );
    await execute('INSERT INTO role_permissions(role_id,permission_id) VALUES(?,?)', [managerRoleId, systemRole.id]);
    const limitedRoleId = await executeInsert(
      'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
      ['security-limited-role', 'Security limited role', 'fixture'],
    );
    const managerId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['security-role-manager', 'unused', 'security-role-manager', 'Manager', 1, 0],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [managerId, managerRoleId]);
    const targetId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['security-role-target', 'unused', 'member', 'Target', 1, 0],
    );
    const adminId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['security-role-admin', 'unused', 'admin', 'Admin', 1, 0],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [adminId, adminRole.id]);

    const app = express();
    app.use(express.json());
    app.use('/api/roles', rolesRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/roles`;
    const headers = (userId: number) => ({ authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' });
    const rolesRead = await fetch(base, { headers: headers(managerId) });
    assert.equal(rolesRead.status, 200);
    assert.equal(rolesRead.headers.get('cache-control'), 'no-store');
    async function post(pathname: string, userId: number, body: unknown) {
      return fetch(`${base}${pathname}`, { method: 'POST', headers: headers(userId), body: JSON.stringify(body) });
    }

    assert.equal((await post(`/user/${managerId}`, managerId, { role_ids: [adminRole.id] })).status, 403);
    assert.equal((await post(`/user/${targetId}`, managerId, { role_ids: [adminRole.id] })).status, 403);
    const before = await queryAll<{ role_id: number }>('SELECT role_id FROM user_roles WHERE user_id=?', [targetId]);
    assert.equal((await post(`/user/${targetId}`, managerId, { role_ids: [limitedRoleId, adminRole.id] })).status, 403);
    assert.deepEqual(await queryAll<{ role_id: number }>('SELECT role_id FROM user_roles WHERE user_id=?', [targetId]), before);
    assert.equal((await post(`/user/${targetId}`, managerId, { role_ids: [limitedRoleId] })).status, 200);
    assert.equal((await post(`/user/${targetId}`, adminId, { role_ids: [adminRole.id] })).status, 200);
    assert.equal((await post('', managerId, { code: 'forbidden-role', name: 'Forbidden', permission_ids: [systemRole.id, systemPermission.id] })).status, 403);
    assert.equal((await post('', managerId, { code: 'allowed-role', name: 'Allowed', permission_ids: [systemRole.id] })).status, 200);

    const permissionsBefore = await queryAll<{ permission_id: number }>('SELECT permission_id FROM role_permissions WHERE role_id=?', [managerRoleId]);
    const update = await fetch(`${base}/${managerRoleId}`, {
      method: 'PUT', headers: headers(managerId), body: JSON.stringify({ permission_ids: [systemRole.id, systemPermission.id] }),
    });
    assert.equal(update.status, 403);
    assert.deepEqual(await queryAll<{ permission_id: number }>('SELECT permission_id FROM role_permissions WHERE role_id=?', [managerRoleId]), permissionsBefore);
    const adminUpdate = await fetch(`${base}/${managerRoleId}`, {
      method: 'PUT', headers: headers(adminId), body: JSON.stringify({ permission_ids: [systemRole.id, systemPermission.id] }),
    });
    assert.equal(adminUpdate.status, 200);

    const deleteRoleId = await executeInsert(
      'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
      ['security-role-delete-atomic', 'Delete atomicity', 'fixture'],
    );
    await execute('INSERT INTO role_permissions(role_id,permission_id) VALUES(?,?)', [deleteRoleId, systemRole.id]);
    await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [targetId, deleteRoleId]);
    const assignedDelete = await fetch(`${base}/${deleteRoleId}`, { method: 'DELETE', headers: headers(adminId) });
    assert.equal(assignedDelete.status, 400, 'roles assigned to users remain protected');
    assert.ok(await queryOne('SELECT id FROM roles WHERE id=?', [deleteRoleId]));
    assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) as count FROM role_permissions WHERE role_id=?', [deleteRoleId]))?.count, 1);
    await execute('DELETE FROM user_roles WHERE user_id=? AND role_id=?', [targetId, deleteRoleId]);

    await execute(`CREATE TRIGGER fail_role_delete
      BEFORE DELETE ON roles WHEN OLD.id = ${deleteRoleId}
      BEGIN SELECT RAISE(ABORT, 'injected role delete failure'); END`);
    const failedDelete = await fetch(`${base}/${deleteRoleId}`, { method: 'DELETE', headers: headers(adminId) });
    assert.equal(failedDelete.status, 500);
    assert.ok(await queryOne('SELECT id FROM roles WHERE id=?', [deleteRoleId]), 'the role remains after the injected failure');
    assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) as count FROM role_permissions WHERE role_id=?', [deleteRoleId]))?.count, 1, 'its permissions roll back with the role');
    await execute('DROP TRIGGER fail_role_delete');

    const deletedRole = await fetch(`${base}/${deleteRoleId}`, { method: 'DELETE', headers: headers(adminId) });
    assert.equal(deletedRole.status, 200);
    assert.equal(await queryOne('SELECT id FROM roles WHERE id=?', [deleteRoleId]), null);
    assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) as count FROM role_permissions WHERE role_id=?', [deleteRoleId]))?.count, 0);
  } finally {
    try {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        if (directory) fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}));
