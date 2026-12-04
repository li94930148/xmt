import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { afterEach, test, vi } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

afterEach(() => vi.restoreAllMocks());

test('legacy archive parse failures are logged without exposing stored content', async () => withSanitizedTestEnvironment(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-archive-parse-errors-'));
  process.env.XMT_DB_PATH = path.join(directory, 'archive-parse-errors.db');
  process.env.JWT_SECRET = 'archive-parse-errors-isolated-test-secret';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    const database = await import('../../api/database/db.js');
    closeDatabase = database.closeDatabase;
    const { executeInsert } = await import('../../api/database/utils.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { apiLogger } = await import('../../api/observability/logger.js');
    const { default: resourcesRouter } = await import('../../api/routes/resources.js');
    await database.initDatabase();

    const userId = await executeInsert(
      `INSERT INTO users(username,password,role,name,enabled,force_change_password)
       VALUES(?,?,?,?,1,0)`,
      ['archive-parse-user', 'unused', 'member', 'Archive Parse User'],
    );
    const resourceId = await executeInsert(
      `INSERT INTO resources(name,type,file_path,category,uploader_id,content,status)
       VALUES(?,?,?,'已完成',?,?, 'published')`,
      ['坏格式归档', 'archive', `archive/parse-${userId}`, userId, '{private-invalid-json'],
    );

    const warnSpy = vi.spyOn(apiLogger, 'warn').mockImplementation(() => apiLogger);
    const app = express();
    app.use(express.json());
    app.use('/api/resources', resourcesRouter);
    const activeServer = app.listen(0, '127.0.0.1');
    server = activeServer;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
    const address = activeServer.address();
    assert(address && typeof address !== 'string');
    const headers = { authorization: `Bearer ${signToken({ userId })}` };
    const base = `http://127.0.0.1:${address.port}/api/resources`;

    const listResponse = await fetch(`${base}/archives`, { headers });
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json() as { data: Array<Record<string, unknown>> };
    assert.equal(listPayload.data[0]?.id, resourceId);
    assert.equal(listPayload.data[0]?.publishedRecordCount, undefined);

    const detailResponse = await fetch(`${base}/archives/${resourceId}`, { headers });
    assert.equal(detailResponse.status, 200);
    const detailPayload = await detailResponse.json() as { data: { archive: unknown } };
    assert.deepEqual(detailPayload.data.archive, {});
    assert.equal(warnSpy.mock.calls.length, 2);
    for (const [fields] of warnSpy.mock.calls) {
      assert.equal(JSON.stringify(fields).includes('private-invalid-json'), false);
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    }
    if (closeDatabase) await closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}));
