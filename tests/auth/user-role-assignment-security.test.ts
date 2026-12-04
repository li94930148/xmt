import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('director role assignment stays bounded while administrators can assign admin roles', async () => withSanitizedTestEnvironment(async () => {
  let directory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-role-assignment-'));
    process.env.XMT_DB_PATH = path.join(directory, 'security.test.db');
    process.env.JWT_SECRET = 'role-assignment-test-secret';
    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [{ execute, executeInsert, queryOne }, { signToken }, { default: usersRouter }] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/routes/users.js'),
    ]);
    await databaseModule.initDatabase();

    const adminRole = await queryOne<{ id: number }>('SELECT id FROM roles WHERE code = ?', ['admin']);
    const directorRole = await queryOne<{ id: number }>('SELECT id FROM roles WHERE code = ?', ['director']);
    assert(adminRole && directorRole);
    const directorId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['role-director', 'unused', 'director', 'Director', 1, 0],
    );
    await execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [directorId, directorRole.id]);
    const adminId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['role-admin', 'unused', 'admin', 'Admin', 1, 0],
    );
    await execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [adminId, adminRole.id]);
    const targetId = await executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['role-target', 'unused', 'member', 'Target', 1, 0],
    );

    const app = express();
    app.use(express.json());
    app.use('/api/users', usersRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/users`;
    const headersFor = (id: number) => ({ authorization: `Bearer ${signToken({ userId: id })}`, 'content-type': 'application/json' });

    assert.equal((await fetch(base, {
      method: 'POST', headers: headersFor(directorId), body: JSON.stringify({ username: 'forbidden-admin', password: 'password', role: 'admin' }),
    })).status, 403);
    assert.equal((await fetch(`${base}/${directorId}`, {
      method: 'PUT', headers: headersFor(directorId), body: JSON.stringify({ role: 'admin' }),
    })).status, 403);
    assert.equal((await fetch(`${base}/${targetId}`, {
      method: 'PUT', headers: headersFor(directorId), body: JSON.stringify({ role: 'admin' }),
    })).status, 403);
    const assignableResponse = await (await fetch(`${base}/assignable-roles`, { headers: headersFor(directorId) })).json() as {
      success: boolean;
      data: Array<{ code: string }>;
    };
    assert.equal(assignableResponse.success, true, 'assignable roles use the standardized success envelope');
    const assignable = assignableResponse.data;
    assert.equal(assignable.some((role) => role.code === 'admin'), false);
    assert.equal((await fetch(base, {
      method: 'POST', headers: headersFor(adminId), body: JSON.stringify({ username: 'permitted-admin', password: 'password', role: 'admin' }),
    })).status, 200);
    assert.equal((await fetch(`${base}/${targetId}`, {
      method: 'PUT', headers: headersFor(adminId), body: JSON.stringify({ role: 'admin' }),
    })).status, 200);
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
