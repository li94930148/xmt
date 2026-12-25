import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('workflow history pagination uses an isolated database and server', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-history-pages-'));
process.env.XMT_DB_PATH = path.join(directory, 'history.db');
process.env.JWT_SECRET = 'history-pages-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;
try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: workflowRouter } = await import('../../api/routes/workflow.js');
await database.initDatabase();
const userId = await executeInsert("INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES('history-owner','unused','history-owner@example.invalid','member','Owner',1,0)");
const topicId = await executeInsert('INSERT INTO topics(title,creator_id,status) VALUES(?,?,?)', ['History', userId, 'pending']);
const productionId = await executeInsert('INSERT INTO production(topic_id,version,content,status,operator_id) VALUES(?,?,?,?,?)', [topicId, 'v4.0', 'current', 'draft', userId]);
const shootingId = await executeInsert('INSERT INTO shooting(topic_id,status,operator_id) VALUES(?,?,?)', [topicId, 'planned', userId]);
const publishingId = await executeInsert('INSERT INTO publishing(topic_id,status,operator_id) VALUES(?,?,?)', [topicId, 'pending', userId]);
const outsiderId = await executeInsert("INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES('history-outsider','unused','history-outsider@example.invalid','guest','Outsider',1,0)");
for (const id of [userId, outsiderId]) {
  await execute("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='editor'", [id]);
}
for (let major = 1; major <= 3; major++) {
  await execute('INSERT INTO production_history(production_id,version,content,content_markdown,status,change_type,operator_id) VALUES(?,?,?,?,?,?,?)', [productionId, `v${major}.0`, `old-${major}`, `markdown-${major}`, 'draft', 'major', userId]);
}
await execute(`INSERT INTO workflow_document_versions(document_type,document_id,version,content,change_type,operator_id,created_at)
  VALUES('shooting_script',?,'v1.0','<p>成片历史正文</p>','major',?,datetime('now'))`, [String(shootingId), userId]);
await execute(`INSERT INTO workflow_document_versions(document_type,document_id,version,content,change_type,operator_id,created_at)
  VALUES('publishing_script',?,'v1.0','<p>发布历史正文</p>','major',?,datetime('now'))`, [String(publishingId), userId]);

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
const base = `http://127.0.0.1:${address.port}/api/workflow/production/${productionId}/history`;
const headers = { authorization: `Bearer ${signToken({ userId })}` };
const anonymousHistory = await fetch(base);
assert.equal(anonymousHistory.status, 401);
assert.equal(anonymousHistory.headers.get('cache-control'), 'no-store');
const outsiderHistory = await fetch(base, { headers: { authorization: `Bearer ${signToken({ userId: outsiderId })}` } });
assert.equal(outsiderHistory.status, 403);
assert.equal(outsiderHistory.headers.get('cache-control'), 'no-store');
const outsiderPayload = await outsiderHistory.json();
assert.equal(outsiderPayload.success, false);
assert.equal(outsiderPayload.code, 'PERMISSION_DENIED');
assert.equal(outsiderPayload.message, '无权限查看该创作记录历史');
  const first = await fetch(`${base}?page=1&limit=1`, { headers });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const firstPayload = await first.json() as { success: boolean; data: Array<{ version: string; content: string }>; pagination: { total: number; page: number; limit: number } };
  assert.equal(firstPayload.success, true);
  assert.equal(firstPayload.pagination.total, 3);
  assert.equal(firstPayload.pagination.page, 1);
  assert.equal(firstPayload.pagination.limit, 1);
  assert.deepEqual(firstPayload.data.map((row) => row.version), ['v3.0']);
  assert.equal(firstPayload.data[0].content, 'old-3');
  const second = await fetch(`${base}?page=2&limit=1&include_content=0`, { headers });
  assert.equal(second.headers.get('cache-control'), 'no-store');
  const secondPayload = await second.json() as { data: Array<Record<string, unknown>>; pagination: { page: number; total: number } };
  assert.equal(secondPayload.data[0].version, 'v2.0');
  assert.equal(secondPayload.pagination.page, 2);
  assert.equal(secondPayload.pagination.total, 3);
  assert.equal('content' in secondPayload.data[0], false);
  const invalidHistoryPagination = await fetch(`${base}?limit=101`, { headers });
  assert.equal(invalidHistoryPagination.status, 400);
  assert.equal(invalidHistoryPagination.headers.get('cache-control'), 'no-store');
  const invalidHistoryPayload = await invalidHistoryPagination.json();
  assert.equal(invalidHistoryPayload.success, false);
  assert.equal(invalidHistoryPayload.code, 'VALIDATION_ERROR');
  assert.equal(invalidHistoryPayload.message, '分页参数无效');
  const exactHistory = await fetch(`${base}?version=v1.0`, { headers });
  assert.equal(exactHistory.status, 200);
  assert.equal(exactHistory.headers.get('cache-control'), 'no-store');
  const exactHistoryPayload = await exactHistory.json();
  assert.equal(exactHistoryPayload.success, true);
  assert.equal(exactHistoryPayload.data[0].version, 'v1.0');
  assert.deepEqual(exactHistoryPayload.pagination, { page: 1, limit: 1, total: 1 });
  const missingExactHistory = await fetch(`${base}?version=v99.0`, { headers });
  assert.equal(missingExactHistory.status, 404);
  const missingExactPayload = await missingExactHistory.json();
  assert.equal(missingExactPayload.success, false);
  assert.equal(missingExactPayload.code, 'RESOURCE_NOT_FOUND');
  assert.equal(missingExactPayload.message, '指定的创作版本历史不存在');

  const productionListBase = `http://127.0.0.1:${address.port}/api/workflow/production`;
  const productionList = await fetch(`${productionListBase}?page=1&limit=20`, { headers });
  assert.equal(productionList.status, 200);
  assert.equal(productionList.headers.get('cache-control'), 'no-store');
  const productionListPayload = await productionList.json() as {
    success: boolean;
    data: Array<{ id: number }>;
    pagination: { page: number; limit: number; total: number };
  };
  assert.equal(productionListPayload.success, true);
  assert.equal(productionListPayload.data.some((row) => Number(row.id) === productionId), true);
  assert.deepEqual(productionListPayload.pagination, { page: 1, limit: 20, total: 1 });
  const unpaginatedProductionList = await fetch(productionListBase, { headers });
  const unpaginatedProductionPayload = await unpaginatedProductionList.json() as { success: boolean; data: Array<{ id: number }> };
  assert.equal(unpaginatedProductionPayload.success, true);
  assert.equal(unpaginatedProductionPayload.data.some((row) => Number(row.id) === productionId), true);
  const searchedProductionList = await fetch(`${productionListBase}?search=cu`, { headers });
  const searchedProductionPayload = await searchedProductionList.json() as {
    success: boolean;
    data: Array<{ id: number }>;
    pagination: { page: number; limit: number; total: number };
  };
  assert.equal(searchedProductionPayload.success, true);
  assert.deepEqual(searchedProductionPayload.pagination, { page: 1, limit: 8, total: 1 });
  assert.equal(searchedProductionPayload.data.some((row) => Number(row.id) === productionId), true);
  const anonymousProductionList = await fetch(`http://127.0.0.1:${address.port}/api/workflow/production`);
  assert.equal(anonymousProductionList.status, 401);
  assert.equal(anonymousProductionList.headers.get('cache-control'), 'no-store');
  const invalidProductionSearch = await fetch(`http://127.0.0.1:${address.port}/api/workflow/production?search=x`, { headers });
  assert.equal(invalidProductionSearch.status, 400);
  assert.equal(invalidProductionSearch.headers.get('cache-control'), 'no-store');
  const invalidProductionSearchPayload = await invalidProductionSearch.json();
  assert.equal(invalidProductionSearchPayload.success, false);
  assert.equal(invalidProductionSearchPayload.code, 'VALIDATION_ERROR');
  assert.equal(invalidProductionSearchPayload.message, '搜索词至少需要 2 个字符');

  const productionDetail = await fetch(`${productionListBase}/${productionId}`, { headers });
  assert.equal(productionDetail.status, 200);
  assert.equal(productionDetail.headers.get('cache-control'), 'no-store');
  const productionDetailPayload = await productionDetail.json() as { success: boolean; data: { id: number; can_edit: boolean } };
  assert.equal(productionDetailPayload.success, true);
  assert.equal(Number(productionDetailPayload.data.id), productionId);
  assert.equal(productionDetailPayload.data.can_edit, true);
  const outsiderProductionDetail = await fetch(`${productionListBase}/${productionId}`, {
    headers: { authorization: `Bearer ${signToken({ userId: outsiderId })}` },
  });
  assert.equal(outsiderProductionDetail.status, 403);
  const outsiderProductionPayload = await outsiderProductionDetail.json();
  assert.equal(outsiderProductionPayload.success, false);
  assert.equal(outsiderProductionPayload.code, 'PERMISSION_DENIED');
  const missingProductionDetail = await fetch(`${productionListBase}/999999`, { headers });
  assert.equal(missingProductionDetail.status, 404);
  const missingProductionPayload = await missingProductionDetail.json();
  assert.equal(missingProductionPayload.success, false);
  assert.equal(missingProductionPayload.code, 'RESOURCE_NOT_FOUND');

  const shootingBase = `http://127.0.0.1:${address.port}/api/workflow/shooting`;
  const shootingList = await fetch(shootingBase, { headers });
  assert.equal(shootingList.status, 200);
  assert.equal(shootingList.headers.get('cache-control'), 'no-store');
  const shootingListPayload = await shootingList.json() as { data: Array<{ id: number }> };
  assert.equal(shootingListPayload.data.some((row) => Number(row.id) === shootingId), true);
  const anonymousShootingList = await fetch(shootingBase);
  assert.equal(anonymousShootingList.status, 401);
  assert.equal(anonymousShootingList.headers.get('cache-control'), 'no-store');
  const shootingVersions = await fetch(`${shootingBase}/${shootingId}/versions`, { headers });
  assert.equal(shootingVersions.status, 200);
  assert.equal(shootingVersions.headers.get('cache-control'), 'no-store');
  const shootingVersionsPayload = await shootingVersions.json() as { data: Array<{ content: string }> };
  assert.equal(shootingVersionsPayload.data[0]?.content, '<p>成片历史正文</p>');
  const outsiderShootingVersions = await fetch(`${shootingBase}/${shootingId}/versions`, {
    headers: { authorization: `Bearer ${signToken({ userId: outsiderId })}` },
  });
  assert.equal(outsiderShootingVersions.status, 403);
  assert.equal(outsiderShootingVersions.headers.get('cache-control'), 'no-store');
  const missingShootingVersions = await fetch(`${shootingBase}/999999/versions`, { headers });
  assert.equal(missingShootingVersions.status, 404);
  assert.equal(missingShootingVersions.headers.get('cache-control'), 'no-store');

  const publishingBase = `http://127.0.0.1:${address.port}/api/workflow/publishing`;
  const publishingList = await fetch(publishingBase, { headers });
  assert.equal(publishingList.status, 200);
  assert.equal(publishingList.headers.get('cache-control'), 'no-store');
  const publishingListPayload = await publishingList.json() as { data: Array<{ id: number }> };
  assert.equal(publishingListPayload.data.some((row) => Number(row.id) === publishingId), true);
  const anonymousPublishingList = await fetch(publishingBase);
  assert.equal(anonymousPublishingList.status, 401);
  assert.equal(anonymousPublishingList.headers.get('cache-control'), 'no-store');
  const publishingVersions = await fetch(`${publishingBase}/${publishingId}/versions`, { headers });
  assert.equal(publishingVersions.status, 200);
  assert.equal(publishingVersions.headers.get('cache-control'), 'no-store');
  const publishingVersionsPayload = await publishingVersions.json() as { data: Array<{ content: string }> };
  assert.equal(publishingVersionsPayload.data[0]?.content, '<p>发布历史正文</p>');
  const outsiderPublishingVersions = await fetch(`${publishingBase}/${publishingId}/versions`, {
    headers: { authorization: `Bearer ${signToken({ userId: outsiderId })}` },
  });
  assert.equal(outsiderPublishingVersions.status, 403);
  assert.equal(outsiderPublishingVersions.headers.get('cache-control'), 'no-store');
  const missingPublishingVersions = await fetch(`${publishingBase}/999999/versions`, { headers });
  assert.equal(missingPublishingVersions.status, 404);
  assert.equal(missingPublishingVersions.headers.get('cache-control'), 'no-store');

  await execute('DROP TABLE production_history');
  const failedHistory = await fetch(base, { headers });
  assert.equal(failedHistory.status, 500);
  assert.equal(failedHistory.headers.get('cache-control'), 'no-store');
  const failedHistoryPayload = await failedHistory.json();
  assert.equal(failedHistoryPayload.success, false);
  assert.equal(failedHistoryPayload.code, 'INTERNAL_ERROR');
  assert.equal(failedHistoryPayload.message, '获取版本历史失败');
  assert.equal('error' in failedHistoryPayload, false, 'internal database error details are not returned to the client');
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
