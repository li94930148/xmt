import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('legacy report routes remain read-only during migration', async () => withSanitizedTestEnvironment(async () => {
let tempDirectory = '';
let closeDatabase: (() => void | Promise<void>) | undefined;
let clearPermissionCache: (() => void) | undefined;
let server: Server | undefined;

try {
tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-legacy-reports-read-only-'));
process.env.XMT_DB_PATH = path.join(tempDirectory, 'legacy-reports.test.db');
process.env.JWT_SECRET = 'legacy-reports-read-only-isolated-test-secret';
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const permissions = await import('../../api/middleware/permissions.js');
clearPermissionCache = permissions.clearPermissionCache;
const { default: reportsRouter } = await import('../../api/routes/reports.js');
const { signToken } = await import('../../api/utils/jwt.js');

await database.initDatabase();
const userId = await executeInsert(
  'INSERT INTO users(username,password,role,name,enabled) VALUES(?,?,?,?,1)',
  ['legacy-report-member', 'unused', 'member', '旧日报接口验收成员'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [userId, 'member']);
clearPermissionCache();

const app = express();
app.use(express.json());
app.use('/api/reports', reportsRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/reports`;
const headers = {
  Authorization: `Bearer ${signToken({ userId })}`,
  'Content-Type': 'application/json',
};

async function insertReport(ownerId: number, reportDate: string, status: string, content: string) {
  return executeInsert(
    'INSERT INTO daily_reports(user_id,report_date,status,content,summary,manual_summary_md,version) VALUES(?,?,?,?,?,?,1)',
    [ownerId, reportDate, status, content, content, content],
  );
}

function assertCommonHeaders(response: Response) {
  assert.equal(response.headers.get('deprecation'), 'true');
  assert.equal(response.headers.get('link'), '</api/daily-reports>; rel="successor-version"');
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

async function assertDeprecatedResponse(response: Response) {
  assert.equal(response.status, 410, 'deprecated report writes must be rejected without reaching legacy SQL');
  assertCommonHeaders(response);
  assert.deepEqual(await response.json(), {
    success: false,
    error: '此兼容日报接口已停用，请改用 /api/daily-reports。',
    message: '此兼容日报接口已停用，请改用 /api/daily-reports。',
    code: 'ENDPOINT_DEPRECATED',
  });
}

  const otherUserId = await executeInsert(
    'INSERT INTO users(username,password,role,name,enabled) VALUES(?,?,?,?,1)',
    ['legacy-report-other', 'unused', 'member', '另一名成员'],
  );
  await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [otherUserId, 'member']);
  clearPermissionCache();

  const existingDraftId = await insertReport(userId, '2099-02-01', 'draft', '仍保留的旧接口日报草稿');
  const existingSubmittedId = await insertReport(userId, '2099-02-02', 'submitted', '已提交日报正文');
  const otherOwnerReportId = await insertReport(otherUserId, '2099-02-03', 'submitted', '其他成员的日报');

  const anonymousRead = await fetch(base);
  assert.equal(anonymousRead.status, 401);
  assertCommonHeaders(anonymousRead);
  assert.deepEqual(await anonymousRead.json(), {
    success: false,
    error: '未登录',
    message: '未登录',
    code: 'AUTH_REQUIRED',
  });

  const list = await fetch(base, { headers });
  assert.equal(list.status, 200);
  assertCommonHeaders(list);
  const listPayload = await list.json() as { success: boolean; data: Array<{ id: number }> };
  assert.equal(listPayload.success, true);
  assert.deepEqual(new Set(listPayload.data.map((item) => item.id)), new Set([existingDraftId, existingSubmittedId]));

  const foreignRead = await fetch(`${base}/${otherOwnerReportId}`, { headers });
  assert.equal(foreignRead.status, 403);
  assertCommonHeaders(foreignRead);
  assert.deepEqual(await foreignRead.json(), {
    success: false,
    error: '无权查看该日报',
    message: '无权查看该日报',
    code: 'PERMISSION_DENIED',
  });

  const missingRead = await fetch(`${base}/999999999`, { headers });
  assert.equal(missingRead.status, 404);
  assertCommonHeaders(missingRead);
  assert.deepEqual(await missingRead.json(), {
    success: false,
    error: '日报不存在',
    message: '日报不存在',
    code: 'RESOURCE_NOT_FOUND',
  });

  const create = await fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify({ report_date: '2099-02-03', content: '不得经旧接口创建', status: 'approved' }),
  });
  await assertDeprecatedResponse(create);
  assert.equal(Number((await queryOne<{ count: number }>(
    'SELECT COUNT(*) AS count FROM daily_reports WHERE user_id=? AND report_date=?', [userId, '2099-02-03'],
  ))?.count || 0), 0, 'legacy create must not bypass the current draft and audit service');

  const update = await fetch(`${base}/${existingSubmittedId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '不得覆盖正式日报', status: 'approved' }),
  });
  await assertDeprecatedResponse(update);
  assert.deepEqual(await queryOne(
    'SELECT status,content,version FROM daily_reports WHERE id=?', [existingSubmittedId],
  ), { status: 'submitted', content: '已提交日报正文', version: 1 }, 'legacy update must not alter submitted content or state');

  const remove = await fetch(`${base}/${existingDraftId}`, { method: 'DELETE', headers });
  await assertDeprecatedResponse(remove);
  assert.equal(Number((await queryOne<{ count: number }>(
    'SELECT COUNT(*) AS count FROM daily_reports WHERE id=?', [existingDraftId],
  ))?.count || 0), 1, 'legacy delete must not physically erase a report');

  const read = await fetch(`${base}/${existingSubmittedId}`, { headers });
  assert.equal(read.status, 200, 'deprecated API reads remain available during migration');
  assertCommonHeaders(read);
  assert.equal((await read.json() as { data: { content: string } }).data.content, '已提交日报正文');
  console.log('Legacy report read-only contract tests passed');
} finally {
  try {
    const active = server;
    if (active?.listening) {
      active.closeAllConnections();
      await new Promise<void>((resolve, reject) => active.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    try {
      await closeDatabase?.();
    } finally {
      try {
        clearPermissionCache?.();
      } finally {
        if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
      }
    }
  }
}
}), 60_000);
