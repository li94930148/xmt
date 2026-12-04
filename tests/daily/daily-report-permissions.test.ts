import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('daily report read capability matches server-side save permission', async () => withSanitizedTestEnvironment(async () => {
let tempDirectory = '';
let closeDatabase: (() => void | Promise<void>) | undefined;
let clearPermissionCache: (() => void) | undefined;
let server: Server | undefined;

try {
tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-daily-permissions-'));
process.env.XMT_DB_PATH = path.join(tempDirectory, 'daily-permissions.test.db');
process.env.JWT_SECRET = 'daily-report-permissions-test-secret';
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const permissions = await import('../../api/middleware/permissions.js');
clearPermissionCache = permissions.clearPermissionCache;
const { default: dailyReportsRouter } = await import('../../api/routes/daily-reports.js');
const { signToken } = await import('../../api/utils/jwt.js');

await database.initDatabase();
const directorId = await executeInsert(
  'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
  ['daily-report-director', 'hash', 'director', 'Daily Report Director'],
);
const memberId = await executeInsert(
  'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
  ['daily-report-member', 'hash', 'member', 'Daily Report Member'],
);
const memberRole = await queryOne<{ id: number }>('SELECT id FROM roles WHERE code = ?', ['member']);
assert(memberRole, 'member 角色应已初始化');
await execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [memberId, memberRole.id]);
clearPermissionCache();

const app = express();
app.use(express.json());
app.use('/api/daily-reports', dailyReportsRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const baseUrl = `http://127.0.0.1:${address.port}/api/daily-reports`;

  const anonymousRead = await fetch(`${baseUrl}/me?date=2099-01-02`);
  assert.equal(anonymousRead.status, 401);
  assert.equal(anonymousRead.headers.get('cache-control'), 'no-store', 'private report responses disable caching before authentication');
  assert.deepEqual(await anonymousRead.json(), {
    success: false,
    error: '未登录',
    message: '未登录',
    code: 'AUTH_REQUIRED',
  });

async function saveDraft(userId: number) {
  return fetch(`${baseUrl}/draft`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${signToken({ userId })}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      reportDate: '2099-01-02',
      manualSummaryMd: '权限校验测试日报',
      riskLevel: 'normal',
      items: [{ sectionKey: 'done', title: '今日完成', contentMd: '服务端权限校验', sortOrder: 0 }],
    }),
  });
}

  const readPersonalReport = (userId: number) => fetch(`${baseUrl}/me?date=2099-01-02`, {
    headers: { authorization: `Bearer ${signToken({ userId })}` },
  });
  const directorRead = await readPersonalReport(directorId);
  assert.equal(directorRead.status, 200, 'an authenticated user can still read their personal daily report');
  assert.equal(directorRead.headers.get('cache-control'), 'no-store');
  assert.equal((await directorRead.json()).data.canCreate, false, 'read access must not advertise a submission capability that the write route denies');
  const memberRead = await readPersonalReport(memberId);
  assert.equal(memberRead.headers.get('cache-control'), 'no-store');
  assert.equal((await memberRead.json()).data.canCreate, true, 'an assigned submission permission is reflected in personal report capabilities');

  const invalidDate = await fetch(`${baseUrl}/me?date=not-a-date`, {
    headers: { authorization: `Bearer ${signToken({ userId: memberId })}` },
  });
  assert.equal(invalidDate.status, 400);
  assert.equal(invalidDate.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalidDate.json(), {
    success: false,
    error: '日期格式必须为 YYYY-MM-DD',
    message: '日期格式必须为 YYYY-MM-DD',
    code: 'VALIDATION_ERROR',
  });

  const missingReport = await fetch(`${baseUrl}/999999/submit`, {
    method: 'POST',
    headers: { authorization: `Bearer ${signToken({ userId: memberId })}` },
  });
  assert.equal(missingReport.status, 404);
  assert.equal(missingReport.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await missingReport.json(), {
    success: false,
    error: '日报不存在',
    message: '日报不存在',
    code: 'RESOURCE_NOT_FOUND',
  });

  const teamDenied = await fetch(`${baseUrl}/team?date=2099-01-02`, {
    headers: { authorization: `Bearer ${signToken({ userId: directorId })}` },
  });
  assert.equal(teamDenied.status, 403);
  assert.equal(teamDenied.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await teamDenied.json(), {
    required: ['report:daily:view_team'],
    success: false,
    error: '权限不足',
    message: '权限不足',
    code: 'PERMISSION_DENIED',
  });

  const forbidden = await saveDraft(directorId);
  assert.equal(forbidden.status, 403, '没有提交日报权限的角色不得直接保存草稿');
  assert.equal((await forbidden.json() as { code: string }).code, 'PERMISSION_DENIED');

  const allowed = await saveDraft(memberId);
  assert.equal(allowed.status, 200, '具备提交日报权限的成员可以保存草稿');

  const originalSections = await queryOne<{ sections_json: string }>('SELECT sections_json FROM daily_report_templates WHERE is_default = 1 LIMIT 1');
  assert(originalSections, 'default report template should exist');
  await execute('UPDATE daily_report_templates SET sections_json = ? WHERE is_default = 1', ['not-json']);
  const internalError = await fetch(`${baseUrl}/templates`, {
    headers: { authorization: `Bearer ${signToken({ userId: memberId })}` },
  });
  assert.equal(internalError.status, 500);
  assert.equal(internalError.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await internalError.json(), {
    success: false,
    error: '日报服务异常',
    message: '日报服务异常',
    code: 'INTERNAL_ERROR',
  });
  await execute('UPDATE daily_report_templates SET sections_json = ? WHERE is_default = 1', [originalSections.sections_json]);
  console.log('Daily report permission contract tests passed');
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
