import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('achievement seed authorization, rollback, and retry contracts', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-achievement-seed-'));
process.env.XMT_DB_PATH = path.join(directory, 'achievement-seed.db');
process.env.JWT_SECRET = 'achievement-seed-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryAll, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: achievementsRouter } = await import('../../api/routes/achievements.js');

await database.initDatabase();
const adminId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['achievement-seed-admin', 'unused', 'achievement-seed@example.invalid', 'admin', '成就初始化测试管理员'],
);
await execute('INSERT OR IGNORE INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
const unprivilegedId = await executeInsert(
  'INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)',
  ['achievement-seed-unprivileged', 'unused', 'achievement-seed-unprivileged@example.invalid', 'member', '无成就权限测试用户'],
);

const app = express();
app.use(express.json());
app.use('/api/achievements', achievementsRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const seedUrl = `http://127.0.0.1:${address.port}/api/achievements/seed`;
const headers = { authorization: `Bearer ${signToken({ userId: adminId })}` };
const unprivilegedHeaders = { authorization: `Bearer ${signToken({ userId: unprivilegedId })}` };
const expectedSortOrders = [1, 2, 3, 4, 5, 10, 11, 12, 20, 21, 22, 23, 30, 31, 40, 41, 42, 43, 44, 50, 51];

async function postSeed(requestHeaders: Record<string, string> = headers) {
  return fetch(seedUrl, { method: 'POST', headers: requestHeaders, signal: AbortSignal.timeout(3000) });
}

  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM achievements'))?.count, 0);

  const unauthenticated = await postSeed({});
  assert.equal(unauthenticated.status, 401, 'authentication remains required for initialization');
  assert.deepEqual(await unauthenticated.json(), {
    success: false,
    error: '未登录',
    message: '未登录',
    code: 'AUTH_REQUIRED',
  });

  const forbidden = await postSeed(unprivilegedHeaders);
  assert.equal(forbidden.status, 403, 'initialization remains restricted to users with the required permission');
  assert.deepEqual(await forbidden.json(), {
    success: false,
    error: '权限不足',
    message: '权限不足',
    code: 'PERMISSION_DENIED',
    required: ['system:achievement'],
  });
  assert.equal(
    (await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM achievements'))?.count,
    0,
    'unauthenticated and unauthorized requests do not mutate achievements',
  );

  await execute(`
    CREATE TRIGGER fail_achievement_seed_midway
    BEFORE INSERT ON achievements
    WHEN NEW.sort_order = 20
    BEGIN SELECT RAISE(ABORT, 'injected achievement seed failure'); END
  `);

  const failed = await postSeed();
  assert.equal(failed.status, 500, 'a seed insert failure is returned as an API error');
  const failedBody = await failed.json() as { success: boolean; code: string; message: string };
  assert.deepEqual(failedBody, {
    success: false,
    code: 'INTERNAL_ERROR',
    message: '初始化成就失败',
  }, 'internal database details stay out of the standardized API error response');
  assert.equal(
    (await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM achievements'))?.count,
    0,
    'the failed transaction leaves no partially seeded achievements',
  );

  await execute('DROP TRIGGER fail_achievement_seed_midway');
  const concurrentResponses = await Promise.all([postSeed(), postSeed()]);
  assert.deepEqual(
    concurrentResponses.map((response) => response.status),
    [200, 200],
    'both concurrent initialization requests succeed after the injected failure is removed',
  );
  const concurrentBodies = await Promise.all(concurrentResponses.map((response) => response.json() as Promise<{
    success: boolean;
    data: { message: string };
  }>));
  assert.ok(concurrentBodies.every((body) => body.success));
  assert.equal(
    concurrentBodies.filter((body) => body.data.message === '成功初始化 21 个成就').length,
    1,
    'exactly one concurrent request performs the initialization',
  );
  assert.equal(
    concurrentBodies.filter((body) => body.data.message === '成就数据已存在，跳过初始化').length,
    1,
    'the other concurrent request observes the committed initialization and skips',
  );
  assert.equal(
    (await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM achievements'))?.count,
    21,
    'concurrent retry leaves exactly 21 achievements with no duplicate rows',
  );
  assert.deepEqual(
    (await queryAll<{ sort_order: number }>('SELECT sort_order FROM achievements ORDER BY sort_order ASC')).map((row) => row.sort_order),
    expectedSortOrders,
    'the complete configured seed set is present after retry',
  );

  const repeated = await postSeed();
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), {
    success: true,
    data: { message: '成就数据已存在，跳过初始化' },
    message: '成就数据已存在，跳过初始化',
  });
  assert.equal(
    (await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM achievements'))?.count,
    21,
    'repeated initialization skips without duplicating rows',
  );
} finally {
  try {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    try {
      await closeDatabase?.();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
}

}), 60_000);
