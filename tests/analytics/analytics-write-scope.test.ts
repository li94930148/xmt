import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('analytics writes are restricted to the associated publication scope', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-analytics-write-scope-'));
process.env.XMT_DB_PATH = path.join(directory, 'analytics.db');
process.env.JWT_SECRET = 'analytics-write-scope-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: analyticsRoutes } = await import('../../api/routes/analytics.js');

await database.initDatabase();
const ownerId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['analytics-owner', 'unused', 'analytics-owner@example.invalid', 'admin', 'Analytics Owner'],
);
const contributorId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['analytics-contributor', 'unused', 'analytics-contributor@example.invalid', 'contractor', 'Analytics Contributor'],
);
const roleId = await executeInsert(
  `INSERT INTO roles(code,name,description,is_system) VALUES('analytics_contributor','数据录入测试','scope contract',0)`,
);
const permission = await queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code='analytics:create'`);
assert(permission);
await execute(`INSERT INTO role_permissions(role_id,permission_id) VALUES(?,?)`, [roleId, permission.id]);
await execute(`INSERT INTO user_roles(user_id,role_id) VALUES(?,?)`, [contributorId, roleId]);

const ownerTopicId = await executeInsert(
  `INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,'publishing')`,
  ['其他人的选题', ownerId, ownerId],
);
const contributorTopicId = await executeInsert(
  `INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,'publishing')`,
  ['可录入选题', contributorId, contributorId],
);
const ownerPublishingId = await executeInsert(
  `INSERT INTO publishing(topic_id,status,publish_time,operator_id) VALUES(?,'published','2026-09-15',?)`,
  [ownerTopicId, ownerId],
);
const contributorPublishingId = await executeInsert(
  `INSERT INTO publishing(topic_id,status,publish_time,operator_id) VALUES(?,'published','2026-09-15',?)`,
  [contributorTopicId, contributorId],
);

const app = express();
app.use(express.json());
app.use('/api/analytics', analyticsRoutes);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/analytics`;
const headers = {
  Authorization: `Bearer ${signToken({ userId: contributorId })}`,
  'Content-Type': 'application/json',
};
const payload = { views: 10, likes: 2, shares: 1, comments: 3 };

  const deniedRead = await fetch(`${base}/monthly`, { headers });
  assert.equal(deniedRead.status, 403, 'analytics:view remains required for private reads');
  assert.equal(deniedRead.headers.get('cache-control'), 'no-store', 'permission failures are not cached');

  const forbidden = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify({ ...payload, publishing_id: ownerPublishingId }),
  });
  assert.equal(forbidden.status, 403, 'analytics:create must not bypass publication topic scope');
  assert.equal((await forbidden.json() as { success?: boolean; code?: string }).code, 'PERMISSION_DENIED');

  const invalidMetric = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify({ ...payload, publishing_id: contributorPublishingId, views: -1 }),
  });
  assert.equal(invalidMetric.status, 400);
  assert.equal((await invalidMetric.json() as { success?: boolean; code?: string }).code, 'VALIDATION_ERROR');

  const oldTopicGrainWrite = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify({ ...payload, topic_id: contributorTopicId, data_date: '2026-09-15' }),
  });
  assert.equal(oldTopicGrainWrite.status, 400, 'legacy topic/date writes must not create another metric source');
  assert.equal((await oldTopicGrainWrite.json() as { success?: boolean }).success, false);

  const created = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify({ ...payload, publishing_id: contributorPublishingId }),
  });
  assert.equal(created.status, 200);
  const createdBody = await created.json() as { success?: boolean; data?: { message?: string } };
  assert.equal(createdBody.success, true);
  assert.equal(createdBody.data?.message, '手工补充数据已保存到发布记录');
  const updated = await fetch(base, {
    method: 'POST', headers, body: JSON.stringify({ publishing_id: contributorPublishingId, views: 25 }),
  });
  assert.equal(updated.status, 200);
  assert.deepEqual(
    await queryOne('SELECT manual_views,manual_likes,manual_shares,manual_comments,manual_metrics_updated_by FROM publishing WHERE id=?', [contributorPublishingId]),
    { manual_views: 25, manual_likes: 2, manual_shares: 1, manual_comments: 3, manual_metrics_updated_by: contributorId },
    'publication-grain partial writes must preserve unspecified metric fields and attribution',
  );
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) count FROM analytics WHERE topic_id=?', [contributorTopicId]))?.count, 0,
    'new manual entries must not create topic-grain analytics rows');
  console.log('analytics write scope and validation tests passed');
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
