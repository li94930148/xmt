import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../tests/helpers/sanitized-test-environment.js';

test('Creator Agent dashboard selects the current platform account and reports its works', async () => withSanitizedTestEnvironment(async () => {
  let tempRoot = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'xmt-creator-access-'));
    process.env.XMT_DB_PATH = path.join(tempRoot, 'creator-access.db');
    process.env.JWT_SECRET = 'creator-access-platform-contract-test-secret';
    process.env.NODE_ENV = 'test';

    const databaseModule = await import('../api/database/db.js');
    closeDatabase = databaseModule.db.close.bind(databaseModule.db);
    const [{ execute }, { signToken }, { default: creatorAgentRoutes }] = await Promise.all([
      import('../api/database/utils.js'),
      import('../api/utils/jwt.js'),
      import('../api/routes/creator-agent.js'),
    ]);
    await databaseModule.initDatabase();

    await execute(`UPDATE users SET username='admin-scope-test',role='admin',name='Scope Test Admin',enabled=1,force_change_password=0 WHERE id=1`);
    const tiedUpdatedAt = '2026-07-24 09:00:00';
    await execute(`INSERT INTO creator_platform_accounts(id,user_id,platform,platform_uid,account_name,updated_at) VALUES(1,1,'douyin','douyin-old','old douyin',?)`, [tiedUpdatedAt]);
    await execute(`INSERT INTO creator_platform_accounts(id,user_id,platform,platform_uid,account_name,updated_at) VALUES(2,1,'xiaohongshu','xiaohongshu-current','xiaohongshu',?)`, [tiedUpdatedAt]);
    await execute(`INSERT INTO creator_platform_accounts(id,user_id,platform,platform_uid,account_name,updated_at) VALUES(3,1,'douyin','douyin-current','current douyin',?)`, [tiedUpdatedAt]);
    await execute(`INSERT INTO douyin_accounts(id,name,profile_url,douyin_id,user_id,nickname,douyin_uid,fans_count,works_count,last_sync_time,creator_account_id)
      VALUES(3,'current douyin','https://www.douyin.com/user/douyin-current','douyin-current',1,'current douyin','douyin-current',1000,12,?,3)`, [tiedUpdatedAt]);

    for (let index = 1; index <= 12; index += 1) {
      await execute(`INSERT INTO douyin_works(account_id,aweme_id,title,play_count,like_count,comment_count,share_count,collect_count)
        VALUES(3,?,?,?,?,?,?,?)`, [`aweme-${index}`, `work-${index}`, 1000 + index, 100 + index, 10 + index, 5 + index, 2 + index]);
    }

    const app = express();
    app.use(express.json());
    app.use('/api/creator-agent', creatorAgentRoutes);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });

    const address = server.address();
    assert(address && typeof address !== 'string');
    const token = signToken({ userId: 1, username: 'admin-scope-test', role: 'admin' });
    const response = await fetch(`http://127.0.0.1:${address.port}/api/creator-agent/douyin/dashboard`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const responseBody = await response.json() as { success?: boolean; data?: unknown; account?: { id?: number }; metrics?: { works_count?: number }; message?: string };
    const body = (responseBody.success === true ? responseBody.data : responseBody) as { account?: { id?: number }; metrics?: { works_count?: number }; message?: string };
    assert.equal(response.status, 200, body.message);
    assert.equal(Number(body.account?.id), 3);
    assert.equal(Number(body.metrics?.works_count), 12);
  } finally {
    try {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    }
  }
}));
