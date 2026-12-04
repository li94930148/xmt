import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('workflow shadow reads use standard envelopes and retain permissions, compatibility fields, and the 100-row cap', async () =>
  withSanitizedTestEnvironment(async () => {
    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'xmt-workflow-shadow-logs-'));
    process.env.XMT_DB_PATH = path.join(temporaryDirectory, 'workflow-shadow-logs.db');
    process.env.JWT_SECRET = 'workflow-shadow-logs-test-secret';

    let closeDatabase: (() => Promise<void>) | undefined;
    let server: Server | undefined;
    try {
      const database = await import('../../api/database/db.js');
      closeDatabase = database.closeDatabase;
      const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
      const { signToken } = await import('../../api/utils/jwt.js');
      const { clearPermissionCache } = await import('../../api/middleware/permissions.js');
      const { default: workflowRouter } = await import('../../api/routes/workflow.js');
      await database.initDatabase();

      const director = await queryOne<{ id: number }>("SELECT id FROM users WHERE username='director'");
      assert(director);
      await execute('UPDATE users SET force_change_password=0 WHERE id=?', [director.id]);
      const memberId = await executeInsert(
        `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
         VALUES(?,?,?,?,?,1,0)`,
        ['workflow-shadow-logs-member', 'unused', '', 'member', 'Shadow Logs Member'],
      );
      await execute(
        `INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='member'`,
        [memberId],
      );
      clearPermissionCache();

      for (let index = 0; index < 105; index += 1) {
        const minute = Math.floor(index / 60);
        const second = index % 60;
        const createdAt = `2026-11-28 10:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
        await execute(
          `INSERT INTO workflow_shadow_logs(topic_id,node_id,user_id,from_state,to_state,action,reason,created_at)
           VALUES(?,?,?,?,?,?,?,?)`,
          [42, 700 + (index % 3), director.id, 'pending', 'approved', 'approved', `记录 ${index}`, createdAt],
        );
      }

      await execute(
        `INSERT INTO workflow_shadow_logs(topic_id,node_id,user_id,from_state,to_state,action,reason,created_at)
         VALUES(701,703,702,'pending','approved','approved','target','2026-11-28 12:00:01'),
               (700,703,702,'pending','approved','approved','other topic','2026-11-28 12:00:02'),
               (701,703,704,'pending','approved','approved','other user','2026-11-28 12:00:03'),
               (701,705,702,'pending','approved','approved','other node','2026-11-28 12:00:04')`,
      );

      const app = express();
      app.use('/api/workflow', workflowRouter);
      const activeServer = app.listen(0, '127.0.0.1');
      server = activeServer;
      await new Promise<void>((resolve, reject) => {
        activeServer.once('listening', resolve);
        activeServer.once('error', reject);
      });
      const address = activeServer.address();
      assert(address && typeof address !== 'string');
      const endpoint = `http://127.0.0.1:${address.port}/api/workflow/shadow-logs`;
      const directorHeaders = { authorization: `Bearer ${signToken({ userId: director.id })}` };
      const memberHeaders = { authorization: `Bearer ${signToken({ userId: memberId })}` };

      for (const route of ['shadow-analytics', 'shadow-decisions']) {
        const denied = await fetch(`http://127.0.0.1:${address.port}/api/workflow/${route}`, { headers: memberHeaders });
        assert.equal(denied.status, 403, `${route} retains the system template permission boundary`);
        assert.equal(denied.headers.get('cache-control'), 'no-store');
        const deniedEnvelope = await denied.json() as { success: boolean; code: string };
        assert.equal(deniedEnvelope.success, false);
        assert.equal(deniedEnvelope.code, 'PERMISSION_DENIED');
      }

      const analytics = await fetch(`http://127.0.0.1:${address.port}/api/workflow/shadow-analytics`, { headers: directorHeaders });
      assert.equal(analytics.status, 200);
      assert.equal(analytics.headers.get('cache-control'), 'no-store');
      const analyticsBody = await analytics.json() as {
        success: boolean;
        data: { transitionFrequency: Array<{ count: number }>; heatmap: Array<{ count: number }>; nodeRiskScore: unknown[] };
        transitionFrequency: Array<{ count: number }>;
        heatmap: Array<{ count: number }>;
        nodeRiskScore: unknown[];
      };
      assert.equal(analyticsBody.success, true);
      assert.deepEqual(analyticsBody.data.transitionFrequency, analyticsBody.transitionFrequency);
      assert.deepEqual(analyticsBody.data.heatmap, analyticsBody.heatmap);
      assert.deepEqual(analyticsBody.data.nodeRiskScore, analyticsBody.nodeRiskScore);
      assert.equal(analyticsBody.data.transitionFrequency[0]?.count, 109);
      assert.equal(analyticsBody.data.heatmap[0]?.count, 109);
      assert.equal(analyticsBody.data.nodeRiskScore.length, 5);

      const decisions = await fetch(`http://127.0.0.1:${address.port}/api/workflow/shadow-decisions`, { headers: directorHeaders });
      assert.equal(decisions.status, 200);
      assert.equal(decisions.headers.get('cache-control'), 'no-store');
      const decisionsBody = await decisions.json() as {
        success: boolean;
        data: { decisions: Array<{ node_id: number; from_state: string; to_state: string; allowed: boolean; shouldBlock: boolean; shouldWarn: boolean }> };
        decisions: Array<{ node_id: number; from_state: string; to_state: string; allowed: boolean; shouldBlock: boolean; shouldWarn: boolean }>;
      };
      assert.equal(decisionsBody.success, true);
      assert.deepEqual(decisionsBody.data.decisions, decisionsBody.decisions);
      assert.equal(decisionsBody.data.decisions.length, 109);
      assert.deepEqual(Object.keys(decisionsBody.data.decisions[0] ?? {}).sort(), [
        'allowed', 'confidence', 'from_state', 'node_id', 'reason', 'shouldBlock', 'shouldWarn', 'to_state',
      ]);

      const unauthenticated = await fetch(endpoint);
      assert.equal(unauthenticated.status, 401);
      assert.equal(unauthenticated.headers.get('cache-control'), 'no-store');
      const unauthenticatedEnvelope = await unauthenticated.json() as { success: boolean; code: string };
      assert.equal(unauthenticatedEnvelope.success, false);
      assert.equal(unauthenticatedEnvelope.code, 'AUTH_REQUIRED');

      const forbidden = await fetch(endpoint, { headers: memberHeaders });
      assert.equal(forbidden.status, 403);
      assert.equal(forbidden.headers.get('cache-control'), 'no-store');
      const forbiddenEnvelope = await forbidden.json() as { success: boolean; code: string; message: string };
      assert.equal(forbiddenEnvelope.success, false);
      assert.equal(forbiddenEnvelope.code, 'PERMISSION_DENIED');
      assert.equal(forbiddenEnvelope.message, '权限不足');

      const filtered = await fetch(`${endpoint}?topic_id=701&user_id=702&node_id=703`, { headers: directorHeaders });
      assert.equal(filtered.status, 200);
      assert.equal(filtered.headers.get('cache-control'), 'no-store');
      const filteredEnvelope = await filtered.json() as {
        success: boolean;
        data: Array<{ topic_id: number; user_id: number; node_id: number; reason: string }>;
      };
      assert.equal(filteredEnvelope.success, true);
      assert.deepEqual(filteredEnvelope.data.map(({ topic_id, user_id, node_id, reason }) => ({ topic_id, user_id, node_id, reason })), [
        { topic_id: 701, user_id: 702, node_id: 703, reason: 'target' },
      ]);

      const capped = await fetch(endpoint, { headers: directorHeaders });
      assert.equal(capped.status, 200);
      assert.equal(capped.headers.get('cache-control'), 'no-store');
      const cappedEnvelope = await capped.json() as { success: boolean; data: Array<{ id: number }> };
      assert.equal(cappedEnvelope.success, true);
      assert.equal(cappedEnvelope.data.length, 100, 'the read remains capped at 100 rows');
      assert(cappedEnvelope.data.every((row) => row.id >= 10), 'the newest 100 of all 109 fixture rows are returned');

      await execute('DROP TABLE workflow_shadow_logs');
      const unavailable = await fetch(endpoint, { headers: directorHeaders });
      assert.equal(unavailable.status, 500);
      assert.equal(unavailable.headers.get('cache-control'), 'no-store');
      const unavailableEnvelope = await unavailable.json() as { success: boolean; code: string; message: string };
      assert.equal(unavailableEnvelope.success, false);
      assert.equal(unavailableEnvelope.code, 'INTERNAL_ERROR');
      assert.equal(unavailableEnvelope.message, '获取 Workflow Shadow 日志失败');
      assert.equal(JSON.stringify(unavailableEnvelope).includes('no such table'), false, 'database details stay out of the HTTP response');

      for (const [route, message] of [
        ['shadow-analytics', '获取 Workflow Shadow 分析失败'],
        ['shadow-decisions', '获取 Workflow Shadow 决策建议失败'],
      ] as const) {
        const failed = await fetch(`http://127.0.0.1:${address.port}/api/workflow/${route}`, { headers: directorHeaders });
        assert.equal(failed.status, 500);
        assert.equal(failed.headers.get('cache-control'), 'no-store');
        const failedEnvelope = await failed.json() as { success: boolean; code: string; message: string };
        assert.equal(failedEnvelope.success, false);
        assert.equal(failedEnvelope.code, 'INTERNAL_ERROR');
        assert.equal(failedEnvelope.message, message);
        assert.equal(JSON.stringify(failedEnvelope).includes('no such table'), false);
      }
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
      }
      await closeDatabase?.();
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }));
