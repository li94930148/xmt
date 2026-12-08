import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('stage repair respects the expected stage, access scope and idempotent retries', async () =>
  withSanitizedTestEnvironment(async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xmt-stage-repair-'));
    process.env.XMT_DB_PATH = path.join(directory, 'test.db');
    process.env.JWT_SECRET = 'stage-repair-http-isolated-secret';
    let closeDatabase: (() => void | Promise<void>) | undefined;
    let server: Server | undefined;
    try {
      const database = await import('../../api/database/db.js');
      closeDatabase = database.closeDatabase;
      const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
      const { signToken } = await import('../../api/utils/jwt.js');
      const { requestId } = await import('../../api/middleware/request-id.js');
      const { SqliteTopicRepository } = await import('../../api/modules/topics/topics.sqlite-repository.js');
      const { TopicService } = await import('../../api/modules/topics/topics.service.js');
      const { currentTopicPolicy } = await import('../../api/modules/topics/topics.policy.js');
      const { TopicController } = await import('../../api/modules/topics/topics.controller.js');
      const { createLegacyTopicsRouter, createV1TopicsRouter } = await import('../../api/modules/topics/topics.routes.js');
      const { userHasPermission } = await import('../../api/middleware/permissions.js');
      const usersRouter = (await import('../../api/routes/users.js')).default;
      await database.initDatabase();
      const admin = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-admin', 'unused', 'admin', '阶段验收管理员'],
      );
      const member = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-member', 'unused', 'member', '无权限用户'],
      );
      const editor = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-editor', 'unused', 'editor', '通用编辑'],
      );
      const scopedMember = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-scoped-member', 'unused', 'member', '选题协作者'],
      );
      const disabledUser = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,0,0)',
        ['stage-repair-disabled', 'unused', 'member', '已停用人员'],
      );
      await execute("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='admin'", [admin]);
      await execute("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='editor'", [editor]);
      await execute("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='member'", [scopedMember]);
      const reviewerRole = await executeInsert(
        'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
        ['stage_repair_reviewer', '测试审核员', '仅用于负责人目录范围回归'],
      );
      await execute("INSERT INTO role_permissions(role_id,permission_id) SELECT ?,id FROM permissions WHERE code='topic:audit'", [reviewerRole]);
      const reviewer = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-reviewer', 'unused', 'member', '仅审核员'],
      );
      await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [reviewer, reviewerRole]);
      const service = new TopicService({ repository: new SqliteTopicRepository(), policy: currentTopicPolicy, notify: () => {}, broadcast: () => {} });
      const controller = new TopicController(service);
      const app = express();
      app.use(requestId);
      app.use(express.json());
      app.use('/api/users', usersRouter);
      app.use('/api/topics', createLegacyTopicsRouter(controller));
      app.use('/api/v1/topics', createV1TopicsRouter(controller));
      const activeServer = app.listen(0, '127.0.0.1');
      server = activeServer;
      await new Promise<void>((resolve, reject) => { activeServer.once('listening', resolve); activeServer.once('error', reject); });
      const address = activeServer.address();
      assert(address && typeof address !== 'string');
      const base = `http://127.0.0.1:${address.port}`;
      const send = (route: string, id: number, userId: number | null, body?: unknown) => fetch(`${base}${route}/${id}/repair-stage-record`, {
        method: 'POST',
        headers: { ...(userId === null ? {} : { authorization: `Bearer ${signToken({ userId })}` }), 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const sendDirectory = (id: number, userId: number | null) => fetch(`${base}/api/topics/${id}/assignable-users`, {
        headers: userId === null ? {} : { authorization: `Bearer ${signToken({ userId })}` },
      });

      const pendingTopicId = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['负责人目录待审核选题', admin, admin, 'pending']);
      assert.equal(await userHasPermission(editor, 'user:view'), false, '通用编辑不具有人员管理列表权限');
      assert.equal((await fetch(`${base}/api/users`, { headers: { authorization: `Bearer ${signToken({ userId: editor })}` } })).status, 403);
      const editorDirectory = await sendDirectory(pendingTopicId, editor);
      assert.equal(editorDirectory.status, 200, '通用编辑仍可读取选题负责人名单');
      assert.equal(editorDirectory.headers.get('cache-control'), 'no-store');
      const editorDirectoryBody = await editorDirectory.json() as { success: boolean; data: Array<Record<string, unknown>> };
      assert.equal(editorDirectoryBody.success, true);
      assert(editorDirectoryBody.data.length > 0);
      for (const user of editorDirectoryBody.data) {
        assert.deepEqual(Object.keys(user).sort(), ['enabled', 'id', 'name', 'role']);
        assert.equal(user.enabled, true);
        assert.notEqual(user.role, 'admin');
        assert.notEqual(user.id, disabledUser);
      }
      const unrelatedTopicId = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['负责人目录范围外选题', admin, admin, 'pending']);
      assert.equal((await sendDirectory(unrelatedTopicId, member)).status, 403, '无选题权限的成员仍被拒绝');
      const scopedTopicId = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['负责人目录本人选题', scopedMember, admin, 'pending']);
      assert.equal((await sendDirectory(scopedTopicId, scopedMember)).status, 200, '成员仅在自己参与的选题范围内可读取');
      const reviewerTopicId = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['审核员负责人目录选题', admin, admin, 'pending']);
      assert.equal((await sendDirectory(reviewerTopicId, reviewer)).status, 200, '仅有审核权限的审核员可处理待审核选题');
      await execute("UPDATE topics SET status='approved' WHERE id=?", [reviewerTopicId]);
      assert.equal((await sendDirectory(reviewerTopicId, reviewer)).status, 403, '仅有审核权限的账号不能读取非待审核选题');
      assert.equal((await sendDirectory(999999, editor)).status, 404);
      assert.equal((await sendDirectory(pendingTopicId, null)).status, 401);
      for (const route of ['/api/topics', '/api/v1/topics']) {
        const topicId = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
          [`阶段验收 ${route}`, admin, admin, 'shooting']);
        const unauthorized = await send(route, topicId, null, { expected_status: 'shooting' });
        assert.equal(unauthorized.status, 401);
        assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
        const forbidden = await send(route, topicId, member, { expected_status: 'shooting' });
        assert.equal(forbidden.status, 403);
        const invalid = await send(route, topicId, admin, { expected_status: 'unknown' });
        assert.equal(invalid.status, 400);
        const stale = await send(route, topicId, admin, { expected_status: 'production' });
        assert.equal(stale.status, 409);
        assert.equal(stale.headers.get('cache-control'), 'no-store');
        const conflict = await stale.json() as { success: boolean; error: string | { code: string; requestId: string } };
        assert.equal(conflict.success, false);
        if (route === '/api/v1/topics') {
          assert.equal(typeof conflict.error, 'object');
          assert.equal((conflict.error as { code: string }).code, 'CONFLICT');
          assert.ok((conflict.error as { requestId: string }).requestId);
        } else {
          assert.equal(typeof conflict.error, 'string');
        }
        assert.equal(Number((await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM shooting WHERE topic_id=?', [topicId]))?.total), 0);
        assert.equal(Number((await queryOne<{ total: number }>("SELECT COUNT(*) AS total FROM topic_history WHERE topic_id=? AND action='stage_record_repaired'", [topicId]))?.total), 0);
        const first = await send(route, topicId, admin, { expected_status: 'shooting' });
        assert.equal(first.status, 200);
        assert.deepEqual((await first.json() as { data: unknown }).data, { stage: 'shooting', created: true });
        const repeat = await send(route, topicId, admin, { expected_status: 'shooting' });
        assert.equal(repeat.status, 200);
        assert.deepEqual((await repeat.json() as { data: unknown }).data, { stage: 'shooting', created: false });
        assert.equal(Number((await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM shooting WHERE topic_id=?', [topicId]))?.total), 1);
        assert.equal(Number((await queryOne<{ total: number }>("SELECT COUNT(*) AS total FROM topic_history WHERE topic_id=? AND action='stage_record_repaired'", [topicId]))?.total), 1);
        const legacyTopic = await executeInsert('INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
          [`兼容验收 ${route}`, admin, admin, 'shooting']);
        assert.equal((await send(route, legacyTopic, admin)).status, 200, 'older clients may omit the expected status');
      }
    } finally {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
      await closeDatabase?.();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }));
