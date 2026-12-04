import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import {
  defaultSystemSettings,
  normalizeSystemSettings,
  resolveInitialTheme,
} from '../../src/lib/systemSettings.js';
import { getUserFacingErrorMessage } from '../../src/lib/userFacingError';
import { getPublicSystemSettings } from '../../src/api/systemSettings.js';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('system settings defaults and theme precedence', () => {
const legacySettings = normalizeSystemSettings({
  system: { name: '旧配置' },
});

assert.equal(legacySettings.system.defaultTheme, 'dark', 'legacy settings retain the existing dark fallback');

const lightDefault = normalizeSystemSettings({
  system: { defaultTheme: 'light' },
});
assert.equal(lightDefault.system.defaultTheme, 'light');
assert.equal(lightDefault.branding.brandName, defaultSystemSettings.branding.brandName);
assert.equal(
  normalizeSystemSettings({ system: { defaultTheme: 'sepia' } }).system.defaultTheme,
  'dark',
  'invalid stored theme values fail closed to the default',
);

assert.equal(resolveInitialTheme(null, 'light'), 'light', 'system default applies when no local choice exists');
assert.equal(resolveInitialTheme('dark', 'light'), 'dark', 'an explicit local preference takes precedence');
assert.equal(resolveInitialTheme('invalid', 'light'), 'light', 'invalid local values do not override the system default');

assert.equal(
  getUserFacingErrorMessage({ message: 'Internal Server Error' }, '系统设置保存失败，请重试'),
  '系统设置保存失败，请重试',
  'technical server messages use an actionable UI fallback',
);
assert.equal(
  getUserFacingErrorMessage({ message: 'HTTP 503 Service Unavailable' }, '系统设置暂时无法加载，请重试'),
  '系统设置暂时无法加载，请重试',
  'raw HTTP status is not exposed in the UI',
);
assert.equal(
  getUserFacingErrorMessage({ message: '当前设置不符合要求' }, '系统设置保存失败，请重试'),
  '当前设置不符合要求',
  'actionable Chinese validation feedback remains intact',
);

});
test('system settings API envelopes preserve public, privileged, save, fallback, and safe-error behavior', async () => withSanitizedTestEnvironment(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-system-settings-envelope-'));
  process.env.XMT_DB_PATH = path.join(directory, 'system-settings.db');
  process.env.JWT_SECRET = 'system-settings-envelope-test-secret';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;
  const originalFetch = globalThis.fetch;

  try {
    const [database, utilities, jwt, { default: routes }] = await Promise.all([
      import('../../api/database/db.js'),
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/routes/system-settings.js'),
    ]);
    closeDatabase = database.closeDatabase;
    await database.initDatabase();
    const adminId = await utilities.executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
       VALUES('settings-envelope-admin','unused','settings-envelope@example.invalid','admin','设置验收',1,0)`,
    );
    await utilities.execute(
      `INSERT INTO user_roles(user_id, role_id)
       SELECT ?, id FROM roles WHERE code = 'admin'`,
      [adminId],
    );

    const app = express();
    app.use(express.json());
    app.use('/api/system-settings', routes);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server?.once('listening', resolve);
      server?.once('error', reject);
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/system-settings`;
    const token = jwt.signToken({ userId: adminId });
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    const publicResponse = await fetch(`${base}/public`);
    assert.equal(publicResponse.status, 200);
    assert.notEqual(publicResponse.headers.get('cache-control'), 'no-store', 'public settings retain their existing cache policy');
    const publicEnvelope = await publicResponse.json() as { success: boolean; data: typeof defaultSystemSettings };
    assert.equal(publicEnvelope.success, true);
    assert.equal(publicEnvelope.data.system.name, defaultSystemSettings.system.name);

    const privateResponse = await fetch(base, { headers });
    assert.equal(privateResponse.headers.get('cache-control'), 'no-store');
    const privateEnvelope = await privateResponse.json() as { success: boolean; data: typeof defaultSystemSettings & { version: string } };
    assert.equal(privateEnvelope.success, true);
    assert.equal(typeof privateEnvelope.data.version, 'string');

    const patch = { system: { defaultTheme: 'light' as const, name: '信封验收系统' } };
    const updateResponse = await fetch(base, {
      method: 'PUT', headers, body: JSON.stringify(patch),
    });
    const updateEnvelope = await updateResponse.json() as { success: boolean; data: typeof defaultSystemSettings & { version: string } };
    assert.equal(updateResponse.status, 200);
    assert.equal(updateEnvelope.success, true);
    assert.equal(updateEnvelope.data.system.name, patch.system.name);
    assert.equal(updateEnvelope.data.system.defaultTheme, patch.system.defaultTheme);

    const verificationResponse = await fetch(base, { headers });
    const verificationEnvelope = await verificationResponse.json() as { success: boolean; data: typeof defaultSystemSettings };
    assert.equal(verificationEnvelope.success, true);
    assert.equal(verificationEnvelope.data.system.name, patch.system.name, 'read-only verification sees the committed patch');

    await utilities.execute(
      `INSERT INTO app_meta(key,value,created_at) VALUES('system_settings','{','2026-11-23 00:00:00')
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
    );
    const malformedResponse = await fetch(`${base}/public`);
    const malformedEnvelope = await malformedResponse.json() as { success: boolean; data: typeof defaultSystemSettings };
    assert.equal(malformedEnvelope.success, true);
    assert.equal(malformedEnvelope.data.system.name, defaultSystemSettings.system.name, 'malformed stored JSON still falls back to defaults');

    await utilities.execute('DROP TABLE app_meta');
    const failedResponse = await fetch(`${base}/public`);
    const failedEnvelope = await failedResponse.json() as { success: boolean; code?: string; message?: string; error?: unknown };
    assert.equal(failedResponse.status, 500);
    assert.equal(failedEnvelope.success, false);
    assert.equal(failedEnvelope.code, 'INTERNAL_ERROR');
    assert.equal(failedEnvelope.message, '获取公开系统设置失败');
    assert.equal(failedEnvelope.error, undefined, 'database details are not exposed');
  } finally {
    globalThis.fetch = originalFetch;
    try {
      if (server?.listening) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}));

test('system settings client unwraps standard envelopes and retains legacy payload support', async () => {
  const originalFetch = globalThis.fetch;
  const settings = {
    ...defaultSystemSettings,
    system: { ...defaultSystemSettings.system, name: '客户端信封验收' },
  };
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: settings }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
    assert.equal((await getPublicSystemSettings()).system.name, settings.system.name);

    globalThis.fetch = (async () => new Response(JSON.stringify(settings), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
    assert.equal((await getPublicSystemSettings()).system.name, settings.system.name, 'older servers remain readable during migration');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
