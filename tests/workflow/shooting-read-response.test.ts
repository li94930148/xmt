import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import {
  createShooting,
  deleteShooting,
  getShooting,
  getShootingById,
  getShootingCompletionStatus,
  getShootingCreateStatus,
  getShootingScriptVersions,
  syncShootingPublishedArchive,
  updateShooting,
} from '../../src/api/workflow';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('shooting list, detail, and version reads use standard envelopes without broadening scope', async () =>
  withSanitizedTestEnvironment(async () => {
    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'xmt-shooting-read-'));
    process.env.XMT_DB_PATH = path.join(temporaryDirectory, 'shooting-read.db');
    process.env.JWT_SECRET = 'shooting-read-response-test-secret';

    let closeDatabase: (() => Promise<void>) | undefined;
    let server: Server | undefined;
    try {
      const database = await import('../../api/database/db.js');
      closeDatabase = database.closeDatabase;
      const { execute, executeInsert } = await import('../../api/database/utils.js');
      const { signToken } = await import('../../api/utils/jwt.js');
      const { default: workflowRouter } = await import('../../api/routes/workflow.js');
      await database.initDatabase();

      const ownerId = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['shooting-read-owner', 'unused', 'guest', '拍摄读取所有者'],
      );
      const otherOwnerId = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['shooting-read-other', 'unused', 'guest', '其他拍摄所有者'],
      );
      const ownTopicId = await executeInsert(
        'INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['本人选题', ownerId, ownerId, 'shooting'],
      );
      const otherTopicId = await executeInsert(
        'INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        ['他人选题', otherOwnerId, otherOwnerId, 'shooting'],
      );
      const ownShootingId = await executeInsert(
        'INSERT INTO shooting(topic_id,status,operator_id) VALUES(?,?,?)',
        [ownTopicId, 'planned', ownerId],
      );
      const otherShootingId = await executeInsert(
        'INSERT INTO shooting(topic_id,status,operator_id) VALUES(?,?,?)',
        [otherTopicId, 'completed', otherOwnerId],
      );
      await execute(
        `INSERT INTO workflow_document_versions(document_type,document_id,version,content,change_type,operator_id,created_at)
         VALUES('shooting_script',?,'v1.0','<p>隔离剧本历史</p>','major',?,'2026-11-28 10:00:00')`,
        [String(ownShootingId), ownerId],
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
      const base = `http://127.0.0.1:${address.port}/api/workflow`;
      const ownerHeaders = { authorization: `Bearer ${signToken({ userId: ownerId })}` };

      const unauthenticated = await fetch(`${base}/shooting`);
      assert.equal(unauthenticated.status, 401);
      assert.equal(unauthenticated.headers.get('cache-control'), 'no-store');

      const listResponse = await fetch(`${base}/shooting?page=1&limit=1`, { headers: ownerHeaders });
      assert.equal(listResponse.status, 200);
      assert.equal(listResponse.headers.get('cache-control'), 'no-store');
      const listPayload = await listResponse.json() as {
        success: boolean;
        data: Array<{ id: number; topic_id: number; topic_title: string }>;
        pagination: { page: number; limit: number; total: number };
      };
      assert.equal(listPayload.success, true);
      assert.deepEqual(listPayload.pagination, { page: 1, limit: 1, total: 1 });
      assert.deepEqual(listPayload.data.map((row) => Number(row.id)), [ownShootingId]);
      assert.equal(Number(listPayload.data[0].topic_id), ownTopicId);

      const detailResponse = await fetch(`${base}/shooting/${ownShootingId}`, { headers: ownerHeaders });
      assert.equal(detailResponse.status, 200);
      assert.equal(detailResponse.headers.get('cache-control'), 'no-store');
      const detailPayload = await detailResponse.json() as {
        success: boolean;
        data: { id: number; topic_id: number; status: string; production: unknown; can_sync_published_archive: boolean };
      };
      assert.equal(detailPayload.success, true);
      assert.equal(Number(detailPayload.data.id), ownShootingId);
      assert.equal(Number(detailPayload.data.topic_id), ownTopicId);
      assert.equal(detailPayload.data.status, 'planned');
      assert.equal(detailPayload.data.production, null);
      assert.equal(typeof detailPayload.data.can_sync_published_archive, 'boolean');

      const versionsResponse = await fetch(`${base}/shooting/${ownShootingId}/versions`, { headers: ownerHeaders });
      assert.equal(versionsResponse.status, 200);
      assert.equal(versionsResponse.headers.get('cache-control'), 'no-store');
      const versionsPayload = await versionsResponse.json() as { success: boolean; data: Array<{ version: string; content: string }> };
      assert.equal(versionsPayload.success, true);
      assert.deepEqual(versionsPayload.data.map((version) => [version.version, version.content]), [['v1.0', '<p>隔离剧本历史</p>']]);

      const forbiddenVersions = await fetch(`${base}/shooting/${ownShootingId}/versions`, {
        headers: { authorization: `Bearer ${signToken({ userId: otherOwnerId })}` },
      });
      assert.equal(forbiddenVersions.status, 403);
      const forbiddenVersionsPayload = await forbiddenVersions.json() as { success: boolean; code: string; message: string };
      assert.equal(forbiddenVersionsPayload.success, false);
      assert.equal(forbiddenVersionsPayload.code, 'PERMISSION_DENIED');
      assert.equal(forbiddenVersionsPayload.message, '无权限查看该成片制作记录');

      const missingVersions = await fetch(`${base}/shooting/999999/versions`, { headers: ownerHeaders });
      assert.equal(missingVersions.status, 404);
      const missingVersionsPayload = await missingVersions.json() as { success: boolean; code: string; message: string };
      assert.equal(missingVersionsPayload.success, false);
      assert.equal(missingVersionsPayload.code, 'RESOURCE_NOT_FOUND');

      const forbiddenDetail = await fetch(`${base}/shooting/${otherShootingId}`, { headers: ownerHeaders });
      assert.equal(forbiddenDetail.status, 403);
      assert.equal(forbiddenDetail.headers.get('cache-control'), 'no-store');
      const forbiddenPayload = await forbiddenDetail.json() as { success: boolean; code: string; message: string };
      assert.equal(forbiddenPayload.success, false);
      assert.equal(forbiddenPayload.code, 'PERMISSION_DENIED');
      assert.equal(forbiddenPayload.message, '无权限查看该成片制作记录');

      const missingDetail = await fetch(`${base}/shooting/999999`, { headers: ownerHeaders });
      assert.equal(missingDetail.status, 404);
      const missingPayload = await missingDetail.json() as { success: boolean; code: string; message: string };
      assert.equal(missingPayload.success, false);
      assert.equal(missingPayload.code, 'RESOURCE_NOT_FOUND');
      assert.equal(missingPayload.message, '成片制作记录不存在');
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await closeDatabase?.();
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }));

test('shooting clients normalize standard and legacy list/detail/status responses', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const rows = [{ id: 31, topic_id: 8, status: 'planned' }];
  const detail = { id: 31, topic_id: 8, status: 'completed', production: null };
  const versions = [{ id: 81, document_type: 'shooting_script', document_id: '31', version: 'v1.0', content: '稿件' }];
  try {
    nextPayload = { success: true, data: rows, pagination: { page: 2, limit: 20, total: 31 } };
    assert.deepEqual(await getShooting({ page: 2, limit: 20 }), { data: rows, total: 31, page: 2, limit: 20 });

    nextPayload = { data: rows, total: 31, page: 2, limit: 20 };
    assert.deepEqual(await getShooting({ page: 2, limit: 20 }), { data: rows, total: 31, page: 2, limit: 20 }, 'legacy flat pagination remains readable');

    nextPayload = { success: true, data: detail };
    assert.deepEqual(await getShootingById(31), detail);
    assert.deepEqual(await getShootingCompletionStatus(31), { state: 'completed' });

    nextPayload = detail;
    assert.deepEqual(await getShootingById(31), detail, 'legacy detail objects remain readable');
    assert.deepEqual(await getShootingCompletionStatus(31), { state: 'completed' }, 'legacy status fields remain readable');

    nextPayload = { success: true, data: versions };
    assert.deepEqual(await getShootingScriptVersions(31), versions);
    nextPayload = { data: versions };
    assert.deepEqual(await getShootingScriptVersions(31), versions, 'legacy version lists remain readable');

    nextPayload = { success: true, data: { shootingId: 31 }, shootingId: 31 };
    assert.deepEqual(await getShootingCreateStatus('create-key'), { status: 'created', shootingId: 31 });
    nextPayload = { shootingId: 31 };
    assert.deepEqual(await getShootingCreateStatus('create-key'), { status: 'created', shootingId: 31 }, 'legacy create status remains readable');

    nextStatus = 404;
    assert.deepEqual(await getShootingCreateStatus('missing-key'), { status: 'missing' });
    nextStatus = 410;
    assert.deepEqual(await getShootingCreateStatus('deleted-key'), { status: 'deleted' });

    nextStatus = 403;
    nextPayload = { success: false, error: '无权限查看该成片制作记录', message: '无权限查看该成片制作记录', code: 'PERMISSION_DENIED' };
    await assert.rejects(getShootingById(31), (error: unknown) => {
      assert.equal((error as Error).message, '无权限查看该成片制作记录');
      assert.equal((error as Error & { status?: number }).status, 403);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('shooting mutation clients unwrap standard envelopes and preserve legacy responses', async () => {
  const originalFetch = globalThis.fetch;
  let nextPayload: unknown;
  let nextStatus = 200;
  globalThis.fetch = (async () => new Response(JSON.stringify(nextPayload), {
    status: nextStatus,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;

  const created = { message: '成片制作计划添加成功', shootingId: 43, idempotent_replay: false };
  const updated = { message: '成片制作记录更新成功', archiveSync: 'not_required' };
  const deleted = { message: '成片制作记录删除成功' };
  const synced = { message: '发布归档已同步', archiveSync: 'synced' };
  try {
    nextPayload = { success: true, data: created, ...created };
    assert.deepEqual(await createShooting({ topic_id: 8, location: '棚内' }), created);
    nextPayload = { success: true, data: updated, ...updated };
    assert.deepEqual(await updateShooting(43, { location: '棚外' }), updated);
    nextPayload = { success: true, data: deleted, ...deleted };
    assert.deepEqual(await deleteShooting(43), deleted);
    nextPayload = { success: true, data: synced, ...synced };
    assert.deepEqual(await syncShootingPublishedArchive(43), synced);

    nextPayload = created;
    assert.deepEqual(await createShooting({ topic_id: 8 }), created, 'legacy flat mutation responses remain readable');
    nextPayload = synced;
    assert.deepEqual(await syncShootingPublishedArchive(43), synced, 'legacy archive sync responses remain readable');

    nextStatus = 503;
    nextPayload = {
      success: false,
      error: '归档暂未同步，请稍后重试',
      message: '归档暂未同步，请稍后重试',
      code: 'ARCHIVE_SYNC_FAILED',
      archiveSync: 'pending',
    };
    await assert.rejects(syncShootingPublishedArchive(43), (error: unknown) => {
      assert.equal((error as Error).message, '归档暂未同步，请稍后重试');
      assert.equal((error as Error & { status?: number }).status, 503);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
