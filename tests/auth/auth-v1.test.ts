import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import express, { type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('Auth V1 rollout, sessions, refresh rotation, and legacy compatibility remain isolated', async () => withSanitizedTestEnvironment(async () => {
  let tempDirectory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let disabledServer: Server | null = null;
  let enabledServer: Server | null = null;

  try {
    tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-auth-v1-'));
    process.env.XMT_DB_PATH = path.join(tempDirectory, 'auth-v1.test.db');
    process.env.JWT_SECRET = 'auth-v1-test-secret';
    process.env.JWT_V1_ISSUER = 'xmt-auth-v1-test';
    process.env.JWT_V1_AUDIENCE = 'xmt-auth-v1-test-clients';

    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [databaseUtils, requestIdModule, authV1, responseUtils, legacyRoutes, authSchemas, errorSchemas, tokenService] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/middleware/request-id.js'),
      import('../../api/modules/auth/v1/index.js'),
      import('../../api/utils/response.js'),
      import('../../api/routes/auth.js'),
      import('../../shared/schema/auth.schema.js'),
      import('../../shared/schema/error.schema.js'),
      import('../../api/modules/auth/token.service.js'),
    ]);
    const { executeInsert, queryOne } = databaseUtils;
    const { requestId } = requestIdModule;
    const { createAuthV1Module, isAuthV1Enabled } = authV1;
    const { sendV1Error } = responseUtils;
    const legacyAuthRoutes = legacyRoutes.default;
    const { loginV1ResponseSchema, refreshResponseSchema, sessionResponseSchema } = authSchemas;
    const { apiErrorSchema } = errorSchemas;
    const { verifyAccessTokenV1, verifyToken } = tokenService;
    await databaseModule.initDatabase();

const password = 'auth-v1-password';
const passwordHash = await bcrypt.hash(password, 10);
const userId = await executeInsert(
  `INSERT INTO users (username, password, email, role, name, enabled, force_change_password)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ['auth-v1-user', passwordHash, 'auth-v1@example.invalid', 'member', 'Auth V1 User', 1, 0],
);

function startApp(authV1Enabled: boolean) {
  const app = express();
  app.use(requestId);
  app.use(express.json());
  app.use('/api/auth', legacyAuthRoutes);
  if (authV1Enabled) {
    app.use('/api/v1/auth', createAuthV1Module('auth-v1-refresh-pepper').router);
  }
  app.use((req: Request, res: Response) => {
    if (req.path.startsWith('/api/v1/')) {
      return sendV1Error(req, res, { code: 'RESOURCE_NOT_FOUND', message: 'API 不存在' }, 404);
    }
    return res.status(404).json({ success: false, error: 'API not found' });
  });
  return app.listen(0, '127.0.0.1');
}

async function listen(server: ReturnType<typeof startApp>) {
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: ReturnType<typeof startApp>) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function postJson(url: string, body: Record<string, unknown>, accessToken?: string) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-request-id': 'auth-v1-test-request',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

  assert.equal(isAuthV1Enabled({ XMT_AUTH_V1_ENABLED: undefined, NODE_ENV: 'test' }), false);
  assert.equal(isAuthV1Enabled({ XMT_AUTH_V1_ENABLED: 'true', NODE_ENV: 'test' }), true);
  assert.equal(isAuthV1Enabled({ XMT_AUTH_V1_ENABLED: 'true', NODE_ENV: 'production' }), false);
  assert.equal(isAuthV1Enabled({
    NODE_ENV: 'production',
    XMT_AUTH_V1_ENABLED: 'true',
    XMT_AUTH_ROLLOUT_MODE: 'allowlist',
    XMT_AUTH_ROLLOUT_APPROVED: 'true',
    XMT_AUTH_WEB_ALLOWLIST_USER_IDS: String(userId),
  }), true);
  assert.equal(isAuthV1Enabled({
    NODE_ENV: 'production',
    XMT_AUTH_V1_ENABLED: 'true',
    XMT_AUTH_ROLLOUT_MODE: 'percentage',
    XMT_AUTH_ROLLOUT_APPROVED: 'true',
    XMT_AUTH_ROLLOUT_PERCENTAGE: '100',
  }), false);

  disabledServer = startApp(false);
  const disabledBaseUrl = await listen(disabledServer);
  const disabled = await postJson(`${disabledBaseUrl}/api/v1/auth/login`, {
    username: 'auth-v1-user',
    password,
    client: { type: 'web' },
  });
  assert.equal(disabled.status, 404);
  assert.equal(apiErrorSchema.parse(await disabled.json()).error.code, 'RESOURCE_NOT_FOUND');
  await close(disabledServer);
  disabledServer = null;

  enabledServer = startApp(true);
  const baseUrl = await listen(enabledServer);
  const loginResponse = await postJson(`${baseUrl}/api/v1/auth/login`, {
    username: 'auth-v1-user',
    password,
    client: { type: 'web', deviceName: 'V1 Test Browser', appVersion: '2.13.6' },
  });
  assert.equal(loginResponse.status, 200);
  assert.equal(loginResponse.headers.get('cache-control'), 'no-store');
  const login = loginV1ResponseSchema.parse(await loginResponse.json());
  assert.equal(login.meta?.requestId, 'auth-v1-test-request');
  assert.equal(login.data.user.id, userId);
  assert.equal(login.data.session.current, true);
  assert.equal(login.data.expiresIn, 900);
  assert(verifyAccessTokenV1(login.data.accessToken));

  const persisted = await queryOne<Record<string, unknown>>(
    `SELECT token_hash FROM auth_refresh_tokens WHERE session_id = ? AND generation = 0`,
    [login.data.session.id],
  );
  assert(persisted);
  assert.notEqual(persisted.token_hash, login.data.refreshToken);

  const mobileLoginResponse = await postJson(`${baseUrl}/api/v1/auth/mobile/login`, {
    username: 'auth-v1-user',
    password,
    client: { type: 'web', deviceName: 'Android Contract Device', appVersion: '2.19.0' },
  });
  assert.equal(mobileLoginResponse.status, 200);
  assert.equal(mobileLoginResponse.headers.get('cache-control'), 'no-store');
  const mobileLogin = loginV1ResponseSchema.parse(await mobileLoginResponse.json());
  assert.equal(mobileLogin.data.session.clientType, 'android');
  assert(verifyAccessTokenV1(mobileLogin.data.accessToken));

  const mobileRefreshResponse = await postJson(`${baseUrl}/api/v1/auth/mobile/refresh`, {
    refreshToken: mobileLogin.data.refreshToken,
  });
  assert.equal(mobileRefreshResponse.status, 200);
  const mobileRefresh = refreshResponseSchema.parse(await mobileRefreshResponse.json());
  assert.notEqual(mobileRefresh.data.refreshToken, mobileLogin.data.refreshToken);
  assert.equal(mobileRefresh.data.session.id, mobileLogin.data.session.id);

  const mobileReplay = await postJson(`${baseUrl}/api/v1/auth/mobile/refresh`, {
    refreshToken: mobileLogin.data.refreshToken,
  });
  assert.equal(mobileReplay.status, 401);
  assert.equal(apiErrorSchema.parse(await mobileReplay.json()).error.code, 'AUTH_REFRESH_REUSED');

  const mobileLogoutLoginResponse = await postJson(`${baseUrl}/api/v1/auth/mobile/login`, {
    username: 'auth-v1-user', password, client: { type: 'android' },
  });
  const mobileLogoutLogin = loginV1ResponseSchema.parse(await mobileLogoutLoginResponse.json());
  const mobileLogoutResponse = await postJson(`${baseUrl}/api/v1/auth/mobile/logout`, {}, mobileLogoutLogin.data.accessToken);
  assert.equal(mobileLogoutResponse.status, 200);
  const mobileAfterLogout = await fetch(`${baseUrl}/api/v1/auth/mobile/session`, {
    headers: { authorization: `Bearer ${mobileLogoutLogin.data.accessToken}` },
  });
  assert.equal(mobileAfterLogout.status, 401);
  assert.equal(apiErrorSchema.parse(await mobileAfterLogout.json()).error.code, 'AUTH_SESSION_REVOKED');

  const refreshResponse = await postJson(`${baseUrl}/api/v1/auth/refresh`, {
    refreshToken: login.data.refreshToken,
  });
  assert.equal(refreshResponse.status, 200);
  const refresh = refreshResponseSchema.parse(await refreshResponse.json());
  assert.notEqual(refresh.data.refreshToken, login.data.refreshToken);
  assert.equal(refresh.data.session.id, login.data.session.id);
  assert(verifyAccessTokenV1(refresh.data.accessToken));

  const reuseResponse = await postJson(`${baseUrl}/api/v1/auth/refresh`, {
    refreshToken: login.data.refreshToken,
  });
  assert.equal(reuseResponse.status, 401);
  assert.equal(apiErrorSchema.parse(await reuseResponse.json()).error.code, 'AUTH_REFRESH_REUSED');

  const secondLoginResponse = await postJson(`${baseUrl}/api/v1/auth/login`, {
    username: 'auth-v1-user',
    password,
    client: { type: 'ios', deviceName: 'V1 Test Phone' },
  });
  const secondLogin = loginV1ResponseSchema.parse(await secondLoginResponse.json());
  const sessionsResponse = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
    headers: {
      authorization: `Bearer ${secondLogin.data.accessToken}`,
      'x-request-id': 'auth-v1-sessions-request',
    },
  });
  assert.equal(sessionsResponse.status, 200);
  const sessions = sessionResponseSchema.parse(await sessionsResponse.json());
  assert.equal(sessions.data.length, 1);
  assert.equal(sessions.data[0]?.id, secondLogin.data.session.id);
  assert.equal(sessions.data[0]?.current, true);
  assert.equal(JSON.stringify(sessions).includes('token_hash'), false);
  assert.equal(JSON.stringify(sessions).includes('userAgentSummary'), false);

  const logoutResponse = await postJson(
    `${baseUrl}/api/v1/auth/logout`,
    {},
    secondLogin.data.accessToken,
  );
  assert.equal(logoutResponse.status, 200);
  assert.deepEqual(await logoutResponse.json(), {
    success: true,
    data: null,
    meta: { requestId: 'auth-v1-test-request' },
  });
  const revokedSession = await queryOne<Record<string, unknown>>(
    'SELECT revoked_at, revoke_reason FROM auth_sessions WHERE id = ?',
    [secondLogin.data.session.id],
  );
  assert.equal(typeof revokedSession?.revoked_at, 'string');
  assert.equal(revokedSession?.revoke_reason, 'logout');

  const afterLogout = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
    headers: { authorization: `Bearer ${secondLogin.data.accessToken}` },
  });
  assert.equal(afterLogout.status, 401);
  assert.equal(apiErrorSchema.parse(await afterLogout.json()).error.code, 'AUTH_SESSION_REVOKED');

  const legacyLogin = await postJson(`${baseUrl}/api/auth/login`, {
    username: 'auth-v1-user',
    password,
  });
  assert.equal(legacyLogin.status, 200);
  const legacy = await legacyLogin.json() as { token: string };
  const legacyPayload = verifyToken(legacy.token) as { exp?: number; iat?: number; sid?: string } | null;
  assert(legacyPayload);
  assert.equal((legacyPayload.exp ?? 0) - (legacyPayload.iat ?? 0), 7 * 24 * 60 * 60);
  assert.equal(legacyPayload.sid, undefined);

} finally {
    if (disabledServer?.listening) await new Promise<void>((resolve, reject) => disabledServer?.close(error => error ? reject(error) : resolve()));
    if (enabledServer?.listening) await new Promise<void>((resolve, reject) => enabledServer?.close(error => error ? reject(error) : resolve()));
    await closeDatabase?.();
    if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
}
}));
