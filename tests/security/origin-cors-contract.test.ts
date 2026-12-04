import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('Android HTTPS localhost CORS remains exact and rejects deceptive origins', async () => withSanitizedTestEnvironment(async () => {
  let tempDirectory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-origin-cors-'));
    process.env.XMT_DB_PATH = path.join(tempDirectory, 'origin-cors.test.db');
    process.env.JWT_SECRET = 'origin-cors-test-secret';
    process.env.ALLOWED_ORIGINS = 'https://lanyaomedia.com,http://localhost,https://localhost';
    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const { default: app } = await import('../../api/app.js');

    await databaseModule.initDatabase();
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const origin = 'https://localhost';
    const health = await fetch(`${baseUrl}/api/health`, { headers: { Origin: origin } });
    assert.equal(health.status, 200, 'exact Android HTTPS localhost origin does not enter the CORS error path');
    assert.equal(health.headers.get('access-control-allow-origin'), origin);
    assert.equal(health.headers.get('access-control-allow-credentials'), 'true');

    const preflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    });
    assert.ok(preflight.ok, 'Android HTTPS localhost preflight succeeds');
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

    const malicious = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://localhost.evil.test' },
    });
    assert.notEqual(malicious.headers.get('access-control-allow-origin'), 'https://localhost.evil.test');

    const maliciousPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS', headers: { Origin: 'https://localhost.evil.test', 'Access-Control-Request-Method': 'GET' },
    });
    assert.notEqual(maliciousPreflight.headers.get('access-control-allow-origin'), 'https://localhost.evil.test');
  } finally {
    try {
      server?.closeAllConnections();
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
      }
    }
  }
}));
