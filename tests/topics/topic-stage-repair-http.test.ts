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
      await database.initDatabase();
      const admin = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-admin', 'unused', 'admin', '阶段验收管理员'],
      );
      const member = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['stage-repair-member', 'unused', 'member', '无权限用户'],
      );
      await execute("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='admin'", [admin]);
      const service = new TopicService({ repository: new SqliteTopicRepository(), policy: currentTopicPolicy, notify: () => {}, broadcast: () => {} });
      const controller = new TopicController(service);
      const app = express();
      app.use(requestId);
      app.use(express.json());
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
