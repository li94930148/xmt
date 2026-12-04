import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('Backup create recovery contracts', async () => {
  await withSanitizedTestEnvironment(async () => {

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-backup-create-recovery-'));
    const previousDbPath = process.env.XMT_DB_PATH;
    const previousLockPath = process.env.XMT_BACKUP_LOCK_PATH;
    const previousNodeEnv = process.env.NODE_ENV;
    const previousJwtSecret = process.env.JWT_SECRET;
    const previousEmergencyBackupDir = process.env.XMT_EMERGENCY_BACKUP_DIR;
    const previousScheduledBackupDir = process.env.XMT_SCHEDULED_BACKUP_DIR;
    const previousExtraBackupDirs = process.env.XMT_BACKUP_EXTRA_DIRS;
    process.env.XMT_DB_PATH = path.join(root, 'data', 'xmt.db');
    process.env.XMT_BACKUP_LOCK_PATH = path.join(root, '.backup.lock');
    process.env.XMT_EMERGENCY_BACKUP_DIR = path.join(root, 'emergency');
    process.env.XMT_SCHEDULED_BACKUP_DIR = path.join(root, 'scheduled');
    process.env.XMT_BACKUP_EXTRA_DIRS = path.join(root, 'extra');
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'backup-create-recovery-test-secret';

    const { db, initDatabase } = await import('../../api/database/db.js');
    const { createBackup, getBackupCreateRequestStatus, default: backupRouter } = await import('../../api/routes/backup.js');
    const { execute, executeInsert } = await import('../../api/database/utils.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { withBackupLock } = await import('../../api/database/backup-lock.js');

    try {
      await initDatabase();
      for (const directory of [process.env.XMT_EMERGENCY_BACKUP_DIR!, process.env.XMT_SCHEDULED_BACKUP_DIR!, process.env.XMT_BACKUP_EXTRA_DIRS!]) {
        fs.mkdirSync(directory, { recursive: true });
      }
      const actorId = 41;
      const requestId = 'c24cb8a7-f9bf-4d8f-a839-90b48153ca1d';
      const createdName = await createBackup(actorId, requestId);
      assert.match(createdName, /^xmt-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-\d+-[a-f0-9]{24}\.db$/);
      assert.deepEqual(getBackupCreateRequestStatus(actorId, requestId), { state: 'created', name: createdName });

      const replayedName = await createBackup(actorId, requestId);
      assert.equal(replayedName, createdName, 'replaying the same actor/request ID returns the original backup');
      const backupDir = path.join(path.dirname(process.env.XMT_DB_PATH!), 'backups');
      assert.equal(fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).length, 1, 'an idempotent replay creates no second backup');

      assert.deepEqual(getBackupCreateRequestStatus(actorId + 1, requestId), { state: 'not_found' }, 'request receipt is actor scoped');
      const missingRequestId = '8230ebaf-8150-414a-9118-e2b70c6e2f77';
      assert.deepEqual(getBackupCreateRequestStatus(actorId, missingRequestId), { state: 'not_found' });

      let pendingStatus: ReturnType<typeof getBackupCreateRequestStatus> | undefined;
      await withBackupLock(async () => {
        pendingStatus = getBackupCreateRequestStatus(actorId, missingRequestId);
      });
      assert.deepEqual(pendingStatus, { state: 'pending' }, 'an unknown request stays pending while a backup lock is held');

      const legacyName = await createBackup(actorId);
      assert.notEqual(legacyName, createdName, 'legacy callers without a request ID keep independent backup behavior');
      assert.equal(fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).length, 2);
      assert.throws(() => getBackupCreateRequestStatus(actorId, 'not-a-uuid'));

      const adminId = await executeInsert(
        'INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)',
        ['backup_http_contract', 'unused', 'admin', '备份接口测试'],
      );
      await execute('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = ?', [adminId, 'admin']);
      const { default: express } = await import('express');
      const app = express();
      app.use(express.json());
      app.use('/api/backup', backupRouter);
      const server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
      });
      try {
        const port = (server.address() as { port: number }).port;
        const baseUrl = `http://127.0.0.1:${port}/api/backup`;
        const authorization = `Bearer ${signToken({ userId: adminId, username: 'backup_http_contract', role: 'admin' })}`;
        const httpRequestId = '435fc5be-6f1b-4905-9d07-74e979f44067';
        const createResponse = await fetch(`${baseUrl}/create`, {
          method: 'POST',
          headers: { authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_request_id: httpRequestId }),
        });
        assert.equal(createResponse.status, 200);
        assert.equal(createResponse.headers.get('cache-control'), 'no-store');
        const createdEnvelope = await createResponse.json() as { success: boolean; message: string; data: { name: string } };
        assert.equal(createdEnvelope.success, true);
        const httpCreatedName = createdEnvelope.data.name;
        assert.match(httpCreatedName, /^xmt-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-\d+-[a-f0-9]{24}\.db$/);
        assert.equal(createdEnvelope.message, '备份创建成功');

        const statusResponse = await fetch(`${baseUrl}/create-requests/${httpRequestId}`, { headers: { authorization } });
        assert.equal(statusResponse.headers.get('cache-control'), 'no-store');
        const statusEnvelope = await statusResponse.json() as { success: boolean; data: { state: string; name?: string } };
        assert.deepEqual(statusEnvelope, { success: true, data: { state: 'created', name: httpCreatedName } });

        const listResponse = await fetch(`${baseUrl}/list`, { headers: { authorization } });
        const listEnvelope = await listResponse.json() as { success: boolean; data: Array<{ name: string }> };
        assert.equal(listEnvelope.success, true);
        assert.ok(listEnvelope.data.some((file) => file.name === httpCreatedName));

        const inventoryResponse = await fetch(`${baseUrl}/inventory`, { headers: { authorization } });
        const inventoryEnvelope = await inventoryResponse.json() as { success: boolean; data: { files: Array<{ name: string }>; sources: unknown[] } };
        assert.equal(inventoryEnvelope.success, true);
        assert.ok(inventoryEnvelope.data.files.some((file) => file.name === httpCreatedName));
        assert.equal(inventoryEnvelope.data.sources.length, 4);

        const invalidDelete = await fetch(`${baseUrl}/not-a-backup.db`, { method: 'DELETE', headers: { authorization } });
        assert.equal(invalidDelete.status, 400);
        const errorEnvelope = await invalidDelete.json() as { success: boolean; code: string; message: string; error: string };
        assert.equal(errorEnvelope.success, false);
        assert.equal(errorEnvelope.code, 'VALIDATION_ERROR');
        assert.equal(errorEnvelope.message, errorEnvelope.error);

        const deleteResponse = await fetch(`${baseUrl}/${encodeURIComponent(httpCreatedName)}`, { method: 'DELETE', headers: { authorization } });
        assert.equal(deleteResponse.status, 200);
        assert.deepEqual(await deleteResponse.json(), { success: true, data: null, message: '备份已删除' });

        const invalidDownload = await fetch(`${baseUrl}/download/not-a-backup.db`, { headers: { authorization } });
        assert.equal(invalidDownload.status, 400);
        assert.deepEqual(await invalidDownload.json(), {
          success: false,
          error: '备份文件名无效',
          message: '备份文件名无效',
          code: 'VALIDATION_ERROR',
        });
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    } finally {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
      if (previousDbPath === undefined) delete process.env.XMT_DB_PATH;
      else process.env.XMT_DB_PATH = previousDbPath;
      if (previousLockPath === undefined) delete process.env.XMT_BACKUP_LOCK_PATH;
      else process.env.XMT_BACKUP_LOCK_PATH = previousLockPath;
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousJwtSecret;
      if (previousEmergencyBackupDir === undefined) delete process.env.XMT_EMERGENCY_BACKUP_DIR;
      else process.env.XMT_EMERGENCY_BACKUP_DIR = previousEmergencyBackupDir;
      if (previousScheduledBackupDir === undefined) delete process.env.XMT_SCHEDULED_BACKUP_DIR;
      else process.env.XMT_SCHEDULED_BACKUP_DIR = previousScheduledBackupDir;
      if (previousExtraBackupDirs === undefined) delete process.env.XMT_BACKUP_EXTRA_DIRS;
      else process.env.XMT_BACKUP_EXTRA_DIRS = previousExtraBackupDirs;
    }

    console.log('backup create recovery tests passed');

  });
}, 60_000);
