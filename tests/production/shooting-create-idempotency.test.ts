import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('shooting creation retries remain idempotent and recoverable', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-shooting-create-idempotency-'));
process.env.XMT_DB_PATH = path.join(directory, 'shooting-create.db');
process.env.JWT_SECRET = 'shooting-create-idempotency-test-secret';
let closeDatabase: (() => Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: workflowRoutes } = await import('../../api/routes/workflow.js');

await database.initDatabase();
const director = await queryOne<{ id: number }>("SELECT id FROM users WHERE username='director'");
assert(director);
await execute('UPDATE users SET force_change_password=0 WHERE id=?', [director.id]);
const memberId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['shooting-create-member', 'unused', '', 'member', 'Shooting Create Member'],
);
await execute(`INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='member'`, [memberId]);
const topicId = await executeInsert(
  `INSERT INTO topics(title,description,platform,creator_id,assignee_id,status) VALUES(?,?,?,?,?,'shooting')`,
  ['成片制作幂等回归', '', 'other', director.id, director.id],
);

const app = express();
app.use(express.json());
app.use('/api/workflow', workflowRoutes);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/workflow`;
const headers = (userId: number) => ({ authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' });
const requestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a50';
const payload = {
  topic_id: topicId,
  plan_date: '2026-10-20',
  location: '隔离验收地点',
  equipment: '隔离验收设备',
  status: 'planned',
  client_request_id: requestId,
};

  const createdResponse = await fetch(`${base}/shooting`, { method: 'POST', headers: headers(director.id), body: JSON.stringify(payload) });
  assert.equal(createdResponse.status, 200);
  const created = await createdResponse.json() as {
    success?: boolean;
    data?: { message: string; shootingId: number; idempotent_replay?: boolean };
    shootingId: number;
    idempotent_replay?: boolean;
  };
  assert.equal(created.success, true);
  assert.deepEqual(created.data, {
    message: '成片制作计划添加成功',
    shootingId: created.shootingId,
    idempotent_replay: false,
  });
  assert(Number.isSafeInteger(created.shootingId));
  assert.equal(created.idempotent_replay, false);

  const replayResponse = await fetch(`${base}/shooting`, { method: 'POST', headers: headers(director.id), body: JSON.stringify(payload) });
  assert.equal(replayResponse.status, 200);
  const replayBody = await replayResponse.json() as { success?: boolean; data?: unknown; message?: string; shootingId?: number; idempotent_replay?: boolean };
  assert.equal(replayBody.success, true);
  assert.deepEqual(replayBody.data, {
    message: '成片制作计划添加成功',
    shootingId: created.shootingId,
    idempotent_replay: true,
  });
  assert.equal(replayBody.message, '成片制作计划添加成功');
  assert.equal(replayBody.shootingId, created.shootingId);
  assert.equal(replayBody.idempotent_replay, true);
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM shooting WHERE topic_id=?', [topicId]))?.count, 1,
    'retrying the same create request returns the original record without duplicating it');

  const updatedResponse = await fetch(`${base}/shooting/${created.shootingId}`, {
    method: 'PUT',
    headers: headers(director.id),
    body: JSON.stringify({ location: '改造后的地点' }),
  });
  assert.equal(updatedResponse.status, 200);
  const updatedBody = await updatedResponse.json() as { success?: boolean; data?: unknown; message?: string; archiveSync?: string };
  assert.equal(updatedBody.success, true);
  assert.deepEqual(updatedBody.data, { message: '成片制作记录更新成功', archiveSync: 'not_required' });
  assert.equal(updatedBody.message, '成片制作记录更新成功');
  assert.equal(updatedBody.archiveSync, 'not_required');

  const archiveSyncResponse = await fetch(`${base}/shooting/${created.shootingId}/archive-sync`, {
    method: 'POST', headers: headers(director.id),
  });
  assert.equal(archiveSyncResponse.status, 200);
  const archiveSyncBody = await archiveSyncResponse.json() as { success?: boolean; data?: unknown; archiveSync?: string };
  assert.equal(archiveSyncBody.success, true);
  assert.deepEqual(archiveSyncBody.data, {
    message: '当前没有可更新的已发布内容，历史归档保持不变',
    archiveSync: 'skipped',
  });
  assert.equal(archiveSyncBody.archiveSync, 'skipped');

  const shootingDetail = await fetch(`${base}/shooting/${created.shootingId}`, { headers: headers(director.id) });
  assert.equal(shootingDetail.status, 200);
  assert.equal(shootingDetail.headers.get('cache-control'), 'no-store', 'shooting completion and delete recovery must read current detail');
  const shootingDetailBody = await shootingDetail.json() as { success: boolean; data: { status: string } };
  assert.equal(shootingDetailBody.success, true);
  assert.equal(shootingDetailBody.data.status, 'planned');
  const missingShootingDetail = await fetch(`${base}/shooting/999999`, { headers: headers(director.id) });
  assert.equal(missingShootingDetail.status, 404);
  assert.equal(missingShootingDetail.headers.get('cache-control'), 'no-store');
  const unauthenticatedShootingDetail = await fetch(`${base}/shooting/${created.shootingId}`);
  assert.equal(unauthenticatedShootingDetail.status, 401);
  assert.equal(unauthenticatedShootingDetail.headers.get('cache-control'), 'no-store');

  const readBackResponse = await fetch(`${base}/shooting/create-request/${requestId}`, { headers: headers(director.id) });
  assert.equal(readBackResponse.status, 200);
  assert.equal(readBackResponse.headers.get('Cache-Control'), 'no-store');
  const readBackBody = await readBackResponse.json() as { success?: boolean; data?: unknown; shootingId?: number };
  assert.equal(readBackBody.success, true);
  assert.deepEqual(readBackBody.data, { shootingId: created.shootingId });
  assert.equal(readBackBody.shootingId, created.shootingId);
  const hiddenStatus = await fetch(`${base}/shooting/create-request/${requestId}`, { headers: headers(memberId) });
  assert.equal(hiddenStatus.status, 404,
    'create status lookup does not disclose another user\'s request key');
  assert.equal(hiddenStatus.headers.get('Cache-Control'), 'no-store');
  const hiddenStatusBody = await hiddenStatus.json() as { success: boolean; code: string };
  assert.equal(hiddenStatusBody.success, false);
  assert.equal(hiddenStatusBody.code, 'RESOURCE_NOT_FOUND');
  const invalidStatus = await fetch(`${base}/shooting/create-request/not-a-uuid`, { headers: headers(director.id) });
  assert.equal(invalidStatus.status, 400);
  assert.equal(invalidStatus.headers.get('Cache-Control'), 'no-store');
  const invalidStatusBody = await invalidStatus.json() as { success: boolean; code: string };
  assert.equal(invalidStatusBody.success, false);
  assert.equal(invalidStatusBody.code, 'VALIDATION_ERROR');
  const missingStatus = await fetch(`${base}/shooting/create-request/11111111-1111-4111-8111-111111111111`, { headers: headers(director.id) });
  assert.equal(missingStatus.status, 404);
  assert.equal(missingStatus.headers.get('Cache-Control'), 'no-store');
  const unauthenticatedStatus = await fetch(`${base}/shooting/create-request/${requestId}`);
  assert.equal(unauthenticatedStatus.status, 401);
  assert.equal(unauthenticatedStatus.headers.get('Cache-Control'), 'no-store');

  const changedPayload = { ...payload, location: '不同地点' };
  const conflictResponse = await fetch(`${base}/shooting`, { method: 'POST', headers: headers(director.id), body: JSON.stringify(changedPayload) });
  assert.equal(conflictResponse.status, 409, 'a request key cannot be reused with a different payload');
  assert.deepEqual(await conflictResponse.json(), {
    success: false,
    error: '成片制作请求编号已用于其他内容，请先核实原请求状态。',
    message: '成片制作请求编号已用于其他内容，请先核实原请求状态。',
    code: 'SHOOTING_CREATE_REQUEST_CONFLICT',
  });
  const invalidCreate = await fetch(`${base}/shooting`, {
    method: 'POST',
    headers: headers(director.id),
    body: JSON.stringify({ ...payload, client_request_id: 'not-a-uuid' }),
  });
  assert.equal(invalidCreate.status, 400);
  assert.equal((await invalidCreate.json() as { code: string }).code, 'VALIDATION_ERROR');

  const deleteResponse = await fetch(`${base}/shooting/${created.shootingId}`, { method: 'DELETE', headers: headers(director.id) });
  assert.equal(deleteResponse.status, 200);
  assert.deepEqual(await deleteResponse.json(), {
    message: '成片制作记录删除成功',
    success: true,
    data: { message: '成片制作记录删除成功' },
  });
  const deletedShootingDetail = await fetch(`${base}/shooting/${created.shootingId}`, { headers: headers(director.id) });
  assert.equal(deletedShootingDetail.status, 404);
  assert.equal(deletedShootingDetail.headers.get('cache-control'), 'no-store');
  const deletedStatus = await fetch(`${base}/shooting/create-request/${requestId}`, { headers: headers(director.id) });
  assert.equal(deletedStatus.status, 410,
    'a deleted record remains a terminal replay tombstone');
  assert.equal(deletedStatus.headers.get('Cache-Control'), 'no-store');
  const deletedStatusBody = await deletedStatus.json() as { success: boolean; deleted: boolean; code: string };
  assert.equal(deletedStatusBody.success, false);
  assert.equal(deletedStatusBody.deleted, true);
  assert.equal(deletedStatusBody.code, 'RESOURCE_NOT_FOUND');
  assert.equal((await fetch(`${base}/shooting`, { method: 'POST', headers: headers(director.id), body: JSON.stringify(payload) })).status, 410,
    'retry cannot recreate a record after its idempotent create was later deleted');
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM shooting WHERE topic_id=?', [topicId]))?.count, 0);
  console.log('Shooting create idempotency API test passed.');
} finally {
  try {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    try {
      await closeDatabase?.();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
}
}), 60_000);
