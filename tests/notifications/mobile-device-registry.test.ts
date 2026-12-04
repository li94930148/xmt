import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('mobile device registry HTTP and session contracts', async () => withSanitizedTestEnvironment(async () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-mobile-device-'));
  process.env.XMT_DB_PATH = path.join(tempDirectory, 'mobile-device.test.db');
  process.env.JWT_SECRET = 'mobile-device-registry-test-secret';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    const database = await import('../../api/database/db.js');
    closeDatabase = database.closeDatabase;
    const { executeInsert, queryOne } = await import('../../api/database/utils.js');
    const { default: notificationsRouter } = await import('../../api/routes/notifications.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { createAccessTokenV1 } = await import('../../api/modules/auth/token.service.js');
    const { SessionService } = await import('../../api/modules/auth/session/session.service.js');
    const { SqliteSessionRepository } = await import('../../api/modules/auth/session/session.sqlite-repository.js');

    await database.initDatabase();
    const userId = await executeInsert("INSERT INTO users (username, password, role, name, enabled) VALUES (?, ?, ?, ?, 1)", ['mobile-device-user', 'hash', 'member', 'Mobile Device User']);
    const app = express();
    app.use(express.json());
    app.use('/api/notifications', notificationsRouter);
    const activeServer = app.listen(0, '127.0.0.1');
    server = activeServer;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
    const address = activeServer.address();
    assert(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}/api/notifications`;
    const authorization = { authorization: `Bearer ${signToken({ userId })}` };
    const sessionService = new SessionService({ repository: new SqliteSessionRepository() });
    const sessionId = await sessionService.createSession({ userId, clientType: 'android' });
    const v1Authorization = { authorization: `Bearer ${createAccessTokenV1({ userId, sessionId })}` };

    const preferencesResponse = await fetch(`${baseUrl}/preferences`, { headers: authorization });
    assert.equal(preferencesResponse.status, 200);
    assert.equal(preferencesResponse.headers.get('cache-control'), 'no-store');
    const preferencesEnvelope = await preferencesResponse.json() as { success: boolean; data: unknown[] };
    assert.equal(preferencesEnvelope.success, true);
    assert.ok(Array.isArray(preferencesEnvelope.data));
    const unauthenticatedPreferences = await fetch(`${baseUrl}/preferences`);
    assert.equal(unauthenticatedPreferences.status, 401);
    assert.equal(unauthenticatedPreferences.headers.get('cache-control'), 'no-store');

    const created = await fetch(`${baseUrl}/mobile-devices`, { method: 'POST', headers: { 'content-type': 'application/json', ...authorization }, body: JSON.stringify({ platform: 'android', deviceId: 'device-1', pushToken: 'token-one', appVersion: '2.19.1' }) });
    assert.equal(created.status, 200);
    assert.deepEqual(await created.json(), { success: true, data: { registered: true }, message: '移动设备登记成功' });
    const stored = await queryOne<Record<string, unknown>>('SELECT push_token, app_version, revoked_at FROM mobile_devices WHERE user_id = ? AND device_id = ?', [userId, 'device-1']);
    assert.deepEqual({ pushToken: stored?.push_token, appVersion: stored?.app_version, revokedAt: stored?.revoked_at }, { pushToken: 'token-one', appVersion: '2.19.1', revokedAt: null });
    const updated = await fetch(`${baseUrl}/mobile-devices`, { method: 'POST', headers: { 'content-type': 'application/json', ...v1Authorization }, body: JSON.stringify({ platform: 'android', deviceId: 'device-1', pushToken: 'token-two', appVersion: '2.19.1' }) });
    assert.equal(updated.status, 200);
    assert.deepEqual(await updated.json(), { success: true, data: { registered: true }, message: '移动设备登记成功' });
    assert.equal((await queryOne<Record<string, unknown>>('SELECT push_token FROM mobile_devices WHERE user_id = ? AND device_id = ?', [userId, 'device-1']))?.push_token, 'token-two');
    const revoked = await fetch(`${baseUrl}/mobile-devices/device-1`, { method: 'DELETE', headers: authorization });
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { success: true, data: { revoked: true }, message: '移动设备注销成功' });
    assert.equal(typeof (await queryOne<Record<string, unknown>>('SELECT revoked_at FROM mobile_devices WHERE user_id = ? AND device_id = ?', [userId, 'device-1']))?.revoked_at, 'string');
    const channels = await fetch(`${baseUrl}/channels`, { headers: authorization });
    assert.equal(channels.status, 200);
    assert.equal(channels.headers.get('cache-control'), 'no-store');
    const channelsEnvelope = await channels.json() as { success: boolean; data: Array<{ id: string; enabled?: boolean }> };
    assert.equal(channelsEnvelope.success, true);
    const androidPush = channelsEnvelope.data.find((channel) => channel.id === 'android_push');
    assert.equal(androidPush.enabled, false);
    const events = await fetch(`${baseUrl}/events`, { headers: authorization });
    assert.equal(events.headers.get('cache-control'), 'no-store');
    const eventsEnvelope = await events.json() as { success: boolean; data: Array<{ id: string }> };
    assert.equal(eventsEnvelope.success, true);
    assert.ok(eventsEnvelope.data.some((event) => event.id === 'topic_created'));

    for (const path of ['/channels', '/events']) {
      const unauthorized = await fetch(`${baseUrl}${path}`);
      assert.equal(unauthorized.status, 401);
      assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
    }
  } finally {
    try {
      if (server?.listening) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        fs.rmSync(tempDirectory, { recursive: true, force: true });
      }
    }
  }
}), 60_000);
