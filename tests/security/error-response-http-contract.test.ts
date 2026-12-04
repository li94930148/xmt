import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { createAsyncRouter } from '../../api/middleware/async-router.js';
import { requestErrorHandler } from '../../api/middleware/request-error-handler.js';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('HTTP error responses redact internals and retain safe recovery messages', async () => withSanitizedTestEnvironment(async () => {
  let tempDirectory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;
  try {
    // 必须在导入 app 之前设置，与项目其他后端测试保持一致
    process.env.JWT_SECRET = 'error-response-http-contract-test-secret';
    tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-error-http-'));
    process.env.XMT_DB_PATH = path.join(tempDirectory, 'test.db');
    process.env.DOUYIN_CLIENT_KEY = '';
    process.env.DOUYIN_REDIRECT_URI = '';

/**
 * HTTP 层契约测试。
 *
 * 背景：`api/app.ts` 通过一个挂在 `/api` 上的中间件（monkey-patch `res.json`）
 * 统一剥离 5xx 响应里的可枚举 error 字段。源码中仍有一百多处
 * `res.status(500).json({ message, error })` 的旧写法，安全性完全依赖该中间件。
 *
 * 纯函数测试（error-response-sanitization.test.ts）只验证 `sanitizeServerErrorPayload`，
 * 无法发现"中间件被误删/路由挪出 /api 前缀"这类问题——那种情况下单测全绿而 SQL 已泄露。
 * 本测试直接打真实 HTTP 请求，守护的正是这层真正的防护。
 */
    const [{ default: app }, databaseUtils, databaseModule, permissions] = await Promise.all([
      import('../../api/app.js'),
      import('../../api/database/utils.js'),
      import('../../api/database/db.js'),
      import('../../api/middleware/permissions.js'),
    ]);
    const { queryOne, execute, executeInsert } = databaseUtils;
    closeDatabase = databaseModule.closeDatabase;

const PROBE_TABLE = 'no_such_table_for_http_contract';
const PROBE_PARAM = 'super-secret-binding-value';

const probeRouter = createAsyncRouter();
probeRouter.get('/__error_contract_probe', async (_req, res) => {
  try {
    await queryOne(`SELECT * FROM ${PROBE_TABLE} WHERE token = ?`, [PROBE_PARAM]);
    res.json({ ok: true });
  } catch (error) {
    // 复刻源码中遗留的旧写法
    res.status(500).json({ message: '操作失败', error });
  }
});
probeRouter.get('/__async_error_contract_probe', async () => {
  throw Object.assign(new Error(PROBE_PARAM), {
    sql: `SELECT * FROM ${PROBE_TABLE} WHERE token = ?`,
    params: [PROBE_PARAM],
  });
});

// 将探针路由放在统一错误中间件之前，验证真实 Express 4 请求链。
const stack = (app as unknown as { _router: { stack: unknown[] } })._router.stack;
app.use('/api', probeRouter);
const routerLayer = stack.pop();
const errorHandlerIndex = stack.findIndex((layer) =>
  (layer as { handle?: unknown }).handle === requestErrorHandler,
);
assert(errorHandlerIndex >= 0, '真实 app 应挂载统一请求错误中间件');
stack.splice(errorHandlerIndex, 0, routerLayer);

    server = app.listen(0, '127.0.0.1');
    const activeServer = server;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
const port = (activeServer.address() as { port: number }).port;

  const privateReadPaths = [
    '/api/analytics/monthly',
    '/api/announcements',
    '/api/auth/me',
    '/api/backup/list',
    '/api/calendar',
    '/api/permissions/my',
    '/api/pomodoro/stats',
    '/api/roles',
    '/api/productions/1/material-draft',
    '/api/resources',
    '/api/resource-center/resources',
    '/api/templates',
    '/api/anonymous-feedback',
    '/api/admin/anonymous-feedback',
    '/api/topics',
    '/api/douyin/accounts',
    '/api/inspirations',
    '/api/system-settings',
    '/api/retrospectives/templates',
    '/api/workflow-templates',
    '/api/workflow/production',
    '/api/v1/auth-rollout/status',
  ];
  for (const pathname of privateReadPaths) {
    const privateReadResponse = await fetch(`http://127.0.0.1:${port}${pathname}`);
    assert.equal(privateReadResponse.status, 401, `${pathname} must remain behind authentication`);
    assert.equal(privateReadResponse.headers.get('cache-control'), 'no-store', `${pathname} auth failures must not be cached`);
  }

  const { signToken } = await import('../../api/utils/jwt.js');
  const legacyAuthDatabaseFailure = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
    headers: { authorization: `Bearer ${signToken({ userId: 991 })}` },
  });
  assert.equal(legacyAuthDatabaseFailure.status, 500, 'database failures during authentication remain server errors');
  assert.equal(legacyAuthDatabaseFailure.headers.get('cache-control'), 'no-store');
  const legacyAuthDatabaseFailureBody = await legacyAuthDatabaseFailure.json() as { code?: string; message?: string; error?: unknown };
  assert.equal(legacyAuthDatabaseFailureBody.code, 'INTERNAL_ERROR');
  assert.equal(legacyAuthDatabaseFailureBody.error, undefined, 'authentication database details are not returned');

  const v1AuthDatabaseFailure = await fetch(`http://127.0.0.1:${port}/api/v1/auth-rollout/status`, {
    headers: { authorization: `Bearer ${signToken({ userId: 991 })}` },
  });
  assert.equal(v1AuthDatabaseFailure.status, 500, 'v1 authentication database failures remain server errors');
  assert.equal(v1AuthDatabaseFailure.headers.get('cache-control'), 'no-store');
  const v1AuthDatabaseFailureBody = await v1AuthDatabaseFailure.json() as { success?: boolean; error?: { code?: string; message?: string } };
  assert.equal(v1AuthDatabaseFailureBody.success, false);
  assert.equal(v1AuthDatabaseFailureBody.error?.code, 'INTERNAL_ERROR', JSON.stringify(v1AuthDatabaseFailureBody));
  assert.equal(v1AuthDatabaseFailureBody.error?.message, '暂时无法完成操作，请稍后重试。');

  await databaseModule.initDatabase();
  const adminId = await executeInsert(
    'INSERT INTO users(username,password,role,name,enabled) VALUES(?,?,?,?,1)',
    ['douyin-envelope-admin', 'unused', 'admin', '抖音接口信封管理员'],
  );
  await execute('INSERT OR IGNORE INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
  permissions.clearPermissionCache();
  const adminToken = signToken({ userId: adminId, username: 'douyin-envelope-admin', role: 'admin' });
  const accountList = await fetch(`http://127.0.0.1:${port}/api/douyin/accounts`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(accountList.status, 200);
  assert.match(accountList.headers.get('cache-control') || '', /no-store/i);
  const accountListPayload = await accountList.json() as { success?: boolean; data?: unknown };
  assert.equal(accountListPayload.success, true);
  assert.deepEqual(accountListPayload.data, []);

  const resourceList = await fetch(`http://127.0.0.1:${port}/api/resource-center/resources?page=1&page_size=10`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(resourceList.status, 200);
  assert.equal(resourceList.headers.get('cache-control'), 'no-store');
  const resourceListPayload = await resourceList.json() as {
    success?: boolean;
    data?: unknown;
    pagination?: { page?: number; limit?: number; total?: number; page_size?: number; total_pages?: number };
  };
  assert.equal(resourceListPayload.success, true);
  assert.deepEqual(resourceListPayload.data, []);
  assert.deepEqual(resourceListPayload.pagination, {
    page: 1,
    limit: 10,
    total: 0,
    page_size: 10,
    total_pages: 0,
  }, 'standard pagination and legacy client fields are available together');

  const workflowList = await fetch(`http://127.0.0.1:${port}/api/workflow/production`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(workflowList.status, 200);
  assert.equal(workflowList.headers.get('cache-control'), 'no-store');
  const workflowListPayload = await workflowList.json() as { success?: boolean; data?: unknown; total?: number };
  assert.equal(workflowListPayload.success, true);
  assert.deepEqual(workflowListPayload.data, [], 'legacy array list is wrapped as data');

  const workflowPaginatedList = await fetch(`http://127.0.0.1:${port}/api/workflow/production?page=1&limit=10`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(workflowPaginatedList.status, 200);
  const workflowPaginatedPayload = await workflowPaginatedList.json() as {
    success?: boolean;
    data?: unknown;
    pagination?: { total?: number; page?: number; limit?: number };
  };
  assert.equal(workflowPaginatedPayload.success, true);
  assert.deepEqual(workflowPaginatedPayload.data, []);
  assert.deepEqual(workflowPaginatedPayload.pagination, { total: 0, page: 1, limit: 10 });

  const workflowInvalidSearch = await fetch(`http://127.0.0.1:${port}/api/workflow/production?search=a`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(workflowInvalidSearch.status, 400);
  const workflowInvalidSearchPayload = await workflowInvalidSearch.json() as { success?: boolean; code?: string; message?: string; error?: string };
  assert.equal(workflowInvalidSearchPayload.success, false);
  assert.equal(workflowInvalidSearchPayload.code, 'VALIDATION_ERROR');
  assert.equal(workflowInvalidSearchPayload.message, '搜索词至少需要 2 个字符');
  assert.equal(workflowInvalidSearchPayload.error, '搜索词至少需要 2 个字符');

  const missingWorkflowProduction = await fetch(`http://127.0.0.1:${port}/api/workflow/production/999999`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(missingWorkflowProduction.status, 404);
  const missingWorkflowPayload = await missingWorkflowProduction.json() as { success?: boolean; code?: string; message?: string };
  assert.equal(missingWorkflowPayload.success, false);
  assert.equal(missingWorkflowPayload.code, 'RESOURCE_NOT_FOUND');
  assert.equal(missingWorkflowPayload.message, '创作记录不存在');

  const invalidResourceSearch = await fetch(`http://127.0.0.1:${port}/api/resource-center/search`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(invalidResourceSearch.status, 400);
  const invalidResourceSearchPayload = await invalidResourceSearch.json() as { success?: boolean; code?: string; message?: string; error?: string };
  assert.equal(invalidResourceSearchPayload.success, false);
  assert.equal(invalidResourceSearchPayload.code, 'VALIDATION_ERROR');
  assert.equal(invalidResourceSearchPayload.message, 'keyword 不能为空');
  assert.equal(invalidResourceSearchPayload.error, 'keyword 不能为空');

  for (const [method, endpoint] of [['GET', '/api/douyin/oauth/url'], ['GET', '/api/douyin/auth/url'], ['POST', '/api/douyin/accounts/bind']] as const) {
    const unavailable = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
      method,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(unavailable.status, 503, `${method} ${endpoint} remains retryable`);
    const body = await unavailable.json() as { success?: boolean; code?: string; message?: string };
    assert.equal(body.success, false);
    assert.equal(body.code, 'DOUYIN_AUTH_UNAVAILABLE');
    assert.equal(body.message, '抖音授权服务暂不可用');
    assert(!JSON.stringify(body).includes('DOUYIN_REDIRECT_URI'));
  }

  const missingDouyinAccount = await fetch(`http://127.0.0.1:${port}/api/douyin/accounts/999999`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(missingDouyinAccount.status, 404);
  const missingDouyinAccountBody = await missingDouyinAccount.json() as { success?: boolean; code?: string };
  assert.equal(missingDouyinAccountBody.success, false);
  assert.equal(missingDouyinAccountBody.code, 'RESOURCE_NOT_FOUND');

  const retiredDouyinSync = await fetch(`http://127.0.0.1:${port}/api/douyin/sync`, {
    method: 'POST',
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(retiredDouyinSync.status, 410);
  const retiredDouyinSyncBody = await retiredDouyinSync.json() as { success?: boolean; code?: string };
  assert.equal(retiredDouyinSyncBody.success, false);
  assert.equal(retiredDouyinSyncBody.code, 'ENDPOINT_DEPRECATED');

  const response = await fetch(`http://127.0.0.1:${port}/api/__error_contract_probe`);
  const body = await response.text();

  assert.equal(response.status, 500, '探针应返回 500，否则说明中间件链未按预期执行');

  // 核心断言：任何实现细节都不得出现在响应体中
  assert.equal(body.includes(PROBE_TABLE), false, '响应体泄露了 SQL 表名');
  assert.equal(body.includes(PROBE_PARAM), false, '响应体泄露了 SQL 绑定参数');
  assert.equal(body.includes('"sql"'), false, '响应体泄露了 sql 字段');
  assert.equal(body.includes('"params"'), false, '响应体泄露了 params 字段');

  // 同时在保留业务语义：message 要留，且要给出可追踪的错误码
  assert.equal(body.includes('操作失败'), true, '业务 message 不应被一并抹掉');
  assert.equal(body.includes('INTERNAL_ERROR'), true, '应返回 INTERNAL_ERROR 便于前后端定位');

  const asyncErrorResponse = await fetch(`http://127.0.0.1:${port}/api/__async_error_contract_probe`);
  const asyncErrorBody = await asyncErrorResponse.text();
  assert.equal(asyncErrorResponse.status, 500, '未捕获的异步路由异常应由全局错误中间件返回 500');
  assert.equal(asyncErrorBody.includes('INTERNAL_ERROR'), true, '异步路由错误应返回 INTERNAL_ERROR');
  assert.equal(asyncErrorBody.includes(PROBE_TABLE), false, '异步错误响应泄露了 SQL 表名');
  assert.equal(asyncErrorBody.includes(PROBE_PARAM), false, '异步错误响应泄露了绑定参数');
  assert.equal(asyncErrorBody.includes('"sql"'), false, '异步错误响应泄露了 sql 字段');
  assert.equal(asyncErrorBody.includes('"params"'), false, '异步错误响应泄露了 params 字段');

  const notFoundResponse = await fetch(`http://127.0.0.1:${port}/api/__missing_error_contract_probe`);
  const notFoundBody = await notFoundResponse.json() as { error?: string };
  assert.equal(notFoundResponse.status, 404);
  assert.equal(notFoundBody.error, '暂时找不到此功能，请刷新页面后重试', '未知功能的提示应使用用户可读中文');

  const notFoundV1Response = await fetch(`http://127.0.0.1:${port}/api/v1/__missing_error_contract_probe`);
  const notFoundV1Body = await notFoundV1Response.json() as { error?: { message?: string } };
  assert.equal(notFoundV1Response.status, 404);
  assert.equal(notFoundV1Body.error?.message, '暂时找不到此功能，请刷新页面后重试', '新接口的兜底提示也应使用用户可读中文');

  const oversizedBody = JSON.stringify({ content: 'x'.repeat(16 * 1024 * 1024) });
  for (const endpoint of ['/api/__payload_limit_contract_probe', '/api/v1/__payload_limit_contract_probe']) {
    const oversizedResponse = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: oversizedBody,
    });
    const oversizedResponseBody = await oversizedResponse.json() as {
      error?: string | { message?: string };
      message?: string;
    };
    assert.equal(oversizedResponse.status, 413);
    if (endpoint.startsWith('/api/v1/')) {
      assert.equal(typeof oversizedResponseBody.error, 'object');
      assert.equal((oversizedResponseBody.error as { message?: string }).message, '文件或内容过大，请精简后重试');
    } else {
      assert.equal(oversizedResponseBody.error, '内容过大');
      assert.equal(oversizedResponseBody.message, '文件或内容过大，请精简后重试');
    }
    assert.equal(JSON.stringify(oversizedResponseBody).includes('请求体'), false, '提示中不应出现请求体术语');
  }

  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server?.close(error => error ? reject(error) : resolve()));
    await closeDatabase?.();
    if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
}
}));
