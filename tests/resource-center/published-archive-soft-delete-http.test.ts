import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('published archive soft delete, restore, and authorization contracts', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-published-archive-soft-delete-'));
process.env.XMT_DB_PATH = path.join(directory, 'published-archive.test.db');
process.env.JWT_SECRET = 'published-archive-soft-delete-isolated-test-secret';
let closeDatabase: (() => Promise<void>) | undefined;
let clearPermissionCache: (() => void) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const permissions = await import('../../api/middleware/permissions.js');
clearPermissionCache = permissions.clearPermissionCache;
const { default: legacyResourcesRouter } = await import('../../api/routes/resources.js');
const { default: resourceCenterRouter } = await import('../../api/routes/resource-center.js');
const { signToken } = await import('../../api/utils/jwt.js');

await database.initDatabase();
const adminId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['archive-soft-delete-admin', 'unused', 'archive-soft-delete@example.invalid', 'admin', '归档软删除验收管理员'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
clearPermissionCache();

const app = express();
app.use(express.json());
app.use('/api/resources', legacyResourcesRouter);
app.use('/api/resource-center', resourceCenterRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
const headers = { Authorization: `Bearer ${signToken({ userId: adminId })}` };

async function createArchive(topicKey: string, uploaderId = adminId) {
  return executeInsert(
    `INSERT INTO resources(name,type,file_path,category,content,uploader_id)
     VALUES(?,?,?,?,?,?)`,
    [`归档 ${topicKey}`, 'archive', `archive/${topicKey}`, '已完成', JSON.stringify({ topic: { id: topicKey, title: '隔离归档' } }), uploaderId],
  );
}

async function deleteArchive(id: number) {
  return fetch(`${base}/api/resources/archives/${id}`, { method: 'DELETE', headers });
}

  const archiveId = await createArchive('soft-delete-round-trip');
  const deleteResponse = await deleteArchive(archiveId);
  assert.equal(deleteResponse.status, 200, 'the current published archive action remains available');
  assert.equal(deleteResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await deleteResponse.json(), {
    success: true,
    data: { message: '归档删除成功' },
    message: '归档删除成功',
  }, 'delete responses use the success envelope and retain the legacy message');
  assert.deepEqual(await queryOne<{ status: string; deleted_at: string | null; content: string }>(
    'SELECT status,deleted_at,content FROM resources WHERE id=?', [archiveId],
  ), {
    status: 'deleted',
    deleted_at: (await queryOne<{ deleted_at: string }>('SELECT deleted_at FROM resources WHERE id=?', [archiveId]))?.deleted_at,
    content: JSON.stringify({ topic: { id: 'soft-delete-round-trip', title: '隔离归档' } }),
  }, 'archive content must remain intact in a recoverable deleted state');
  assert.ok((await queryOne<{ deleted_at: string }>('SELECT deleted_at FROM resources WHERE id=?', [archiveId]))?.deleted_at);
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM resource_audit_logs WHERE resource_id=? AND action='delete' AND user_id=?",
    [archiveId, adminId],
  ))?.count || 0), 1, 'soft deletion and its audit record are both written');

  const hiddenListResponse = await fetch(`${base}/api/resources/archives`, { headers });
  assert.equal(hiddenListResponse.status, 200);
  assert.equal(hiddenListResponse.headers.get('cache-control'), 'no-store');
  const hiddenList = await hiddenListResponse.json() as { success: boolean; data: Array<{ id: number }>; total: number; pagination: { total: number } };
  assert.equal(hiddenList.success, true);
  assert.equal(hiddenList.data.some((item) => item.id === archiveId), false, 'deleted archives are hidden from the active archive list');
  assert.equal(hiddenList.total, 0);
  assert.equal(hiddenList.pagination.total, 0, 'the standard page metadata matches the legacy total');
  const hiddenDetailResponse = await fetch(`${base}/api/resources/archives/${archiveId}`, { headers });
  assert.equal(hiddenDetailResponse.status, 404, 'deleted archives are hidden from active detail reads for response-loss recovery');
  assert.equal(hiddenDetailResponse.headers.get('cache-control'), 'no-store');
  const hiddenDetail = await hiddenDetailResponse.json();
  assert.equal(hiddenDetail.success, false);
  assert.equal(hiddenDetail.code, 'RESOURCE_NOT_FOUND');

  const restoreResponse = await fetch(`${base}/api/resource-center/resources/${archiveId}/restore`, {
    method: 'POST', headers,
  });
  assert.equal(restoreResponse.status, 200, 'the existing resource-center restore operation can recover the snapshot');
  assert.deepEqual(await queryOne<{ status: string; deleted_at: string | null; content: string }>(
    'SELECT status,deleted_at,content FROM resources WHERE id=?', [archiveId],
  ), {
    status: 'published', deleted_at: null,
    content: JSON.stringify({ topic: { id: 'soft-delete-round-trip', title: '隔离归档' } }),
  });
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM resource_audit_logs WHERE resource_id=? AND action='restore' AND user_id=?",
    [archiveId, adminId],
  ))?.count || 0), 1, 'restore is also recorded in the resource audit log');
  const restoredDetailResponse = await fetch(`${base}/api/resources/archives/${archiveId}`, { headers });
  assert.equal(restoredDetailResponse.status, 200, 'a restored archive returns to the current published archive page');
  const restoredDetail = await restoredDetailResponse.json();
  assert.equal(restoredDetail.success, true);
  assert.equal(restoredDetail.data.id, archiveId);
  assert.equal(restoredDetail.data.archive.topic.id, 'soft-delete-round-trip');

  const concurrentId = await createArchive('concurrent-delete');
  const concurrentDeletes = await Promise.all([deleteArchive(concurrentId), deleteArchive(concurrentId)]);
  assert.deepEqual(concurrentDeletes.map((response) => response.status).sort(), [200, 404],
    'a concurrent second delete cannot create another successful transition');
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM resource_audit_logs WHERE resource_id=? AND action='delete'",
    [concurrentId],
  ))?.count || 0), 1, 'concurrent delete writes one audit entry');

  const rollbackId = await createArchive('audit-rollback');
  await execute(`CREATE TRIGGER fail_archive_delete_audit BEFORE INSERT ON resource_audit_logs
    WHEN NEW.action='delete' BEGIN SELECT RAISE(ABORT, 'injected archive delete audit failure'); END`);
  const rollbackResponse = await deleteArchive(rollbackId);
  assert.equal(rollbackResponse.status, 500, 'an audit failure is returned as an unconfirmed delete result');
  const rollbackError = await rollbackResponse.json();
  assert.equal(rollbackError.success, false);
  assert.deepEqual(await queryOne<{ status: string; deleted_at: string | null }>(
    'SELECT status,deleted_at FROM resources WHERE id=?', [rollbackId],
  ), { status: 'published', deleted_at: null }, 'audit failure rolls the soft delete back');
  await execute('DROP TRIGGER fail_archive_delete_audit');

  const uploaderRoleId = await executeInsert(
    'INSERT INTO roles(code,name,description,is_system) VALUES(?,?,?,0)',
    ['published-archive-owner-delete', '归档上传者删除验收', 'isolated test'],
  );
  await execute(
    'INSERT INTO role_permissions(role_id,permission_id) SELECT ?,id FROM permissions WHERE code=?',
    [uploaderRoleId, 'resource:delete'],
  );
  const uploaderId = await executeInsert(
    'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
    ['archive-owner', 'unused', 'archive-owner@example.invalid', 'member', '归档上传者'],
  );
  await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [uploaderId, uploaderRoleId]);
  clearPermissionCache();
  const uploaderHeaders = { Authorization: `Bearer ${signToken({ userId: uploaderId })}` };
  const ownArchiveId = await createArchive('owner-delete', uploaderId);
  const ownDeleteResponse = await fetch(`${base}/api/resources/archives/${ownArchiveId}`, { method: 'DELETE', headers: uploaderHeaders });
  assert.equal(ownDeleteResponse.status, 200, 'a non-privileged uploader with resource:delete can delete their own archive');
  assert.equal((await ownDeleteResponse.json()).success, true);
  assert.equal((await queryOne<{ status: string }>('SELECT status FROM resources WHERE id=?', [ownArchiveId]))?.status, 'deleted');

  const otherArchiveId = await createArchive('other-owner-delete');
  const deniedDeleteResponse = await fetch(`${base}/api/resources/archives/${otherArchiveId}`, { method: 'DELETE', headers: uploaderHeaders });
  assert.equal(deniedDeleteResponse.status, 403, 'the same role cannot delete an archive uploaded by another user');
  assert.equal((await deniedDeleteResponse.json()).code, 'PERMISSION_DENIED');
  assert.equal((await queryOne<{ status: string }>('SELECT status FROM resources WHERE id=?', [otherArchiveId]))?.status, 'published',
    'a denied cross-owner delete leaves the other archive unchanged');

  console.log('Published archive soft-delete HTTP contract tests passed');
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
      try {
        clearPermissionCache?.();
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}
}), 60_000);
