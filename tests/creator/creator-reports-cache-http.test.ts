import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, vi } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('creator report HTTP responses preserve cache and permission rules', async () =>
  withSanitizedTestEnvironment(async () => {
const tempRoot = mkdtempSync(path.join(tmpdir(), 'xmt-creator-reports-cache-'));
process.env.XMT_DB_PATH = path.join(tempRoot, 'creator-reports.db');
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'creator-reports-cache-http-test-secret';

const [{ default: app }, database, databaseUtils, { signToken }] = await Promise.all([
  import('../../api/app.js'),
  import('../../api/database/db.js'),
  import('../../api/database/utils.js'),
  import('../../api/utils/jwt.js'),
]);
const { execute, executeInsert } = databaseUtils;
await database.initDatabase();

const adminId = await executeInsert(
  'INSERT INTO users(username,password,role,name,enabled) VALUES(?,?,?,?,1)',
  ['creator-reports-cache-admin', 'unused', 'admin', '报告缓存验收管理员'],
);
await execute('INSERT OR IGNORE INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
const adminToken = signToken({ userId: adminId, username: 'creator-reports-cache-admin', role: 'admin' });

const limitedUserId = await executeInsert(
  'INSERT INTO users(username,password,role,name,enabled) VALUES(?,?,?,?,1)',
  ['creator-reports-cache-limited', 'unused', 'member', '无报告权限用户'],
);
const limitedToken = signToken({ userId: limitedUserId, username: 'creator-reports-cache-limited', role: 'member' });

const creatorAccountId = await executeInsert(
  `INSERT INTO creator_platform_accounts(user_id,platform,platform_uid,nickname,status)
   VALUES(?,'douyin','creator-reports-cache-account','报告缓存验收账号','active')`,
  [adminId],
);
const douyinAccountId = await executeInsert(
  `INSERT INTO douyin_accounts(name,profile_url,douyin_uid,creator_account_id,last_sync_time)
   VALUES('报告缓存验收账号','','creator-reports-cache-account',?,'2026-10-30T08:00:00.000Z')`,
  [creatorAccountId],
);
const douyinWorkId = await executeInsert(
  `INSERT INTO douyin_works(account_id,aweme_id,title,publish_time,play_count,like_count,comment_count,share_count,collect_count)
   VALUES(?,?,?,?,1200,80,12,7,20)`,
  [douyinAccountId, 'creator-reports-cache-work', '缓存合同作品', new Date().toISOString()],
);

const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const address = server.address();
assert(address && typeof address === 'object');
const endpoint = `http://127.0.0.1:${address.port}/api/creator-agent/reports`;
const request = (url: string, token?: string) => fetch(url, {
  headers: token ? { Authorization: `Bearer ${token}` } : {},
});
const noStore = (response: Response) => assert.match(response.headers.get('cache-control') || '', /no-store/i);

try {
  const unauthenticated = await request(endpoint);
  assert.equal(unauthenticated.status, 401);
  noStore(unauthenticated);

  const permissionDenied = await request(endpoint, limitedToken);
  assert.equal(permissionDenied.status, 403);
  noStore(permissionDenied);

  const unavailableScope = await request(`${endpoint}?account_id=not-synced-account`, adminToken);
  assert.equal(unavailableScope.status, 404);
  noStore(unavailableScope);
  const unavailablePayload = await unavailableScope.json() as { success?: boolean; code?: string; message?: string };
  assert.equal(unavailablePayload.success, false);
  assert.equal(unavailablePayload.code, 'RESOURCE_NOT_FOUND');
  assert.equal(unavailablePayload.message, '未找到已同步账号');

  const response = await request(`${endpoint}?account_id=creator-reports-cache-account`, adminToken);
  assert.equal(response.status, 200);
  noStore(response);
  const reportPayload = await response.json() as { success?: boolean; data?: unknown };
  assert.equal(reportPayload.success, true, 'the report list uses the standard success envelope');
  assert(Array.isArray(reportPayload.data), 'the report list returns its current persisted representation in data');

  const creatorBase = endpoint.slice(0, -'/reports'.length);
  const privateReads = [
    { path: '/status', successStatus: 200 },
    { path: '/douyin/dashboard?account_id=creator-reports-cache-account', successStatus: 200 },
    { path: '/douyin/works?account_id=creator-reports-cache-account', successStatus: 200 },
    { path: `/douyin/works/${douyinWorkId}/review?account_id=creator-reports-cache-account`, successStatus: 200 },
    { path: `/douyin/works/${douyinWorkId}?account_id=creator-reports-cache-account`, successStatus: 200 },
    { path: `/douyin/works/${douyinWorkId}/cover?account_id=creator-reports-cache-account`, successStatus: 404 },
    { path: '/douyin/trends?account_id=creator-reports-cache-account', successStatus: 200 },
    { path: '/douyin/sync-logs?account_id=creator-reports-cache-account', successStatus: 200 },
    { path: '/data?account_id=creator-reports-cache-account', successStatus: 200 },
    { path: `/works/${douyinWorkId}/analysis?account_id=creator-reports-cache-account`, successStatus: 404 },
    { path: '/trends?account_id=creator-reports-cache-account', successStatus: 200 },
  ];
  for (const { path: readPath } of privateReads) {
    const anonymousRead = await request(`${creatorBase}${readPath}`);
    assert.equal(anonymousRead.status, 401, `${readPath} remains authenticated`);
    noStore(anonymousRead);

    const deniedRead = await request(`${creatorBase}${readPath}`, limitedToken);
    assert.equal(deniedRead.status, 403, `${readPath} retains creator:data:view permission`);
    noStore(deniedRead);
  }

  for (const { path: readPath, successStatus } of privateReads) {
    const privateRead = await request(`${creatorBase}${readPath}`, adminToken);
    assert.equal(privateRead.status, successStatus, `${readPath} preserves its expected authorized response`);
    noStore(privateRead);
    const payload = await privateRead.json() as { success?: boolean; data?: unknown; code?: string };
    if (successStatus === 200) {
      assert.equal(payload.success, true, `${readPath} uses the standard success envelope`);
      assert.ok(Object.prototype.hasOwnProperty.call(payload, 'data'), `${readPath} exposes its payload under data`);
    } else {
      assert.equal(payload.success, false, `${readPath} uses the standard error envelope`);
      assert.equal(typeof payload.code, 'string', `${readPath} has a stable error code`);
    }
  }

  const unavailableAccount = await request(`${creatorBase}/douyin/dashboard?account_id=not-synced-account`, adminToken);
  assert.equal(unavailableAccount.status, 404);
  noStore(unavailableAccount);
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  database.closeDatabase();
  rmSync(tempRoot, { recursive: true, force: true });
}

console.log('Creator report HTTP cache contract passed.');

  }),
  120_000,
);

test('creator analytics client unwraps standard and legacy success payloads', async () =>
  withSanitizedTestEnvironment(async () => {
    let payload: unknown = { success: true, data: [{ id: 17, type: 'weekly' }] };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const creatorApi = await import('../../src/api/creatorCenter.js');
      assert.deepEqual(await creatorApi.getCreatorReports(), [{ id: 17, type: 'weekly' }]);
      payload = { account: null, works: [], dashboard: null, fans: null, history: [], data_sources: ['legacy'] };
      assert.deepEqual(await creatorApi.getCreatorCenterData(), payload);
    } finally {
      vi.unstubAllGlobals();
    }
  }),
);

test('creator private GET clients bypass the browser cache', async () =>
  withSanitizedTestEnvironment(async () => {
    const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ input, init });
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const creatorApi = await import('../../src/api/creatorCenter.js');
      await creatorApi.getCreatorAgentStatus();
      await creatorApi.getCreatorCenterData();
      await creatorApi.getCreatorWorkAnalysis('1', '7d');
      await creatorApi.getCreatorTrends('30d');
      await creatorApi.getDouyinDashboard();
      await creatorApi.getDouyinWorks();
      await creatorApi.getDouyinWorkDetail('1');
      await creatorApi.getDouyinWorkReview('1');
      await creatorApi.getDouyinManagedCover(1);
      await creatorApi.getDouyinTrends('30d');
      await creatorApi.getDouyinSyncLogs();

      assert.equal(requests.length, 11);
      for (const request of requests) assert.equal(request.init?.cache, 'no-store', String(request.input));
    } finally {
      vi.unstubAllGlobals();
    }
  }),
);
