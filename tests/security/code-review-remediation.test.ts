import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('code review remediation preserves authorization, safe errors, pagination, and workflow messages', async () => withSanitizedTestEnvironment(async () => {
  let tempDirectory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    process.env.JWT_SECRET = 'code-review-remediation-test-secret';
    tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-code-review-remediation-'));
    process.env.XMT_DB_PATH = path.join(tempDirectory, 'test.db');

    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [database, { signToken }, permissions, users, { default: socialReviewRouter }, { default: reportSummariesRouter }, { default: analyticsRouter }] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/middleware/permissions.js'),
      import('../../api/routes/users.js'),
      import('../../api/routes/social-review.js'),
      import('../../api/routes/report-summaries.js'),
      import('../../api/routes/analytics.js'),
    ]);
    const { execute, executeInsert } = database;

    assert.deepEqual(users.parseUsersPagination(undefined, undefined, 20), { page: 1, limit: 20, offset: 0 });
    assert.deepEqual(users.parseUsersPagination('-2', '100000000', 20), { page: 1, limit: 200, offset: 0 });
    assert.deepEqual(users.parseUsersPagination('3', '50', 20), { page: 3, limit: 50, offset: 100 });
    assert.deepEqual(users.parseUsersPagination('x', 'x', 20), { page: 1, limit: 20, offset: 0 });
    assert.equal(permissions.PERMISSION_CACHE_TTL_MS, 60_000);

    const workflowSource = [
      fs.readFileSync(new URL('../../api/routes/workflow/common.ts', import.meta.url), 'utf8'),
      fs.readFileSync(new URL('../../api/routes/workflow/production.ts', import.meta.url), 'utf8'),
    ].join('\n');
    assert.equal(workflowSource.includes('选题?{'), false);
    assert.equal(workflowSource.includes('选题「${topic.title}」成片制作已完成'), true);
    assert.equal(workflowSource.includes('选题「${topic.title}」创作已通过审核'), true);

    await databaseModule.initDatabase();
    const memberId = await executeInsert(
      'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
      ['review-member', 'hash', 'member', 'Review Member'],
    );
    const adminId = await executeInsert(
      'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
      ['review-admin', 'hash', 'admin', 'Review Admin'],
    );
    await execute('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code=?', [adminId, 'admin']);

    const app = express();
    app.use(express.json());
    app.use('/api/social-review', socialReviewRouter);
    app.use('/api/report-summaries', reportSummariesRouter);
    app.use('/api/analytics', analyticsRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}/api`;
    async function request(pathname: string, userId: number) {
      const response = await fetch(`${baseUrl}${pathname}`, {
        headers: { authorization: `Bearer ${signToken({ userId })}` },
      });
      return { response, payload: await response.json() as Record<string, unknown> };
    }

    const denied = await request('/social-review/options', memberId);
    assert.equal(denied.response.status, 403);
    const allowed = await request('/social-review/options', adminId);
    assert.equal(allowed.response.status, 200);

    await execute('DROP TABLE social_accounts');
    const socialFailure = await request('/social-review/accounts', adminId);
    assert.equal(socialFailure.response.status, 500);
    assert.deepEqual(socialFailure.payload, {
      success: false,
      code: 'INTERNAL_ERROR',
      message: '服务暂时不可用，请稍后重试。',
    });
    assert.equal(JSON.stringify(socialFailure.payload).includes('social_accounts'), false);

    const invalidSummary = await request('/report-summaries/monthly?month=13', memberId);
    assert.equal(invalidSummary.response.status, 400);
    assert.equal(invalidSummary.payload.message, 'month 不合法');
    assert.equal(invalidSummary.payload.code, 'VALIDATION_ERROR');

    const invalidAnalyticsMonth = await request('/analytics/monthly?month=13', adminId);
    assert.equal(invalidAnalyticsMonth.response.status, 400);
    assert.equal(invalidAnalyticsMonth.payload.error, '统计月份不合法');
    assert.equal(invalidAnalyticsMonth.payload.code, 'VALIDATION_ERROR');

    const invalidAnalyticsYear = await request('/analytics/user?year=10000', adminId);
    assert.equal(invalidAnalyticsYear.response.status, 400);
    assert.equal(invalidAnalyticsYear.payload.error, '统计月份不合法');
    assert.equal(invalidAnalyticsYear.payload.code, 'VALIDATION_ERROR');

    for (const invalidPeriod of [
      '/analytics/team?month=13',
      '/analytics/team?year=10000',
      '/analytics/team?month=3x',
      '/analytics/team?month=2.5',
      '/analytics/team?month=0x3',
      '/analytics/team?year=2e3',
    ]) {
      const invalidTeamPeriod = await request(invalidPeriod, adminId);
      assert.equal(invalidTeamPeriod.response.status, 400, `${invalidPeriod} must be rejected`);
      assert.equal(invalidTeamPeriod.payload.error, '统计月份不合法');
      assert.equal(invalidTeamPeriod.payload.code, 'VALIDATION_ERROR');
    }

    await execute('DROP TABLE monthly_summaries');
    const summaryFailure = await request('/report-summaries/monthly', memberId);
    assert.equal(summaryFailure.response.status, 500);
    assert.deepEqual(summaryFailure.payload, {
      success: false,
      code: 'INTERNAL_ERROR',
      message: '总结请求失败，请稍后重试。',
    });
    assert.equal(JSON.stringify(summaryFailure.payload).includes('monthly_summaries'), false);
  } finally {
    try {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
      }
    }
  }
}));
