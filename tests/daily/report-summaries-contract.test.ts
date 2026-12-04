import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('report summaries preserve writing, archive, and permission contracts', async () => withSanitizedTestEnvironment(async () => {
let tempDirectory = '';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-report-summaries-'));
process.env.XMT_DB_PATH = path.join(tempDirectory, 'report-summaries.test.db');
process.env.JWT_SECRET = 'report-summaries-test-secret';
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { default: reportSummariesRouter } = await import('../../api/routes/report-summaries.js');
const { createReportSummaryUpdateRequestFingerprint } = await import('../../api/services/reportSummaryUpdate.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { SummaryArchiveContent } = await import('../../src/components/daily-report/DailyReportSummaryArchive.js');

await database.initDatabase();
const directorId = await executeInsert(
  'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
  ['summary-director', 'hash', 'director', 'Summary Director'],
);
const memberId = await executeInsert(
  'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
  ['summary-member', 'hash', 'member', 'Summary Member'],
);

const app = express();
app.use(express.json());
app.use('/api/report-summaries', reportSummariesRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const baseUrl = `http://127.0.0.1:${address.port}/api/report-summaries`;

async function request(pathname: string, userId: number, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: { authorization: `Bearer ${signToken({ userId })}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { response, payload: await response.json() as { success: boolean; data: unknown } };
}

  const unauthenticatedRead = await fetch(`${baseUrl}/monthly?year=2099&month=11`);
  assert.equal(unauthenticatedRead.status, 401);
  assert.equal(unauthenticatedRead.headers.get('cache-control'), 'no-store', 'personal summary responses disable caching before authentication');
  assert.equal((await unauthenticatedRead.json() as { code: string }).code, 'AUTH_REQUIRED');

  const requestId = '123e4567-e89b-42d3-a456-426614174000';
  const baselineRead = await request('/monthly?year=2099&month=11', directorId);
  assert.equal(baselineRead.response.headers.get('cache-control'), 'no-store');
  assert.equal(baselineRead.payload.success, true);
  const baseline = (baselineRead.payload.data as { baseline_fingerprint: string }).baseline_fingerprint;
  assert.match(baseline, /^[0-9a-f]{64}$/i);
  const yearlyRead = await request('/yearly?year=2099', directorId);
  assert.equal(yearlyRead.response.headers.get('cache-control'), 'no-store');
  assert.equal(yearlyRead.payload.success, true);
  const invalidPeriodRead = await request('/monthly?year=2099&month=13', directorId);
  assert.equal(invalidPeriodRead.response.status, 400);
  assert.equal(invalidPeriodRead.response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(invalidPeriodRead.payload, {
    success: false,
    error: 'month 不合法',
    message: 'month 不合法',
    code: 'VALIDATION_ERROR',
  });
  const invalidUpdateRequestId = await request('/monthly?year=2099&month=11', directorId, 'PUT', {
    client_request_id: 'not-a-uuid',
    base_fingerprint: 'invalid',
  });
  assert.equal(invalidUpdateRequestId.response.status, 400);
  assert.equal((invalidUpdateRequestId.payload as { code?: string }).code, 'VALIDATION_ERROR');
  assert.equal((invalidUpdateRequestId.payload as { message?: string }).message, '总结更新请求编号无效');
  const invalidUpdateFingerprint = await request('/monthly?year=2099&month=11', directorId, 'PUT', {
    client_request_id: requestId,
    base_fingerprint: 'invalid',
  });
  assert.equal(invalidUpdateFingerprint.response.status, 400);
  assert.equal((invalidUpdateFingerprint.payload as { code?: string }).code, 'VALIDATION_ERROR');
  assert.equal((invalidUpdateFingerprint.payload as { message?: string }).message, '总结原内容指纹无效');
  const writeValues = { content_md: '', work_summary_md: '恢复核实正文', key_projects_md: '', issues_plan_md: '' };
  const requestFingerprint = createReportSummaryUpdateRequestFingerprint(
    { kind: 'monthly', year: 2099, month: 11 },
    writeValues,
    baseline,
  );
  const missingStatus = await request(`/monthly/requests/${requestId}?year=2099&month=11&fingerprint=${requestFingerprint}`, directorId);
  assert.equal(missingStatus.response.status, 200);
  assert.equal(missingStatus.response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(missingStatus.payload.data, { status: 'not_found' });
  const recoveryWrite = await request('/monthly?year=2099&month=11', directorId, 'PUT', {
    ...writeValues,
    client_request_id: requestId,
    base_fingerprint: baseline,
  });
  assert.equal(recoveryWrite.response.status, 200);
  const recoveredStatus = await request(`/monthly/requests/${requestId}?year=2099&month=11&fingerprint=${requestFingerprint}`, directorId);
  assert.equal(recoveredStatus.response.status, 200);
  assert.equal((recoveredStatus.payload.data as { status: string }).status, 'processed');
  assert.equal(
    ((recoveredStatus.payload.data as { data: { work_summary_md: string } }).data).work_summary_md,
    '恢复核实正文',
  );
  const staleBaselineWrite = await request('/monthly?year=2099&month=11', directorId, 'PUT', {
    ...writeValues,
    work_summary_md: '不应覆盖已保存内容',
    client_request_id: '223e4567-e89b-42d3-a456-426614174000',
    base_fingerprint: baseline,
  });
  assert.equal(staleBaselineWrite.response.status, 409);
  assert.equal((staleBaselineWrite.payload as { code?: string }).code, 'REPORT_SUMMARY_UPDATE_BASE_CONFLICT');
  assert.equal((staleBaselineWrite.payload as { error?: string }).error, '总结内容已被其他操作更新，请重新加载后再提交。');
  assert.match((staleBaselineWrite.payload as { base_fingerprint?: string }).base_fingerprint || '', /^[0-9a-f]{64}$/i);
  const changedRequestReplay = await request('/monthly?year=2099&month=11', directorId, 'PUT', {
    ...writeValues,
    work_summary_md: '同请求编号改了内容',
    client_request_id: requestId,
    base_fingerprint: baseline,
  });
  assert.equal(changedRequestReplay.response.status, 409);
  assert.equal((changedRequestReplay.payload as { code?: string }).code, 'REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT');
  const fingerprintConflict = await request(`/monthly/requests/${requestId}?year=2099&month=11&fingerprint=${'a'.repeat(64)}`, directorId);
  assert.equal(fingerprintConflict.response.status, 409);
  assert.equal(fingerprintConflict.payload.success, false);
  assert.equal((fingerprintConflict.payload as { code?: string }).code, 'REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT');
  assert.deepEqual((fingerprintConflict.payload as { data?: unknown }).data, { status: 'conflict' });
  const invalidRequestId = await request('/monthly/requests/not-a-uuid?year=2099&month=11&fingerprint=' + baseline, directorId);
  assert.equal(invalidRequestId.response.status, 400);
  assert.equal(invalidRequestId.payload.success, false);
  assert.equal((invalidRequestId.payload as { code?: string }).code, 'VALIDATION_ERROR');
  assert.deepEqual((invalidRequestId.payload as { data?: unknown }).data, { status: 'conflict' });
  const invalidPeriod = await request(`/yearly/requests/${requestId}?year=0&fingerprint=${'b'.repeat(64)}`, directorId);
  assert.equal(invalidPeriod.response.status, 400);
  assert.equal(invalidPeriod.payload.success, false);
  assert.equal((invalidPeriod.payload as { code?: string }).code, 'VALIDATION_ERROR');
  assert.deepEqual((invalidPeriod.payload as { data?: unknown }).data, { status: 'conflict' });

  const monthlyWrite = await request('/monthly?year=2099&month=8', directorId, 'PUT', {
    work_summary_md: '月报正文\n第二行',
    key_projects_md: '项目 A',
    issues_plan_md: '后续计划',
  });
  assert.equal(monthlyWrite.response.status, 200);
  assert.equal((monthlyWrite.payload.data as { display_content_md: string }).display_content_md, '月报正文\n第二行');
  const storedMonthly = await queryOne<{ work_summary_md: string; key_projects_md: string; issues_plan_md: string }>(
    'SELECT work_summary_md, key_projects_md, issues_plan_md FROM monthly_summaries WHERE user_id = ? AND year = ? AND month = ?',
    [directorId, 2099, 8],
  );
  assert.deepEqual(storedMonthly, { work_summary_md: '月报正文\n第二行', key_projects_md: '项目 A', issues_plan_md: '后续计划' });

  const yearlyWrite = await request('/yearly?year=2099', directorId, 'PUT', {
    annual_summary_md: '年报正文', achievements_md: '成果', shortcomings_md: '不足', next_year_plan_md: '计划',
  });
  assert.equal(yearlyWrite.response.status, 200);
  assert.equal((yearlyWrite.payload.data as { display_content_md: string }).display_content_md, '年报正文');
  const storedYearly = await queryOne<{ annual_summary_md: string; achievements_md: string }>(
    'SELECT annual_summary_md, achievements_md FROM yearly_summaries WHERE user_id = ? AND year = ?', [directorId, 2099],
  );
  assert.deepEqual(storedYearly, { annual_summary_md: '年报正文', achievements_md: '成果' });

  await execute(
    `INSERT INTO monthly_summaries (user_id, year, month, content_md, work_summary_md, key_projects_md, issues_plan_md, created_at, updated_at) VALUES (?, ?, ?, ?, '', '', '', datetime('now'), datetime('now'))`,
    [memberId, 2099, 9, '历史月报正文'],
  );
  await execute(
    `INSERT INTO yearly_summaries (user_id, year, content_md, annual_summary_md, achievements_md, shortcomings_md, next_year_plan_md, created_at, updated_at) VALUES (?, ?, ?, '', '', '', '', datetime('now'), datetime('now'))`,
    [memberId, 2099, '历史年报正文'],
  );
  await execute(
    `INSERT INTO monthly_summaries (user_id, year, month, content_md, work_summary_md, key_projects_md, issues_plan_md, created_at, updated_at) VALUES (?, ?, ?, '', '<p>&nbsp;</p>', '', '', datetime('now'), datetime('now'))`,
    [directorId, 2099, 10],
  );

  const archive = await request('/archive?year=2099', directorId);
  assert.equal(archive.response.status, 200);
  const monthly = (archive.payload.data as { monthly: Array<{ id: number; month: number; display_content_md: string; work_summary_md: string; key_projects_md: string; issues_plan_md: string }> }).monthly;
  const yearly = (archive.payload.data as { yearly: Array<{ id: number; display_content_md: string; annual_summary_md: string; achievements_md: string; shortcomings_md: string; next_year_plan_md: string }> }).yearly;
  assert.equal(monthly.find((record) => record.month === 8)?.display_content_md, '月报正文\n第二行');
  assert.equal(monthly.find((record) => record.month === 9)?.display_content_md, '历史月报正文');
  assert.equal(monthly.find((record) => record.month === 10)?.display_content_md, '');
  assert.equal(yearly.find((record) => record.display_content_md === '年报正文')?.display_content_md, '年报正文');
  assert.equal(yearly.find((record) => record.display_content_md === '历史年报正文')?.display_content_md, '历史年报正文');
  const savedMonthly = monthly.find((record) => record.month === 8);
  assert(savedMonthly);
  assert.deepEqual([savedMonthly.work_summary_md, savedMonthly.key_projects_md, savedMonthly.issues_plan_md], ['月报正文\n第二行', '项目 A', '后续计划']);
  const monthlyDetail = await request(`/archive/monthly/${savedMonthly.id}`, directorId);
  assert.equal(monthlyDetail.response.status, 200);
  const monthlyDetailData = monthlyDetail.payload.data as { work_summary_md: string; key_projects_md: string; issues_plan_md: string };
  assert.deepEqual({ work_summary_md: monthlyDetailData.work_summary_md, key_projects_md: monthlyDetailData.key_projects_md, issues_plan_md: monthlyDetailData.issues_plan_md }, { work_summary_md: '月报正文\n第二行', key_projects_md: '项目 A', issues_plan_md: '后续计划' });
  const savedYearly = yearly.find((record) => record.annual_summary_md === '年报正文');
  assert(savedYearly);
  const yearlyDetail = await request(`/archive/yearly/${savedYearly.id}`, directorId);
  assert.equal(yearlyDetail.response.status, 200);
  const yearlyDetailData = yearlyDetail.payload.data as { annual_summary_md: string; achievements_md: string; shortcomings_md: string; next_year_plan_md: string };
  assert.deepEqual({ annual_summary_md: yearlyDetailData.annual_summary_md, achievements_md: yearlyDetailData.achievements_md, shortcomings_md: yearlyDetailData.shortcomings_md, next_year_plan_md: yearlyDetailData.next_year_plan_md }, { annual_summary_md: '年报正文', achievements_md: '成果', shortcomings_md: '不足', next_year_plan_md: '计划' });
  const missingArchiveDetail = await request('/archive/monthly/999999', directorId);
  assert.equal(missingArchiveDetail.response.status, 404);
  assert.equal((missingArchiveDetail.payload as { code?: string }).code, 'RESOURCE_NOT_FOUND');
  const deniedArchiveDetail = await request(`/archive/monthly/${savedMonthly.id}`, memberId);
  assert.equal(deniedArchiveDetail.response.status, 403);
  assert.equal((deniedArchiveDetail.payload as { code?: string }).code, 'PERMISSION_DENIED');
  assert.match(renderToStaticMarkup(createElement(SummaryArchiveContent, { record: { year: 2099, month: 8, work_summary_md: '', key_projects_md: '', issues_plan_md: '', display_content_md: '组件显示月报正文' } })), /组件显示月报正文/);
  assert.match(renderToStaticMarkup(createElement(SummaryArchiveContent, { record: { year: 2099, annual_summary_md: '', achievements_md: '', shortcomings_md: '', next_year_plan_md: '', display_content_md: '' } })), /未填写内容/);
  // Portal-based detail dialogs are exercised through the archive UI in the browser suite.

  const filtered = await request(`/archive?year=2099&userId=${memberId}`, directorId);
  assert.equal(filtered.response.status, 200);
  assert.deepEqual((filtered.payload.data as { monthly: Array<{ month: number }> }).monthly.map((record) => record.month), [9]);
  const deniedArchive = await request('/archive?year=2099', memberId);
  assert.equal(deniedArchive.response.status, 403);
  assert.equal((deniedArchive.payload as { code?: string }).code, 'PERMISSION_DENIED');
  console.log('Report summary write, archive mapping, historical compatibility, empty content, and access tests passed');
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
      if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  }
}
}), 60_000);
