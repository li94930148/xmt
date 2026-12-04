import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('achievement checks remain responsive and grant each award once', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-achievement-check-'));
process.env.XMT_DB_PATH = path.join(directory, 'achievement-check.db');
process.env.JWT_SECRET = 'achievement-check-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: achievementsRouter } = await import('../../api/routes/achievements.js');

await database.initDatabase();
const userId = await executeInsert("INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES ('achievement-check-member','unused','achievement-check@example.invalid','member','成就测试用户',1,0)");
await execute("INSERT INTO topics (title,creator_id,status) VALUES ('满足成就条件的选题',?,'pending')", [userId]);
const existingAchievementId = await executeInsert("INSERT INTO achievements (name,condition_type,condition_value,points,sort_order) VALUES ('已获得','topic_count',1,10,1)");
const nextAchievementId = await executeInsert("INSERT INTO achievements (name,condition_type,condition_value,points,sort_order) VALUES ('后续可获得','topic_count',1,20,2)");
await execute('INSERT INTO user_achievements (user_id,achievement_id) VALUES (?,?)', [userId, existingAchievementId]);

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
const noStore = (response: Response) => assert.match(response.headers.get('cache-control') || '', /no-store/i);

  const cacheSensitiveReads = ['/','/me','/progress','/stats','/leaderboard','/recent?limit=10'];
  for (const path of cacheSensitiveReads) {
    const unauthenticated = await fetch(`http://127.0.0.1:${address.port}/api/achievements${path}`);
    assert.equal(unauthenticated.status, 401, `${path} requires authentication`);
    noStore(unauthenticated);

    const readable = await fetch(`http://127.0.0.1:${address.port}/api/achievements${path}`, {
      headers: { authorization: `Bearer ${signToken({ userId })}` },
    });
    assert.equal(readable.status, 200, `${path} reads successfully for the signed-in user`);
    noStore(readable);
    if (path === '/leaderboard') {
      const body = await readable.json() as { success: boolean; data: Array<{
        user_id: number;
        user_name: string;
        achievement_count: number;
        total_points: number;
      }> };
      assert.equal(body.success, true, 'achievement reads use the standardized success envelope');
      assert.deepEqual(body.data.find((entry) => entry.user_id === userId), {
        user_id: userId,
        user_name: '成就测试用户',
        achievement_count: 1,
        total_points: 10,
      }, 'leaderboard uses the existing users schema and returns the earned score');
    } else {
      await readable.arrayBuffer();
    }
  }

  const response = await fetch(`http://127.0.0.1:${address.port}/api/achievements/check`, {
    method: 'POST',
    headers: { authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(2000),
  });
  assert.equal(response.status, 200, 'an already-earned first achievement must not leave the HTTP request unanswered');
  const firstBody = await response.json() as {
    success: boolean;
    message: string;
    data: { newAchievements: Array<{ id: number }>; message: string };
  };
  assert.equal(firstBody.success, true);
  const body = firstBody.data;
  assert.deepEqual(body.newAchievements.map(item => item.id), [nextAchievementId], 'checking continues and grants a later qualifying achievement');
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_achievements WHERE user_id=?', [userId]))?.count, 2);

  const repeated = await fetch(`http://127.0.0.1:${address.port}/api/achievements/check`, {
    method: 'POST',
    headers: { authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(2000),
  });
  assert.equal(repeated.status, 200);
  const repeatedBody = await repeated.json() as { data: { newAchievements: unknown[] } };
  assert.deepEqual(repeatedBody.data.newAchievements, []);
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM user_achievements WHERE user_id=?', [userId]))?.count, 2, 'rechecking does not duplicate earned rows');

  const concurrentAchievementId = await executeInsert(
    "INSERT INTO achievements (name,condition_type,condition_value,points,sort_order) VALUES ('并发检查只授予一次','topic_count',1,30,3)",
  );
  const messageCountBefore = Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM messages WHERE user_id=? AND title='🏆 获得新成就'",
    [userId],
  ))?.count || 0);
  const concurrentResponses = await Promise.all([1, 2].map(() => fetch(`http://127.0.0.1:${address.port}/api/achievements/check`, {
    method: 'POST',
    headers: { authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(2000),
  })));
  assert.deepEqual(concurrentResponses.map(response => response.status), [200, 200]);
  const concurrentBodies = await Promise.all(concurrentResponses.map(response => response.json() as Promise<{
    success: boolean;
    data: { newAchievements: Array<{ id: number }> };
  }>));
  assert.ok(concurrentBodies.every((body) => body.success));
  assert.equal(concurrentBodies.reduce((sum, body) => sum + body.data.newAchievements.filter(item => item.id === concurrentAchievementId).length, 0), 1,
    'concurrent checks report the newly earned achievement in exactly one response');
  assert.equal(Number((await queryOne<{ count: number }>(
    'SELECT COUNT(*) AS count FROM user_achievements WHERE user_id=? AND achievement_id=?',
    [userId, concurrentAchievementId],
  ))?.count || 0), 1, 'the unique earned row is inserted only once');
  assert.equal(Number((await queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM messages WHERE user_id=? AND title='🏆 获得新成就'",
    [userId],
  ))?.count || 0), messageCountBefore + 1, 'concurrent checks persist only one achievement notification');
} finally {
  try {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    try {
      await closeDatabase?.();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
}

console.log('成就检查 HTTP 回归通过：已获得项会跳过、后续成就继续检查，顺序与并发重复检查均只授予并通知一次。');
}), 60_000);
