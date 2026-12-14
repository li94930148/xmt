import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('permission-only navigation grants list access and keeps writes denied after role revocation', async () => withSanitizedTestEnvironment(async () => {
  let directory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-permission-access-'));
    process.env.XMT_DB_PATH = path.join(directory, 'permission-access.test.db');
    process.env.JWT_SECRET = 'permission-access-http-test-secret';
    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [database, jwt, users, roles, permissions, permissionMiddleware] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/routes/users.js'),
      import('../../api/routes/roles.js'),
      import('../../api/routes/permissions.js'),
      import('../../api/middleware/permissions.js'),
    ]);
    const [{ SqliteTopicRepository }, { TopicService }, { currentTopicPolicy }, { TopicController }, { createLegacyTopicsRouter }] = await Promise.all([
      import('../../api/modules/topics/topics.sqlite-repository.js'),
      import('../../api/modules/topics/topics.service.js'),
      import('../../api/modules/topics/topics.policy.js'),
      import('../../api/modules/topics/topics.controller.js'),
      import('../../api/modules/topics/topics.routes.js'),
    ]);
    await databaseModule.initDatabase();

    const userView = await database.queryOne<{ id: number }>('SELECT id FROM permissions WHERE code=?', ['user:view']);
    const systemRole = await database.queryOne<{ id: number }>('SELECT id FROM permissions WHERE code=?', ['system:role']);
    const adminRole = await database.queryOne<{ id: number }>('SELECT id FROM roles WHERE code=?', ['admin']);
    assert.ok(userView?.id && systemRole?.id && adminRole?.id);

    const viewerRoleId = await database.executeInsert(
      'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
      ['permission-view-only', '只读人员查看', 'isolated permission fixture'],
    );
    await database.execute('INSERT INTO role_permissions(role_id,permission_id) VALUES(?,?)', [viewerRoleId, userView.id]);

    const adminId = await database.executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['permission-http-admin', 'unused', 'admin', '权限验收管理员', 1, 0],
    );
    await database.execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [adminId, adminRole.id]);
    const memberId = await database.executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['permission-http-member', 'unused', 'permission-view-only', '权限验收成员', 1, 0],
    );
    await database.execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [memberId, viewerRoleId]);

    const scopedPrimaryRoleId = await database.executeInsert(
      'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
      ['permission-http-scoped-primary', '受限主角色', 'isolated record-scope fixture'],
    );
    const cameraRole = await database.queryOne<{ id: number }>('SELECT id FROM roles WHERE code=?', ['camera']);
    assert.ok(cameraRole?.id);
    const scopedActorId = await database.executeInsert(
      'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?)',
      ['permission-http-scoped-actor', 'unused', 'permission-http-scoped-primary', '范围验收成员', 1, 0],
    );
    await database.execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [scopedActorId, scopedPrimaryRoleId]);
    await database.execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [scopedActorId, cameraRole.id]);
    const relatedTopicId = await database.executeInsert(
      'INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
      ['本人范围内选题', scopedActorId, adminId, 'pending'],
    );
    const unrelatedTopicId = await database.executeInsert(
      'INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
      ['其他人选题', adminId, adminId, 'pending'],
    );
    const topicService = new TopicService({ repository: new SqliteTopicRepository(), policy: currentTopicPolicy, notify: () => {}, broadcast: () => {} });
    const topicController = new TopicController(topicService);
    permissionMiddleware.clearPermissionCache();

    const app = express();
    app.use(express.json());
    app.use('/api/users', users.default);
    app.use('/api/roles', roles.default);
    app.use('/api/permissions', permissions.default);
    app.use('/api/topics', createLegacyTopicsRouter(topicController));
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    const headersFor = (id: number) => ({ authorization: `Bearer ${jwt.signToken({ userId: id })}`, 'content-type': 'application/json' });

    const memberPermissions = await fetch(`${base}/permissions/my`, { headers: headersFor(memberId) });
    assert.equal(memberPermissions.status, 200);
    assert.deepEqual((await memberPermissions.json() as { data: string[] }).data, ['user:view']);
    const userList = await fetch(`${base}/users`, { headers: headersFor(memberId) });
    assert.equal(userList.status, 200, 'user:view alone grants the list route');
    assert.ok(((await userList.json()) as { data: Array<{ username: string }> }).data.some((user) => user.username === 'permission-http-member'));
    const deniedEdit = await fetch(`${base}/users/${memberId}`, {
      method: 'PUT', headers: headersFor(memberId), body: JSON.stringify({ name: '不允许修改' }),
    });
    assert.equal(deniedEdit.status, 403, 'view-only access does not grant a write action');

    const revokeView = await fetch(`${base}/roles/${viewerRoleId}`, {
      method: 'PUT', headers: headersFor(adminId), body: JSON.stringify({ permission_ids: [] }),
    });
    assert.equal(revokeView.status, 200, 'the administrator can persist the role permission change');
    const afterRevocation = await fetch(`${base}/permissions/my`, { headers: headersFor(memberId) });
    assert.deepEqual((await afterRevocation.json() as { data: string[] }).data, []);
    const deniedList = await fetch(`${base}/users`, { headers: headersFor(memberId) });
    assert.equal(deniedList.status, 403, 'the server applies revoked view permission to the next request');

    permissionMiddleware.clearPermissionCache(scopedActorId);
    const scopedActorPermissions = await fetch(`${base}/permissions/my`, { headers: headersFor(scopedActorId) });
    assert.ok((await scopedActorPermissions.json() as { data: string[] }).data.includes('topic:update'), 'the supplemental camera role grants the edit action');
    const relatedUpdate = await fetch(`${base}/topics/${relatedTopicId}`, {
      method: 'PUT', headers: headersFor(scopedActorId), body: JSON.stringify({ title: '本人范围内已更新' }),
    });
    assert.equal(relatedUpdate.status, 200, 'the scoped actor can edit a related record');
    const unrelatedRead = await fetch(`${base}/topics/${unrelatedTopicId}`, { headers: headersFor(scopedActorId) });
    assert.equal(unrelatedRead.status, 403, 'a supplemental global action role does not widen read scope');
    const unrelatedUpdate = await fetch(`${base}/topics/${unrelatedTopicId}`, {
      method: 'PUT', headers: headersFor(scopedActorId), body: JSON.stringify({ title: '不应更新' }),
    });
    assert.equal(unrelatedUpdate.status, 403, 'a supplemental global action role does not widen edit scope');
    assert.equal((await database.queryOne<{ title: string }>('SELECT title FROM topics WHERE id=?', [unrelatedTopicId]))?.title, '其他人选题');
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
