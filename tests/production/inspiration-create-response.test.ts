import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('inspiration creation response is recoverable and idempotent', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-inspiration-create-'));
process.env.XMT_DB_PATH = path.join(directory, 'inspiration-create.test.db');
process.env.JWT_SECRET = 'inspiration-create-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { executeInsert, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: inspirationRoutes } = await import('../../api/routes/inspirations.js');

await database.initDatabase();
const userId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['inspiration-create-qa', 'unused', 'inspiration-create-qa@example.invalid', 'admin', '灵感创建验收'],
);

const app = express();
app.use(express.json());
app.use('/api/inspirations', inspirationRoutes);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const endpoint = `http://127.0.0.1:${address.port}/api/inspirations`;
const headers = {
  authorization: `Bearer ${signToken({ userId })}`,
  'content-type': 'application/json',
};

  const clientRequestId = 'c01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a50';
  const createPayload = { title: '已确认的灵感', description: '直接返回保存结果', category: '故事', client_request_id: clientRequestId };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(createPayload),
  });
  assert.equal(response.status, 200);
  const bodyEnvelope = await response.json() as {
    success: boolean;
    data: {
    id: number;
    message: string;
    inspiration: { id: number; title: string; description: string; category: string; creator_id: number; creator_name: string; votes: number; voted: number; comment_count: number };
    idempotent_replay: boolean;
    };
  };
  assert.equal(bodyEnvelope.success, true);
  const body = bodyEnvelope.data;
  assert.equal(body.message, '灵感创建成功');
  assert.ok(body.id > 0);
  assert.equal(body.inspiration.id, body.id, 'the response identifies the persisted row');
  assert.equal(body.inspiration.title, '已确认的灵感');
  assert.equal(body.inspiration.description, '直接返回保存结果');
  assert.equal(body.inspiration.category, '故事');
  assert.equal(body.inspiration.creator_id, userId);
  assert.equal(body.inspiration.creator_name, '灵感创建验收');
  assert.equal(Number(body.inspiration.votes), 0);
  assert.equal(Number(body.inspiration.voted), 0);
  assert.equal(Number(body.inspiration.comment_count), 0);
  assert.equal(body.idempotent_replay, false);

  const listResponse = await fetch(endpoint, { headers });
  assert.equal(listResponse.status, 200);
  assert.equal(listResponse.headers.get('Cache-Control'), 'no-store');
  const listBody = await listResponse.json() as {
    success: boolean;
    data: Array<{ id: number; title: string }>;
    pagination: { page: number; limit: number; total: number };
  };
  assert.equal(listBody.success, true);
  assert.ok(listBody.data.some((item) => item.id === body.id && item.title === '已确认的灵感'));
  assert.deepEqual(listBody.pagination, { page: 1, limit: 20, total: 1 });

  for (let index = 0; index < 24; index += 1) {
    await executeInsert(
      `INSERT INTO inspirations(title, category, creator_id, created_at) VALUES(?, ?, ?, ?)`,
      [`分页验收 ${index}`, '分页', userId, '2026-01-01 00:00:00'],
    );
  }
  const readPage = async (page: number) => {
    const result = await fetch(`${endpoint}?category=${encodeURIComponent('分页')}&page=${page}&limit=20`, { headers });
    assert.equal(result.status, 200);
    return await result.json() as { data: Array<{ id: number }>; pagination: { page: number; limit: number; total: number } };
  };
  const firstPage = await readPage(1);
  const secondPage = await readPage(2);
  assert.deepEqual(firstPage.pagination, { page: 1, limit: 20, total: 24 });
  assert.deepEqual(secondPage.pagination, { page: 2, limit: 20, total: 24 });
  assert.equal(new Set([...firstPage.data, ...secondPage.data].map((item) => item.id)).size, 24);
  const ids = [...firstPage.data, ...secondPage.data].map((item) => item.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a), 'same-timestamp records have a stable order across pages');
  for (const query of ['limit=-1', 'limit=101', 'limit=2x', 'page=0', 'page=1.5', 'page=9007199254740991&limit=20']) {
    const invalid = await fetch(`${endpoint}?${query}`, { headers });
    assert.equal(invalid.status, 400, query);
    assert.equal(invalid.headers.get('cache-control'), 'no-store');
    assert.equal((await invalid.json() as { code: string }).code, 'VALIDATION_ERROR');
  }

  const detailResponse = await fetch(`${endpoint}/${body.id}`, { headers });
  assert.equal(detailResponse.status, 200);
  assert.equal(detailResponse.headers.get('Cache-Control'), 'no-store');
  const detailBody = await detailResponse.json() as {
    success: boolean;
    data: { inspiration: { id: number; title: string }; comments: unknown[] };
  };
  assert.equal(detailBody.success, true);
  assert.equal(detailBody.data.inspiration.id, body.id);
  assert.equal(detailBody.data.inspiration.title, '已确认的灵感');
  assert.deepEqual(detailBody.data.comments, []);

  const repeated = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(createPayload) });
  assert.equal(repeated.status, 200);
  const repeatedEnvelope = await repeated.json() as { success: boolean; data: typeof body };
  assert.equal(repeatedEnvelope.success, true);
  const repeatedBody = repeatedEnvelope.data;
  assert.equal(repeatedBody.id, body.id, 'the same request key returns the previously created inspiration');
  assert.equal(repeatedBody.idempotent_replay, true);
  const conflict = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...createPayload, title: '不同内容不能共用请求编号' }),
  });
  assert.equal(conflict.status, 409, 'a request key cannot be repurposed for different content');
  const conflictBody = await conflict.json() as { success: boolean; code: string; message: string };
  assert.equal(conflictBody.success, false);
  assert.equal(conflictBody.code, 'CONFLICT');
  assert.equal(conflictBody.message, '灵感请求编号已用于其他内容，请核实后重试。');

  const readBack = await fetch(`${endpoint}/create-request/${clientRequestId}`, { headers });
  assert.equal(readBack.status, 200);
  assert.equal(readBack.headers.get('Cache-Control'), 'no-store', 'confirmed create status must not be cached');
  const readBackBody = await readBack.json() as { success: boolean; data: { id: number; inspiration: { id: number; title: string } } };
  assert.equal(readBackBody.success, true);
  assert.equal(readBackBody.data.id, body.id, 'read-only request lookup identifies the original saved row');
  assert.equal(readBackBody.data.inspiration.title, '已确认的灵感');

  const missingReadBack = await fetch(`${endpoint}/create-request/00112233-4455-4677-8899-aabbccddeeff`, { headers });
  assert.equal(missingReadBack.status, 404);
  assert.equal(missingReadBack.headers.get('Cache-Control'), 'no-store', 'missing create status must not be cached');
  const missingReadBackBody = await missingReadBack.json() as { success: boolean; code: string; message: string };
  assert.equal(missingReadBackBody.success, false);
  assert.equal(missingReadBackBody.code, 'RESOURCE_NOT_FOUND');
  assert.equal(missingReadBackBody.message, '尚未找到对应灵感');
  const invalidReadBack = await fetch(`${endpoint}/create-request/not-a-uuid`, { headers });
  assert.equal(invalidReadBack.status, 400);
  assert.equal(invalidReadBack.headers.get('Cache-Control'), 'no-store', 'invalid create status must not be cached');
  assert.equal((await invalidReadBack.json() as { code: string }).code, 'VALIDATION_ERROR');
  const unauthenticatedReadBack = await fetch(`${endpoint}/create-request/${clientRequestId}`);
  assert.equal(unauthenticatedReadBack.status, 401);
  assert.equal(unauthenticatedReadBack.headers.get('Cache-Control'), 'no-store', 'authentication failures must not be cached');

  const persisted = await queryOne<{ id: number; title: string }>('SELECT id, title FROM inspirations WHERE id = ?', [body.id]);
  assert.deepEqual(persisted, { id: body.id, title: '已确认的灵感' }, 'the returned record is already persisted');
  const requestKeys = await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM inspiration_create_request_keys WHERE client_request_id = ?', [clientRequestId]);
  assert.equal(Number(requestKeys?.total), 1, 'retrying an accepted create keeps one request ledger row');
  const matchingRows = await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM inspirations WHERE title = ?', ['已确认的灵感']);
  assert.equal(Number(matchingRows?.total), 1, 'retrying an accepted create does not insert another inspiration');

  const deletion = await fetch(`${endpoint}/${body.id}`, { method: 'DELETE', headers });
  assert.equal(deletion.status, 200);
  const deletionEnvelope = await deletion.json() as { success: boolean; data: { message: string } };
  assert.equal(deletionEnvelope.success, true);
  assert.equal(deletionEnvelope.data.message, '灵感删除成功');
  const replayAfterDeletion = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(createPayload) });
  assert.equal(replayAfterDeletion.status, 410, 'a delayed retry cannot recreate an inspiration deleted after its original commit');
  const deletedReadBack = await fetch(`${endpoint}/create-request/${clientRequestId}`, { headers });
  assert.equal(deletedReadBack.status, 410, 'read-back preserves the distinction between not-yet-created and already-deleted');
  assert.equal(deletedReadBack.headers.get('Cache-Control'), 'no-store', 'deleted create status must not be cached');
  const deletedReadBackBody = await deletedReadBack.json() as { success: boolean; deleted: boolean; code: string };
  assert.equal(deletedReadBackBody.success, false);
  assert.equal(deletedReadBackBody.deleted, true);
  assert.equal(deletedReadBackBody.code, 'RESOURCE_NOT_FOUND');

  const concurrentRequestId = 'd01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a51';
  const concurrentPayload = { title: '并发重放灵感', description: '同一编号同时到达', category: '故事', client_request_id: concurrentRequestId };
  const concurrentResponses = await Promise.all(Array.from({ length: 4 }, () => fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(concurrentPayload),
  })));
  assert.ok(concurrentResponses.every((item) => item.status === 200), 'concurrent deliveries of the same idempotency key all resolve successfully');
  const concurrentBodies = await Promise.all(concurrentResponses.map(async (item) => {
    const envelope = await item.json() as { success: boolean; data: typeof body };
    assert.equal(envelope.success, true);
    return envelope.data;
  }));
  assert.equal(new Set(concurrentBodies.map((item) => item.id)).size, 1, 'concurrent retries all identify one inspiration');
  const concurrentRows = await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM inspirations WHERE title = ?', ['并发重放灵感']);
  assert.equal(Number(concurrentRows?.total), 1, 'concurrent retries persist one inspiration row');

  const legacyRequest = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ title: '旧客户端兼容创建', description: '', category: '故事' }) });
  assert.equal(legacyRequest.status, 200, 'older clients may continue creating without an idempotency key');

  const originalFetch = globalThis.fetch;
  const clientResponses: Array<{ status: number; payload: unknown }> = [
    { status: 200, payload: { success: true, data: { message: '灵感创建成功', id: 51, inspiration: { id: 51, title: '客户端灵感' }, idempotent_replay: false }, message: '灵感创建成功' } },
    { status: 200, payload: { success: true, data: { message: '投票成功', voted: true }, message: '投票成功' } },
    { status: 200, payload: { success: true, data: { message: '灵感删除成功' }, message: '灵感删除成功' } },
    { status: 200, payload: { success: true, data: { message: '灵感已转为选题', topicId: 81 }, message: '灵感已转为选题' } },
    { status: 200, payload: { success: true, data: { message: '评论成功', comment: { id: 91, content: '客户端评论' }, comment_count: 1, idempotent_replay: false }, message: '评论成功' } },
    { status: 403, payload: { success: false, error: '无权限删除此灵感', message: '无权限删除此灵感', code: 'PERMISSION_DENIED' } },
    { status: 200, payload: { message: '旧客户端格式', id: 52, inspiration: { id: 52, title: '旧格式灵感' }, idempotent_replay: false } },
  ];
  globalThis.fetch = (async () => {
    const next = clientResponses.shift();
    assert(next, 'client response fixture remains available');
    return new Response(JSON.stringify(next.payload), { status: next.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const inspirationApi = await import('../../src/api/inspirations.js');
    assert.equal((await inspirationApi.createInspirition({ title: '客户端灵感' })).id, 51);
    assert.equal((await inspirationApi.voteInspiration(51)).voted, true);
    assert.equal((await inspirationApi.deleteInspiration(51)).message, '灵感删除成功');
    assert.equal((await inspirationApi.promoteInspiration(51)).topicId, 81);
    assert.equal((await inspirationApi.createInspirationComment(51, '客户端评论')).comment_count, 1);
    await assert.rejects(inspirationApi.deleteInspiration(51), (error: unknown) =>
      error instanceof inspirationApi.InspirationDeleteError
        && error.status === 403
        && error.message === '无权限删除此灵感');
    assert.equal((await inspirationApi.createInspirition({ title: '旧格式灵感' })).id, 52,
      'the client continues to unwrap the legacy response during migration');
    assert.equal(clientResponses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
